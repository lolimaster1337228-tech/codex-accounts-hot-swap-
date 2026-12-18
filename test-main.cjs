'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {EventEmitter}=require('node:events');

function harness(confirm=0,files=null){
  const handlers=new Map(),calls=[],launches=[],timers=[];let confirmations=0;
  const electron={
    app:{on(){}},
    BrowserWindow:{getAllWindows:()=>[],fromWebContents:()=>null},
    ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},
    dialog:{showMessageBox:async()=>{confirmations++;return {response:confirm}}},
  };
  const childProcess={spawn:(executable,args)=>{
    launches.push({executable,args});
    const child=new EventEmitter();child.stdout=new EventEmitter();child.stdin=new EventEmitter();child.kill=()=>{};
    child.stdin.end=text=>{
      const request=JSON.parse(text);calls.push(request.action);
      const result=request.action==='list'?{remember:true,accounts:[{id:'a'.repeat(64),email:'test@example.test'}]}:{ok:true};
      queueMicrotask(()=>{child.stdout.emit('data',JSON.stringify(result));child.emit('close',0)});
    };
    return child;
  }};
  const context={module:{exports:{}},exports:{},global:{},require:name=>name==='node:fs/promises'&&files?files:name==='electron'?electron:name==='node:child_process'?childProcess:require(name),
    __dirname:__dirname,process:{env:{},resourcesPath:'C:\\test-only\\resources',pid:123,argv:['test.exe'],execPath:'test.exe'},
    setTimeout:(fn,delay)=>{timers.push({fn,delay});return timers.length},clearTimeout:()=>{},
    setInterval:(fn,delay)=>{timers.push({fn,delay});return timers.length},clearInterval:()=>{},console,URL};
  vm.runInNewContext(fs.readFileSync(require.resolve('./main.cjs'),'utf8'),context);
  context.module.exports.install({getConnection:()=>{throw new Error('No live connection in tests')},home:'C:\\test-only'});
  const frame={url:'app://-/index.html'},event={senderFrame:frame,sender:{mainFrame:frame}};
  return {handlers,calls,launches,timers,event,confirmations:()=>confirmations};
}

test('opening uses cached data while a 15-minute background timer refreshes quotas',async()=>{
  const h=harness();
  assert.deepEqual(h.timers.map(timer=>timer.delay),[3000,15*60*1000,5000]);
  await h.handlers.get('ca2:list')(h.event);
  assert.deepEqual(h.calls,['remember','list']);
  h.timers[1].fn();
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(h.calls.includes('refresh_usage'));
});

test('foreign renderer cannot read accounts or change preferences',async()=>{
  const h=harness();h.event.senderFrame.url='https://example.test/';
  await assert.rejects(h.handlers.get('ca2:list')(h.event),/Untrusted/);
  assert.deepEqual(h.calls,[]);
});

test('subframe on a trusted origin is rejected',async()=>{
  const h=harness();h.event.senderFrame={url:'app://-/index.html'};
  await assert.rejects(h.handlers.get('ca2:list')(h.event),/Untrusted/);
});

test('cancelled deletion never reaches vault removal',async()=>{
  const h=harness(0);await h.handlers.get('ca2:remove')(h.event,'a'.repeat(64));
  assert.equal(h.confirmations(),1);assert.deepEqual(h.calls,['list']);
});

test('confirmed deletion removes only the selected account',async()=>{
  const h=harness(1);await h.handlers.get('ca2:remove')(h.event,'a'.repeat(64));
  assert.equal(h.confirmations(),1);assert.deepEqual(h.calls,['list','remove']);
});

test('missing account cannot trigger a misleading confirmation',async()=>{
  const h=harness(1);await h.handlers.get('ca2:remove')(h.event,'missing');
  assert.equal(h.confirmations(),0);assert.deepEqual(h.calls,['list']);
});

test('opening the list restores automatic saving',async()=>{
  const h=harness();await h.handlers.get('ca2:list')(h.event);
  assert.equal(h.calls[0],'remember');
});

test('vault helper uses a real resources path and UTF-8 for Cyrillic paths',async()=>{
  const h=harness();await h.handlers.get('ca2:list')(h.event);
  assert.equal(h.launches.length,2);
  assert.deepEqual(Array.from(h.launches[0].args).slice(0,2),['-X','utf8']);
  assert.ok(h.launches[0].args[2].endsWith('resources\\account-manager-v2\\vault.py'));
  assert.ok(!h.launches[0].args[2].includes('.asar'));
});

test('failed connection records stage and backs off before retrying',async()=>{
  const reports=[];
  const h=harness(0,{readFile:async()=>'{"enabled":true}',mkdir:async()=>{},
    writeFile:async(_,data)=>reports.push(JSON.parse(data))});
  const tick=h.timers.find(t=>t.delay===5000).fn;
  tick();await new Promise(resolve=>setImmediate(resolve));
  tick();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reports.length,1);
  assert.equal(reports[0].stage,'connection');
  assert.ok(reports[0].retryAt>reports[0].checkedAt);
});

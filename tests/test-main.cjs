'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {EventEmitter}=require('node:events');
const mainPath=require.resolve('../main.cjs');
const mainRequire=require('node:module').createRequire(mainPath);

function harness(confirm=0,files=null,options={}){
  const handlers=new Map(),calls=[],launches=[],timers=[],events=new Map(),cleared=[];let confirmations=0;
  const electron={
    app:{on:(name,fn)=>events.set(name,fn)},
    BrowserWindow:{getAllWindows:()=>options.windows??[],fromWebContents:()=>null},
    ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},
    dialog:{showMessageBox:async()=>{confirmations++;return {response:confirm}}},
  };
  const childProcess={spawn:(executable,args)=>{
    launches.push({executable,args});
    const child=new EventEmitter();child.stdout=new EventEmitter();child.stdin=new EventEmitter();child.kill=()=>{};
    child.unref=()=>{};
    child.stdin.end=text=>{
      const request=JSON.parse(text);calls.push(request.action);
      const result=options.vault?options.vault(request):request.action==='list'?{remember:true,accounts:[{id:'a'.repeat(64),email:'test@example.test'}]}:{ok:true};
      queueMicrotask(()=>{child.stdout.emit('data',JSON.stringify(result));child.emit('close',0)});
    };
    return child;
  }};
  const context={module:{exports:{}},exports:{},global:{},require:name=>name==='node:fs/promises'&&files?files:name==='electron'?electron:name==='node:child_process'?childProcess:mainRequire(name),
    __dirname:require('node:path').dirname(mainPath),process:{env:{},resourcesPath:'C:\\test-only\\resources',pid:123,argv:['test.exe'],execPath:'test.exe'},
    setTimeout:(fn,delay)=>{timers.push({fn,delay});return timers.length},clearTimeout:id=>cleared.push(id),
    setInterval:(fn,delay)=>{timers.push({fn,delay});return timers.length},clearInterval:id=>cleared.push(id),console,URL};
  vm.runInNewContext(fs.readFileSync(mainPath,'utf8'),context);
  context.module.exports.install({getConnection:options.getConnection??(()=>{throw new Error('No live connection in tests')}),home:'C:\\test-only'});
  const frame={url:'app://-/index.html'},event={senderFrame:frame,sender:{mainFrame:frame}};
  return {handlers,calls,launches,timers,events,cleared,event,confirmations:()=>confirmations};
}

test('cancelled quit keeps quota polling timers alive',()=>{
 const h=harness();
 h.events.get('before-quit')();
 assert.deepEqual(h.cleared,[]);
 h.events.get('will-quit')();
 assert.deepEqual(h.cleared,[1,2,3]);
});

test('opening uses cached data while a 15-minute background timer refreshes quotas',async()=>{
  const h=harness();
  assert.deepEqual(h.timers.map(timer=>timer.delay),[3000,15*60*1000,5000]);
  await h.handlers.get('ca2:list')(h.event);
  assert.deepEqual(h.calls,['remember','list']);
  h.timers[1].fn();
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(h.calls.includes('refresh_usage'));
});

test('active poll saves current server usage and exposes it in cached list',async()=>{
 const records=[];const id='a'.repeat(64);
 const current={id,email:'test@example.test',accountId:'account-a'};
 const files={readFile:async()=>' {"enabled":true,"threshold":3}',mkdir:async()=>{},writeFile:async(_,data)=>records.push(JSON.parse(data))};
 const h=harness(0,files,{getConnection:()=>({sendAppServerRequest:async method=>method==='account/read'?{account:{type:'chatgpt',email:current.email}}:{rateLimits:{primary:{usedPercent:88,windowDurationMins:300,resetsAt:Math.floor(Date.now()/1000)+3600}}}}),vault:req=>req.action==='current'?{current}:req.action==='list'?{accounts:[{id,email:current.email,active:true}]}:{ok:true}});
 h.timers.find(t=>t.delay===5000).fn();
 await new Promise(resolve=>setImmediate(resolve));
 const data=await h.handlers.get('ca2:list')(h.event);
 assert.equal(data.accounts[0].usage.windows[0].remainingPercent,12);
 assert.equal(records.find(record=>record.ok===true)?.windows[0].remainingPercent,12);
 assert.equal(h.calls.filter(action=>action==='refresh_usage').length,0);
});

test('foreign renderer cannot read accounts or change preferences',async()=>{
  const h=harness();h.event.senderFrame.url='https://example.test/';
  await assert.rejects(h.handlers.get('ca2:list')(h.event),/Untrusted/);
  assert.deepEqual(h.calls,[]);
});

for(let running of [false,true])test(`threshold selects account and ${running?'restarts despite active task':'prepares restart for idle task'}`,async()=>{
 const records=[];const current={id:'a'.repeat(64),email:'test@example.test',accountId:'account-a'};
 const usage=used=>({fetchedAt:Date.now(),primary:{usedPercent:used,windowDurationMins:300,resetsAt:Math.floor(Date.now()/1000)+3600},secondary:{usedPercent:10,windowDurationMins:10080,resetsAt:Math.floor(Date.now()/1000)+86400}});
 const accounts=[{...current,active:true,usage:usage(99)},{id:'b'.repeat(64),email:'other@example.test',active:false,usage:usage(10)}];
 const connection={sendAppServerRequest:async method=>{
  if(method==='account/read')return {account:{type:'chatgpt',email:current.email}};
  if(method==='account/rateLimits/read')return {rateLimits:{primary:usage(99).primary,secondary:usage(99).secondary}};
  if(method==='thread/loaded/list')return {data:['thread-a']};
  if(method==='thread/read')return {thread:{status:{type:running?'active':'idle'}}};
  throw new Error('Unexpected request');
 }};
 const files={readFile:async name=>name.endsWith('config.toml')?'':'{"enabled":true,"threshold":3}',mkdir:async()=>{},access:async()=>{},writeFile:async(name,data)=>records.push({name,data:JSON.parse(data)})};
 const h=harness(0,files,{getConnection:()=>connection,windows:[{webContents:{getURL:()=> 'app://-/index.html',send(){},on(){},isLoading:()=>true}}],vault:req=>req.action==='current'?{current}:req.action==='list'?{accounts:structuredClone(accounts)}:{ok:true}});
 h.timers.find(timer=>timer.delay===3000).fn();
 await new Promise(resolve=>setImmediate(resolve));
 const request=records.find(record=>record.name.endsWith('request.json'));
 assert.ok(request);
 assert.equal(request.data.id,'b'.repeat(64));
 assert.equal(request.data.automatic,true);
 assert.ok(h.timers.some(timer=>timer.delay===150));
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

 test('full quota refresh exposes newly fetched snapshot and retries empty candidate refresh',async()=>{
 const current={id:'a'.repeat(64),email:'test@example.test',accountId:'account-a'};
 const h=harness(0,{readFile:async()=>'{"enabled":false}',mkdir:async()=>{},writeFile:async()=>{}},
 {getConnection:()=>({sendAppServerRequest:async method=>method==='account/read'?{account:{type:'chatgpt',email:current.email}}:{rateLimits:{primary:{usedPercent:77,windowDurationMins:300}}}}),
 vault:req=>req.action==='current'?{current}:req.action==='list'?{accounts:[{...current,active:true}]}:req.action==='refresh_usage'?{updated:0}:{ok:true}});
 const tick=h.timers.find(t=>t.delay===15*60*1000).fn;
 tick();await new Promise(resolve=>setImmediate(resolve));
 tick();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.calls.filter(x=>x==='refresh_usage').length,2);
 const data=await h.handlers.get('ca2:list')(h.event);
 assert.equal(data.accounts[0].usage.windows[0].remainingPercent,23);
 });
 test('manual account validation has a timeout and releases operation lock',async()=>{
 const h=harness(0,null,{getConnection:()=>({sendAppServerRequest:method=>method==='thread/loaded/list'?Promise.resolve({data:[]}):new Promise(()=>{})})});
 const result=h.handlers.get('ca2:add')(h.event);
 await new Promise(resolve=>setImmediate(resolve));
 const assertion=assert.rejects(result,/quota-timeout/);
 h.timers.find(t=>t.delay===8000).fn();await assertion;
 await h.handlers.get('ca2:list')(h.event);
 });

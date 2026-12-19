const test=require('node:test'),assert=require('node:assert/strict');
const {hasRunningTasks}=require('../task-state.cjs');
const connection=thread=>({sendAppServerRequest:async method=>method==='thread/loaded/list'?{data:['a']}:{thread}});
test('completed loaded chat does not block automatic switching',async()=>assert.equal(await hasRunningTasks(connection({turns:[{status:'completed'}],status:{type:'idle'}})),false));
test('running turns and active threads block switching',async()=>{
 assert.equal(await hasRunningTasks(connection({turns:[{status:'inProgress'}]})),true);
 assert.equal(await hasRunningTasks(connection({turns:[],status:{type:'active'}})),true);
});
test('unknown state blocks switching rather than interrupting work',async()=>assert.equal(await hasRunningTasks(connection(null)),true));
test('task checks never request turn histories',async()=>{
 const calls=[];
 await hasRunningTasks({sendAppServerRequest:async(method,params)=>{calls.push({method,params});return method==='thread/loaded/list'?{data:['a']}:{thread:{status:{type:'idle'}}};}});
 assert.equal(calls[1].params.includeTurns,false);
});

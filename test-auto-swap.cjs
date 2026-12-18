const test=require('node:test'),assert=require('node:assert/strict');
const {choose,settings}=require('./auto-swap.cjs');
const now=Date.now();
const row=(id,five,week,active=false)=>({id,active,usage:{fetchedAt:now,windows:[{durationMins:300,remainingPercent:five},{durationMins:10080,remainingPercent:week}]}});
const rows=[row('current',0,80,true),row('a',70,20),row('b',40,90)];
test('disabled by default and triggers only at threshold',()=>{
 assert.equal(choose(rows,{},now),null);
 assert.equal(choose(rows,{enabled:true},now),'b');
 assert.equal(choose([row('current',11,80,true),...rows.slice(1)],{enabled:true,threshold:10},now),null);
});
test('supports both directions and both ranking windows',()=>{
 assert.equal(choose(rows,{enabled:true,order:'lowest'},now),'a');
 assert.equal(choose(rows,{enabled:true,rankWindow:300},now),'a');
 assert.equal(choose(rows,{enabled:true,rankWindow:300,order:'lowest'},now),'b');
 assert.equal(choose(rows,{enabled:true,triggerWindow:10080,threshold:80},now),'b');
});
test('rejects stale, exhausted, estimated and below-threshold candidates',()=>{
 assert.equal(choose(rows,{enabled:true},now+21*60*1000),null);
 const bad=row('bad',100,0);assert.equal(choose([rows[0],bad],{enabled:true},now),null);
 bad.usage.windows[1].remainingPercent=100;bad.usage.windows[0].estimated=true;
 assert.equal(choose([rows[0],bad],{enabled:true},now),null);
 assert.equal(settings({threshold:200}).threshold,99);
});

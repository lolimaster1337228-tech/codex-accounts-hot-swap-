'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sortAccounts}=require('../account-order.cjs');

test('active account stays first regardless of remaining limits', () => {
  const rows=[
    {id:'high',usage:{fetchedAt:1,windows:[{remainingPercent:90}]}},
    {id:'active',active:true,usage:{fetchedAt:1,windows:[{remainingPercent:0}]}},
    {id:'low',usage:{fetchedAt:1,windows:[{remainingPercent:10}]}}
  ];
  assert.deepEqual(sortAccounts(rows).map(row=>row.id),['active','high','low']);
});
const now=1800000000000;
function account(id, five, weekly, allowed=true){return {id,usage:{fetchedAt:now-60000,ordinaryUsageAllowed:allowed,windows:[{remainingPercent:five},{remainingPercent:weekly}]}};}

test('larger usable limits first, unknown next, exhausted last',()=>{
  const rows=[account('low',3,33),account('high',90,80),{id:'unknown'},account('empty',0,80),account('blocked',100,100,false)];
  assert.deepEqual(sortAccounts(rows,now).map(row=>row.id),['high','low','unknown','blocked','empty']);
});

test('nearest constraint determines rank and ties keep their original order',()=>{
  const rows=[account('a',80,20),account('b',20,90),account('c',60,60)];
  assert.deepEqual(sortAccounts(rows,now).map(row=>row.id),['c','a','b']);
});

test('a passed reset lifts a previously exhausted account without changing saved data',()=>{
  const waiting={id:'waiting',usage:{fetchedAt:now-10000,windows:[{remainingPercent:0,resetsAt:(now+1000)/1000},{remainingPercent:80}]}};
  const low=account('low',5,50);
  assert.deepEqual(sortAccounts([waiting,low],now).map(row=>row.id),['low','waiting']);
  assert.deepEqual(sortAccounts([waiting,low],now+1000).map(row=>row.id),['waiting','low']);
  assert.equal(waiting.usage.windows[0].remainingPercent,0);
});

test('stale server block becomes unverified after reset, not exhausted',()=>{
  const blocked={id:'blocked',usage:{fetchedAt:now-10000,ordinaryUsageAllowed:false,windows:[{remainingPercent:0,resetsAt:(now+1000)/1000},{remainingPercent:80}]}};
  const usable=account('usable',5,50);
  const unknown={id:'unknown'};
  assert.deepEqual(sortAccounts([blocked,unknown,usable],now).map(row=>row.id),['usable','unknown','blocked']);
  assert.deepEqual(sortAccounts([blocked,unknown,usable],now+1000).map(row=>row.id),['usable','blocked','unknown']);
});

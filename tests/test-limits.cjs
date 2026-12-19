'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {snapshot,project}=require('../limits.cjs');
const reset=1800000000;
const response={accountId:'account-a',rateLimits:{primary:{usedPercent:97,resetsAt:reset,windowDurationMins:300},secondary:{usedPercent:67,resetsAt:reset+86400,windowDurationMins:10080}}};

test('preserves 3% and 33% before reset; resets only the elapsed window at the exact boundary',()=>{
  const saved=snapshot(response,'account-a',(reset-100)*1000);
  assert.deepEqual(project(saved,(reset-1)*1000).windows.map(w=>w.remainingPercent),[3,33]);
  const after=project(saved,reset*1000);
  assert.deepEqual(after.windows.map(w=>w.remainingPercent),[100,33]);
  assert.equal(after.windows[0].estimated,true);
  assert.equal(after.windows[1].estimated,false);
  assert.equal(saved.primary.usedPercent,97,'projection must not overwrite the server snapshot');
});

test('weekly window resets independently',()=>{
  const saved=snapshot(response,'account-a',(reset-100)*1000);
  assert.deepEqual(project(saved,(reset+86400)*1000).windows.map(w=>w.remainingPercent),[100,100]);
});

test('fresh server response overrides a previous full estimate',()=>{
  const fresh=snapshot({...response,rateLimits:{primary:{usedPercent:22,resetsAt:reset+18000,windowDurationMins:300}}},'account-a',(reset+1)*1000);
  assert.equal(project(fresh,(reset+2)*1000).windows[0].remainingPercent,78);
  assert.equal(project(fresh,(reset+2)*1000).windows[0].estimated,false);
});

test('missing resets and already-past resets in a fresh observation do not invent recovery',()=>{
  const saved=snapshot({...response,rateLimits:{primary:{usedPercent:97,resetsAt:null},secondary:{usedPercent:67,resetsAt:reset}}},'account-a',(reset+1)*1000);
  assert.deepEqual(project(saved,(reset+10)*1000).windows.map(w=>w.remainingPercent),[3,33]);
});

test('rejects another account and does not infer permission from 100%',()=>{
  assert.equal(snapshot(response,'account-b'),null);
  const saved=snapshot({...response,ordinaryUsageAllowed:false},'account-a',(reset-100)*1000);
  const view=project(saved,reset*1000);
  assert.equal(view.windows[0].remainingPercent,100);
  assert.equal(view.ordinaryUsageAllowed,false);
});

test('prefers codex bucket and clamps malformed percentages',()=>{
  const saved=snapshot({...response,rateLimitsByLimitId:{codex:{primary:{usedPercent:200},secondary:{usedPercent:-10}}}},'account-a');
  assert.deepEqual(project(saved).windows.map(w=>w.remainingPercent),[0,100]);
});

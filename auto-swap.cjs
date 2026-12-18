'use strict';
const defaults={enabled:false,triggerWindow:300,threshold:0,rankWindow:10080,order:'highest'};
function settings(value={}) {
  const priorities=(Array.isArray(value.priorities)?value.priorities:[{window:value.rankWindow===300?300:10080,order:value.order}]).slice(0,2).map(p=>({window:p.window===300?300:10080,order:p.order==='lowest'?'lowest':'highest'}));
  return {enabled:value.enabled===true,triggerWindow:value.triggerWindow===10080?10080:300,
    threshold:Number.isFinite(value.threshold)?Math.max(0,Math.min(99,value.threshold)):0,
    rankWindow:value.rankWindow===300?300:10080,order:value.order==='lowest'?'lowest':'highest',priorities};
}
function choose(accounts,rule,now=Date.now()) {
  rule=settings(rule); if(!rule.enabled)return null;
  const fresh=a=>a.usage && now-a.usage.fetchedAt<20*60*1000;
  const remaining=(a,duration)=>a.usage.windows.find(w=>w.durationMins===duration&&!w.estimated)?.remainingPercent;
  const active=accounts.find(a=>a.active);
  if(!active||!fresh(active)||!(remaining(active,rule.triggerWindow)<=rule.threshold))return null;
  const candidates=accounts.filter(a=>!a.active&&fresh(a)&&a.usage.ordinaryUsageAllowed!==false&&
    remaining(a,rule.triggerWindow)>rule.threshold&&a.usage.windows.every(w=>!w.estimated&&w.remainingPercent>0)&&
    Number.isFinite(remaining(a,rule.rankWindow)));
  const valid=candidates.filter(a=>rule.priorities.every(p=>Number.isFinite(remaining(a,p.window))));
  valid.sort((a,b)=>{for(const p of rule.priorities){const difference=(remaining(a,p.window)-remaining(b,p.window))*(p.order==='lowest'?1:-1);if(difference)return difference;}return 0;});
  return valid[0]?.id??null;
}
module.exports={defaults,settings,choose};

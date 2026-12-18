'use strict';

function available(window, fetchedAt, now) {
  if (!window || !Number.isFinite(window.remainingPercent)) return null;
  const reset = window.resetsAt == null ? null : window.resetsAt * 1000;
  if (reset != null && fetchedAt < reset && now >= reset) return 100;
  return Math.max(0, Math.min(100, window.remainingPercent));
}

function rank(account, now) {
  const usage = account.usage;
  if (!usage?.windows?.length) return {group:1, score:-1};
  const values = usage.windows.map(window => available(window, usage.fetchedAt, now)).filter(value => value != null);
  if (!values.length) return {group:1, score:-1};
  const score = Math.min(...values); // The tightest window determines practical capacity.
  const resetElapsed = usage.windows.some(window => window.resetsAt != null && usage.fetchedAt < window.resetsAt * 1000 && now >= window.resetsAt * 1000);
  return {group:score <= 0 || (usage.ordinaryUsageAllowed === false && !resetElapsed) ? 2 : usage.ordinaryUsageAllowed === false ? 1 : 0, score};
}

function sortAccounts(accounts, now = Date.now()) {
  return accounts.map((account, index) => ({account,index,rank:rank(account,now)}))
    .sort((a,b) => Number(Boolean(b.account.active))-Number(Boolean(a.account.active)) || a.rank.group-b.rank.group || b.rank.score-a.rank.score || a.index-b.index)
    .map(item => item.account);
}

module.exports = {sortAccounts};

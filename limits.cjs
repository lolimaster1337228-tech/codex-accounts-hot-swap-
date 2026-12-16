'use strict';

function sanitizeWindow(window) {
  if (!window || !Number.isFinite(window.usedPercent)) return null;
  return {
    usedPercent: Math.max(0, Math.min(100, window.usedPercent)),
    resetsAt: Number.isSafeInteger(window.resetsAt) && window.resetsAt > 0 ? window.resetsAt : null,
    windowDurationMins: Number.isSafeInteger(window.windowDurationMins) && window.windowDurationMins > 0 ? window.windowDurationMins : null,
  };
}

function snapshot(response, accountId, now = Date.now()) {
  if (!response || !Number.isFinite(now)) return null;
  if (response.accountId != null && response.accountId !== accountId) return null;
  const bucket = response.rateLimitsByLimitId?.codex ?? response.rateLimits;
  if (!bucket) return null;
  const primary = sanitizeWindow(bucket.primary), secondary = sanitizeWindow(bucket.secondary);
  if (!primary && !secondary) return null;
  return {fetchedAt: now, primary, secondary,
    ordinaryUsageAllowed: typeof response.ordinaryUsageAllowed === 'boolean' ? response.ordinaryUsageAllowed : null};
}

function project(saved, now = Date.now()) {
  if (!saved || !Number.isFinite(saved.fetchedAt)) return null;
  const windows = [];
  for (const kind of ['primary','secondary']) {
    const window = sanitizeWindow(saved[kind]);
    if (!window) continue;
    // Only a reset crossed AFTER this observation can justify the local estimate.
    // The estimate never grants usage permission or consumes reset credits.
    const resetMs = window.resetsAt == null ? null : window.resetsAt * 1000;
    const estimated = resetMs != null && saved.fetchedAt < resetMs && now >= resetMs;
    windows.push({kind, remainingPercent: estimated ? 100 : 100 - window.usedPercent,
      resetsAt: window.resetsAt, durationMins: window.windowDurationMins, estimated});
  }
  return {fetchedAt:saved.fetchedAt,windows,ordinaryUsageAllowed:saved.ordinaryUsageAllowed ?? null};
}

module.exports = {snapshot, project};

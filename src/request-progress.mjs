const MIN_HISTORY_SAMPLES = 8;
const MAX_HISTORY_SAMPLES = 20;
const MAX_HISTORY_DURATION_RATIO = 3;

function isDuration(value) {
  return Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

function displayPercent(value) {
  return Math.min(99, Math.round(value));
}

function remainingRange(range, activeElapsedMs, source) {
  if (!range || !isDuration(activeElapsedMs)) return null;
  const {minMs, maxMs, observedActiveMs} = range;
  if (!isDuration(minMs) || !isDuration(maxMs) || minMs > maxMs ||
      !isDuration(observedActiveMs) || observedActiveMs > activeElapsedMs) return null;
  const elapsed = activeElapsedMs - observedActiveMs;
  if (elapsed >= maxMs) return null;
  return {minMs: Math.max(0, minMs - elapsed), maxMs: maxMs - elapsed, source};
}

function historicalEstimate(history, activeElapsedMs) {
  if (!Array.isArray(history) || !isDuration(activeElapsedMs)) return null;
  const durations = history.slice(-MAX_HISTORY_SAMPLES)
    .filter(duration => isDuration(duration) && duration > 0)
    .sort((a, b) => a - b);
  if (durations.length < MIN_HISTORY_SAMPLES) return null;
  const minMs = durations[0];
  const maxMs = durations[durations.length - 1];
  if (maxMs / minMs > MAX_HISTORY_DURATION_RATIO) return null;
  const eta = remainingRange({minMs, maxMs, observedActiveMs: 0}, activeElapsedMs, 'history');
  if (!eta) return null;
  const middle = Math.floor(durations.length / 2);
  const typicalMs = durations.length % 2
    ? durations[middle]
    : (durations[middle - 1] + durations[middle]) / 2;
  return {percent: displayPercent((activeElapsedMs / typicalMs) * 100), eta};
}

/**
 * Estimates one already-identified request. The caller supplies reviewed whole-request
 * host metrics, comparable or explicitly weighted whole-request units, and/or recent
 * successful whole-turn active durations from the same comparable request class.
 * History is ordered oldest to newest. The caller drops evidence when scope changes.
 * Range anchors and activeElapsedMs use the same clock, which excludes waits.
 * A history-derived percent estimates the fraction of typical active duration elapsed.
 */
export function estimateRequestProgress({status, activeElapsedMs, host, units, history} = {}) {
  const result = {status, percent: null, percentSource: null, eta: null};
  if (status === 'succeeded') return {...result, percent: 100};
  if (status !== 'running' && status !== 'waiting-approval' && status !== 'waiting-user') return result;

  const historical = historicalEstimate(history, activeElapsedMs);
  if (Number.isFinite(host?.percent) && host.percent >= 0 && host.percent <= 100) {
    result.percent = displayPercent(host.percent);
    result.percentSource = 'host';
  } else if (Number.isFinite(units?.totalWeight) && units.totalWeight > 0 &&
             Number.isFinite(units.completedWeight) && units.completedWeight >= 0 &&
             units.completedWeight <= units.totalWeight) {
    result.percent = displayPercent((units.completedWeight / units.totalWeight) * 100);
    result.percentSource = 'units';
  } else if (historical) {
    result.percent = historical.percent;
    result.percentSource = 'history';
  }

  if (status === 'running') {
    result.eta = remainingRange(host?.eta, activeElapsedMs, 'host') ??
      remainingRange(units?.remainingDurationMs, activeElapsedMs, 'units') ??
      historical?.eta ?? null;
  }
  return result;
}

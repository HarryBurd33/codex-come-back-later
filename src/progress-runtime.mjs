import {readHostSnapshot} from './host-progress.mjs';
import {estimateRequestProgress} from './request-progress.mjs';
import {progressView} from './progress-view.mjs';

const completeForMs = 1_600;
const activeStatuses = new Set(['running', 'waiting-user', 'waiting-approval']);

// Renderer-local duration samples. Closing the window discards them. Keying by
// work observed so far lets estimates change when the kind of work changes.
export function createTimingHistory() {
  const samples = new Map();
  return {
    get: key => (samples.get(key) ?? []).map(sample => sample.duration),
    add(key, duration, turnId) {
      const recent = samples.get(key) ?? [];
      if (turnId && recent.some(sample => sample.turnId === turnId)) return;
      samples.delete(key);
      samples.set(key, [...recent.slice(-19), {duration, turnId}]);
      if (samples.size > 256) samples.delete(samples.keys().next().value);
    }
  };
}

export function createObservation(timings) {
  let previous = null;
  let activeMs = 0;
  let continuous = false;
  let seenActive = false;
  let terminalAt = null;
  let trackedPhase = null;
  let lastPhase = null;
  let latestGapOrWait = -Infinity;
  const visited = new Set();

  return function observe(snapshot, wall, mono, visible = true) {
    const {status, startedAtMs, phaseStartedAtMs, workSignature} = snapshot;
    const active = activeStatuses.has(status);
    if (!previous) {
      const sinceStart = Number.isFinite(startedAtMs) ? wall - startedAtMs : Infinity;
      continuous = visible && status === 'running' && sinceStart >= 0 && sinceStart <= 2_500;
      if (continuous) activeMs = sinceStart;
    } else {
      const delta = mono - previous.mono;
      const wallDelta = wall - previous.wall;
      if (!visible || !previous.visible || delta < 0 || delta > 10_000 || Math.abs(delta - wallDelta) > 2_000) {
        continuous = false;
        trackedPhase = null;
        latestGapOrWait = wall;
      } else if (previous.status === 'running') {
        activeMs += delta;
      }
    }
    if (snapshot.cohortInvalidated) {
      continuous = false;
      trackedPhase = null;
      visited.clear();
    }
    if (active) seenActive = true;
    if (status.startsWith('waiting-') || previous?.status.startsWith('waiting-')) {
      trackedPhase = null;
      latestGapOrWait = wall;
    }
    if (phaseStartedAtMs !== lastPhase) {
      const age = wall - phaseStartedAtMs;
      trackedPhase = !snapshot.cohortInvalidated && Number.isFinite(phaseStartedAtMs) && visible && status === 'running' &&
        phaseStartedAtMs >= latestGapOrWait && age >= 0 && age <= 2_500 ? phaseStartedAtMs : null;
    }
    lastPhase = phaseStartedAtMs ?? null;
    previous = {wall, mono, status, visible};

    const cohort = typeof workSignature === 'string' && workSignature.length > 0
      ? JSON.stringify([snapshot.accountId, snapshot.hostId, snapshot.threadId, workSignature]) : null;
    if (active && continuous && cohort) visited.add(cohort);
    // Bound memory even if a malformed host repeatedly changes signatures.
    if (visited.size > 64) { continuous = false; visited.clear(); }
    if (status === 'succeeded') {
      if (!seenActive) return null;
      if (terminalAt == null) {
        terminalAt = mono;
        if (continuous && activeMs > 0) for (const key of visited) timings.add(key, activeMs, snapshot.turnId);
      }
      return mono - terminalAt < completeForMs ? estimateRequestProgress({status}) : null;
    }
    if (!active) return null;
    const result = estimateRequestProgress({
      status, activeElapsedMs: snapshot.activeElapsedMs ?? (continuous ? activeMs : undefined),
      host: snapshot.host, units: snapshot.units,
      history: continuous && cohort ? timings.get(cohort) : undefined
    });
    // The final-answer stage predicts remaining time. Its own elapsed fraction
    // cannot describe the fraction of the entire request that has finished.
    if (status === 'running' && visible && trackedPhase != null && trackedPhase === phaseStartedAtMs &&
        (!result.eta || result.eta.source === 'history')) {
      const phase = estimateRequestProgress({
        status, activeElapsedMs: wall - phaseStartedAtMs, history: snapshot.history
      });
      if (phase.eta) {
        result.eta = phase.eta;
        if (continuous && (!result.percentSource || result.percentSource === 'history')) {
          const remaining = (phase.eta.minMs + phase.eta.maxMs) / 2;
          result.percent = Math.min(99, Math.round(100 * activeMs / (activeMs + remaining)));
          result.percentSource = 'history';
        }
      }
    }
    return result;
  };
}

const timings = createTimingHistory();

function ProgressIndicator({React, snapshot}) {
  const [observe] = React.useState(() => createObservation(timings));
  const [frame, setFrame] = React.useState(null);
  React.useLayoutEffect(() => {
    const tick = () => setFrame(observe(snapshot, Date.now(), performance.now(), !document.hidden));
    tick();
    let timer;
    if (activeStatuses.has(snapshot.status)) {
      timer = setInterval(tick, 1_000);
      document.addEventListener('visibilitychange', tick);
    } else if (snapshot.status === 'succeeded') {
      timer = setTimeout(tick, completeForMs + 1);
    }
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [observe, snapshot]);
  return frame && progressView(React, frame);
}

export function render(React, snapshot) {
  if (!snapshot) return null;
  const key = JSON.stringify([snapshot.accountId, snapshot.hostId, snapshot.threadId, snapshot.turnId]);
  return React.createElement(ProgressIndicator, {key, React, snapshot});
}

if (typeof window !== 'undefined') {
  globalThis.__codexRequestProgress = Object.freeze({
    readHostSnapshot(get, selectors, scope) {
      // Transcripts from older servers can have incomplete item metadata. Keep
      // the native editor available while the indicator waits for a valid read.
      try { return readHostSnapshot(get, selectors, scope); }
      catch { return null; }
    },
    render
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {estimateRequestProgress} from '../src/request-progress.mjs';
import {createObservation, createTimingHistory, render} from '../src/progress-runtime.mjs';
import {progressLabel, progressView} from '../src/progress-view.mjs';

const React = {
  createElement(type, props, ...children) {
    return {type, props, children};
  },
};
const identity = {accountId: 'account', hostId: 'host', threadId: 'chat', turnId: 'turn'};
const epoch = Date.UTC(2026, 10, 30);
const second = 1_000;

function clock() {
  let now = 0;
  return {
    wall: () => epoch + now,
    mono: () => now,
    advance(ms) { now += ms; },
  };
}

function begin(timings, time, options = {}) {
  const {observe = createObservation(timings), ...snapshot} = options;
  let current = {status: 'running', startedAtMs: time.wall(), ...identity, ...snapshot};
  const read = (update = {}, visible = true) => {
    current = {...current, ...update};
    return observe(current, time.wall(), time.mono(), visible);
  };
  read();
  return {
    read,
    advance(ms, update, visible = true) {
      let remaining = ms;
      while (remaining > second) {
        time.advance(second);
        read({}, visible);
        remaining -= second;
      }
      time.advance(remaining);
      return read(update, visible);
    },
  };
}

function view(result) {
  const tree = result && progressView(React, result);
  if (!tree) return null;
  const [label, track] = tree.children;
  const [fill] = track.children;
  assert.equal(track.props.role, 'progressbar');
  assert.equal(track.props['aria-label'], 'Request progress');
  assert.equal(track.props['aria-valuetext'], label.children[0]);
  return {label: label.children[0], track: track.props, fill: fill.props, help: tree.props.title};
}

test('two completed comparable units fill and announce exactly half the bar', () => {
  const element = view(estimateRequestProgress({
    status: 'running',
    units: {completedWeight: 2, totalWeight: 4},
  }));
  assert.equal(element.label, 'Estimated 50% · Estimating time…');
  assert.equal(element.track['aria-valuenow'], 50);
  assert.equal(element.track['aria-valuemin'], 0);
  assert.equal(element.track['aria-valuemax'], 100);
  assert.equal(element.fill.style.width, '50%');
  assert.equal(element.fill['data-indeterminate'], undefined);
});

test('unknown and ETA-only progress use indeterminate fill and omit the numeric value', () => {
  const estimate = host => estimateRequestProgress({status: 'running', activeElapsedMs: 0, host});
  const frames = [
    [view(estimate(undefined)), 'Estimating…'],
    [view(estimate({eta: {minMs: 60 * second, maxMs: 120 * second, observedActiveMs: 0}})),
      'About 1–2 min left'],
  ];
  for (const [element, label] of frames) {
    assert.equal(element.label, label);
    assert.equal(element.track['aria-valuenow'], undefined);
    assert.equal(element.fill.style, undefined);
    assert.equal(element.fill['data-indeterminate'], true);
  }
});

test('wait labels override ETA and pause animation with or without a known percentage', () => {
  const statusLabels = [['waiting-approval', 'Waiting for approval'], ['waiting-user', 'Waiting for you']];
  for (const [status, label] of statusLabels) {
    for (const units of [undefined, {completedWeight: 2, totalWeight: 4}]) {
      const result = estimateRequestProgress({
        status, units, activeElapsedMs: 0,
        host: {eta: {minMs: 60 * second, maxMs: 120 * second, observedActiveMs: 0}},
      });
      const element = view(result);
      assert.equal(result.eta, null);
      assert.equal(element.label, label);
      assert.equal(element.fill['data-paused'], true);
      assert.equal(element.fill['data-indeterminate'], units ? undefined : true);
      assert.equal(element.track['aria-valuenow'], units ? 50 : undefined);
    }
  }
});

test('composer styles stop the indeterminate animation for reduced motion and ignore pointer events', () => {
  const css = readFileSync(new URL('../src/progress.css', import.meta.url), 'utf8');
  assert.match(css, /\.cm-request-progress\s*\{[^}]*width:\s*100%[^}]*pointer-events:\s*none/);
  assert.match(css, /@media\s*\(prefers-reduced-motion: reduce\)\s*\{\s*\.cm-request-progress-fill\[data-indeterminate\]\s*\{\s*animation:\s*none/);
});

test('observation forwards independently reviewed work units and host ETA to the composer view', () => {
  const time = clock();
  const current = begin(createTimingHistory(), time, {
    units: {totalWeight: 4, completedWeight: 2},
    host: {eta: {minMs: 60 * second, maxMs: 120 * second, observedActiveMs: 0}},
  });
  const first = view(current.read());
  assert.equal(first.label, 'Estimated 50% · about 1–2 min left');
  assert.equal(first.fill.style.width, '50%');
  const revised = view(current.read({units: {totalWeight: 8, completedWeight: 2}, host: null}));
  assert.equal(revised.label, 'Estimated 25% · Estimating time…');
  assert.equal(revised.fill.style.width, '25%');
});

test('active success flashes briefly, clear and cancellation never flash, and a new turn has fresh state', () => {
  const timings = createTimingHistory();
  const time = clock();
  const active = begin(timings, time);
  const before = view(active.read());
  assert.equal(before.label, 'Estimating…');
  const complete = view(active.advance(second, {status: 'succeeded'}));
  assert.equal(complete.label, '100% · Complete');
  assert.equal(complete.fill.style.width, '100%');
  assert.equal(complete.track['aria-valuenow'], 100);
  assert.equal(view(active.advance(1_601)), null);
  for (const status of ['failed', 'cancelled']) {
    assert.equal(view(begin(timings, time).advance(second, {status})), null);
  }
  const mountedOnCompleted = createObservation(timings);
  assert.equal(mountedOnCompleted({status: 'succeeded'}, time.wall(), time.mono()), null);

  const current = {...identity, turnId: 'queued-turn', status: 'running'};
  const next = begin(timings, time, current);
  assert.equal(view(next.read()).label, 'Estimating…');
  const mounted = render(React, current);
  const otherScope = [
    {...current, accountId: 'other-account'}, {...current, hostId: 'other-host'},
    {...current, threadId: 'other-chat'}, {...current, turnId: 'previous-turn'},
  ];
  for (const snapshot of otherScope) assert.notEqual(mounted.props.key, render(React, snapshot).props.key);
  assert.equal(render(React, null), null);
});

test('successful work cohorts give scoped estimates, while newly observed work changes the estimate', () => {
  const timings = createTimingHistory();
  for (let index = 0; index < 8; index++) {
    const sample = begin(timings, clock(), {turnId: 'sample-' + index, workSignature: 'one-command'});
    sample.advance(4 * second, {workSignature: 'one-command-then-search'});
    sample.advance(6 * second, {status: 'succeeded', workSignature: null});
  }
  const current = begin(timings, clock(), {workSignature: 'one-command'});
  const result = current.advance(5 * second);
  assert.equal(result.percent, 50);
  assert.deepEqual(result.eta, {minMs: 5 * second, maxMs: 5 * second, source: 'history'});
  assert.equal(view(result).label, 'Estimated 50% · about 5 sec left');
  assert.match(view(result).help, /comparable completed requests/);
  assert.equal(current.read({workSignature: 'one-command-then-search'}).percent, 50);
  assert.equal(view(current.read({workSignature: 'more-work-than-before'})).label, 'Estimating…');

  for (const scope of [{threadId: 'other-chat'}, {accountId: 'other-account'}, {hostId: 'other-host'}]) {
    const other = begin(timings, clock(), {workSignature: 'one-command', ...scope});
    assert.equal(view(other.advance(5 * second)).label, 'Estimating…');
  }
});

test('completed cohorts exclude approval pauses and skip timing samples after observation gaps', () => {
  const timings = createTimingHistory();
  const workSignature = 'pause-tested';
  const key = JSON.stringify([identity.accountId, identity.hostId, identity.threadId, workSignature]);
  const time = clock();
  const sample = begin(timings, time, {workSignature});
  const pause = sample.advance(2 * second, {status: 'waiting-approval'});
  assert.equal(progressLabel(pause), 'Waiting for approval');
  assert.equal(pause.eta, null);
  sample.advance(30 * second, {status: 'running'});
  sample.advance(3 * second, {status: 'succeeded'});
  assert.deepEqual(timings.get(key), [5 * second]);

  const gapTime = clock();
  const gap = begin(timings, gapTime, {workSignature});
  gapTime.advance(11 * second);
  gap.read();
  gap.advance(3 * second, {status: 'succeeded'});
  const hiddenTime = clock();
  const hidden = begin(timings, hiddenTime, {workSignature});
  hidden.advance(second, {}, false);
  hidden.advance(second);
  hidden.advance(3 * second, {status: 'succeeded'});
  assert.deepEqual(timings.get(key), [5 * second]);
});

const finalAnswerHistory = [6, 7, 7, 8, 8, 9, 9, 10].map(value => value * second);

test('reconnecting near a phase start may show ETA alone and an older unobserved phase stays unknown', () => {
  const time = clock();
  const run = phaseAge => begin(createTimingHistory(), time, {
    startedAtMs: time.wall() - 30 * second,
    phaseStartedAtMs: time.wall() - phaseAge,
    history: finalAnswerHistory,
  }).read();
  const near = view(run(250));
  assert.equal(near.label, 'About 5–10 sec left');
  assert.equal(near.fill['data-indeterminate'], true);
  assert.equal(view(run(6 * second)).label, 'Estimating…');
});

test('final-answer timing produces an ETA and a whole-request estimate, then expires on a miss', () => {
  const time = clock();
  const current = begin(createTimingHistory(), time);
  current.advance(12 * second);
  const phaseStartedAtMs = time.wall();
  const predicted = current.read({phaseStartedAtMs, history: finalAnswerHistory});
  assert.equal(predicted.percent, 60);
  assert.equal(predicted.percentSource, 'history');
  assert.deepEqual(predicted.eta, {minMs: 6 * second, maxMs: 10 * second, source: 'history'});
  assert.equal(view(predicted).label, 'Estimated 60% · about 5–10 sec left');
  assert.equal(view(current.advance(10 * second)).label, 'Estimating…');
  assert.equal(view(current.advance(4 * second, {status: 'succeeded'})).label, '100% · Complete');
  const observedRemaining = time.wall() - phaseStartedAtMs;
  assert.equal(observedRemaining, 14 * second);
  assert.equal(observedRemaining - predicted.eta.maxMs, 4 * second);
});

test('final-answer ETA goes away when that stage crosses a wait or observation gap', () => {
  for (const interruption of ['waiting-approval', 'waiting-user', 'gap']) {
    const time = clock();
    const current = begin(createTimingHistory(), time);
    current.advance(12 * second);
    const phaseStartedAtMs = time.wall();
    assert.ok(current.read({phaseStartedAtMs, history: finalAnswerHistory}).eta);
    if (interruption === 'gap') {
      time.advance(11 * second);
      assert.equal(current.read().eta, null);
    } else {
      assert.equal(current.advance(second, {status: interruption, phaseStartedAtMs: null}).eta, null);
      assert.equal(current.advance(second, {status: 'running', phaseStartedAtMs}).eta, null);
    }
  }
});

test('a revised or retried turn cannot train a previously visited group', () => {
  const time = clock(), history = createTimingHistory();
  const run = begin(history, time, {workSignature: 'commands'});
  run.advance(second, {cohortInvalidated: true, workSignature: null});
  run.advance(second, {status: 'succeeded'});
  const key = JSON.stringify([identity.accountId, identity.hostId, identity.threadId, 'commands']);
  assert.deepEqual(history.get(key), []);
});

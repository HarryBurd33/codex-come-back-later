import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateRequestProgress} from '../src/request-progress.mjs';

const second = 1000;
const history = [80, 85, 90, 95, 105, 110, 115, 120].map(seconds => seconds * second);

test('two of four equal units support 50 percent independently of ETA', () => {
  assert.deepEqual(estimateRequestProgress({
    status: 'running',
    activeElapsedMs: 40 * second,
    units: {totalWeight: 4, completedWeight: 2},
  }), {status: 'running', percent: 50, percentSource: 'units', eta: null});
});

test('unequal step counts are insufficient and reviewed weights account for added work', () => {
  const progress = units => estimateRequestProgress({status: 'running', units}).percent;
  assert.equal(progress({total: 4, completed: 2}), null);
  assert.equal(progress({totalWeight: 10, completedWeight: 2}), 20);
  assert.equal(progress({totalWeight: 20, completedWeight: 2}), 10);
});

test('whole-request host ETA can be shown with an unknown percentage and expires', () => {
  let activeElapsedMs = 30 * second;
  const read = () => estimateRequestProgress({
    status: 'running',
    activeElapsedMs,
    host: {eta: {minMs: 60 * second, maxMs: 120 * second, observedActiveMs: 30 * second}},
  });
  assert.deepEqual(read(), {
    status: 'running',
    percent: null,
    percentSource: null,
    eta: {minMs: 60 * second, maxMs: 120 * second, source: 'host'},
  });
  activeElapsedMs += 90 * second;
  assert.deepEqual(read().eta, {minMs: 0, maxMs: 30 * second, source: 'host'});
  activeElapsedMs += 30 * second;
  assert.equal(read().eta, null);
});

test('sufficient comparable active durations support a labeled timed estimate', () => {
  const read = activeElapsedMs => estimateRequestProgress({status: 'running', activeElapsedMs, history});
  assert.deepEqual(read(60 * second), {
    status: 'running',
    percent: 60,
    percentSource: 'history',
    eta: {minMs: 20 * second, maxMs: 60 * second, source: 'history'},
  });
  assert.equal(read(115 * second).percent, 99);
  assert.equal(read(120 * second).percent, null);
  assert.equal(read(120 * second).eta, null);
});

test('elapsed time, too few samples, or a widely dispersed group leave estimates unknown', () => {
  const read = durations => estimateRequestProgress({
    status: 'running', activeElapsedMs: 50 * second, history: durations,
  });
  for (const durations of [undefined, history.slice(1), [...history, 300 * second]]) {
    assert.deepEqual(read(durations), {status: 'running', percent: null, percentSource: null, eta: null});
  }
});

test('waiting suspends ETA and active elapsed continues from its previous value', () => {
  let activeElapsedMs = 60 * second;
  const read = status => estimateRequestProgress({status, activeElapsedMs, history});
  const before = read('running');
  for (const status of ['waiting-approval', 'waiting-user']) {
    assert.deepEqual(read(status), {...before, status, eta: null});
  }
  assert.deepEqual(read('running'), before);
  activeElapsedMs += 10 * second;
  assert.equal(read('running').percent, 70);
  assert.equal(read('running').eta.maxMs, 50 * second);
});

test('host percentage and work unit ETA can be used together', () => {
  assert.deepEqual(estimateRequestProgress({
    status: 'running',
    activeElapsedMs: 30 * second,
    host: {percent: 45, eta: {minMs: 20, maxMs: Infinity, observedActiveMs: 0}},
    units: {
      totalWeight: 4,
      completedWeight: 2,
      remainingDurationMs: {minMs: 30 * second, maxMs: 60 * second, observedActiveMs: 20 * second},
    },
  }), {
    status: 'running',
    percent: 45,
    percentSource: 'host',
    eta: {minMs: 20 * second, maxMs: 50 * second, source: 'units'},
  });
});

test('invalid clock anchors and malformed fractions leave estimates unknown', () => {
  const progress = estimateRequestProgress({
    status: 'running',
    activeElapsedMs: 50 * second,
    host: {percent: '50', eta: {minMs: 10, maxMs: 30, observedActiveMs: 51 * second}},
    units: {totalWeight: 4, completedWeight: 5},
  });
  assert.deepEqual(progress, {status: 'running', percent: null, percentSource: null, eta: null});
});

test('completion alone reaches 100 percent and failures or cancellations clear estimates', () => {
  const read = status => estimateRequestProgress({status, host: {percent: 100}});
  assert.equal(read('running').percent, 99);
  assert.equal(read('succeeded').percent, 100);
  for (const status of ['failed', 'cancelled']) {
    assert.deepEqual(read(status), {status, percent: null, percentSource: null, eta: null});
  }
});

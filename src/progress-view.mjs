const waits = {'waiting-approval': 'Waiting for approval', 'waiting-user': 'Waiting for you'};

function timeRange({minMs, maxMs}) {
  const minutes = maxMs >= 90_000;
  const unit = minutes ? 'min' : 'sec';
  const step = minutes ? 60_000 : maxMs >= 10_000 ? 5_000 : 1_000;
  const multiplier = minutes ? 1 : step / 1_000;
  const lower = Math.floor(minMs / step) * multiplier;
  const upper = Math.max(multiplier, Math.ceil(maxMs / step) * multiplier);
  if (lower === 0) return `up to ${upper} ${unit} left`;
  return `about ${lower === upper ? upper : `${lower}–${upper}`} ${unit} left`;
}

export function progressLabel({status, percent, percentSource, eta}) {
  if (status === 'succeeded') return '100% · Complete';
  if (waits[status]) return waits[status];
  if (status !== 'running') return '';
  const value = percent == null ? '' : `${percentSource === 'host' ? '' : 'Estimated '}${percent}%`;
  if (value) return `${value} · ${eta ? timeRange(eta) : 'Estimating time…'}`;
  if (!eta) return 'Estimating…';
  const range = timeRange(eta);
  return range[0].toUpperCase() + range.slice(1);
}

export function progressView(React, result) {
  const label = progressLabel(result);
  if (!label) return null;
  const known = result.percent != null;
  const paused = Boolean(waits[result.status]);
  const help = result.percentSource === 'history' || result.eta?.source === 'history'
    ? 'Estimated from the active time of comparable completed requests.'
    : undefined;
  const h = React.createElement;
  return h('div', {className: 'cm-request-progress', title: help},
    h('span', {className: 'cm-request-progress-label'}, label),
    h('div', {
      className: 'cm-request-progress-track', role: 'progressbar',
      'aria-label': 'Request progress', 'aria-valuemin': 0, 'aria-valuemax': 100,
      'aria-valuenow': known ? result.percent : undefined, 'aria-valuetext': label
    }, h('span', {
      className: 'cm-request-progress-fill',
      'data-indeterminate': !known || undefined, 'data-paused': paused || undefined,
      style: known ? {width: `${result.percent}%`} : undefined
    })));
}

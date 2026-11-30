const hasId = value => typeof value === 'string' && value.length > 0;
const positive = value => Number.isFinite(value) && value > 0;
const approvalMethods = new Set([
  'item/commandExecution/requestApproval', 'item/fileChange/requestApproval',
  'item/permissions/requestApproval'
]);
const userMethods = new Set(['item/tool/requestUserInput', 'item/tool/requestOptionPicker']);
const userKinds = new Set(['userInput', 'optionPicker', 'setupCodexStep']);
const workClasses = new Set([
  'commandExecution', 'fileChange', 'mcpToolCall', 'dynamicToolCall', 'webSearch',
  'imageGeneration', 'imageView', 'collabAgentToolCall', 'subAgentActivity'
]);

function runningStatus(state, turnId, get, selectors, key, types) {
  let otherTurnRequest = false;
  for (const request of state.requests ?? []) {
    if (request.completed === true) continue;
    const requestTurn = request.params?.turnId;
    if (requestTurn !== turnId) {
      if (hasId(requestTurn)) otherTurnRequest = true;
      continue;
    }
    if (approvalMethods.has(request.method)) return 'waiting-approval';
    if (userMethods.has(request.method)) return 'waiting-user';
    if (request.method === 'mcpServer/elicitation/request') {
      return ['mcpToolCall','toolSuggestion'].includes(state.pendingRequest?.elicitationKind) ? 'waiting-approval' : 'waiting-user';
    }
    if (request.method === 'item/tool/call' && userKinds.has(state.pendingRequest?.kind)) return 'waiting-user';
  }
  if (state.pendingRequest?.kind === 'userInput') {
    for (const entry of types ?? []) {
      if (entry.type !== 'userInputResponse') continue;
      const reply = get(selectors.item, {...key, itemId:entry.itemId});
      if (reply?.completed === false && reply.requestId != null) return 'waiting-user';
    }
  }
  // Runtime flags are thread-wide and can lag a queued turn transition.
  if (state.latestTurnId === turnId && !otherTurnRequest) {
    const runtime = state.summary.threadRuntimeStatus;
    const flags = runtime?.type === 'active' ? runtime.activeFlags : null;
    if (flags?.includes('waitingOnUserInput')) return 'waiting-user';
    if (flags?.includes('waitingOnApproval')) return 'waiting-approval';
  }
  return 'running';
}

function finalAnswer(get, selectors, key, turn) {
  const last = get(selectors.itemTypes, key)?.at(-1);
  if (last?.type !== 'agentMessage') return null;
  const ids = get(selectors.itemIds, key);
  const itemId = ids?.at(-1);
  if (!hasId(itemId) || last.itemId !== itemId) return null;
  const item = get(selectors.item, {...key, itemId});
  if (item?.type !== 'agentMessage' || item.phase !== 'final_answer') return null;
  const timing = turn.itemTimingsById?.[itemId];
  const start = timing?.startedAtMs ?? turn.aeonAssistantMessageStartedAtMsById?.[itemId] ?? item.startedAtMs;
  const end = timing?.completedAtMs ?? turn.agentMessageCompletedAtMsById?.[itemId] ?? item.completedAtMs;
  return positive(start) ? {start, end} : null;
}

function configuration(turn) {
  // Hydration can copy today's model and reasoning effort onto old turns.
  const params = turn.params;
  if (turn.permissionParamsSource === 'inferred' || !hasId(params?.clientUserMessageId)) return null;
  const settings = params.collaborationMode?.settings;
  const model = settings?.model ?? params.model;
  const effort = settings?.reasoning_effort ?? params.effort;
  if (!hasId(model) || !hasId(effort)) return null;
  return JSON.stringify([model, effort, params.serviceTier ?? null]);
}

function cohortInvalidated(get, selectors, key, types) {
  return types?.some(({type, itemId}) => {
    if (type === 'steered' || type === 'modelRerouted' || type === 'error') return true;
    if (type !== 'steeringUserMessage') return false;
    const item = get(selectors.item, {...key, itemId});
    return item?.status === 'accepted' || item?.steerAcknowledged === true;
  }) === true;
}

function workSignature(get, selectors, key, turn, types) {
  const config = configuration(turn);
  if (config === null || turn.itemsPagination?.hasLoadedOldest === false || turn.activityDetailsDeferred) return null;
  if (!Array.isArray(types) || types.length !== get(selectors.itemIds, key)?.length) return null;
  const work = [];
  let planId = null;
  for (const {itemId, type} of types) {
    if (type === 'todo-list') planId = itemId;
    if (workClasses.has(type)) work.push(type);
    if (work.length > 12) return null;
  }
  if (work.length === 0) return null;
  let statuses = null;
  if (planId !== null) {
    const plan = get(selectors.item, {...key, itemId:planId})?.plan;
    if (!Array.isArray(plan) || plan.length > 16) return null;
    statuses = plan.map(step => step?.status);
    if (!statuses.every(status => ['pending', 'inProgress', 'completed'].includes(status))) return null;
  }
  return JSON.stringify([config, work, statuses]);
}

function phaseHistory(get, selectors, keys, index, scope, current) {
  const config = configuration(current);
  const samples = [];
  if (config === null) return samples;
  for (let i = index - 1; i >= Math.max(0, index - 24); i--) {
    const key = keys[i];
    if (key.hostId !== scope.hostId || key.threadId !== scope.threadId) continue;
    const turn = get(selectors.turn, key);
    if (turn?.status !== 'completed' || turn.error != null || !hasId(turn.turnId) ||
        !positive(turn.turnStartedAtMs) || !positive(turn.durationMs) || configuration(turn) !== config) continue;
    if (cohortInvalidated(get, selectors, key, get(selectors.itemTypes, key))) continue;
    const phase = finalAnswer(get, selectors, key, turn);
    if (!phase || !positive(phase.end) || phase.end <= phase.start || phase.start < turn.turnStartedAtMs) continue;
    const turnEnd = turn.turnStartedAtMs + turn.durationMs;
    // Some hosts round turn starts to seconds. Require independent confirmation
    // that the final item really ended near the reconstructed terminal boundary.
    const tail = turnEnd - phase.end;
    if (tail < -1000 || tail > 2000) continue;
    samples.push(Math.max(phase.end, turnEnd) - phase.start);
  }
  return samples.reverse();
}

// The composer supplies its reactive getter. Access only metadata from its
// existing scoped subscription. Never materialize a transcript or request pages.
export function readHostSnapshot(get, selectors, scope) {
  const {accountId, hostId, threadId} = scope;
  if (![accountId, hostId, threadId].every(hasId)) return null;
  const address = {hostId, threadId};
  if (get(selectors.transcriptStatus, address) !== 'ready') return null;
  const state = get(selectors.summary, address);
  if (state?.summary?.conversationId !== threadId || state.summary.hostId !== hostId) return null;
  const keys = get(selectors.turnKeys, address) ?? [];
  for (let index = keys.length - 1; index >= 0; index--) {
    const key = keys[index];
    if (key.threadId !== threadId || key.hostId !== hostId) return null;
    const turn = get(selectors.turn, key);
    if (!turn) return null;
    if (!hasId(turn.turnId) || turn.pendingUserMessageAdmission) continue;
    // A concrete list ID and transcript ID disagree briefly during hydration.
    if (hasId(state.latestTurnId) && state.latestTurnId !== turn.turnId) return null;
    const types = get(selectors.itemTypes, key);
    let status;
    switch (turn.status) {
      case 'inProgress': status = runningStatus(state, turn.turnId, get, selectors, key, types); break;
      case 'completed': status = turn.error == null ? 'succeeded' : 'failed'; break;
      case 'failed': status = 'failed'; break;
      case 'interrupted': status = 'cancelled'; break;
      default: return null;
    }
    const invalidated = cohortInvalidated(get, selectors, key, types);
    const phase = status === 'running' && !invalidated ? finalAnswer(get, selectors, key, turn) : null;
    const startedAtMs = positive(turn.turnStartedAtMs) ? turn.turnStartedAtMs : null;
    const phaseStartedAtMs = phase && startedAtMs !== null && phase.start >= startedAtMs ? phase.start : null;
    const history = phaseStartedAtMs === null ? [] : phaseHistory(get, selectors, keys, index, scope, turn);
    const signature = status === 'running' && !invalidated ? workSignature(get, selectors, key, turn, types) : null;
    return {accountId, hostId, threadId, turnId:turn.turnId, status, startedAtMs, phaseStartedAtMs, history,
      workSignature:signature, cohortInvalidated:invalidated};
  }
  return null;
}

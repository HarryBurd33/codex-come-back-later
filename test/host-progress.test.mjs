import test from 'node:test';
import assert from 'node:assert/strict';
import {readHostSnapshot} from '../src/host-progress.mjs';

const scope = {accountId:'account', hostId:'local', threadId:'chat'};
const selectors = Object.fromEntries(['summary','turnKeys','turn','itemIds','itemTypes','item','transcriptStatus'].map(k => [k,k]));
const params = {clientUserMessageId:'local-input',model:'model-a',effort:'medium',
  get input() { throw Error('unexpected input access'); }};

function turn(turnId, changes = {}) {
  return {turnId, status:'inProgress', turnStartedAtMs:10_000, params, testItems:[], ...changes};
}

function stage(id, phase = 'final_answer', start = 14_000, end = null) {
  return {id, type:'agentMessage', phase, startedAtMs:start, completedAtMs:end,
    get text() { throw Error('unexpected answer access'); }};
}

function fixture(turns, changes = {}) {
  const state = {summary:{conversationId:'chat', hostId:'local'}, requests:[], latestTurnId:turns.at(-1)?.turnId, ...changes};
  const keys = turns.map((t, i) => ({hostId:'local',threadId:'chat',entityKey:String(i)}));
  const get = (name, key) => {
    assert.equal(key.threadId, 'chat');
    assert.equal(key.hostId, 'local');
    const t = turns[Number(key.entityKey)];
    switch (name) {
      case 'transcriptStatus': return changes.readiness ?? 'ready';
      case 'summary': return state;
      case 'turnKeys': return keys;
      case 'turn': return t;
      case 'itemIds': return t.testItems.map(item => item.id);
      case 'itemTypes': return t.testItems.map(({type,id}) => ({itemId:id,type}));
      case 'item': return t.testItems.find(item => item.id === key.itemId);
      default: assert.fail(name);
    }
  };
  return readHostSnapshot(get, selectors, scope);
}

test('a queued placeholder does not replace the currently executing real turn', () => {
  const pending = turn(null,{pendingUserMessageAdmission:true});
  assert.equal(fixture([pending]),null);
  const first = turn('a');
  assert.equal(fixture([first,pending]).turnId,'a');
  assert.equal(fixture([first,pending]).status,'running');
  assert.equal(fixture([turn('a',{status:'completed'}),turn('b')]).turnId,'b');
  assert.equal(fixture([first],{latestTurnId:'b'}),null);
});

test('only ready records belonging to the scoped host and chat are projected', () => {
  for (const readiness of ['cached','error','unavailable','loading']) {
    assert.equal(fixture([turn('a')],{readiness}),null);
  }
  assert.equal(fixture([turn('a')],{summary:{hostId:'other',conversationId:'chat'}}),null);
  assert.equal(fixture([turn('a')],{summary:{hostId:'local',conversationId:'other'}}),null);
  const failRead = () => assert.fail('missing account');
  assert.equal(readHostSnapshot(failRead,selectors,{...scope,accountId:null}),null);
});

test('success, failure, interruption and unknown outcomes stay distinct', () => {
  assert.equal(fixture([turn('a',{status:'completed'})]).status,'succeeded');
  assert.equal(fixture([turn('a',{status:'completed',error:{}})]).status,'failed');
  assert.equal(fixture([turn('a',{status:'failed'})]).status,'failed');
  assert.equal(fixture([turn('a',{status:'interrupted'})]).status,'cancelled');
  assert.equal(fixture([turn('a',{status:'unknown'})]),null);
});

test('native request identity and current runtime flags control waiting', () => {
  const current = [turn('b')];
  const request = (method, turnId = 'b') => ({method,params:{turnId}});
  assert.equal(fixture(current,{requests:[request('item/permissions/requestApproval')]}).status,'waiting-approval');
  assert.equal(fixture(current,{requests:[request('item/tool/requestUserInput')]}).status,'waiting-user');
  assert.equal(fixture(current,{requests:[request('mcpServer/elicitation/request')],
    pendingRequest:{elicitationKind:'openaiForm'}}).status,'waiting-user');
  const reply = {id:'q',type:'userInputResponse',completed:false,requestId:'r'};
  assert.equal(fixture([turn('b',{testItems:[reply]})],{pendingRequest:{kind:'userInput'}}).status,'waiting-user');
  reply.completed = true;
  assert.equal(fixture([turn('b',{testItems:[reply]})],{pendingRequest:{kind:'userInput'}}).status,'running');
  const summary = {hostId:'local',conversationId:'chat',threadRuntimeStatus:{type:'active',activeFlags:['waitingOnApproval']}};
  assert.equal(fixture(current,{summary}).status,'waiting-approval');
  assert.equal(fixture(current,{summary,requests:[request('item/permissions/requestApproval','a')]}).status,'running');
  assert.equal(fixture([turn('b',{status:'completed'})],{summary}).status,'succeeded');
});

test('final-phase ETA uses agreeing same-configuration historical start and finish anchors only', () => {
  const old = turn('a',{status:'completed',durationMs:6000,testItems:[stage('x','final_answer',14_000,15_900)]});
  const invalid = [
    {...old,turnId:'inferred',permissionParamsSource:'inferred'},
    {...old,turnId:'changed-model',params:{model:'different',effort:'medium',clientUserMessageId:'b'}},
    {...old,turnId:'unrelated-tail',durationMs:30_000},
    {...old,turnId:'commentary',testItems:[stage('w','commentary',14_000,15_900)]},
    {...old,turnId:'missing-start',testItems:[stage('w','final_answer',null,15_900)]},
    {...old,turnId:'old-start',testItems:[stage('w','final_answer',1,15_900)]}
  ];
  const active = turn('current',{testItems:[stage('z','final_answer',15_500)]});
  const recent = {...old,turnId:'recent',durationMs:6400};
  const snapshot = fixture([old,...invalid,recent,active]);
  assert.equal(snapshot.phaseStartedAtMs,15_500);
  assert.deepEqual(snapshot.history,[2000,2400]);
  active.testItems.push({id:'cmd',type:'commandExecution'});
  assert.equal(fixture([old,active]).phaseStartedAtMs,null);
  assert.deepEqual(fixture([old,active]).history,[]);
});

test('27194 and 30866 native item timing maps provide phase anchors without reading text', () => {
  const item = stage('q','final_answer',null,null);
  const old = turn('a',{status:'completed',durationMs:6500,testItems:[item],
    aeonAssistantMessageStartedAtMsById:{q:13_000}, agentMessageCompletedAtMsById:{q:16_500}});
  const active = turn('b',{testItems:[item], itemTimingsById:{q:{startedAtMs:12_000,completedAtMs:null}}});
  const snapshot = fixture([old,active]);
  assert.deepEqual(snapshot.history,[3500]);
  assert.equal(snapshot.phaseStartedAtMs,12_000);
  assert.equal(JSON.stringify(snapshot).includes('local-input'),false);
});

test('work signature tracks scope, plan shape and observed work classes without plan text', () => {
  const current = turn('t',{testItems:[{id:'p',type:'todo-list',plan:[
    {status:'pending',get step() { throw Error('unexpected plan content access'); }}
  ]}]});
  assert.equal(fixture([current]).workSignature,null);
  current.testItems.push({id:'c',type:'commandExecution'});
  const initial = fixture([current]).workSignature;
  assert.equal(typeof initial,'string');
  current.testItems[0].plan.push({status:'pending'});
  const expanded = fixture([current]).workSignature;
  assert.notEqual(initial,expanded);
  current.testItems.push({id:'m',type:'mcpToolCall'});
  assert.notEqual(expanded,fixture([current]).workSignature);
  current.testItems.push({id:'steer',type:'steeringUserMessage',status:'pending'});
  assert.equal(fixture([current]).cohortInvalidated,false);
  current.testItems.at(-1).steerAcknowledged = true;
  assert.equal(fixture([current]).cohortInvalidated,true);
  assert.equal(fixture([current]).workSignature,null);
  assert.equal(fixture([turn('t',{testItems:[{id:'c',type:'commandExecution'}],permissionParamsSource:'inferred'})]).workSignature,null);
});

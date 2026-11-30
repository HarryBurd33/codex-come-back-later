import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {BOOKMARK_30866_TARGETS, patchBookmark30866} from '../scripts/bookmark_30866.mjs';
import {createRuntime} from '../src/runtime.mjs';
import {markerKey, transition} from '../src/state.mjs';

const targets = Object.keys(BOOKMARK_30866_TARGETS);
const rawFixture = [
  '../build/test-fixtures-30866/raw/',
  '../public-release/build/test-fixtures-30866/raw/',
].map(path => new URL(path, import.meta.url)).find(path => existsSync(path));

function installedSources() {
  const scripts = fileURLToPath(new URL('../scripts/', import.meta.url));
  const loaded = spawnSync('python3', ['-B', '-c', `
import base64, json, pathlib, plistlib, sys
sys.path.insert(0, sys.argv[1])
from asar_read import Asar
contents = pathlib.Path('/Applications/ChatGPT.app/Contents')
plist = contents / 'Info.plist'
if not plist.is_file() or plistlib.loads(plist.read_bytes()).get('CFBundleVersion') != '30866':
    print('{}')
else:
    asar = Asar(contents / 'Resources/app.asar')
    print(json.dumps({path: base64.b64encode(asar.read(path)).decode() for path in sys.argv[2:]}))
`, scripts, ...targets], {encoding: 'utf8', maxBuffer: 4 * 1024 * 1024});
  assert.equal(loaded.status, 0, loaded.stderr || loaded.error?.message);
  return Object.fromEntries(Object.entries(JSON.parse(loaded.stdout))
    .map(([path, encoded]) => [path, Buffer.from(encoded, 'base64')]));
}

const sources = rawFixture
  ? Object.fromEntries(targets.map(path => [path, readFileSync(new URL(path, rawFixture))]))
  : installedSources();
const skip = Object.keys(sources).length === 0 && 'Build 30866 fixtures and installed source are unavailable';
const noop = () => {};
const identity = {accountId: 'account-A', hostId: 'local', threadId: 'chat-A'};
const otherChat = {...identity, threadId: 'chat-B'};

const readRaw = path => sources[path];
async function readPatched(path, source) {
  const patched = await patchBookmark30866(path, readRaw(path), source);
  return (await import('data:text/javascript;base64,' + Buffer.from(patched).toString('base64'))).__webpack_modules__;
}

function memoryMarker() {
  const records = new Map();
  let generation = 0;
  const store = {
    read: async key => records.get(key),
    snapshot: key => records.get(key),
    change: async (key, command) => records.set(key, transition(records.get(key), command)),
  };
  const runtime = createRuntime({store, randomUUID: () => String(++generation)});
  return {
    runtime,
    read: target => records.get(markerKey(target)),
    items: target => runtime.wrapMenu(() => [{id: 'native'}], target)(),
  };
}

test('30866 bookmark pins bind the actual row, icon and menu delegation', {skip}, async () => {
  const path = targets[0];
  await assert.rejects(patchBookmark30866(path, Buffer.concat([readRaw(path), Buffer.from(' ')])), /Unreviewed/);
  const {oprL, CGsD} = await readPatched(path);
  const source = oprL.toString();
  assert.match(source, /hostId:tQ,threadId:o/);
  assert.match(source, /e3=globalThis\.__codexComeBackLater\.useRow\(d,__cblIdentity,e3\)/);
  assert.match(source, /\(0,a\.jsx\)\(S\.h,\{.*\.\.\.e3,/s);
  assert.match(CGsD.toString(), /titlePrefix:tv,secondaryContent:tf/);
  assert.match(source, /wrapMenu\(td,__cblIdentity\)/);
  assert.equal((source.match(/nO\("context-menu"\)/g) ?? []).length, 2);
  assert.match(source, /nO\("row-actions"\)/);
});

test('30866 composer captures explicit origins and retains its automatic and replay paths', {skip}, async () => {
  const path = targets[1];
  const raw = readRaw(path).toString();
  const {uZSj, aVy5} = await readPatched(path, raw.replace('function uh(e){', 'function uh(e){/* cooperating progress transform */'));
  const source = uZSj.toString();
  assert.match(source, /cooperating progress transform/);
  assert.match(source, /stopRealtime:vG,submit:__cblSubmit/);
  assert.match(source, /submit:__cblSubmit,submitButtonMode:/);
  assert.match(source, /vx\(__cblCapture\(lz,e\),t\)/);
  assert.match(source, /\(0,P\.cI\)\(vb,\(\)=>vx\(\)\)/);
  assert.match(source, /onDictationTranscriptSend:.*?c=__cblCapture\(e,c\)/s);
  assert.match(source, /i=__cblPrepareImage\(i\);if\(null!=o\)/);
  assert.match(source, /setIsSubmitting:sI,submit:e=>__cblSubmit\(e\)/);
  assert.match(source, /submit:e=>void __cblSubmit\(\{clear:e,focusComposerAfterSubmit:!0\}\)/);
  assert.match(source, /o7=e=>__cblSubmit\(\{followUpGesture:/);
  assert.match(source, /\.attach\(es,z,\{accountId:e\.get\(j\.chatGptAuthenticatedAccountId\$\)\}\)/);
  assert.match(source, /case"composer":if\(t\.__cblAccount&&.*?return void hg\(t\.submit\);return void w\(t\.submit\.options\);/s);
  assert.match(aVy5.toString(), /managerHostId:v,hostId:m,context:n,targetConversationId:o\.localConversationId/);
});

test('30866 local dispatcher preserves the captured ticket across deferred preparation', {skip}, async () => {
  const {uZSj, aVy5} = await readPatched(targets[1]);
  const marker = memoryMarker();
  globalThis.__codexComeBackLater = marker.runtime;
  await (await marker.items(identity))[1].onSelect();

  const accountSignal = Symbol();
  const followUpSignal = Symbol();
  const hostSignal = Symbol();
  const followUp = {type: 'local', localConversationId: identity.threadId};
  let accountId = identity.accountId;
  const scope = {
    value: {kind: 'local', placement: 'main', conversationId: identity.threadId},
    get(selector, key) {
      if (selector === accountSignal) return accountId;
      if (selector === followUpSignal) return followUp;
      if (selector === hostSignal && key === identity.threadId) return identity.hostId;
      return null;
    },
  };
  const captureBody = uZSj.toString().match(/function __cblCapture\(scope,options\)\{.*?threadId\}\);\}/s)?.[0];
  assert.ok(captureBody, 'composer capture compiled from actual patched factory');
  const capture = new Function('j', 'lk', 'C', captureBody + ';return __cblCapture')(
    {chatGptAuthenticatedAccountId$: accountSignal}, {f: followUpSignal}, {qX: hostSignal});
  const options = capture(scope, {});
  accountId = 'another-account';
  const stale = marker.runtime.attach({}, options, {accountId: scope.get(accountSignal)});
  assert.equal(marker.runtime.requiresReceipt(stale), false);
  accountId = identity.accountId;

  const receipt = {status: 'queued', serverAccepted: true};
  const {seW7} = await readPatched(targets[2]);
  const dispatch = coordinatorFactory(seW7, async args => {
    assert.equal(args.conversationId, identity.threadId);
    assert.equal(args.acceptLocally, false);
    return receipt;
  });
  const deps = {
    CDw0: {FA: prepare => ({prepare, settle: noop, settleError: noop, validate: noop})},
    seW7: {Im: () => ({}), h: dispatch},
    HK0a: {jz: noop},
    x0TY: {jl: () => noop},
    tl5a: {qX: hostSignal},
    dW2U: {Y: noop},
    lbJY: {BK: noop},
    Lfan: {T: noop},
    kfGJ: {fI: identity.hostId},
  };
  const require = id => deps[id] ?? {};
  require.n = value => () => value;
  require.d = (exports, getters) => {
    for (const [key, get] of Object.entries(getters)) Object.defineProperty(exports, key, {get});
  };
  const exports = {};
  aVy5({}, exports, require);
  const composer = exports.N({
    scope, followUp, resolvedHostId: identity.hostId, isResponseInProgress: true,
    captureLocalSubmitContext: value => ({...value}),
    prepareLocalSubmit: async value => ({...value}),
    localFollowUpPreparation: 'before-admission',
  });
  const context = marker.runtime.attach({prompt: 'synthetic fixture'}, options, {accountId});
  const result = await composer.handleSubmitLocal(context, '/fixture', undefined, undefined, undefined, 'fixture', {acceptLocally: true});
  assert.equal(result.messageResult, receipt);
  assert.equal(marker.read(identity), null);
});

function coordinatorFactory(factory, receive, display) {
  const manager = {
    getFollowUpContext: async () => ({mode: 'default', resumeState: 'resumed'}),
    getTurnCoordinator: async () => ({sendMessage: receive}),
  };
  const copy = source => ({...source});
  const deps = {
    SRbQ: {mS: (_, value) => value, hk: state => { if (state.hasError) throw state.error; }},
    ZEOU: copy,
    zMIV: copy,
    gp55: {Q3: noop},
    kpNK: {nn: () => false},
    Dgwo: {V: () => manager},
    Vrnh: {jA: copy},
    syw5: {I: () => null},
    Yn2j: {V: (_, __, value) => value},
    r0y7: {tu: async () => null},
    TYK1: {F: async () => false},
    JQtI: {N: () => false},
    kfGJ: {fI: 'local'},
    Ryoj: {c: () => ({displayed: display})},
    Ld2s: {t: (_, value, callback) => callback(value)},
    SjAp: {j: {abort: noop}},
  };
  const require = id => deps[id] ?? {};
  require.n = value => () => value;
  require.d = (exports, getters, values) => Object.assign(exports, values);
  const exports = {};
  factory({}, exports, require);
  return exports.h;
}

for (const path of targets.slice(2)) {
  test('30866 native receipt factory ' + path.split('/').at(-1), {skip}, async () => {
    const {seW7} = await readPatched(path);
    const scenarios = [
      {receipt: {status: 'sent', kind: 'steer'}, clear: true},
      {receipt: {status: 'queued', serverAccepted: true}, clear: true},
      {receipt: {status: 'queued', serverAccepted: false}},
      {receipt: {status: 'outcome-unknown'}},
      {receipt: {status: 'sent'}, target: otherChat},
      {receipt: {status: 'sent'}, automatic: true},
      {receipt: {status: 'sent'}, reMark: true},
    ];
    for (const {receipt, clear = false, target = identity, automatic = false, reMark = false} of scenarios) {
      const marker = memoryMarker();
      const original = await marker.items(identity);
      assert.equal(original[0].id, 'native');
      await original[1].onSelect();
      const initial = marker.read(identity).generation;
      assert.equal((await marker.items(identity))[1].message.defaultMessage, 'Remove Come back later');
      globalThis.__codexComeBackLater = marker.runtime;
      let show;
      const display = new Promise(resolve => { show = resolve; });
      const submit = coordinatorFactory(seW7, async (args, _, __, ___, slowValidation) => {
        assert.equal(args.acceptLocally, automatic);
        assert.equal(slowValidation === null, automatic);
        assert.equal(Object.getOwnPropertySymbols(JSON.parse(JSON.stringify(args.message.context))).length, 0);
        if (reMark) {
          await (await marker.items(identity))[1].onSelect();
          await (await marker.items(identity))[1].onSelect();
        }
        return receipt;
      }, display);
      const context = {prompt: 'synthetic fixture'};
      const pending = submit({
        scope: {get: () => undefined, watch: () => noop},
        managerHostId: target.hostId,
        hostId: target.hostId,
        targetConversationId: target.threadId,
        clientUserMessageId: 'fixture',
        context: automatic ? context : marker.runtime.attach(context, marker.runtime.capture(marker.runtime.human({}), identity)),
        onMessageAdded: noop,
      }, {acceptLocally: true});
      try {
        await Promise.race([pending, new Promise(resolve => setImmediate(resolve))]);
        assert.equal(marker.read(identity) == null, clear);
        if (reMark) assert.notEqual(marker.read(identity).generation, initial);
      } finally {
        show();
      }
      assert.equal(await pending, receipt);
    }
  });
}

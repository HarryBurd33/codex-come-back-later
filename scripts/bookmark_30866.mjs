import {createHash} from 'node:crypto';

const rowPath = 'webview/assets/async/364303.2eba5f3e06.js';
const composerPath = 'webview/assets/async/993845.87872ed7a7.js';
export const BOOKMARK_30866_TARGETS = Object.freeze({
  [rowPath]: 'a63b2f7e5ce0ce2b5abc00c4076856461d21dadd1005b8318e9d40d41582bcc1',
  [composerPath]: '134ea1399523d400a2c98f89fbcb4318d954a71228820b3ef23a1d041d0d580f',
  'webview/assets/async/102734.cdd4b920b9.js': '6071f9ed4b8342cce9704ab7a98b4b58583016a7ec633911858d0a5517a23c22',
  'webview/assets/async/107404.cb6ebe503e.js': '93c548a857731b1a8cedda503157dc11d6583010e53bd342d943020b2c6c86f0',
  'webview/assets/async/19480.72f0c059f0.js': '6ef6e7713f88e37d9e5765d7d7596e3b9bb43a57c2ce75981eed698c24bad9e6',
  'webview/assets/async/622807.51a3311a42.js': '4312425175f455237ad06211517044271cb9a8ac3707c5466a2463200b9ca239',
  'webview/assets/async/702506.cf9f68e0a8.js': 'f6c805999d4a5fcead92ef2d6314d4c4785f3bd4fbf961ae861b2b6287f1aad6',
  'webview/assets/async/818947.5d0f4d75a3.js': 'a09797311cf3418d4bc22d8b12596373b0a0662f21b97010b04e42d3b615c7f0',
});

const runtime = 'globalThis.__codexComeBackLater';

function replaceOne(source, before, after, label) {
  if (source.split(before).length !== 2) throw new Error('Expected one 30866 bookmark anchor for ' + label);
  return source.replace(before, () => after);
}

async function factoryTable(source) {
  if (!source.startsWith('export const __rspack_esm_ids=')) throw new Error('Unexpected 30866 bookmark chunk');
  const chunk = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  if (Object.keys(chunk).sort().join(',') !== '__rspack_esm_ids,__webpack_modules__') {
    throw new Error('Unexpected 30866 bookmark chunk exports');
  }
  return chunk.__webpack_modules__;
}

function patchRow(source, renderer) {
  if (!renderer?.includes('titlePrefix:tv,secondaryContent:tf')) {
    throw new Error('30866 row renderer no longer forwards the title prefix');
  }
  source = replaceOne(source, 'function(e,t,n){n.d(t,{E:()=>eV,T:()=>eH});',
    'function(e,t,n){const __cblRequire=n;n.d(t,{E:()=>eV,T:()=>eH});', 'row factory binding');
  const anchor = 'let nO=(0,eD.K)(td),';
  return replaceOne(source, anchor,
    'const __cblAccount=(0,i.Ul)(__cblRequire("SPnB").chatGptAuthenticatedAccountId$),' +
    '__cblIdentity=d.useMemo(()=>({accountId:__cblAccount,hostId:tQ,threadId:o}),[__cblAccount,tQ,o]);' +
    'e3=' + runtime + '.useRow(d,__cblIdentity,e3);' +
    'let nO=(0,eD.K)(d.useMemo(()=>' + runtime + '.wrapMenu(td,__cblIdentity),[td,__cblIdentity])),',
    'row title and menus');
}

function patchComposer(factory, dispatcher) {
  if (!dispatcher?.includes('managerHostId:v,hostId:m,context:n,targetConversationId:o.localConversationId')) {
    throw new Error('30866 local dispatcher changed its target or context');
  }
  let source = replaceOne(factory, 'uZSj(e,t,n){',
    'uZSj(e,t,n){function __cblCapture(scope,options){' +
    'const followUp=scope.get(lk.f),threadId=followUp?.type==="local"?followUp.localConversationId:null;' +
    'return ' + runtime + '.capture(' + runtime + '.human(options),' +
    '{accountId:scope.get(j.chatGptAuthenticatedAccountId$),hostId:threadId==null?null:scope.get(C.qX,threadId),threadId});}',
    'composer identity');
  const edits = [
    ['let vx=(0,nM.K)(on);', 'let vx=(0,nM.K)(on),__cblSubmit=(0,nM.K)((e,t)=>vx(__cblCapture(lz,e),t));', 'explicit submit delegate'],
    ['stopRealtime:vG,submit:vx', 'stopRealtime:vG,submit:__cblSubmit', 'keyboard submit'],
    ['maybeSendQueuedSteerMessage:vQ,submit:vx,submitButtonMode:', 'maybeSendQueuedSteerMessage:vQ,submit:__cblSubmit,submitButtonMode:', 'send control'],
    ['setIsSubmitting:sI,submit:e=>vx(e)});', 'setIsSubmitting:sI,submit:e=>__cblSubmit(e)});', 'goal confirmation'],
    ['submit:e=>void vx({clear:e,focusComposerAfterSubmit:!0})', 'submit:e=>void __cblSubmit({clear:e,focusComposerAfterSubmit:!0})', 'paused queue confirmation'],
    ['o7=e=>vx({followUpGesture:', 'o7=e=>__cblSubmit({followUpGesture:', 'editor submit'],
    ['addImageDataUrls:uV,queueAttachmentSubmit:vf,submit:vx', 'addImageDataUrls:uV,queueAttachmentSubmit:vf,submit:vx,prepareHumanImageSubmit:e=>__cblCapture(lz,e)', 'image editor provider'],
    ['queueAttachmentSubmit:d,submit:c}=w();if(null!=o)', 'queueAttachmentSubmit:d,submit:c,prepareHumanImageSubmit:__cblPrepareImage}=w();i=__cblPrepareImage(i);if(null!=o)', 'image editor gesture'],
    ['onDictationTranscriptSend:(o,i,s)=>{let c=a();return null==c?', 'onDictationTranscriptSend:(o,i,s)=>{let c=a();if(null!=c)c=__cblCapture(e,c);return null==c?', 'dictation gesture'],
    ['es.workHomePolicyAcceptance=z.workHomePolicyAcceptance', 'es=' + runtime + '.attach(es,z,{accountId:e.get(j.chatGptAuthenticatedAccountId$)}),es.workHomePolicyAcceptance=z.workHomePolicyAcceptance', 'private context ticket'],
    ['I.current={submit:e,submitTargetKey:v}', 'I.current={submit:e,submitTargetKey:v,__cblAccount:e.type==="composer"&&' +
      runtime + '.isHuman(e.options)?[b.get(j.chatGptAuthenticatedAccountId$),b.get(j.o8)]:null}', 'configuration queue admission'],
    ['case"composer":return void w(t.submit.options);', 'case"composer":if(t.__cblAccount&&' +
      '(t.__cblAccount[0]!==b.get(j.chatGptAuthenticatedAccountId$)||t.__cblAccount[1]!==b.get(j.o8)))return void hg(t.submit);return void w(t.submit.options);', 'configuration queue replay'],
  ];
  for (const [before, after, label] of edits) source = replaceOne(source, before, after, label);
  if (!source.includes('(0,P.cI)(vb,()=>vx())') || !source.includes('(0,p.useEffect)(()=>{if(G)return r?.(q)}')) {
    throw new Error('30866 automatic submit route changed');
  }
  return source;
}

function patchSubmission(source) {
  const descriptor = source.match(/async function et\((\w+),(\w+)\)\{let (\w+)=\{\.\.\.\1,clientUserMessageId:/)?.[3];
  const optimization = source.match(/&&!0===(\w+)\.acceptLocally&&null==\1\.editPosition/)?.[0];
  const local = source.match(/acceptLocally:\w+\.acceptLocally&&!\w+,options:/)?.[0];
  const receipt = source.match(/return"sent"===(\w+)\.status&&"steer"===\1\.kind&&/);
  if (!descriptor || !optimization || !local || !receipt) throw new Error('Unexpected 30866 submission path');
  const requiresReceipt = runtime + '.requiresReceipt(' + descriptor + '.context)';
  source = replaceOne(source, optimization, optimization + '&&!' + requiresReceipt, 'native local fast path');
  source = replaceOne(source, local, local.replace(',options:', '&&!' + requiresReceipt + ',options:'), 'authoritative queue receipt');
  return replaceOne(source, receipt[0],
    'return await ' + runtime + '.accepted(' + descriptor + '.context,' + receipt[1] +
    ',{hostId:' + descriptor + '.managerHostId,threadId:' + descriptor + '.targetConversationId}),' +
    receipt[0].slice('return'.length), 'accepted native receipt');
}

/**
 * Apply a bookmark transform to its reviewed build-30866 renderer asset. The
 * optional source already contains cooperating project transforms of the pinned raw asset.
 */
export async function patchBookmark30866(path, rawSource, source = rawSource) {
  if (!Object.hasOwn(BOOKMARK_30866_TARGETS, path) ||
      createHash('sha256').update(rawSource).digest('hex') !== BOOKMARK_30866_TARGETS[path]) {
    throw new Error('Unreviewed 30866 bookmark source: ' + path);
  }
  source = source.toString();
  const factories = await factoryTable(source);
  const id = path === rowPath ? 'oprL' : path === composerPath ? 'uZSj' : 'seW7';
  const original = factories[id]?.toString();
  if (!original) throw new Error('Missing 30866 bookmark factory: ' + id);
  let modified;
  if (path === rowPath) modified = patchRow(original, factories.CGsD?.toString());
  else if (path === composerPath) modified = patchComposer(original, factories.aVy5?.toString());
  else modified = patchSubmission(original);
  const output = replaceOne(source, original, modified, id + ' factory');
  await factoryTable(output);
  return output;
}

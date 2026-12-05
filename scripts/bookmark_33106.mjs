import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {factoryTable, patchSubmission, replaceOne, runtime} from './bookmark_shared.mjs';

const {targets} = JSON.parse(readFileSync(new URL('../compatibility/build-33106.json', import.meta.url)));
export const BOOKMARK_33106_TARGETS = Object.freeze(Object.fromEntries(targets.map(t => [t.path, t.sha256])));
const digest = source => createHash('sha256').update(source).digest('hex');
// The builder composes progress before bookmarks. Only the reviewed Python
// transform may supply alternate input to the JS module-table parser.
const progressComposerHash = 'b570f31cb00ad9b7c834bc9e30c8c31132baa227537f1a31fb3ce887b208e108';

function patchRow(factory, renderer) {
  if (!renderer?.includes('titlePrefix:tf,secondaryContent:tp') ||
      !factory.includes('tQ=tF??J.fI') || !factory.includes('threadSummary:tP,...e5,nativeOverlays:tz')) {
    throw new Error('33106 row identity or title-prefix forwarding changed');
  }
  const bound = replaceOne(factory, 'function(e,t,n){n.d(t,{E:()=>eq,T:()=>eV});',
    'function(e,t,n){const __cblRequire=n;n.d(t,{E:()=>eq,T:()=>eV});', 'row factory binding');
  return replaceOne(bound, 'let nD=(0,eB.K)(td),',
    'const __cblAccount=(0,i.Ul)(__cblRequire("SPnB").chatGptAuthenticatedAccountId$),' +
    '__cblIdentity=d.useMemo(()=>({accountId:__cblAccount,hostId:tQ,threadId:a}),[__cblAccount,tQ,a]);' +
    'e5=' + runtime + '.useRow(d,__cblIdentity,e5);' +
    'let nD=(0,eB.K)(d.useMemo(()=>' + runtime + '.wrapMenu(td,__cblIdentity),[td,__cblIdentity])),',
    'row title and menus');
}

function patchComposer(factory, dispatcher) {
  if (!dispatcher?.includes('managerHostId:v,hostId:m,context:n,targetConversationId:o.localConversationId') ||
      !factory.includes('(0,R.cI)(vc,()=>vd())') || !factory.includes('(0,p.useEffect)(()=>{if(K)return r?.(H)}')) {
    throw new Error('33106 local dispatcher or automatic submission path changed');
  }
  const capture = 'function __cblCapture(scope,options){' +
    'const followUp=scope.get(lT.f),threadId=followUp?.type==="local"?followUp.localConversationId:null;' +
    'return ' + runtime + '.capture(' + runtime + '.human(options),' +
    '{accountId:scope.get(j.chatGptAuthenticatedAccountId$),hostId:threadId==null?null:scope.get(I.qX,threadId),threadId});}';
  let source = replaceOne(factory, 'YxQ8(e,t,n){', 'YxQ8(e,t,n){' + capture, 'composer identity');
  const edits = [
    ['let vd=(0,nx.K)(n3);', 'let vd=(0,nx.K)(n3),__cblSubmit=(0,nx.K)((e,t)=>vd(__cblCapture(lN,e),t));', 'explicit submit delegate'],
    ['stopRealtime:vU,submit:vd', 'stopRealtime:vU,submit:__cblSubmit', 'keyboard submit'],
    ['maybeSendQueuedSteerMessage:vq,submit:vd,submitButtonMode:', 'maybeSendQueuedSteerMessage:vq,submit:__cblSubmit,submitButtonMode:', 'send control'],
    ['setIsSubmitting:is,submit:e=>vd(e)});', 'setIsSubmitting:is,submit:e=>__cblSubmit(e)});', 'goal confirmation'],
    ['submit:e=>void vd({clear:e,focusComposerAfterSubmit:!0})', 'submit:e=>void __cblSubmit({clear:e,focusComposerAfterSubmit:!0})', 'paused queue confirmation'],
    ['oJ=e=>vd({followUpGesture:', 'oJ=e=>__cblSubmit({followUpGesture:', 'editor submit'],
    ['addImageDataUrls:uc,queueAttachmentSubmit:vl,submit:vd', 'addImageDataUrls:uc,queueAttachmentSubmit:vl,submit:vd,prepareHumanImageSubmit:e=>__cblCapture(lN,e)', 'image editor provider'],
    ['queueAttachmentSubmit:d,submit:c}=w();if(null!=o)', 'queueAttachmentSubmit:d,submit:c,prepareHumanImageSubmit:__cblPrepareImage}=w();s=__cblPrepareImage(s);if(null!=o)', 'image editor gesture'],
    ['onDictationTranscriptSend:(o,s,i)=>{let c=a();return null==c?', 'onDictationTranscriptSend:(o,s,i)=>{let c=a();if(null!=c)c=__cblCapture(e,c);return null==c?', 'dictation gesture'],
    ['ei.workHomePolicyAcceptance=G.workHomePolicyAcceptance', 'ei=' + runtime + '.attach(ei,G,{accountId:e.get(j.chatGptAuthenticatedAccountId$)}),ei.workHomePolicyAcceptance=G.workHomePolicyAcceptance', 'private context ticket'],
    ['C.current={submit:e,submitTargetKey:v}', 'C.current={submit:e,submitTargetKey:v,__cblAccount:e.type==="composer"&&' +
      runtime + '.isHuman(e.options)?[b.get(j.chatGptAuthenticatedAccountId$),b.get(j.o8)]:null}', 'configuration queue admission'],
    ['case"composer":return void w(t.submit.options);', 'case"composer":if(t.__cblAccount&&' +
      '(t.__cblAccount[0]!==b.get(j.chatGptAuthenticatedAccountId$)||t.__cblAccount[1]!==b.get(j.o8)))return void hf(t.submit);return void w(t.submit.options);', 'configuration queue replay'],
  ];
  for (const [before, after, label] of edits) source = replaceOne(source, before, after, label);
  return source;
}

export async function patchBookmark33106(path, rawSource, source = rawSource) {
  const target = targets.find(t => t.path === path);
  if (!target || digest(rawSource) !== target.sha256) throw new Error('Unreviewed 33106 bookmark source: ' + path);
  const [id] = target.modules;
  const hash = digest(source);
  if (hash !== target.sha256 && (id !== 'YxQ8' || hash !== progressComposerHash)) {
    throw new Error('Unreviewed 33106 composed bookmark source: ' + path);
  }
  const text = source.toString();
  const factories = await factoryTable(text);
  const original = factories[id]?.toString();
  if (!original) throw new Error('Missing 33106 bookmark factory: ' + id);
  let modified;
  if (id === 'oprL') modified = patchRow(original, factories.CGsD?.toString());
  else if (id === 'YxQ8') modified = patchComposer(original, factories.aVy5?.toString());
  else if (id === 'seW7') modified = patchSubmission(original);
  else throw new Error('Unreviewed 33106 bookmark factory: ' + id);
  const output = replaceOne(text, original, modified, id + ' factory');
  await factoryTable(output);
  return output;
}

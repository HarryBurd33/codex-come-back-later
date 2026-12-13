export const runtime = 'globalThis.__codexComeBackLater';

export function replaceOne(source, before, after, label) {
  if (source.split(before).length !== 2) throw new Error('Expected one bookmark anchor for ' + label);
  return source.replace(before, () => after);
}

export async function factoryTable(source) {
  if (!source.startsWith('export const __rspack_esm_ids=')) throw new Error('Unexpected bookmark chunk');
  const chunk = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  if (Object.keys(chunk).sort().join(',') !== '__rspack_esm_ids,__webpack_modules__') {
    throw new Error('Unexpected bookmark chunk exports');
  }
  return chunk.__webpack_modules__;
}

export function patchSubmission(source) {
  const descriptor = source.match(/async function et\((\w+),(\w+)\)\{let (\w+)=\{\.\.\.\1,clientUserMessageId:/)?.[3];
  const optimization = source.match(/&&!0===(\w+)\.acceptLocally&&null==\1\.editPosition/)?.[0];
  const local = source.match(/acceptLocally:\w+\.acceptLocally&&!\w+,options:/)?.[0];
  const receipt = source.match(/return"sent"===(\w+)\.status&&"steer"===\1\.kind&&/);
  if (!descriptor || !optimization || !local || !receipt) throw new Error('Unexpected submission path');
  const requiresReceipt = runtime + '.requiresReceipt(' + descriptor + '.context)';
  source = replaceOne(source, optimization, optimization + '&&!' + requiresReceipt, 'native local fast path');
  source = replaceOne(source, local, local.replace(',options:', '&&!' + requiresReceipt + ',options:'), 'authoritative queue receipt');
  return replaceOne(source, receipt[0],
    'return await ' + runtime + '.accepted(' + descriptor + '.context,' + receipt[1] +
    ',{hostId:' + descriptor + '.managerHostId,threadId:' + descriptor + '.targetConversationId}),' +
    receipt[0].slice('return'.length), 'accepted native receipt');
}

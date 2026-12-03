"""Exercise the combined build-33106 composer using the user's own renderer source."""
import json
from pathlib import Path
import plistlib
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from asar_read import Asar
from progress_composer import COMPOSER_PATHS, transform


# Run the actual patched wrapper. The provider names and the import bindings are
# independently checked against its original factory below. No account is opened.
PROBE = r"""
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(0, 'utf8');
const start = source.indexOf('const __markerProgressSelector =');
const end = source.indexOf('function up(e)', start);
assert.ok(start >= 0 && end > start);

const jsx = (type, props, key) => ({type, props, key});
const ids = {accountId: 'first-account', hostId: 'first-host'};
const selectors = {M:'turnKeys', Ko:'turn', hm:'itemIds', cC:'itemTypes', mz:'item', fl:'transcriptStatus'};
const get = (signal, threadId) => {
  if (signal === 'account') return ids.accountId;
  assert.equal(signal, 'host');
  assert.equal(threadId, 'test-thread');
  return ids.hostId;
};
let turnStatus = 'running', reads = 0;
const react = {};
const sandbox = {
  a: {c: () => Array(9).fill(Symbol())},
  o: {jsx, jsxs: jsx, Fragment: Symbol()},
  i: {i1: (_scope, reader) => reader, _U: (reader, key) => reader(key, {get})},
  E: {u: Symbol()}, j: {chatGptAuthenticatedAccountId$: 'account'},
  I: {qX:'host', ok:'summary'}, sH: selectors, p: react,
  ui: 'ui', up: 'up', ut: 'ut',
  __codexRequestProgress: {
    readHostSnapshot(getter, bindings, scope) {
      reads++;
      assert.equal(getter, get);
      for (const [key, value] of Object.entries(bindings)) assert.equal(key, value);
      assert.equal(Object.keys(bindings).length, 7);
      assert.deepEqual({...scope}, {...ids, threadId: 'test-thread'});
      return turnStatus;
    },
    render(nativeReact, snapshot) { assert.equal(nativeReact, react); return snapshot; }
  }
};
const render = vm.runInNewContext(source.slice(start, end) + '\n;um', sandbox);
const editor = {control: 'native-editor'};
const run = conversationId => render({conversationId, children: editor}).props.children;
const [bar, controls] = run('test-thread');
assert.equal(bar.key, 'test-thread');
assert.equal(bar.type(bar.props), 'running');
turnStatus = 'completed';
assert.equal(bar.type(bar.props), 'completed');
ids.accountId = 'second-account'; ids.hostId = 'another-host';
assert.equal(bar.type(bar.props), 'completed');
let node = controls;
for (const provider of ['ut','up','ui']) {
  assert.equal(node.type, provider);
  assert.equal(node.props.conversationId, 'test-thread');
  node = node.props.children;
}
assert.equal(node, editor);
ids.accountId = null;
assert.equal(bar.type(bar.props), null);
assert.equal(run(null)[0], null);
assert.equal(reads, 3);
"""


class Progress33106Test(unittest.TestCase):
    def test_unknown_bytes_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "Unreviewed"):
            transform(b"different composer", "33106")

    def test_native_editor_and_bookmark_composition(self):
        path = COMPOSER_PATHS["33106"]
        fixture = ROOT / "build/test-fixtures-33106/raw" / path
        if fixture.is_file():
            raw = fixture.read_bytes()
        else:
            app = Path("/Applications/ChatGPT.app/Contents")
            plist = app / "Info.plist"
            if not plist.is_file() or plistlib.loads(plist.read_bytes()).get("CFBundleVersion") != "33106":
                self.skipTest("Build 33106 renderer fixture and installation unavailable")
            raw = Asar(app / "Resources/webview.asar").read(path)
        for binding in (b'i=n("Q840")', b'E=n("OWtl")', b'j=n("SPnB")', b'I=n("tl5a")',
                        b'sH=n("vdpW")', b'p=n("zd8w")', b'jsx)(um,{conversationId:rf,children:'):
            self.assertIn(binding, raw)
        payload = {"build": "33106", "modules": ["YxQ8"], "path": path, "rawSource": raw.decode(),
                   "source": transform(raw, "33106").decode()}
        patched = subprocess.run(["node", str(ROOT / "scripts/patch_chunk.mjs")], capture_output=True,
                                 check=True, text=True, input=json.dumps(payload))
        source = json.loads(patched.stdout)["source"]
        self.assertIn("__cblCapture", source)
        subprocess.run(["node", "-e", PROBE], input=source, check=True, text=True)

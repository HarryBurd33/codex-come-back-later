"""Exercise the generated wrapper against both native sources when installed."""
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


# Execute just the scoped wrapper from the transformed chunk, with inert host
# dependencies. The full native factory never executes.
PROBE = r"""
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {source, build} = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const current = build === '30866';
const wrapper = current ? 'uh' : 'cR';
const next = current ? 'uf' : 'c_';
const start = source.indexOf('const __markerProgressSelector =');
const end = source.indexOf('function ' + next + '(e)', start);
assert.ok(start >= 0 && end > start);
const react = {};
const jsx = (type, props, key) => ({type, props, key});
const providers = current ? ['uc','uf','uo'] : ['cM','c_','cb'];
const conversations = {qX: 'managerHost', ok: 'summary'};
const turns = {M: 'keys', Ko: 'turn', hm: 'itemIds', cC: 'types', mz: 'item', fl: 'ready'};
const account = {chatGptAuthenticatedAccountId$: 'account'};
let accountId = 'a', hostId = 'h', state = 'active', reads = 0;
const get = (signal, threadId) => {
    if (signal === 'account') return accountId;
    assert.equal(signal, 'managerHost');
    assert.equal(threadId, 'thread');
    return hostId;
};
const signals = {i1: (_scope, read) => read, _U: (read, id) => read(id, {get})};
const progress = {
    readHostSnapshot(getValue, bindings, identity) {
        reads++;
        assert.equal(getValue, get);
        assert.equal(bindings.summary, 'summary');
        assert.equal(bindings.turnKeys, 'keys');
        assert.equal(bindings.turn, 'turn');
        assert.equal(bindings.itemIds, 'itemIds');
        assert.equal(bindings.itemTypes, 'types');
        assert.equal(bindings.item, 'item');
        assert.equal(bindings.transcriptStatus, 'ready');
        assert.equal(identity.accountId, accountId);
        assert.equal(identity.hostId, hostId);
        assert.equal(identity.threadId, 'thread');
        return state;
    },
    render(hostReact, snapshot) {
        assert.equal(hostReact, react);
        return snapshot;
    }
};
const sandbox = {
    a: {c: () => Array(9).fill(Symbol())}, o: {jsx, jsxs: jsx, Fragment: Symbol()},
    __codexRequestProgress: progress,
    ...Object.fromEntries(providers.map(name => [name, name])),
    ...(current
        ? {s: signals, E: {}, C: conversations, j: account, iG: turns, p: react}
        : {c: signals, D: {}, S: conversations, P: account, tY: turns, f: react})
};
const render = vm.runInNewContext(source.slice(start, end) + '\n;' + wrapper, sandbox);
const nativeChild = {editor: true};
const run = (conversationId) => render({conversationId, children: nativeChild}).props.children;
const [indicator, nativeTree] = run('thread');
assert.equal(indicator.key, 'thread');
assert.equal(indicator.type(indicator.props), 'active');
state = 'completed';
assert.equal(indicator.type(indicator.props), 'completed');
accountId = 'second-account'; hostId = 'second-host';
assert.equal(indicator.type(indicator.props), 'completed');
let node = nativeTree;
for (const provider of [...providers].reverse()) {
    assert.equal(node.type, provider);
    assert.equal(node.props.conversationId, 'thread');
    node = node.props.children;
}
assert.equal(node, nativeChild);
accountId = null;
assert.equal(indicator.type(indicator.props), null);
assert.equal(run(null)[0], null);
assert.equal(reads, 3);
"""


class ComposerTest(unittest.TestCase):
    def test_rejects_unreviewed_composer_bytes(self):
        for build in (*COMPOSER_PATHS, "newer"):
            with self.subTest(build=build), self.assertRaisesRegex(ValueError, "Unreviewed"):
                transform(b"unreviewed", build)

    def check_archive(self, build, path, fixture_dir=None):
        fixture = ROOT / "build" / fixture_dir / "raw" / COMPOSER_PATHS[build] if fixture_dir else None
        if fixture and fixture.is_file():
            source = fixture.read_bytes()
        elif not path.is_file():
            self.skipTest(f"Native source unavailable at {path}")
        else:
            info = plistlib.loads((path.parents[1] / "Info.plist").read_bytes())
            if info.get("CFBundleVersion") != build:
                self.skipTest(f"Native source at {path} is another build")
            source = Asar(path).read(COMPOSER_PATHS[build])
        output = transform(source, build)
        subprocess.run(["node", "--input-type=module", "--check"], input=output, check=True)
        subprocess.run(["node", "-e", PROBE], check=True, text=True,
                       input=json.dumps({"build": build, "source": output.decode()}))

    def test_current_30866(self):
        self.check_archive("30866", Path("/Applications/ChatGPT.app/Contents/Resources/app.asar"), "test-fixtures-30866")

    def test_marked_27194(self):
        self.check_archive("27194", Path("/Applications/Codex Marker.app/Contents/Resources/app.asar"))

    def test_original_27194(self):
        self.check_archive("27194", Path("/Applications/ChatGPT.app/Contents/Resources/app.asar"), "test-fixtures")

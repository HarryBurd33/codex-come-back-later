"""Check the portable renderer CLI without loading native packaging dependencies."""
import hashlib
import json
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest

from windows_compatibility_test import write_archive

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from asar_read import Asar
from renderer_overlay import read_inputs

# Hash of the canonical path -> file SHA-256 map from the original Mac renderer
# builder, recorded before extracting the portable path. No vendor source is stored.
GOLDEN = {
    '30866': '4a8913db4adbfe0fb7eada92cdfac15dcf9f38dc20b08671824a34e19f8973fd',
    '33106': 'e60754a0aacd68e320ac18a42082a8880418795b72bc4ee0934907e99e3c1712',
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


class PortableRendererTest(unittest.TestCase):
    def setUp(self):
        self.temp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.archive = self.temp / 'resource.asar'
        self.output = self.temp / 'output'

    def cli(self, build, *args):
        return subprocess.run(
            [sys.executable, '-B', str(ROOT / 'scripts/renderer_overlay.py'), '--archive', str(self.archive),
             '--build', build, '--output', str(self.output), *args], capture_output=True, text=True)

    def test_rejects_changed_archive_member_and_existing_output(self):
        write_archive(self.archive, {'index.html': b'changed'})
        result = self.cli('33106', '--archive-sha256', '0' * 64)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('differs from the compatibility report', result.stderr)
        result = self.cli('33106')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Renderer source differs: index.html', result.stderr)
        self.assertFalse(self.output.exists())
        self.output.mkdir()
        kept = self.output / 'keep'
        kept.write_bytes(b'prior build')
        result = self.cli('33106')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Output already exists', result.stderr)
        self.assertEqual(list(self.output.iterdir()), [kept])
        self.assertEqual(kept.read_bytes(), b'prior build')

    def test_rejects_damaged_header_and_oversized_member(self):
        self.archive.write_bytes(b'bad header')
        result = self.cli('33106')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Truncated ASAR header', result.stderr)
        write_archive(self.archive, {'webview/index.html': {'offset': '0', 'size': 100_000_000}})
        result = self.cli('33106')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Renderer member unavailable: webview/index.html', result.stderr)
        self.assertFalse(self.output.exists())

    def check_real_renderer(self, build, prefix):
        # A Windows host can point these variables at an exact original renderer archive.
        fixture = os.environ.get(f'MARKER_TEST_RENDERER_{build}_ASAR')
        if fixture:
            source = Path(fixture)
        else:
            app = Path('/Applications/ChatGPT.app/Contents')
            plist = app / 'Info.plist'
            if not plist.exists() or plistlib.loads(plist.read_bytes())['CFBundleVersion'] != build:
                self.skipTest(f'Local build-{build} renderer unavailable')
            source = app / 'Resources' / ('webview.asar' if build == '33106' else 'app.asar')
        pins = json.loads((ROOT / 'compatibility' / f'build-{build}.json').read_bytes())
        archive = Asar(source)
        try:
            verified = read_inputs(archive, pins, 'webview/')
        except ValueError:
            verified = read_inputs(archive, pins, '')
        entries = {prefix + path.removeprefix('webview/'): data for path, data in verified.items()}
        write_archive(self.archive, entries)
        original = sha(self.archive.read_bytes())
        result = self.cli(build, '--archive-sha256', original.upper())
        self.assertEqual(result.returncode, 0, result.stderr)
        manifest = json.loads((self.output / 'manifest.json').read_bytes())
        self.assertEqual(manifest['archiveSha256'], original)
        self.assertEqual(manifest['inputs'], {name: sha(data) for name, data in entries.items()})
        self.assertEqual(manifest['rendererPrefix'], prefix)
        directory = self.output / 'overlay'
        actual = {path.relative_to(directory).as_posix(): sha(path.read_bytes())
                  for path in directory.rglob('*') if path.is_file()}
        self.assertEqual(manifest['outputs'], actual)
        canonical = {'webview/' + name.removeprefix(prefix): value for name, value in actual.items()}
        fingerprint = sha(json.dumps(canonical, sort_keys=True, separators=(',', ':')).encode())
        self.assertEqual(fingerprint, GOLDEN[build])
        self.assertEqual(sha(self.archive.read_bytes()), original)

    def test_current_build_flat_renderer(self):
        self.check_real_renderer('33106', '')

    def test_previous_build_prefixed_renderer(self):
        self.check_real_renderer('30866', 'webview/')

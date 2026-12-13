"""The version report reads only package metadata and lists no personal paths."""
import json
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import check_versions as versions


class VersionCheckTest(unittest.TestCase):
    def setUp(self):
        checkout = tempfile.TemporaryDirectory()
        self.addCleanup(checkout.cleanup)
        self.root = Path(checkout.name) / "do-not-include-my-path"
        self.host = self.root / "Original.app"
        self.marker = self.root / "Marker.app"
        self.write(self.host)
        self.write(self.marker)

    def write(self, path, build="33106", **extra):
        pin = versions.builder.pins(build)
        data = dict(CFBundleIdentifier=pin["bundle_id"], CFBundleVersion=build,
                    CFBundleShortVersionString=pin["version"])
        if path == self.marker:
            data.update(CFBundleIdentifier="local.private.marker", CFBundleName="Codex Marker",
                        CFBundleExecutable="MarkerLauncher")
        data.update(extra)
        target = path / "Contents" / "Info.plist"
        target.parent.mkdir(exist_ok=True, parents=True)
        target.write_bytes(plistlib.dumps(data, fmt=plistlib.FMT_BINARY))
        return target

    def cli(self, *args, code):
        run = subprocess.run([sys.executable, ROOT / "check_versions.py", "--app", self.host, *args],
                             capture_output=True, text=True, cwd=self.root, timeout=12)
        self.assertEqual(run.returncode, code, run.stderr)
        self.assertEqual(run.stderr, "")
        self.assertNotIn("private.marker", run.stdout)
        self.assertNotIn(self.root.name, run.stdout)
        return json.loads(run.stdout)

    def test_all_pinned_versions(self):
        for build in versions.builder.SUPPORTED_BUILDS:
            with self.subTest(build=build):
                self.write(self.host, build)
                self.write(self.marker, build)
                code, report = versions.report(self.host, self.marker)
                self.assertEqual(code, 0)
                self.assertTrue(report["same_version"])
                self.assertIn("unverified", report["scope"])

    def test_first_install_and_read_only(self):
        def inventory():
            return {p: p.read_bytes() if p.is_file() else None for p in self.root.rglob("*")}
        before = inventory()
        self.assertIsNone(self.cli("--original-only", code=0)["marker"])
        self.assertTrue(self.cli("--marker", self.marker, code=0)["same_version"])
        self.assertEqual(before, inventory())

    def test_missing_app_and_swapped_identity(self):
        report = self.cli("--marker", self.root / "missing.app", code=2)
        self.assertIsNone(report["same_version"])
        self.assertEqual(versions.report(self.marker, self.host)[0], 2)
        self.assertEqual(versions.report(self.host, self.host)[0], 2)

    def test_updated_host(self):
        self.write(self.host, CFBundleVersion="99999")
        report = self.cli("--marker", self.marker, code=1)
        self.assertEqual(report["original"]["state"], "unlisted")
        self.assertFalse(report["same_version"])

    def test_both_unlisted_or_conflicting(self):
        for fields in [dict(CFBundleVersion="99999"), dict(CFBundleShortVersionString="2.0")]:
            self.write(self.host, **fields)
            self.write(self.marker, **fields)
            code, report = versions.report(self.host, self.marker)
            self.assertEqual(code, 1)
            self.assertTrue(report["same_version"])

    def test_different_listed_versions(self):
        self.write(self.host, "30866")
        self.assertFalse(self.cli("--marker", self.marker, code=1)["same_version"])

    def test_malformed_files_and_versions(self):
        for raw in [b"broken", b"<plist><", b"<?xml version=\"1.0\"?><plist>",
                    plistlib.dumps([]), b"z" * 2_097_153]:
            with self.subTest(length=len(raw)):
                self.write(self.host).write_bytes(raw)
                self.assertEqual(versions.report(self.host, self.marker)[0], 2)
        for build in ["33106/extra", "33106\n", 33106, "secret", ""]:
            self.write(self.host, CFBundleVersion=build)
            self.assertEqual(versions.metadata(self.host), {"state": "unrecognized"})

    def test_fails_closed_on_broken_profile(self):
        with patch.object(versions.builder, "pins", return_value={"build": "33106"}):
            self.assertEqual(versions.report(self.host, None)[0], 2)

    def test_symlink_and_wrong_launcher(self):
        props = self.write(self.marker, CFBundleExecutable="something-else")
        self.assertEqual(versions.report(self.host, self.marker)[0], 2)
        props = self.write(self.marker)
        target = props.rename(props.with_name("external"))
        props.symlink_to(target)
        self.assertEqual(versions.report(self.host, self.marker)[0], 2)


if __name__ == "__main__":
    unittest.main()

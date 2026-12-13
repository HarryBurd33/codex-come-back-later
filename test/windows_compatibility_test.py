"""Cross-platform checks of the Windows collector with a synthetic package and mocked AppX registration."""
import hashlib
import json
import os
import shutil
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SHELL = os.environ.get("MARKER_TEST_POWERSHELL") or shutil.which("powershell") or shutil.which("pwsh")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def write_archive(path, entries):
    files = {}
    contents = bytearray()
    for member, data in entries.items():
        parts = member.split("/")
        parent = files
        for part in parts[:-1]:
            parent = parent.setdefault(part, {"files": {}})["files"]
        if isinstance(data, dict):
            parent[parts[-1]] = data
        else:
            parent[parts[-1]] = {"offset": str(len(contents)), "size": len(data)}
            contents.extend(data)
    raw = json.dumps({"files": files}, separators=(",", ":")).encode()
    pad = b"\0" * (-len(raw) % 4)
    length = len(raw) + len(pad)
    path.write_bytes(struct.pack("<4I", 4, length + 8, length + 4, len(raw)) + raw + pad + contents)
    return sha(raw)


@unittest.skipUnless(SHELL, "PowerShell 5.1+ required for Windows compatibility collector fixtures")
class WindowsCollectorTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp = Path(temp.name)
        self.root = self.temp / "sensitive-account-and-machine"
        self.resources = self.root / "app" / "resources"
        self.resources.mkdir(parents=True)
        self.exe = self.root / "app" / "ChatGPT.exe"
        self.exe.write_bytes(b"inert test file")
        self.index = b'<script type="module" src="/assets/17.a.js"></script>'
        self.entry = b"private fixture source"
        self.target = b"private bookmark and progress fixture"
        self.profile = {"build": "test-version", "app_entry": "webview/assets/17.a.js",
                        "index_sha256": sha(self.index), "app_entry_sha256": sha(self.entry),
                        "targets": [{"path": "webview/assets/async/01.a.js", "sha256": sha(self.target)}]}
        self.profiles = self.temp / "profile.json"
        self.profiles.write_text(json.dumps(self.profile))

    def report(self, scenario="registered"):
        # Use the actual collector functions, mock only the Windows registration provider.
        command = r"""
. $env:MARKER_COLLECTOR
$profiles = @(Get-Content -Raw -LiteralPath $env:MARKER_PINS | ConvertFrom-Json)
$script:queryCount = 0
function Get-AppxPackage {
    param([string]$Name)
    if ($Name -ne 'OpenAI.Codex') { throw 'Unexpected package query' }
    $script:queryCount++
    if ($env:MARKER_SCENARIO -eq 'missing') { return }
    if ($env:MARKER_SCENARIO -eq 'unavailable') { throw 'Access denied' }
    $version = if ($env:MARKER_SCENARIO -eq 'updated' -and $script:queryCount -eq 2) { '2.0.0.0' } else { '1.0.0.0' }
    [pscustomobject]@{ Name = $Name; PackageFamilyName = 'OpenAI.Codex_2p2nqsd0c76g0'; Version = $version
        InstallLocation = $env:MARKER_APP; PackageFullName = "OpenAI.Codex_${version}_x64__2p2nqsd0c76g0"; SignatureKind = 'Store'
        Architecture = 'X64'; Status = 'Ok' }
}
$exe = if ($env:MARKER_SCENARIO -eq 'explicit') { Join-Path (Join-Path $env:MARKER_APP app) 'ChatGPT.exe' }
Get-MarkerReport $exe $profiles | ConvertTo-Json -Depth 12 -Compress
"""
        env = dict(os.environ, MARKER_COLLECTOR=str(ROOT / "windows/Collect-MarkerCompatibility.ps1"),
                   MARKER_APP=str(self.root), MARKER_PINS=str(self.profiles), MARKER_SCENARIO=scenario)
        result = subprocess.run([SHELL, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command],
                                capture_output=True, text=True, timeout=30, env=env)
        self.assertEqual(result.returncode, 0, result.stderr)
        for sensitive in (str(self.root), "sensitive-account-and-machine", self.target.decode(), self.entry.decode()):
            self.assertNotIn(sensitive, result.stdout)
        return json.loads(result.stdout)

    def test_plain_resource_is_read_and_hashed(self):
        # Isolate the first failing stage without printing any local paths or file contents.
        data = bytes(range(256)) * 521
        (self.resources / "placeholder.bin").write_bytes(data)
        command = r"""
. $env:MARKER_COLLECTOR
function Get-FileHash { throw "The collector must work without this optional cmdlet." }
$Error.Clear()
$plain = Get-PlainFile $env:MARKER_APP "app/resources/placeholder.bin"
$record = Get-Artifact $env:MARKER_APP "app/resources/placeholder.bin" @()
$problem = if ($Error.Count) { @($Error[0].Exception.GetType().Name, $Error[0].InvocationInfo.ScriptLineNumber, $Error[0].FullyQualifiedErrorId) }
@{ found = [IO.File]::Exists($plain); state = $record.state; bytes = $record.bytes
   sha = $record.sha256; problem = $problem } | ConvertTo-Json -Compress
"""
        env = dict(os.environ, MARKER_COLLECTOR=str(ROOT / "windows/Collect-MarkerCompatibility.ps1"),
                   MARKER_APP=str(self.root))
        result = subprocess.run([SHELL, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command],
                                capture_output=True, text=True, timeout=30, env=env)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout),
                         {"found": True, "state": "read", "bytes": len(data),
                          "sha": sha(data), "problem": None})

    def test_split_archive_hashes_and_exact_match(self):
        write_archive(self.resources / "app.asar", {"package.json": b"{}"})
        archive = self.resources / "webview.asar"
        header = write_archive(archive, {"webview/index.html": self.index, "webview/assets/17.a.js": self.entry,
                                         "webview/assets/async/01.a.js": self.target})
        report = self.report()
        self.assertEqual(report["package"]["signatureKind"], "Store")
        self.assertEqual(report["findings"], ["windows-native-acceptance-pending"])
        files = {item["file"]: item for item in report["artifacts"]}
        self.assertEqual(files["app/resources/app.asar"]["asar"]["rendererLayouts"], [])
        self.assertEqual(files["AppxManifest.xml"]["state"], "absent")
        item = files["app/resources/webview.asar"]
        self.assertEqual(item["sha256"], sha(archive.read_bytes()))
        self.assertEqual(item["asar"]["headerSha256"], header)
        layout, = item["asar"]["rendererLayouts"]
        self.assertEqual(layout["entryScripts"], [{"member": "webview/assets/17.a.js", "sha256": sha(self.entry)}])
        comparison, = layout["comparisons"]
        self.assertTrue(comparison["allTargetBytesMatch"])
        self.assertEqual(comparison["matched"], 3)

    def test_flat_layout_changed_entry_and_unpacked_target(self):
        write_archive(self.resources / "app.asar", {"index.html": self.index, "assets/17.a.js": b"changed",
                      "assets/async/01.a.js": {"unpacked": True, "size": 10}})
        report = self.report("explicit")
        self.assertIsNone(report["package"])
        self.assertIn("renderer-requires-version-specific-review", report["findings"])
        item, = [f for f in report["artifacts"] if f["file"] == "resources/app.asar"]
        layout, = item["asar"]["rendererLayouts"]
        self.assertEqual(layout["indexMember"], "index.html")
        comparison, = layout["comparisons"]
        self.assertFalse(comparison["allTargetBytesMatch"])
        self.assertEqual(comparison["different"], ["assets/17.a.js"])
        self.assertEqual(comparison["missingOrUnpacked"], ["assets/async/01.a.js"])

    def test_malformed_archive_and_changed_package(self):
        (self.resources / "app.asar").write_bytes(b"12345678")
        report = self.report("updated")
        self.assertIn("renderer-index-unavailable", report["findings"])
        self.assertIn("package-changed-during-read", report["findings"])
        self.assertIn("unsupported-or-unreadable-header-or-member", [f.get("asarState") for f in report["artifacts"]])

    def test_preparation_uses_only_a_matched_approved_archive(self):
        self.profile["build"] = "33106"
        self.profiles.write_text(json.dumps(self.profile))
        write_archive(self.resources / "app.asar", {"index.html": self.index, "assets/17.a.js": self.entry,
                                                   "assets/async/01.a.js": self.target})
        valid = self.report("explicit")
        archive = next(f for f in valid["artifacts"] if f["file"] == "resources/app.asar")
        path = self.temp / "report.json"
        path.write_text(json.dumps(valid))
        command = r"""
. $env:MARKER_COLLECTOR
. $env:MARKER_PREP -ReportPath $env:MARKER_REPORT
$report = Get-Content -Raw -LiteralPath $env:MARKER_REPORT | ConvertFrom-Json
$good = Select-MarkerSource $report $env:MARKER_EXE
$tests = @{}
$tests.build = $good.Build
$tests.sha = $good.Digest
try { Get-OverlayDestination (Join-Path $good.Root 'danger') $good.Root; $tests.install = 'accepted' }
catch { $tests.install = 'rejected' }
try { Get-OverlayDestination $env:MARKER_EXE $good.Root; $tests.exists = 'accepted' }
catch { $tests.exists = 'rejected' }
$row = @($report.artifacts | Where-Object { $_.file -eq 'resources/app.asar' })[0]
$row.file = '../outside'
try { Select-MarkerSource $report $env:MARKER_EXE; $tests.escape = 'accepted' }
catch { $tests.escape = 'rejected' }
$row.file = 'resources/app.asar'
$row.asar.rendererLayouts[0].comparisons[0].allTargetBytesMatch = $false
try { Select-MarkerSource $report $env:MARKER_EXE; $tests.match = 'accepted' }
catch { $tests.match = 'rejected' }
$tests | ConvertTo-Json -Compress
"""
        env = dict(os.environ, MARKER_COLLECTOR=str(ROOT / "windows/Collect-MarkerCompatibility.ps1"),
                   MARKER_PREP=str(ROOT / "windows/Prepare-MarkerRenderer.ps1"),
                   MARKER_REPORT=str(path), MARKER_EXE=str(self.exe))
        result = subprocess.run([SHELL, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command],
                                capture_output=True, text=True, timeout=30, env=env)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), {"build": "33106", "sha": archive["sha256"],
                         "install": "rejected", "exists": "rejected", "escape": "rejected", "match": "rejected"})

    def test_missing_and_denied_package(self):
        for scenario, finding in (("missing", "package-not-found"), ("unavailable", "package-query-unavailable")):
            with self.subTest(scenario=scenario):
                report = self.report(scenario)
                self.assertEqual(report["findings"], [finding])
                self.assertEqual(report["artifacts"], [])

    def test_reparse_redirect_is_never_read(self):
        sensitive = self.temp / "private"
        sensitive.write_bytes(b"private")
        try:
            (self.resources / "app.asar").symlink_to(sensitive)
        except (OSError, NotImplementedError):
            self.skipTest("fixture cannot create a symlink")
        report = self.report()
        row, = [f for f in report["artifacts"] if f["file"] == "app/resources/app.asar"]
        self.assertEqual(row, {"file": "app/resources/app.asar", "state": "unreadable"})


if __name__ == "__main__":
    unittest.main()

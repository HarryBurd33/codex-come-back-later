"""Build an archive-relative Marker renderer overlay from reviewed local source."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess

from asar_read import Asar
import progress_composer

ROOT = Path(__file__).resolve().parents[1]
TARGET_MODULES = {
    '27194': ['cojq', 'oprL'] + ['seW7'] * 9,
    '30866': ['oprL'] + ['seW7'] * 6 + ['uZSj'],
    '33106': ['YxQ8', 'oprL'] + ['seW7'] * 4,
}
RUNTIME_FILES = ('state.mjs', 'browser-store.mjs', 'runtime.mjs', 'request-progress.mjs',
                 'host-progress.mjs', 'progress-view.mjs', 'progress-runtime.mjs', 'progress.css')
PORTABLE_BUILDS = ('30866', '33106')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def file_digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def member_name(canonical, prefix):
    if not canonical.startswith('webview/'):
        raise ValueError(f'Unsupported renderer path: {canonical}')
    return prefix + canonical.removeprefix('webview/')


def read_inputs(archive, expected, prefix):
    targets = expected['targets']
    modules = sorted(module for target in targets for module in target['modules'])
    if modules != TARGET_MODULES[expected['build']]:
        raise ValueError('Incomplete patch targets')
    pinned = {'webview/index.html': expected['index_sha256'], expected['app_entry']: expected['app_entry_sha256']}
    pinned.update({target['path']: target['sha256'] for target in targets})
    if len(pinned) != len(targets) + 2:
        raise ValueError('Duplicate renderer paths')
    sources = {}
    for path, fingerprint in pinned.items():
        name = member_name(path, prefix)
        try:
            data = archive.read(name, max_size=64 * 1024 * 1024)
        except (KeyError, ValueError) as error:
            raise ValueError(f'Renderer member unavailable: {name}') from error
        if digest(data) != fingerprint:
            raise ValueError(f'Renderer source differs: {name}')
        sources[path] = data
    return sources


def render(expected, sources):
    """Transform only verified bytes, using canonical paths shared by every platform."""
    build = expected['build']
    replacements = {}
    for target in expected['targets']:
        path = target['path']
        data = sources[path]
        source = data.decode('utf-8')
        payload = {'source': source, 'modules': target['modules'], 'build': build}
        if path == progress_composer.COMPOSER_PATHS[build]:
            payload['source'] = progress_composer.transform(data, build).decode('utf-8')
        if build != '27194':
            payload.update(path=path, rawSource=source)
        result = subprocess.run(['node', str(ROOT / 'scripts/patch_chunk.mjs')],
                                input=json.dumps(payload).encode('utf-8'), capture_output=True, timeout=60)
        if result.returncode:
            raise ValueError(f"Patch failed for {path}: {result.stderr[:700].decode('utf-8', 'replace')}")
        replacements[path] = json.loads(result.stdout)['source'].encode('utf-8')
    index = sources['webview/index.html']
    app_url = '/' + expected['app_entry'].removeprefix('webview/')
    anchor = f'<script type="module" src="{app_url}">'.encode()
    if index.count(anchor) != 1 or index.count(b'</head>') != 1:
        raise ValueError('Unexpected renderer bootstrap or stylesheet insertion point')
    replacements['webview/index.html'] = index.replace(
        anchor, b'<script type="module" src="/assets/come-back-later/bootstrap.mjs">').replace(
        b'</head>', b'<link rel="stylesheet" href="/assets/come-back-later/progress.css"></head>')
    replacements['webview/assets/come-back-later/bootstrap.mjs'] = (
        'import "./runtime.mjs";\nimport "./progress-runtime.mjs";\nawait import(' + json.dumps(app_url) + ');\n'
    ).encode()
    for name in RUNTIME_FILES:
        replacements['webview/assets/come-back-later/' + name] = (ROOT / 'src' / name).read_bytes()
    return replacements


def build_package_overlay(archive, expected):
    """The native macOS builder has already identified its webview/ archive layout."""
    return render(expected, read_inputs(archive, expected, 'webview/'))


def publish(output, files, manifest):
    # mkdir is exclusive even if another builder completes between verification and publish.
    output.mkdir()
    try:
        for name, data in files.items():
            path = output / 'overlay' / name
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open('xb') as stream:
                stream.write(data)
            if file_digest(path) != manifest['outputs'][name]:
                raise ValueError(f'Overlay readback differs: {name}')
        # The manifest is the completion record and is written after readback.
        with (output / 'manifest.json').open('x', encoding='utf-8', newline='\n') as stream:
            json.dump(manifest, stream, indent=2, sort_keys=True)
            stream.write('\n')
    except BaseException:
        shutil.rmtree(output)
        raise


def build_portable(archive_path, build, output, expected_archive_hash=None):
    if output.exists() or output.is_symlink():
        raise ValueError('Output already exists. Choose a new directory.')
    if build not in PORTABLE_BUILDS:
        raise ValueError('Unsupported portable reference build')
    if expected_archive_hash is not None and not re.fullmatch('[0-9a-fA-F]{64}', expected_archive_hash):
        raise ValueError('Expected a 64-digit hexadecimal archive SHA-256')
    archive_hash = file_digest(archive_path)
    if expected_archive_hash is not None and archive_hash != expected_archive_hash.lower():
        raise ValueError('Input archive differs from the compatibility report')
    expected = json.loads((ROOT / 'compatibility' / f'build-{build}.json').read_bytes())
    archive = Asar(archive_path)
    matches, errors = [], []
    for prefix in ('webview/', ''):
        try:
            matches.append((prefix, read_inputs(archive, expected, prefix)))
        except ValueError as error:
            errors.append(str(error))
    if len(matches) != 1:
        detail = 'multiple matching layouts' if matches else ', '.join(errors)
        raise ValueError(f'Expected one exact build-{build} renderer: {detail}')
    prefix, sources = matches[0]
    files = {member_name(path, prefix): data for path, data in render(expected, sources).items()}
    if file_digest(archive_path) != archive_hash:
        raise ValueError('Input archive changed during the build')
    manifest = {
        'schema': 'codex-marker-renderer-overlay/v1', 'referenceBuild': build,
        'archiveSha256': archive_hash, 'rendererPrefix': prefix,
        'inputs': {member_name(path, prefix): digest(data) for path, data in sources.items()},
        'outputs': {name: digest(data) for name, data in files.items()},
    }
    publish(output, files, manifest)
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path, required=True, help='Readable local ASAR selected by the compatibility report')
    parser.add_argument('--archive-sha256', help='Whole archive SHA-256 from the same report')
    parser.add_argument('--build', choices=PORTABLE_BUILDS, required=True, help='Matching reference build')
    parser.add_argument('--output', type=Path, required=True, help='New directory with an existing parent')
    args = parser.parse_args()
    try:
        result = build_portable(args.archive, args.build, args.output, args.archive_sha256)
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        parser.exit(1, f'Renderer build failed: {error}\n')
    print(f"Built {len(result['outputs'])} renderer files. Manifest: {args.output / 'manifest.json'}")


if __name__ == '__main__':
    main()

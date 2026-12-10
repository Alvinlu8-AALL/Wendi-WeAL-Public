#!/usr/bin/env python3
"""Build the WeAL management sidecar from the pinned workspace on macOS."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import tempfile


CORE = Path(__file__).resolve().parents[1] / 'weal-core'
TARGETS = {'arm64': ('aarch64-apple-darwin', 'arm64'), 'x64': ('x86_64-apple-darwin', 'x86_64')}
MINIMUM = '13.0'
WINDOWS_COMPONENTS = (
    'WERC_WORKER_SHA256', 'WERC_SQLCIPHER_WORKER_SHA256',
    'WERC_MESSAGE_HOST_SHA256', 'WERC_VOICE_CODEC_SHA256', 'WERC_EMOTICON_CODEC_SHA256',
)


def verify_binary(binary, cpu):
    arches = subprocess.check_output(['xcrun', 'lipo', '-archs', binary], text=True).split()
    if arches != [cpu]:
        raise ValueError(f'Built sidecar architecture is {arches}; expected {cpu}')
    loads = subprocess.check_output(['xcrun', 'vtool', '-show-build', binary], text=True)
    versions = re.findall(r'^\s*minos\s+(\d+(?:\.\d+)*)\s*$', loads, re.MULTILINE)
    def parts(version):
        return tuple(int(part) for part in (version + '.0.0').split('.')[:3])

    if not re.search(r'^\s*platform\s+MACOS\s*$', loads, re.MULTILINE):
        raise ValueError('Built sidecar is not a macOS binary')
    if not versions or any(parts(version) > parts(MINIMUM) for version in versions):
        raise ValueError(f'Built sidecar requires macOS {versions}; expected {MINIMUM} or earlier')


def require_portable_provider():
    exports = (CORE / 'crates/wechat-win/src/lib.rs').read_text()
    if not re.search(r'^#\[cfg\(windows\)\]\s+pub mod managed_messages;', exports, re.MULTILINE):
        return
    provider_import = 'use werc_wechat_win::managed_messages::ManagedWindowsWechatProvider;'
    for name in ('crates/local-host/src/lib.rs', 'apps/desktop/src-tauri/src/lib.rs'):
        lines = (CORE / name).read_text().splitlines()
        if any(line == provider_import and (i == 0 or not lines[i - 1].startswith('#[cfg('))
               for i, line in enumerate(lines)):
            raise ValueError(f'{name} unconditionally imports the Windows-only managed provider. '
                             'The macOS management sidecar requires a platform-neutral host.')


def build(args):
    if platform.system() != 'Darwin':
        raise ValueError('Build this sidecar on macOS with Apple Command Line Tools')
    require_portable_provider()
    if not (CORE / 'dist/index.html').is_file():
        raise ValueError('Build the pinned frontend first with npm --prefix weal-core run build')
    out = args.out.resolve()
    if out.exists():
        raise FileExistsError(f'Choose an unused output directory: {out}')
    target_dir = args.target_dir.resolve()
    target, cpu = TARGETS[args.arch]
    config = json.loads((CORE / 'apps/desktop/src-tauri/tauri.weal.conf.json').read_text())
    config['bundle'].update({'active': False, 'targets': []})
    environment = os.environ.copy()
    for variable in WINDOWS_COMPONENTS:
        environment.pop(variable, None)
    environment['TAURI_CONFIG'] = json.dumps(config)
    environment['MACOSX_DEPLOYMENT_TARGET'] = MINIMUM
    environment['CARGO_TARGET_DIR'] = str(target_dir)
    # A supplied Rustup toolchain overrides the repository's Windows target setup.
    command = [args.cargo.absolute()]
    if args.toolchain:
        command.append('+' + args.toolchain)
    command.extend(['build', '--locked', '--release', '-p', 'werc-desktop', '--bin', 'werc-desktop',
                    '--features', 'custom-protocol', '--target', target])
    subprocess.run(command, cwd=CORE, env=environment, check=True)

    binary = target_dir / target / 'release/werc-desktop'
    verify_binary(binary, cpu)
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.weal-management-', dir=out.parent) as tmp:
        staged = Path(tmp) / 'native-core'
        staged.mkdir()
        executable = staged / 'WeALService'
        shutil.copyfile(binary, executable)
        executable.chmod(0o755)
        for source in (CORE / 'LICENSE', CORE / 'licenses/THIRD-PARTY-NOTICES.md'):
            shutil.copyfile(source, staged / source.name)
        files = []
        for file in sorted(staged.iterdir()):
            with file.open('rb') as stream:
                digest = hashlib.file_digest(stream, 'sha256').hexdigest()
            files.append({'path': file.name, 'sha256': digest})
        manifest = {'product': 'WeAL Service', 'executable': executable.name,
                    'upstream': 'WeRC ' + config['version'], 'platform': f'darwin-{args.arch}',
                    'minimum_macos': MINIMUM, 'files': files}
        (staged / 'weal-build.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
        staged.rename(out)
    print(out)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--arch', choices=TARGETS, required=True)
    parser.add_argument('--cargo', type=Path, required=True)
    parser.add_argument('--toolchain', help='Rustup toolchain that has the chosen Apple target installed')
    parser.add_argument('--target-dir', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True, help='Unused output directory for native-core')
    build(parser.parse_args())

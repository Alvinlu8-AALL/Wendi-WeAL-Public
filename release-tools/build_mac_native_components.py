"""Compile WeAL's Mac components without building an app or loading a component."""
import argparse
import hashlib
import json
from pathlib import Path
import platform
import subprocess
import sys
from datetime import datetime, timezone

import build_native_macos as native


def sha256(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def build(output, arch):
    output.mkdir(parents=True, exist_ok=False)
    contents = output / 'Contents'
    frameworks = contents / 'Frameworks'
    binaries = contents / 'Resources/bin'
    frameworks.mkdir(parents=True)
    binaries.mkdir(parents=True)
    steps = [
        ('receive', lambda: native.build_receive_library(frameworks / native.RECEIVE_LIBRARY, arch)),
        ('capture', lambda: native.build_capture_library(frameworks / native.CAPTURE_LIBRARY, arch)),
        ('loader', lambda: native.build_loader_library(frameworks / native.LOADER_LIBRARY, arch)),
        ('session_host', lambda: native.install_personal_host(contents, arch)),
        ('access', lambda: native.build_weal_access(binaries / 'weal-access.node', arch)),
    ]
    report = {
        'kind': 'compile-only', 'architecture': arch, 'deployment_target': 'macOS 13.0',
        'started_at': datetime.now(timezone.utc).isoformat(),
        'machine': platform.machine(), 'macos': platform.mac_ver()[0],
        'source_commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=native.ROOT, text=True).strip(),
        'components_executed': False, 'wechat_accessed': False,
        'messaging_verified': False, 'application_packaged': False,
        'steps': [], 'artifacts': [],
    }
    inputs = list((native.ROOT / 'weal/native/macos').rglob('*'))
    inputs += list((native.ROOT / 'release-tools/mac-package').glob('weal-*'))
    inputs += [Path(__file__), native.ROOT / 'release-tools/build_native_macos.py',
               native.ROOT / 'release-tools/mac-selected-message.m']
    report['source_sha256'] = {str(p.relative_to(native.ROOT)): sha256(p)
        for p in sorted(inputs) if p.is_file() and p.suffix in {'.m', '.mm', '.h', '.inc', '.py'}}
    try:
        for name, action in steps:
            print(f'Building {arch} {name}', flush=True)
            step = {'component': name, 'compiled': False}
            report['steps'].append(step)
            action()
            step['compiled'] = True
        for file in sorted(contents.rglob('*')):
            if not file.is_file():
                continue
            artifact = {'path': str(file.relative_to(output)), 'sha256': sha256(file)}
            if file.suffix != '.json':
                artifact['architectures'] = subprocess.check_output(
                    ['lipo', '-archs', str(file)], text=True).strip()
                artifact['load_commands'] = subprocess.check_output(
                    ['otool', '-l', str(file)], text=True)
                artifact['dependencies'] = subprocess.check_output(
                    ['otool', '-L', str(file)], text=True)
            report['artifacts'].append(artifact)
        report['compiled'] = True
    except subprocess.CalledProcessError as error:
        report['compiled'] = False
        report['failed_command'] = [str(item) for item in error.cmd]
        report['exit_code'] = error.returncode
        raise
    finally:
        report['finished_at'] = datetime.now(timezone.utc).isoformat()
        (output / 'build.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    return output / 'build.json'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, required=True, help='New output directory')
    parser.add_argument('--arch', choices=['arm64', 'x64'], required=True)
    options = parser.parse_args()
    if sys.platform != 'darwin':
        parser.error('This component build requires macOS and Xcode command line tools.')
    print(build(options.out.resolve(), options.arch))

"""Remove one explicitly marked validation scratch tree, never app data."""
import argparse
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess

MARKER = '.weal-validation-scratch.json'


def overlaps(a, b):
    return a == b or a in b.parents or b in a.parents


def production_paths():
    home = Path.home()
    paths = [Path('/Applications'), home / 'Applications',
             home / 'Library/Application Support/WeALPublic',
             home / 'Library/Application Support/WendiPublic',
             home / 'Library/Keychains', home / 'Library/Containers',
             home / 'Library/Group Containers',
             Path(__file__).resolve().parent.parent]
    config = home / 'Library/Application Support/WeALPublic/workspace/mac-native-client.json'
    if config.exists():
        record = json.loads(config.read_text())
        for value in [record.get('source'), (record.get('prepared') or {}).get('bundle')]:
            if value:
                paths.append(Path(value))
    return paths


def running_files():
    processes = subprocess.check_output(['ps', '-axo', 'pid=,comm='], text=True)
    prefixes = ('/Applications/WeChat.app/', '/Applications/WeAL 公开版.app/',
                '/Applications/温迪 公开版.app/')
    pids = [line.strip().split(None, 1)[0] for line in processes.splitlines()
            if len(line.strip().split(None, 1)) == 2
            and line.strip().split(None, 1)[1].startswith(prefixes)]
    if not pids:
        return []
    result = subprocess.run(['/usr/sbin/lsof', '-nP', '-F', 'n', '-p', ','.join(pids)],
                            capture_output=True, text=True, timeout=20)
    if result.returncode not in (0, 1):
        raise ValueError('Unable to inspect current application dependencies')
    return [Path(line[1:]) for line in result.stdout.splitlines() if line.startswith('n/')]


def validate(root, protected, active):
    root = Path(root).absolute()
    if root.is_symlink() or not root.is_dir():
        raise ValueError('Scratch root must be a real directory')
    resolved = root.resolve(strict=True)
    info = resolved.stat()
    if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) & 0o022:
        raise ValueError('Scratch root must be private and owned by this user')
    for path in protected:
        if overlaps(resolved, Path(path).resolve()):
            raise ValueError('Scratch root overlaps protected data')
    for path in active:
        dependency = Path(path).resolve()
        # lsof also reports / and parent working directories. Keeping a parent
        # directory open does not depend on every scratch child within it.
        if dependency == resolved or resolved in dependency.parents:
            raise ValueError('Scratch tree contains a running dependency')
    marker = resolved / MARKER
    if marker.is_symlink() or not marker.is_file() or marker.stat().st_size > 1024:
        raise ValueError('Missing private validation marker')
    if json.loads(marker.read_text()) != {'schema': 1, 'kind': 'weal-validation-scratch'}:
        raise ValueError('Unexpected validation marker')
    files = 0
    size = 0
    for path in resolved.rglob('*'):
        if path.is_symlink():
            raise ValueError('Scratch tree contains a link')
        if path.name.endswith(('.app', '.app.backup', '.enc', '.keychain-db')) or path.name in (
                'mac-native-client.json', 'mac-api.json', 'alwe.sqlite', 'weal-workspace-location.json'):
            raise ValueError('Scratch tree contains an application, credential or live configuration')
        if path.is_file():
            files += 1
            size += path.stat().st_size
    return {'files': files, 'bytes': size}


def cleanup(root, *, execute=False, protected=None, active=None):
    live_protected, live_active = protected is None, active is None
    protected = production_paths() if live_protected else protected
    active = running_files() if live_active else active
    report = validate(root, protected, active)
    if execute:
        # Re-read references immediately before deleting, including new processes.
        validate(root, production_paths() if live_protected else protected,
                 running_files() if live_active else active)
        shutil.rmtree(root)
    return {**report, 'removed': execute}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root', type=Path)
    parser.add_argument('--execute', action='store_true')
    args = parser.parse_args()
    print(json.dumps(cleanup(args.root, execute=args.execute)))

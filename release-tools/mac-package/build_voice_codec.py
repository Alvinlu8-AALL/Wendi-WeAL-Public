"""Build the owned Mac helper from the already pinned SILK C source and system AMR decoder."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build(root, output, arch, record_path=None):
    source = root / 'weal-core/native/silk'
    adapter = root / 'release-tools/mac-package/voice-codec.cpp'
    manifest = json.loads((source / 'SOURCE.json').read_text())
    for item in manifest['files']:
        if sha256(source / item['path']) != item['sha256']:
            raise ValueError('Pinned SILK source differs: ' + item['path'])
    files = sorted((source / 'src').glob('*.c'))
    cpu = {'arm64': 'arm64', 'x64': 'x86_64', 'x86_64': 'x86_64'}[arch]
    record = {'architecture': cpu, 'minimum_macos': '13.0', 'success': False,
              'source_archive_sha256': manifest['archive_sha256'],
              'source_manifest_sha256': sha256(source / 'SOURCE.json'),
              'adapter_source_sha256': sha256(adapter), 'c_sources': len(files),
              'commands': [], 'components_executed': False}
    output.parent.mkdir(parents=True, exist_ok=True)
    try:
        with TemporaryDirectory(prefix='weal-voice-', dir='/private/tmp') as scratch:
            scratch = Path(scratch)
            commands = [['xcrun', 'clang', '-std=c99', '-arch', cpu, '-mmacosx-version-min=13.0',
                         '-O2', '-DNDEBUG', '-DNO_ASM', '-fwrapv', '-I', str(source / 'interface'),
                         '-I', str(source / 'src'), '-c', str(file), '-o', str(scratch / (file.stem + '.o'))]
                        for file in files]
            def compile_one(command):
                result = subprocess.run(command, capture_output=True, text=True)
                return {'command': command, 'exit_code': result.returncode, 'log': result.stdout + result.stderr}
            with ThreadPoolExecutor(max_workers=4) as workers:
                record['commands'] = list(workers.map(compile_one, commands))
            if any(item['exit_code'] for item in record['commands']):
                raise RuntimeError('SILK C compilation failed; see build record')
            link = ['xcrun', 'clang++', '-std=c++17', '-arch', cpu, '-mmacosx-version-min=13.0',
                    '-O2', '-Wall', '-Wextra', '-Werror', '-I', str(source / 'interface'), str(adapter),
                    *map(str, sorted(scratch.glob('*.o'))), '-framework', 'AudioToolbox', '-o', str(output)]
            item = compile_one(link); record['commands'].append(item)
            if item['exit_code']:
                raise RuntimeError('Mac voice helper link failed; see build record')
        record['binary_sha256'] = sha256(output)
        record['success'] = True
    finally:
        if record_path:
            record_path.write_text(json.dumps(record, indent=2) + '\n')
    return record


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--arch', choices=['arm64', 'x64'], required=True)
    parser.add_argument('--record', type=Path)
    args = parser.parse_args()
    result = build(Path(__file__).resolve().parents[2], args.out.resolve(), args.arch,
                   args.record.resolve() if args.record else None)
    print(json.dumps({key: result[key] for key in ('success', 'architecture', 'c_sources', 'binary_sha256')}))

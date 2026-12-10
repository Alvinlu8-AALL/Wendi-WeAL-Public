"""Exercise the cache adapter with owned material, buffers and account jobs only."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def run(output):
    output.mkdir(parents=True, exist_ok=False)
    sources = ['release-tools/mac-native-emoticon-cache-fixture.mm',
               'weal/native/macos/capture/public_emoticon.mm']
    dependencies = ['weal/native/macos/capture/native_emoticon_cache.mm',
                    'weal/native/macos/capture/native_emoticon_cache.h',
                    'weal/native/macos/capture/native_emoticon_cache_270645_fingerprints.inc',
                    'weal/native/macos/capture/native_download.h',
                    'weal/native/macos/capture/native_emoticon.h',
                    'weal/native/macos/capture/native_message_store.h',
                    'weal-core/tests/fixtures/owned-received-emoticon.wxgf',
                    'release-tools/test_mac_emoticon_cache.py']
    hashes = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in sources + dependencies}
    executable = output / 'owned-emoticon-cache'
    command = ['xcrun', 'clang++', '-std=c++17', '-arch', 'arm64', '-mmacosx-version-min=13.0',
               '-fobjc-arc', '-fblocks', '-O2', '-Wall', '-Wextra', '-Werror',
               *[str(ROOT / name) for name in sources], '-framework', 'Foundation',
               '-framework', 'ImageIO', '-framework', 'CoreGraphics', '-lcurl', '-o', str(executable)]
    record = {'source_commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
              'source_sha256': hashes, 'compile_command': command, 'success': False,
              'real_wechat_executed': False, 'real_user_cache_accessed': False, 'account_material_extracted': False}
    try:
        compiled = subprocess.run(command, capture_output=True, text=True, timeout=60)
        (output / 'compile.log').write_text(compiled.stdout + compiled.stderr)
        record['compile_exit_code'] = compiled.returncode
        compiled.check_returncode()
        record['binary_sha256'] = hashlib.sha256(executable.read_bytes()).hexdigest()
        executed = subprocess.run([str(executable), str(ROOT / 'weal-core/tests/fixtures/owned-received-emoticon.wxgf')],
                                  capture_output=True, text=True, timeout=30)
        (output / 'run.log').write_text(executed.stdout + executed.stderr)
        record['run_exit_code'] = executed.returncode
        executed.check_returncode()
        record['fixture'] = json.loads(executed.stdout)
        record['sources_stable'] = all(hashlib.sha256((ROOT / name).read_bytes()).hexdigest() == expected
                                       for name, expected in hashes.items())
        if not record['sources_stable']:
            raise ValueError('Product or fixture sources changed during validation')
        record['success'] = True
        print(executed.stdout, end='')
    finally:
        (output / 'result.json').write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, required=True)
    run(parser.parse_args().out.resolve())

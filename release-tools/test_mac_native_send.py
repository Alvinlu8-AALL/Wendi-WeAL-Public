"""Exercise only owned request/callback/receipt objects; never load WeChat."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--out', type=Path, required=True)
args = parser.parse_args()
out = args.out.resolve()
out.mkdir(parents=True, exist_ok=False)
binary = out / 'native-send-fixture'
command = ['xcrun', 'clang++', '-std=c++17', '-fobjc-arc', '-fblocks', '-arch', 'arm64',
           '-mmacosx-version-min=13.0', '-O2', '-Wall', '-Wextra', '-Werror',
           str(ROOT / 'release-tools/mac-native-send-fixture.mm'),
           str(ROOT / 'weal/native/macos/capture/send_gate.mm'),
           str(ROOT / 'weal/native/macos/capture/task_ledger.mm'),
           '-lsqlite3', '-framework', 'Foundation', '-o', str(binary)]
record = {'source_commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
          'synthetic_only': True, 'wechat_loaded': False, 'native_submit_executed': False,
          'success': False, 'compile_command': command}
try:
    build = subprocess.run(command, text=True, capture_output=True)
    (out / 'compiler.log').write_text(build.stdout + build.stderr)
    record['compile_exit_code'] = build.returncode
    build.check_returncode()
    record['binary_sha256'] = hashlib.sha256(binary.read_bytes()).hexdigest()
    run = subprocess.run([str(binary)], text=True, capture_output=True, timeout=30)
    (out / 'run.log').write_text(run.stdout + run.stderr)
    record['run_exit_code'] = run.returncode
    run.check_returncode()
    record['result'] = json.loads(run.stdout)
    record['success'] = True
finally:
    (out / 'result.json').write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(record['result'], ensure_ascii=False))

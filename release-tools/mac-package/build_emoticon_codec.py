"""Build the shared WXGF decoder and archive its corresponding source."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import zipfile


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run_build(command):
    result = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if result.returncode:
        print(result.stdout, file=sys.stderr)
        result.check_returncode()


def build(root, output, source_archive, arch):
    if output.resolve() == source_archive.resolve():
        raise ValueError('Decoder binary and source archive need distinct paths')
    for target in (output, source_archive):
        if target.exists() or target.is_symlink():
            raise FileExistsError(target)
    source = root / 'weal-core/native/emoticon-codec'
    manifests = {}
    for name in ('libde265-1.1.3', 'jbigkit-2.2'):
        upstream = source / 'source' / name
        manifest = upstream / 'SOURCE.json'
        contents = json.loads(manifest.read_text(encoding='utf-8'))
        for entry in contents['files']:
            if digest(upstream / entry['path']) != entry['sha256']:
                raise ValueError(f'Pinned decoder source differs: {name}/{entry["path"]}')
        manifests[name] = digest(manifest)

    cpu = {'arm64': 'arm64', 'x64': 'x86_64'}[arch]
    def developer_tool(name):
        return subprocess.check_output(['xcrun', '--find', name], text=True).strip()
    sdk = subprocess.check_output(['xcrun', '--sdk', 'macosx', '--show-sdk-path'], text=True).strip()
    with TemporaryDirectory(prefix='weal-emoticon-', dir='/private/tmp') as temporary:
        work = Path(temporary)
        compile_flags = ['-G', 'Ninja', '-DCMAKE_BUILD_TYPE=Release',
                         f'-DCMAKE_OSX_ARCHITECTURES={cpu}', '-DCMAKE_OSX_DEPLOYMENT_TARGET=13.0',
                         f'-DCMAKE_OSX_SYSROOT={sdk}', f'-DCMAKE_C_COMPILER={developer_tool("clang")}',
                         f'-DCMAKE_CXX_COMPILER={developer_tool("clang++")}',
                         f'-DCMAKE_AR={developer_tool("ar")}', f'-DCMAKE_RANLIB={developer_tool("ranlib")}']
        run_build(['cmake', '-S', source, '-B', work, *compile_flags])
        run_build(['cmake', '--build', work, '--target', 'werc-emoticon-codec', '--parallel', '4'])
        output.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(work / 'werc-emoticon-codec', output)
        output.chmod(0o755)
    source_archive.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(source_archive, 'x', compression=zipfile.ZIP_DEFLATED) as archive:
        for file in sorted(source.rglob('*')):
            if file.is_file():
                archive.write(file, file.relative_to(source).as_posix())
    return {'architecture': cpu, 'minimum_macos': '13.0', 'binary_sha256': digest(output),
            'source_archive_sha256': digest(source_archive), 'adapter_source_sha256': digest(source / 'codec.cpp'),
            'cmake_sha256': digest(source / 'CMakeLists.txt'), 'source_manifest_sha256': manifests}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--source-archive', type=Path, required=True)
    parser.add_argument('--arch', choices=['arm64', 'x64'], required=True)
    args = parser.parse_args()
    print(json.dumps(build(Path(__file__).resolve().parents[2], args.out, args.source_archive, args.arch)))

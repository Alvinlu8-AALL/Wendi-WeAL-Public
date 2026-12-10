"""Build the bundled offline speech engine for one Mac architecture."""
import hashlib
import json
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory


def build(root, cache, output, scratch, cpu):
    asr = root / 'weal-core/native/asr'
    # CMake's compiler-identification pass splits C_FLAGS on spaces in paths.
    source = scratch / 'whisper.cpp'
    build_dir = scratch / 'build'
    shutil.copytree(asr / 'whisper.cpp-1.9.5', source)
    model = json.loads((asr / 'MODEL.json').read_text())
    weights = cache / model['model']
    with weights.open('rb') as file:
        if weights.stat().st_size != model['bytes'] or hashlib.file_digest(file, 'sha256').hexdigest() != model['sha256']:
            raise ValueError('The speech model does not match the public release manifest')
    flags = ' '.join(shlex.quote('-ffile-prefix-map=' + str(p) + '=' + label)
                     for p, label in ((source, 'whisper.cpp'), (build_dir, 'build')))
    # Resolve the selected developer tools before CMake starts. An Intel CMake
    # can otherwise launch Apple's /usr/bin shims under Rosetta even when the
    # installed command-line tools only contain an arm64 libxcrun.
    def developer_tool(name):
        return subprocess.check_output(['xcrun', '--find', name], text=True).strip()
    sdk = subprocess.check_output(['xcrun', '--sdk', 'macosx', '--show-sdk-path'], text=True).strip()
    configure = ['cmake', '-S', source, '-B', build_dir, '-G', 'Ninja',
                 '-DCMAKE_SYSTEM_NAME=Darwin', '-DCMAKE_SYSTEM_PROCESSOR=' + cpu,
                 '-DCMAKE_OSX_ARCHITECTURES=' + cpu, '-DCMAKE_OSX_DEPLOYMENT_TARGET=13.0',
                 '-DCMAKE_OSX_SYSROOT=' + sdk,
                 '-DCMAKE_C_COMPILER=' + developer_tool('clang'),
                 '-DCMAKE_CXX_COMPILER=' + developer_tool('clang++'),
                 '-DCMAKE_AR=' + developer_tool('ar'), '-DCMAKE_RANLIB=' + developer_tool('ranlib'),
                 '-DCMAKE_BUILD_TYPE=Release', '-DBUILD_SHARED_LIBS=OFF',
                 '-DCMAKE_C_FLAGS=' + flags, '-DCMAKE_CXX_FLAGS=' + flags,
                 '-DGGML_NATIVE=OFF', '-DGGML_METAL=OFF', '-DGGML_BLAS=OFF', '-DGGML_OPENMP=OFF',
                 '-DGGML_ACCELERATE=ON', '-DGGML_BACKEND_DL=OFF', '-DWHISPER_COREML=OFF',
                 '-DWHISPER_BUILD_EXAMPLES=ON', '-DWHISPER_BUILD_TESTS=OFF', '-DWHISPER_BUILD_SERVER=OFF']
    if cpu == 'x86_64':
        configure.extend('-DGGML_' + feature + '=OFF' for feature in ('AVX', 'AVX2', 'FMA', 'F16C', 'BMI2'))
    subprocess.run(configure, check=True)
    subprocess.run(['cmake', '--build', build_dir, '--target', 'whisper-cli', '--parallel', '4'], check=True)
    output.mkdir(parents=True)
    (output / 'models').mkdir()
    binary = output / 'whisper-cli'
    shutil.copy2(build_dir / 'bin/whisper-cli', binary)
    subprocess.run(['/usr/bin/strip', '-x', binary], check=True)
    subprocess.run(['/usr/bin/codesign', '--force', '--sign', '-', binary], check=True)
    dependencies = subprocess.check_output(['otool', '-L', binary], text=True).splitlines()[1:]
    if any(not row.strip().startswith(('/usr/lib/', '/System/Library/')) for row in dependencies):
        raise ValueError('Speech engine has a non-system runtime dependency')
    shutil.copyfile(weights, output / 'models' / model['model'])


if __name__ == '__main__':
    with TemporaryDirectory(prefix='weal-asr-', dir='/private/tmp') as scratch:
        build(*(Path(p).resolve() for p in sys.argv[1:4]), Path(scratch), sys.argv[4])

"""Build and run the offscreen row identity control with the supplied Qt 5 frameworks."""
import argparse
import json
import os
from pathlib import Path
import platform
import subprocess
from tempfile import TemporaryDirectory

SOURCE = Path(__file__).resolve().parent / 'mac-qt-fixture/qt-row-identity.cpp'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--qt-include', required=True, type=Path,
                        help='Development headers directory containing QtCore, QtGui and QtWidgets')
    parser.add_argument('--qt-root', required=True, type=Path,
                        help='Qt 5.15.14 runtime containing lib/ and plugins/ (e.g. PyQt5/Qt5)')
    parser.add_argument('--arch', choices=('arm64', 'x86_64'), default=platform.machine())
    parser.add_argument('--report', type=Path)
    args = parser.parse_args()
    root = args.qt_root.resolve()
    libs = root / 'lib'
    plugins = root / 'plugins/platforms'
    frameworks = [libs / (name + '.framework') / 'Versions/5' / name
                  for name in ('QtWidgets', 'QtGui', 'QtCore')]
    required = [args.qt_include / 'QtGui/QAccessible', plugins / 'libqoffscreen.dylib', *frameworks]
    for path in required:
        if not path.is_file():
            parser.error(f'Missing Qt file: {path}')
    with TemporaryDirectory(prefix='weal-qt-row-') as tmp:
        binary = Path(tmp) / 'row-control'
        subprocess.run(['xcrun', 'clang++', '-std=c++17', '-Wall', '-Wextra', '-Werror',
                        '-arch', args.arch, '-I', args.qt_include.resolve(), SOURCE, *frameworks,
                        '-Xlinker', '-rpath', '-Xlinker', libs, '-o', binary], check=True)
        env = dict(os.environ, QT_PLUGIN_PATH=str(root / 'plugins'), QT_QPA_PLATFORM_PLUGIN_PATH=str(plugins))
        report = json.loads(subprocess.check_output([binary], env=env, text=True))
    if report['platform'] != 'offscreen' or report['qt_runtime'] != '5.15.14':
        raise RuntimeError('Unexpected Qt runtime or platform')
    report['architecture'] = args.arch
    report['macos'] = platform.mac_ver()[0]
    report['macos_build'] = subprocess.check_output(['/usr/bin/sw_vers', '-buildVersion'], text=True).strip()
    output = json.dumps(report, indent=2) + '\n'
    if args.report:
        args.report.write_text(output, encoding='utf-8')
    print(output, end='')


if __name__ == '__main__':
    main()

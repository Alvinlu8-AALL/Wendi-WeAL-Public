"""Statically verify, without launching, a macOS ZIP built by build_native_macos.py."""
import argparse
import json
import os
from pathlib import Path, PurePosixPath
import plistlib
import posixpath
import stat
import struct
import subprocess
from tempfile import TemporaryDirectory
import zipfile

from build_macos import ROOT, app_sources, digest, icon
from build_native_macos import LICENSE_FILES, RECEIVE_LIBRARY, RECEIVE_NOTICES, license_source


def require(condition, message):
    if not condition:
        raise ValueError(message)


def audit_archive(archive, markers):
    """Read every entry through its CRC. Report only paths when a check fails."""
    with zipfile.ZipFile(archive, metadata_encoding='utf-8') as z:
        names = set()
        symlinks = set()
        roots = {'温迪 公开版.app', 'WeAL 公开版.app', 'macOS-使用说明.md', 'MACOS-MESSAGE-INTERFACE.md'}
        patterns = [s.encode(enc) for s in markers for enc in ('utf-8', 'utf-16-le')]
        keep = max(map(len, patterns), default=1) - 1
        for entry in z.infolist():
            name = entry.filename.rstrip('/')
            p = PurePosixPath(name)
            require(p.parts and str(p) == name and p.parts[0] in roots and '..' not in p.parts
                    and '\\' not in name and name not in names, 'Unexpected archive path: ' + name)
            require(p.suffix.lower() not in {'.exe', '.dll', '.dpapi', '.sqlite', '.sqlite3', '.db', '.log', '.bak',
                                             '.pdb', '.keychain-db', '.key', '.p12', '.pfx'}
                    and p.name not in {'bot-config.json', 'personas.json', 'ai-connection.json', 'runtime.ndjson'}
                    and not p.name.startswith(('.env', '._')) and '.git' not in p.parts,
                    'Unexpected private or non-Mac asset: ' + name)
            names.add(name)
            require(not any(s in name for s in markers), 'Private marker in entry name')
            if stat.S_ISLNK(entry.external_attr >> 16):
                target = z.read(entry).decode()
                normalized = PurePosixPath(posixpath.normpath(posixpath.join(posixpath.dirname(name), target)))
                require(target and not target.startswith('/') and normalized.parts and normalized.parts[0] == p.parts[0],
                        'External link: ' + name)
                symlinks.add(name)
            elif not entry.is_dir():
                with z.open(entry) as file:
                    tail = b''
                    for chunk in iter(lambda: file.read(4 * 1024**2), b''):
                        data = tail + chunk
                        require(not any(pattern in data for pattern in patterns), 'Private marker in ' + name)
                        tail = data[-keep:] if keep else b''
        for name in names:
            require(not any(str(parent) in symlinks for parent in PurePosixPath(name).parents),
                    'Entry under a symbolic link: ' + name)
        return len(names)


def deployment_target(file, cpu):
    """Read LC_BUILD_VERSION or the older LC_VERSION_MIN_MACOSX without executing code."""
    magic = file.read(4)
    if magic in (b'\xca\xfe\xba\xbe', b'\xca\xfe\xba\xbf'):
        count = struct.unpack('>I', file.read(4))[0]
        require(0 < count <= 32, 'Invalid fat Mach-O header')
        entry = struct.Struct('>iiIII' if magic[-1] == 190 else '>iiQQII')
        slices = [entry.unpack(file.read(entry.size)) for _ in range(count)]
        match = next((s for s in slices if s[0] == cpu), None)
        require(match, 'Target architecture is missing: ' + file.name)
        file.seek(match[2]); magic = file.read(4)
    elif magic != b'\xcf\xfa\xed\xfe': return None
    require(magic == b'\xcf\xfa\xed\xfe', 'Expected a 64-bit Mach-O')
    image_cpu, _, _, count, size, _, _ = struct.unpack('<7I', file.read(28))
    require(cpu == image_cpu and 0 < count <= 8192 and size <= 32*1024**2, 'Wrong architecture or header: ' + file.name)
    commands = file.read(size)
    offset = 0
    for _ in range(count):
        command, length = struct.unpack_from('<II', commands, offset)
        require(8 <= length <= size-offset, 'Invalid Mach-O load command')
        if command == 0x32:  # LC_BUILD_VERSION
            platform, value = struct.unpack_from('<II', commands, offset+8)
            require(platform == 1, 'Expected a macOS binary: ' + file.name)
        elif command == 0x24:  # LC_VERSION_MIN_MACOSX
            value, = struct.unpack_from('<I', commands, offset+8)
        else:
            offset += length
            continue
        version = f'{value >> 16}.{value >> 8 & 0xff}'
        return version + (f'.{value & 0xff}' if value & 0xff else '')
    raise ValueError('Missing deployment target: '+file.name)


def deployment_targets(bundle, cpu):
    targets = {}
    for item in bundle.rglob('*'):
        if item.is_symlink() or not item.is_file(): continue
        if not (item.stat().st_mode & 0o111) and item.suffix not in ('.dylib', '.so', '.node'): continue
        with item.open('rb') as file: version = deployment_target(file, cpu)
        if version: targets[item] = version
    return targets


def version_tuple(version):
    numbers = tuple(int(x) for x in version.split('.'))
    return numbers + (0,)*(3-len(numbers))


def inspect_bundle(bundle, part, arch, expected):
    contents = bundle / 'Contents'
    resources = contents / 'Resources'
    info = plistlib.loads((contents / 'Info.plist').read_bytes())
    app_id = 'org.wendi.public.' + ('wendi' if part == 'dashboard' else 'weal')
    require(info['CFBundleIdentifier'] == app_id, 'Wrong bundle identifier: ' + part)
    if part == 'weal':
        require(bool(info.get('NSAppleEventsUsageDescription')), 'WeAL is missing its Automation purpose string')
    source = resources / 'app'
    actual = {item.relative_to(source).as_posix() for item in source.rglob('*') if item.is_file()}
    require(actual == expected.keys(), f'{part} payload differs from public inputs: {actual ^ expected.keys()}')
    for name, data in expected.items():
        item = source / name
        require(not item.is_symlink() and item.read_bytes() == data, 'Payload differs: ' + name)
    for name in LICENSE_FILES + (RECEIVE_NOTICES if part == 'weal' else ()):
        require((resources/'licenses'/name).read_bytes() == license_source(name).read_bytes(), 'Notice missing or modified: ' + name)
    image = 'bot-icon.png' if part == 'dashboard' else 'assets/alwe-icon.png'
    require((resources/info['CFBundleIconFile']).read_bytes() == icon(ROOT/part/'app'/image), 'Packaged icon differs')
    for link in (item for item in bundle.rglob('*') if item.is_symlink()):
        require(link.resolve(strict=True).is_relative_to(bundle), 'Broken or external link: ' + str(link))
    executable = contents / 'MacOS' / info['CFBundleExecutable']
    binaries = [executable, contents/'Frameworks/Electron Framework.framework/Versions/A/Electron Framework',
                resources/'python/bin/python3.13', resources/'python/lib/libpython3.13.dylib']
    if part == 'dashboard':
        binaries.extend([resources/'bin/wendi-video-frames',
                         next((resources/'python/lib/python3.13/site-packages/PIL').glob('_imaging.*.so'))])
    else:
        binaries.extend([resources/'bin/weal-access.node', resources/'bin/weal-session-host', resources/'asr/whisper-cli',
                         resources/'bin/weal-voice-codec', resources/'bin/werc-emoticon-codec', resources/'bin/weal-image-codec',
                         resources/'bin/werc-mcp-stdio',
                         contents/'Frameworks'/RECEIVE_LIBRARY,
                         contents/'Frameworks/libWeALCapture.dylib', contents/'Frameworks/libWeALLoader.dylib'])
        codec_source = ROOT/'weal-core/native/emoticon-codec'
        codec_licenses = resources/'licenses/werc-emoticon-codec'
        require((codec_licenses/'COPYING').read_bytes() == (codec_source/'COPYING').read_bytes(),
                'Emoticon decoder license differs')
        with zipfile.ZipFile(codec_licenses/'werc-emoticon-codec-source.zip') as source_zip:
            sources = {p.relative_to(codec_source).as_posix(): p for p in codec_source.rglob('*') if p.is_file()}
            require(set(source_zip.namelist()) == sources.keys(), 'Emoticon decoder source archive differs')
            for name, source_file in sources.items():
                require(source_zip.read(name) == source_file.read_bytes(), 'Emoticon decoder source differs: '+name)
        descriptor = json.loads((resources/'bin/weal-session-host.json').read_text())
        provider = ROOT/'weal/native/macos/session/personal_wechat.mm'
        has_personal_source = arch == 'arm64' and provider.is_file()
        require(descriptor == {'abi': 1, 'source': 'personal-wechat' if has_personal_source else None},
                'Personal session source declaration differs from build inputs')
        model = json.loads((ROOT/'weal-core/native/asr/MODEL.json').read_text())
        require(digest(resources/'asr/models'/model['model']) == model['sha256'], 'Incorrect speech model')
    cpu = {'arm64':'arm64', 'x64':'x86_64'}[arch]
    targets = deployment_targets(bundle, 0x100000c if arch == 'arm64' else 0x1000007)
    minimum = version_tuple(info['LSMinimumSystemVersion'])
    for binary, version in targets.items():
        require(version_tuple(version) <= minimum,
                f'{binary.name} requires macOS {version} but application declares {info["LSMinimumSystemVersion"]}')
    component_minimums = {b.relative_to(contents).as_posix():targets[b.resolve()] for b in binaries}
    subprocess.run(['/usr/bin/codesign', '--verify', '--deep', '--strict', bundle], check=True)
    sign = subprocess.check_output(['/usr/bin/codesign', '-dv', '--verbose=3', bundle], stderr=subprocess.STDOUT, text=True)
    return {'bundle_id': app_id, 'app_version': info['CFBundleShortVersionString'], 'payload_files': len(expected),
            'deployment_target': info['LSMinimumSystemVersion'], 'component_architecture': cpu,
            'machine_images_checked': len(targets), 'component_deployment_targets':component_minimums,
            'signature': 'ad-hoc' if 'Signature=adhoc' in sign else 'validated signature'}


def verify(archive, arch):
    dirs = ('dashboard/app', 'weal/app', 'docs/MACOS.md', 'docs/MACOS-MESSAGE-INTERFACE.md',
            'docs/MACOS-NOTICE.md', 'weal/native/macos', 'release-tools/build_native_macos.py',
            'release-tools/mac-package', 'release-tools/mac-selected-message.m',
            'weal-core/native/emoticon-codec', 'weal-core/native/silk',
            *LICENSE_FILES, *RECEIVE_NOTICES)
    subprocess.run(['git', 'diff', '--quiet', 'HEAD', '--', *dirs], cwd=ROOT, check=True)
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    markers = [s for s in os.environ.get('RELEASE_PRIVATE_MARKERS', '').split('|') if s]
    entries = audit_archive(archive, markers)
    expected = {part: dict(app_sources(part)) for part in ('dashboard', 'weal')}
    with TemporaryDirectory(prefix='weal-verify-') as stage:
        folder = Path(stage).resolve()
        subprocess.run(['/usr/bin/ditto', '-x', '-k', '--norsrc', '--noextattr', archive, folder], check=True)
        require((folder/'macOS-使用说明.md').read_bytes() == (ROOT/'docs/MACOS.md').read_bytes(), 'Packaged guide differs')
        require((folder/'MACOS-MESSAGE-INTERFACE.md').read_bytes() == (ROOT/'docs/MACOS-MESSAGE-INTERFACE.md').read_bytes(),
                'Packaged message-interface guide differs')
        bundles = {part: inspect_bundle(folder/(label+'.app'), part, arch, expected[part])
                   for part, label in [('dashboard','温迪 公开版'), ('weal','WeAL 公开版')]}
    return {'file':archive.name, 'bytes':archive.stat().st_size, 'sha256':digest(archive),
            'payload_source_revision':revision, 'zip_entries':entries, 'private_markers_supplied':len(markers),
            'bundles':bundles}


if __name__ == '__main__':
    args = argparse.ArgumentParser()
    args.add_argument('archive', type=Path)
    args.add_argument('--arch', choices=('arm64','x64'), required=True)
    args.add_argument('--report', type=Path)
    opts = args.parse_args()
    record = json.dumps(verify(opts.archive, opts.arch), ensure_ascii=False, indent=2) + '\n'
    if opts.report: opts.report.write_text(record, encoding='utf-8')
    print(record, end='')

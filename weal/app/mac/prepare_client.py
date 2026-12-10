"""Prepare a separate, local development client; never install or launch it.

This module is not called by discovery, connection checks, or application import.
The caller must explain re-signing/login implications and obtain the user's
approval before prepare_copy. It does not access user containers or login data.
The copied Tencent client must not be put into a public WeAL distribution.
"""
import argparse
import ctypes
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import stat
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory

from native_image import Image, ImageError, require

CORE = 'Contents/Resources/wechat.dylib'
MAIN = 'Contents/MacOS/WeChat'
LOAD_HOST = 'Contents/Frameworks/ld/libwxld.dylib'
COMPONENT_DIR = 'Contents/Frameworks/WeAL'
COMPONENTS = ('libWeALReceive.dylib', 'libWeALCapture.dylib', 'libWeALLoader.dylib')
LOAD_NAME = '@loader_path/../WeAL/libWeALLoader.dylib'
LOADING_POLICY = 'main-only-with-helper-library-validation-v1'
LOADING_HELPERS = {
    'WeChatHelper': 'com.tencent.xinWeChat.WeChatHelper',
    'XPlayer': 'com.tencent.xinWeChat.xplayer',
}
HELPER_ENTITLEMENTS = {'com.apple.security.cs.disable-library-validation': True}
PROFILE_FILE = Path(__file__).with_name('native-profiles.json')
SOURCE_REQUIREMENT = ('anchor apple generic and identifier "com.tencent.xinWeChat" '
                      'and certificate leaf[subject.OU] = "5A4RE8SF68"')
# These affect only the copy's main executable, not the original application.
# Keep sandbox, app-group and keychain entitlements verbatim; do not assume an
# ad-hoc signature grants access to Tencent's existing groups or keychain items.
LOCAL_ENTITLEMENTS = {
    'com.apple.security.cs.disable-library-validation': True,
    'com.apple.security.cs.allow-unsigned-executable-memory': True,
    'com.apple.security.cs.disable-executable-page-protection': True,
}
COMPANION_READ_ENTITLEMENT = 'com.apple.security.temporary-exception.files.absolute-path.read-only'


def run(arguments):
    return subprocess.run([str(x) for x in arguments], check=True, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, timeout=180).stdout


def file_hash(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def internal_file(bundle, relative):
    path = bundle / relative
    resolved = path.resolve(strict=True)
    require(bundle in resolved.parents and resolved.is_file(), 'bundle_path')
    return path


def source_profile(build):
    catalog = json.loads(PROFILE_FILE.read_text(encoding='utf-8'))
    require(isinstance(catalog, dict) and catalog.get('schema') == 1 and
            catalog.get('architecture') == 'arm64' and isinstance(catalog.get('profiles'), list),
            'profile_catalog')
    matches = [p for p in catalog['profiles'] if isinstance(p, dict) and p.get('build') == build]
    require(len(matches) == 1, 'unsupported_bundle')
    return matches[0]


def component_has_profile(image, profile):
    # Read compiled metadata, never dlopen the loader/capture library. Old
    # packaged libraries without this section must be rebuilt, not relabelled.
    sections = [s for s in image.sections if s['segment'] == '__TEXT' and s['name'] == '__weal_images']
    require(len(sections) == 1 and 0 < sections[0]['size'] <= 4096, 'component_profile')
    section = sections[0]
    data = image.read(section['offset'], section['size']).rstrip(b'\0')
    metadata = json.loads(data.decode('utf-8'))
    require(isinstance(metadata, dict) and metadata.get('schema') == 1 and
            metadata.get('architecture') == 'arm64' and isinstance(metadata.get('images'), list),
            'component_profile')
    expected = {key: profile[key] for key in ('build', 'uuid', 'sha256')}
    require(metadata['images'].count(expected) == 1, 'component_profile')


def loader_has_policy(image):
    sections = [s for s in image.sections if s['segment'] == '__TEXT' and s['name'] == '__weal_loading']
    require(len(sections) == 1 and sections[0]['size'] == len(LOADING_POLICY) + 1,
            'loader_policy')
    section = sections[0]
    require(image.read(section['offset'], section['size']) == LOADING_POLICY.encode('ascii') + b'\0',
            'loader_policy')


def pinned_loading_input(path, expected):
    # New loading hosts are pinned independently of the core. Structural
    # Mach-O checks below still apply to the legacy profile without this field.
    if not expected:
        return
    with Image(path, 'arm64', functions=False) as image:
        require(image.subtype == 0 and not image.encrypted and image.sha256() == expected,
                'unsupported_loading_input')
        image.unchanged()


def helper_loading_plan(source, profile):
    # These executables also load the shared libwxld. Re-signing only main
    # leaves their Hardened Runtime library validation rejecting the local
    # dependency. Inspect only the signed application bundle, never a process.
    pins = profile.get('helper_arm64_sha256')
    require(pins is None or (isinstance(pins, dict) and set(pins) == set(LOADING_HELPERS)),
            'helper_profile')
    result = []
    for name, identifier in LOADING_HELPERS.items():
        relative = f'Contents/MacOS/{name}.app'
        info = plistlib.loads(internal_file(source, relative + '/Contents/Info.plist').read_bytes())
        require(info.get('CFBundleIdentifier') == identifier and info.get('CFBundleExecutable') == name,
                'helper_identity')
        executable = relative + f'/Contents/MacOS/{name}'
        path = internal_file(source, executable)
        with Image(path, 'arm64', functions=False) as image:
            header = struct.unpack('<8I', image.read(0, 32))
            require(image.subtype == 0 and not image.encrypted and header[3] == 2,
                    'helper_architecture')
            digest = image.sha256()
            require(pins is None or digest == pins[name], 'unsupported_helper')
            # Require the observed direct dependency and its bundle-local rpath.
            data = image.read(32, header[5])
            cursor, libraries, rpaths = 0, [], []
            for _ in range(header[4]):
                command, length = struct.unpack_from('<II', data, cursor)
                if command in (0xC, 0x8000001C):
                    minimum = 24 if command == 0xC else 12
                    require(length >= minimum, 'helper_load_command')
                    offset = struct.unpack_from('<I', data, cursor + 8)[0]
                    require(minimum <= offset < length, 'helper_load_command')
                    text = data[cursor + offset:cursor + length]
                    require(b'\0' in text, 'helper_load_command')
                    (libraries if command == 0xC else rpaths).append(text.split(b'\0', 1)[0])
                cursor += length
            require(libraries.count(b'@rpath/libwxld.dylib') == 1 and
                    rpaths.count(b'@executable_path/../../../../Frameworks/ld') == 1,
                    'helper_load_dependency')
            image.unchanged()
        bundle = source / relative
        details = subprocess.run(['/usr/bin/codesign', '-d', '--verbose=4', str(bundle)],
                                 check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
        flags = re.search(rb'^CodeDirectory .* flags=0x([0-9a-fA-F]+)', details.stderr, re.MULTILINE)
        require(flags and int(flags[1], 16) & 0x10000, 'helper_runtime')
        original = plistlib.loads(run(['/usr/bin/codesign', '-d', '--entitlements', ':-', bundle]))
        # Only the observed sandboxed/inheriting helper contract is supported.
        # Do not transfer main's memory/debug exceptions or vendor team claims.
        require(isinstance(original, dict) and original == {
            'com.apple.security.app-sandbox': True,
            'com.apple.security.inherit': True,
            'com.apple.security.cs.allow-jit': True,
        }, 'helper_entitlements')
        result.append({'bundle': relative, 'executable': executable, 'identifier': identifier,
                       'source_sha256': file_hash(path), 'arm64_sha256': digest,
                       'source_entitlements': original,
                       'entitlements': dict(original, **HELPER_ENTITLEMENTS)})
    return result


def sign_loading_helpers(staged, plan, pending):
    results = []
    for index, helper in enumerate(plan):
        bundle = staged / helper['bundle']
        executable = internal_file(staged, helper['executable'])
        require(file_hash(executable) == helper['source_sha256'], 'helper_changed')
        entitlement_path = pending / f'helper-{index}-entitlements.plist'
        entitlement_path.write_bytes(plistlib.dumps(helper['entitlements']))
        # Sign the nested bundle explicitly before sealing the root; never use
        # --deep to broaden changes to unrelated Tencent libraries/extensions.
        run(['/usr/bin/codesign', '--force', '--sign', '-', '--timestamp=none', '--options', 'runtime',
             '--identifier', helper['identifier'], '--entitlements', entitlement_path, bundle])
        actual = plistlib.loads(run(['/usr/bin/codesign', '-d', '--entitlements', ':-', bundle]))
        require(actual == helper['entitlements'], 'helper_entitlements_changed')
        run(['/usr/bin/codesign', '--verify', '--strict', bundle])
        record = {key: value for key, value in helper.items() if key != 'source_entitlements'}
        record['prepared_sha256'] = file_hash(executable)
        results.append(record)
    return results


def companion_identity(components):
    # The same bundled host will own the private launch channel. This public
    # code fingerprint is sealed into the copy; no per-launch key is persisted.
    host = internal_file(components.parent, 'Resources/bin/weal-session-host')
    with Image(host, 'arm64', functions=False) as image:
        require(image.subtype == 0 and not image.encrypted, 'companion_architecture')
    run(['/usr/bin/codesign', '--verify', '--strict', host])
    result = subprocess.run(['/usr/bin/codesign', '-d', '--verbose=4', str(host)],
                            check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
    fields = dict(line.split('=', 1) for line in result.stderr.decode('utf-8').splitlines() if '=' in line)
    identifier, cdhash = fields.get('Identifier', ''), fields.get('CDHash', '')
    require(re.fullmatch(r'[A-Za-z0-9._-]{1,255}', identifier) and
            re.fullmatch(r'[0-9a-f]{40}', cdhash), 'companion_signature')
    return {'identifier': identifier, 'code_hash': cdhash, 'file_sha256': file_hash(host)}


def arm64_with_loader(path):
    """Return the thin arm64 loader host with an added LC_LOAD_DYLIB.

    Appending the dependency preserves every existing dylib ordinal used by
    chained fixups/bind opcodes. No section moves: only verified zero header
    padding is used. Insufficient padding is unsupported, never overwritten.
    """
    with Image(path, 'arm64', functions=False) as image:
        require(image.subtype == 0 and not image.encrypted, 'unsupported_executable')
        data = bytearray(image.read(0, image.size))
        _, _, _, kind, count, size, _, _ = struct.unpack_from('<8I', data)
        require(kind == 6, 'not_dylib')
        cursor = 32
        for _ in range(count):
            command, length = struct.unpack_from('<II', data, cursor)
            if command in (0xC, 0x80000018, 0x8000001F, 0x80000023):
                require(length >= 24, 'load_command')
                name_offset = struct.unpack_from('<I', data, cursor + 8)[0]
                require(24 <= name_offset < length, 'load_command')
                name = bytes(data[cursor + name_offset:cursor + length]).split(b'\0', 1)[0]
                require(b'WeAL' not in name, 'already_prepared')
            cursor += length
        name = LOAD_NAME.encode('ascii') + b'\0'
        length = (24 + len(name) + 7) & ~7
        end = 32 + size
        sections = [s['offset'] for s in image.sections if s['size'] and not s['zerofill']]
        # Also exclude nonzero file-backed segment starts such as __LINKEDIT.
        starts = sections + [s['file_offset'] for s in image.segments
                             if s['file_size'] and s['file_offset']]
        require(starts and end + length <= min(starts), 'no_header_padding')
        require(not any(data[end:end + length]), 'nonzero_header_padding')
        payload = struct.pack('<6I', 0xC, length, 24, 0, 0, 0) + name
        data[end:end + length] = payload.ljust(length, b'\0')
        struct.pack_into('<II', data, 16, count + 1, size + length)
        image.unchanged()
        return bytes(data)


def arm64_main(path):
    # Restrict the prepared copy to the architecture with an implemented hook.
    # No new dependency in main: the loader is a dependency of libwxld itself,
    # so it initializes before that library can dynamically load the core.
    with Image(path, 'arm64', functions=False) as image:
        require(image.subtype == 0 and not image.encrypted and
                struct.unpack_from('<I', image.read(0, 32), 12)[0] == 2, 'unsupported_executable')
        result = image.read(0, image.size)
        image.unchanged()
        return result


def source_plan(source, components):
    source = Path(source).resolve(strict=True)
    components = Path(components).resolve(strict=True)
    require(source.is_dir() and source.suffix == '.app', 'source_bundle')
    info = plistlib.loads(internal_file(source, 'Contents/Info.plist').read_bytes())
    profile = source_profile(str(info.get('CFBundleVersion')))
    require(info.get('CFBundleIdentifier') == 'com.tencent.xinWeChat' and
            info.get('CFBundleExecutable') == 'WeChat', 'unsupported_bundle')
    if info.get('WeChatBundleVersion'):
        require(info['WeChatBundleVersion'] == profile['version'], 'unsupported_bundle')
    run(['/usr/bin/codesign', '--verify', '--deep', '--strict', '-R', '=' + SOURCE_REQUIREMENT, source])
    core = internal_file(source, CORE)
    with Image(core, 'arm64', functions=False) as image:
        require(image.uuid == profile['uuid'] and image.subtype == 0 and image.sha256() == profile['sha256'],
                'unsupported_core')
        image.unchanged()
    main = internal_file(source, MAIN)
    load_host = internal_file(source, LOAD_HOST)
    pinned_loading_input(main, profile.get('main_arm64_sha256'))
    pinned_loading_input(load_host, profile.get('load_host_arm64_sha256'))
    arm64_main(main)
    arm64_with_loader(load_host)  # Read-only layout calculation, not a signature change.
    helpers = helper_loading_plan(source, profile)
    original_entitlements = run(['/usr/bin/codesign', '-d', '--entitlements', ':-', source])
    entitlements = plistlib.loads(original_entitlements)
    require(isinstance(entitlements, dict), 'source_entitlements')
    # Security.framework inspects the authenticated companion's executable
    # directory. The client's sandbox needs read access to that public code,
    # independently of its existing account-container permissions.
    companion_reads = entitlements.get(COMPANION_READ_ENTITLEMENT, [])
    if isinstance(companion_reads, str):
        companion_reads = [companion_reads]
    require(isinstance(companion_reads, list) and all(isinstance(p, str) for p in companion_reads),
            'source_entitlements')
    added_entitlements = dict(LOCAL_ENTITLEMENTS)
    added_entitlements[COMPANION_READ_ENTITLEMENT] = list(dict.fromkeys([
        *companion_reads, str(components.parent / 'Resources/bin') + '/']))
    files = {}
    for name in COMPONENTS:
        path = internal_file(components, name)
        with Image(path, 'arm64', functions=False) as image:
            require(image.subtype == 0 and not image.encrypted, 'component_architecture')
            component_has_profile(image, profile)
            if name == 'libWeALLoader.dylib':
                loader_has_policy(image)
            image.unchanged()
        run(['/usr/bin/codesign', '--verify', '--strict', path])
        files[name] = file_hash(path)
    return {
        'schema': 1, 'kind': 'weal-local-development-copy', 'architecture': 'arm64',
        'source_build': profile['build'], 'source_version': profile['version'],
        'source_bundle_identifier': 'com.tencent.xinWeChat',
        'source_main_sha256': file_hash(main), 'source_core_file_sha256': file_hash(core),
        'source_load_host_sha256': file_hash(load_host), 'load_host': LOAD_HOST,
        'core_arm64_sha256': profile['sha256'], 'core_uuid': profile['uuid'], 'components': files,
        'companion_code': companion_identity(components),
        'added_entitlements': added_entitlements,
        'loading_policy': LOADING_POLICY,
        'ipc_directory_protocol': 1,
        'helper_added_entitlements': HELPER_ENTITLEMENTS,
        'loading_helpers': helpers,
        'source_entitlements': entitlements,
        'starts_client': False, 'reads_login_or_messages': False,
        'login_reuse_verified': False, 'native_binding_ready': False, 'redistributable': False,
    }


def publish_without_replacement(staged, destination):
    # Darwin RENAME_EXCL prevents overwriting even an empty directory created
    # between the initial path check and publication. No shell interpolation.
    libc = ctypes.CDLL(None, use_errno=True)
    rename = libc.renamex_np
    rename.argtypes = (ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint)
    rename.restype = ctypes.c_int
    if rename(os.fsencode(staged), os.fsencode(destination), 0x4):
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error), str(destination))


def prepare_copy(source, components, destination):
    """Explicit mutation of a NEW copy only. Never opens it or stops WeChat."""
    require(sys.platform == 'darwin', 'macos_required')
    source = Path(source).resolve(strict=True)
    components = Path(components).resolve(strict=True)
    destination = Path(destination).absolute()
    require(destination.name.endswith('.app'), 'destination_bundle')
    parent = destination.parent.resolve(strict=True)
    destination = parent / destination.name
    require(not destination.exists() and not destination.is_symlink(), 'destination_exists')
    require(destination != source and source not in destination.parents, 'destination_inside_source')
    require(os.access(parent, os.W_OK), 'destination_not_writable')
    plan = source_plan(source, components)
    with TemporaryDirectory(prefix='.weal-preparing-', dir=parent) as pending:
        staged = Path(pending) / destination.name
        # Preserve resource xattrs and unrelated nested vendor signatures.
        run(['/usr/bin/ditto', source, staged])
        # A client updater may have replaced source files while copying. Check
        # the copied vendor signature and the exact inputs again before editing.
        copied = source_plan(staged, components)
        require(copied == plan, 'source_changed')
        component_dir = staged / COMPONENT_DIR
        component_dir.mkdir(mode=0o700)
        for name in COMPONENTS:
            src = internal_file(components, name)
            dst = component_dir / name
            run(['/usr/bin/ditto', src, dst])
            require(file_hash(dst) == plan['components'][name], 'component_changed')
        main = internal_file(staged, MAIN)
        mode = stat.S_IMODE(main.stat().st_mode)
        main.write_bytes(arm64_main(main))
        main.chmod(mode)
        load_host = internal_file(staged, LOAD_HOST)
        mode = stat.S_IMODE(load_host.stat().st_mode)
        load_host.write_bytes(arm64_with_loader(load_host))
        load_host.chmod(mode)
        run(['/usr/bin/codesign', '--force', '--sign', '-', '--timestamp=none', '--options', 'runtime',
             '--preserve-metadata=identifier,entitlements', load_host])
        helpers = sign_loading_helpers(staged, plan['loading_helpers'], Path(pending))
        entitlements = dict(plan['source_entitlements'])
        entitlements.update(plan['added_entitlements'])
        entitlement_path = Path(pending) / 'local-entitlements.plist'
        entitlement_path.write_bytes(plistlib.dumps(entitlements))
        # No --deep on signing: core bytes must retain the original full hash.
        # libwxld and its two helper consumers are sealed before the root.
        manifest = dict(plan)
        manifest.pop('source_entitlements')
        manifest['loading_helpers'] = helpers
        manifest['prepared_main_unsigned_sha256'] = file_hash(main)
        manifest['prepared_load_host_sha256'] = file_hash(load_host)
        (staged / 'Contents/Resources/weal-prepared-client.json').write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        run(['/usr/bin/codesign', '--force', '--sign', '-', '--timestamp=none', '--options', 'runtime',
             '--identifier', 'com.tencent.xinWeChat', '--entitlements', entitlement_path, staged])
        run(['/usr/bin/codesign', '--verify', '--deep', '--strict', staged])
        require(file_hash(internal_file(staged, CORE)) == plan['source_core_file_sha256'], 'core_changed')
        for name in COMPONENTS:
            require(file_hash(component_dir / name) == plan['components'][name], 'component_changed')
        for helper in helpers:
            require(file_hash(internal_file(staged, helper['executable'])) == helper['prepared_sha256'],
                    'helper_changed')
        # Published only after all intended file changes and sealing succeeded.
        # Return the signed hash separately; embedding it would change the seal.
        result = dict(manifest, prepared_main_sha256=file_hash(main))
        publish_without_replacement(staged, destination)
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=('plan', 'prepare-copy'))
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--components', type=Path, required=True)
    parser.add_argument('--destination', type=Path)
    args = parser.parse_args()
    if args.operation == 'prepare-copy' and args.destination is None:
        parser.error('prepare-copy requires an explicit new --destination')
    try:
        result = (prepare_copy(args.source, args.components, args.destination) if args.operation == 'prepare-copy'
                  else source_plan(args.source, args.components))
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (OSError, ImageError, plistlib.InvalidFileException, subprocess.SubprocessError,
            json.JSONDecodeError, UnicodeError):
        # No command output/entitlements/login data in the normal error channel.
        print(json.dumps({'error': 'client_copy_not_prepared'}))
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())

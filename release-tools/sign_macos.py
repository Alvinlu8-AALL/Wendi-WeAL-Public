"""Build and notarize the two public Mac apps for one architecture using a publisher's Keychain."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from uuid import UUID

from build_native_macos import ROOT, build
from verify_native_macos import deployment_targets, verify


APPS = {'温迪 公开版.app': 'org.wendi.public.wendi', 'WeAL 公开版.app': 'org.wendi.public.weal'}


def output(*cmd):
    return subprocess.check_output(cmd, text=True).strip()


def run(*cmd):
    subprocess.run(cmd, check=True)


def select_identity(fingerprint):
    if not re.fullmatch(r'[a-fA-F0-9]{40}', fingerprint):
        raise ValueError('Use the SHA-1 identifier of a Developer ID Application signing identity.')
    fingerprint = fingerprint.upper()
    identities = output('/usr/bin/security', 'find-identity', '-v', '-p', 'codesigning')
    for line in identities.splitlines():
        match = re.search(r'\b([A-Fa-f0-9]{40}) "Developer ID Application: [^"]+ \(([A-Z0-9]{10})\)"\s*$', line)
        if match and match[1].upper() == fingerprint:
            return fingerprint, match[2]
    raise ValueError('The selected Developer ID Application certificate and private key are unavailable.')


def verify_bundle(app, team):
    requirement = ('anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
                   f' and certificate leaf[subject.OU] = "{team}"')
    run('/usr/bin/codesign', '--verify', '--deep', '--strict', '-R', requirement, app)


def sign_app(app, architecture, identity, team, jit_entitlements, weal_entitlements):
    info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
    if info['CFBundleIdentifier'] != APPS[app.name]:
        raise ValueError('Unexpected application bundle identity')
    # Resource directories also contain Python extension modules and helper executables.
    # Sign nested Mach-O code before sealing its containing framework or application.
    cpu = 0x100000c if architecture == 'arm64' else 0x1000007
    binaries = deployment_targets(app, cpu)

    def sign(path):
        args = ['/usr/bin/codesign', '--force', '--sign', identity, '--options', 'runtime', '--timestamp']
        if path == app and info['CFBundleIdentifier'] == 'org.wendi.public.weal':
            args += ['--entitlements', weal_entitlements]
        elif path == app or (path.suffix == '.app' and 'Helper' in path.stem):
            args += ['--entitlements', jit_entitlements]
        run(*args, path)

    for folder, dirs, files in os.walk(app, topdown=False, followlinks=False):
        for name in files:
            path = Path(folder) / name
            if path in binaries:
                sign(path)
        for name in dirs:
            path = Path(folder) / name
            if not path.is_symlink() and path.suffix in {'.framework', '.app', '.xpc', '.appex'}:
                sign(path)
    sign(app)
    verify_bundle(app, team)


def package(folder, archive):
    # Preserve the stapled tickets in the archive that end users download.
    run('/usr/bin/ditto', '-c', '-k', '--sequesterRsrc', folder, archive)


def check_ticket(app, team):
    run('/usr/bin/xcrun', 'stapler', 'validate', app)
    verify_bundle(app, team)
    run('/usr/sbin/spctl', '--assess', '--type', 'execute', app)


def notarize(cache, destination, architecture, version, fingerprint, profile):
    if sys.platform != 'darwin':
        raise ValueError('Developer ID signing requires macOS.')
    if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+(?:[-.][A-Za-z0-9]+)*', version):
        raise ValueError('Use a version such as v1.2.3 or v1.2.3-macos.1.')
    identity, team = select_identity(fingerprint)
    for tool in ['notarytool', 'stapler']:
        run('/usr/bin/xcrun', '--find', tool)
    if output('git', '-C', ROOT, 'status', '--porcelain'):
        raise ValueError('Commit the public changes before building a signed release.')
    commit = output('git', '-C', ROOT, 'rev-parse', 'HEAD')
    target = destination / version / architecture
    if target.exists():
        raise FileExistsError(f'Existing release output: {target}')
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir='/private/tmp', prefix='weal-sign-') as private, \
         TemporaryDirectory(dir=target.parent, prefix='.signed-') as pending:
        work = Path(private)
        files = Path(pending) / 'artifacts'
        files.mkdir()
        preview = build(cache, work / 'unsigned', architecture)
        verify(preview, architecture)
        if output('git', '-C', ROOT, 'status', '--porcelain') or output('git', '-C', ROOT, 'rev-parse', 'HEAD') != commit:
            raise ValueError('Source changed during the build. Rebuild from the release commit.')
        apps = work / 'apps'
        run('/usr/bin/ditto', '-x', '-k', preview, apps)
        entitlements = work / 'jit.plist'
        entitlements.write_bytes(plistlib.dumps({'com.apple.security.cs.allow-jit': True}))
        weal_entitlements = work / 'weal.plist'
        weal_entitlements.write_bytes(plistlib.dumps({'com.apple.security.cs.allow-jit': True,
                                                     'com.apple.security.automation.apple-events': True}))
        for name in APPS:
            sign_app(apps / name, architecture, identity, team, entitlements, weal_entitlements)
        upload = work / 'signed.zip'
        package(apps, upload)
        auth = ['--keychain-profile', profile, '--output-format', 'json', '--no-progress']
        submitted = json.loads(output('/usr/bin/xcrun', 'notarytool', 'submit', upload, *auth))
        ticket = str(UUID(submitted['id']))
        print('Apple notary submission', ticket, flush=True)
        result = json.loads(output('/usr/bin/xcrun', 'notarytool', 'wait', ticket, *auth))
        if result.get('status') != 'Accepted' or result.get('id', '').lower() != ticket:
            raise ValueError(f'Apple did not accept {ticket}. Inspect the submission with notarytool log.')
        for name in APPS:
            run('/usr/bin/xcrun', 'stapler', 'staple', apps / name)
        final_zip = files / f'Wendi-WeAL-macOS-{architecture}-{version}.zip'
        package(apps, final_zip)
        extracted = work / 'final'
        run('/usr/bin/ditto', '-x', '-k', final_zip, extracted)
        for name in APPS:
            check_ticket(extracted / name, team)
        with final_zip.open('rb') as f:
            digest = hashlib.file_digest(f, 'sha256').hexdigest()
        (files / 'SHA256SUMS.txt').write_text(f'{digest}  {final_zip.name}\n', encoding='ascii')
        record = {'source_commit': commit, 'version': version, 'arch': architecture,
                  'submission_id': ticket, 'zip': final_zip.name, 'sha256': digest}
        (files / 'release-build.json').write_text(json.dumps(record, indent=2)+'\n', encoding='utf-8')
        files.rename(target)
    print('Signed distribution:', target)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--arch', choices=['arm64', 'x64'], required=True)
    parser.add_argument('--version', required=True)
    parser.add_argument('--identity', required=True, help='Developer ID Application certificate fingerprint')
    parser.add_argument('--keychain-profile', required=True, help='A notarytool profile already in Keychain')
    args = parser.parse_args()
    notarize(args.cache.resolve(), args.output.resolve(), args.arch, args.version,
             args.identity, args.keychain_profile)

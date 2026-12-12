"""Build the two native preview bundles on a Mac using the public payload and pinned runtimes."""
import argparse
import json
from pathlib import Path
import os
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory, NamedTemporaryFile
import zipfile

from build_macos import ROOT, HASHES, VERS, add_python, app_sources, digest, icon

LICENSE_FILES = ('LICENSE', 'NOTICE.md', 'docs/RIGHTS-TODO.md', 'weal-core/LICENSE',
                 'weal/app/mac/vendor/NOTICE.md', 'weal/app/mac/vendor/ws-8.23.1/LICENSE',
                 'weal/app/mac/vendor/sax-1.6.1/LICENSE.md',
                 'weal-core/native/helper/LICENSE', 'weal-core/native/helper/THIRD_PARTY_NOTICES.md',
                 'weal-core/licenses/THIRD-PARTY-NOTICES.md', 'weal-core/licenses/asr/Whisper-MIT.txt',
                 'weal-core/native/asr/whisper.cpp-1.9.5/LICENSE', 'weal-core/native/asr/MODEL.json',
                 'weal-core/native/silk/Skype-LICENSE.txt', 'weal-core/native/silk/wrapper-MIT.txt',
                 'weal-core/native/silk/SOURCE.json',
                 'weal-core/apps/desktop/src/assets/fonts/Saira-OFL.txt')

def license_source(name):
    return ROOT / ('docs/MACOS-NOTICE.md' if name == 'NOTICE.md' else name)

RECEIVE_NOTICES = ('weal/native/macos/receive/NOTICE.md', 'weal/native/macos/receive/LICENSE.reference')
RECEIVE_LIBRARY = 'libWeALReceive.dylib'
CAPTURE_LIBRARY = 'libWeALCapture.dylib'
LOADER_LIBRARY = 'libWeALLoader.dylib'
NODE_HEADERS = ROOT / 'release-tools/mac-package/node_modules/node-api-headers'


def build_image_codec(output, arch):
    cpu = {'arm64': 'arm64', 'x64': 'x86_64'}[arch]
    subprocess.run(['xcrun', 'clang++', '-std=c++17', '-arch', cpu, '-mmacosx-version-min=13.0',
                    '-O2', '-fobjc-arc', '-Wall', '-Wextra', '-Werror',
                    ROOT / 'release-tools/mac-package/image-codec.mm', '-framework', 'Foundation',
                    '-framework', 'ImageIO', '-framework', 'CoreGraphics', '-lz', '-o', output], check=True)


def build_mcp_stdio(output, arch):
    cpu = {'arm64': 'arm64', 'x64': 'x86_64'}[arch]
    subprocess.run(['xcrun', 'clang', '-arch', cpu, '-mmacosx-version-min=13.0', '-O2',
                    '-Wall', '-Wextra', '-Werror', ROOT / 'release-tools/mac-package/mcp-stdio.m',
                    '-o', output], check=True)


def build_receive_library(output, arch):
    cpu = {'arm64': 'arm64', 'x64': 'x86_64'}[arch]
    sdk = Path(subprocess.check_output(['xcrun', '--sdk', 'macosx', '--show-sdk-path'], text=True).strip())
    sources = ROOT / 'weal/native/macos/receive'
    subprocess.run(['xcrun', 'clang++', '-std=c++17', '-arch', cpu, '-mmacosx-version-min=13.0',
                    '-O2', '-fobjc-arc', '-Wall', '-Wextra', '-Werror', '-dynamiclib',
                    '-install_name', '@rpath/' + RECEIVE_LIBRARY, '-Wl,-adhoc_codesign',
                    '-isysroot', sdk, '-isystem', sdk / 'usr/include/libxml2', sources / 'decoder.mm',
                    sources / 'text_quote.mm', sources / 'image_original.mm', sources / 'video_original.mm',
                    sources / 'file_original.mm', sources / 'emoticon_original.mm', '-lxml2', '-framework', 'Foundation',
                    '-o', output], check=True)


def install_receive_component(contents, arch):
    build_receive_library(contents / 'Frameworks' / RECEIVE_LIBRARY, arch)
    build_capture_library(contents / 'Frameworks' / CAPTURE_LIBRARY, arch)
    build_loader_library(contents / 'Frameworks' / LOADER_LIBRARY, arch)
    for name in (*RECEIVE_NOTICES, 'weal/native/macos/capture/NOTICE.md',
                 'weal/native/macos/loader/NOTICE.md',
                 'weal/native/macos/loader/LICENSE.wemac-reference'):
        target = contents / 'Resources/licenses' / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(license_source(name), target)


def build_capture_library(output, arch):
    cpu = {'arm64': 'arm64', 'x64': 'x86_64'}[arch]
    source = ROOT / 'weal/native/macos/capture'
    files = [source / name for name in ('callsite.mm', 'network_capture.mm', 'image_profile.mm', 'login_lifecycle.mm',
                                      'native_sender.mm', 'native_contacts.mm', 'native_contacts_query.mm', 'native_message_store.mm', 'native_sent_text.mm', 'history.mm', 'native_download.mm', 'native_image.mm', 'native_video.mm', 'native_file.mm',
                                      'native_emoticon.mm', 'native_emoticon_cache.mm', 'public_emoticon.mm', 'video_asset.mm', 'media_transfer.mm', 'task_ledger.mm',
                                      'event_stream.mm', 'send_gate.mm', 'session.mm', 'bootstrap.mm')]
    # Loader-relative lookup also works inside a separately approved client
    # process; do not rely on that process having WeAL's executable rpaths.
    subprocess.run(['xcrun', 'clang++', '-std=c++17', '-arch', cpu, '-mmacosx-version-min=13.0',
                    '-O2', '-fobjc-arc', '-fblocks', '-Wall', '-Wextra', '-Werror', '-dynamiclib',
                    '-install_name', '@rpath/' + CAPTURE_LIBRARY, '-Wl,-adhoc_codesign', *files,
                    source.parent / 'session/media.mm', '-framework', 'ImageIO', '-framework', 'CoreGraphics',
                    '-framework', 'AVFoundation', '-framework', 'CoreMedia', '-framework', 'CoreVideo',
                    '-framework', 'Foundation', '-lsqlite3', '-lcurl', '-L', output.parent, '-lWeALReceive',
                    '-Wl,-rpath,@loader_path', '-o', output], check=True)


def build_loader_library(output, arch):
    cpu = {'arm64': 'arm64', 'x64': 'x86_64'}[arch]
    # Loading this file runs its initializer. Merely building/packaging it does
    # not load it into WeAL or WeChat. The prepared-copy operation is separate.
    subprocess.run(['xcrun', 'clang++', '-std=c++17', '-arch', cpu, '-mmacosx-version-min=13.0',
                    '-O2', '-fobjc-arc', '-fblocks', '-Wall', '-Wextra', '-Werror', '-dynamiclib',
                    '-install_name', '@rpath/' + LOADER_LIBRARY, '-Wl,-adhoc_codesign',
                    '-I', ROOT / 'release-tools/mac-package',
                    ROOT / 'weal/native/macos/loader/entry.mm',
                    ROOT / 'weal/native/macos/loader/connect.mm',
                    ROOT / 'weal/native/macos/loader/control.mm',
                    ROOT / 'weal/native/macos/session/peer-identity.mm',
                    ROOT / 'weal/native/macos/session/recovery-endpoint.mm',
                    '-framework', 'Foundation', '-framework', 'Security',
                    '-L', output.parent, '-lWeALCapture', '-lWeALReceive',
                    '-Wl,-rpath,@loader_path', '-o', output], check=True)


def install_personal_host(contents, arch):
    cpu = {'arm64': 'arm64', 'x64': 'x86_64'}[arch]
    source_dir = ROOT / 'weal/native/macos/session'
    provider = source_dir / 'personal_wechat.mm'
    output = contents / 'Resources/bin/weal-session-host'
    has_source = provider.is_file() and arch == 'arm64'
    sources = [source_dir / 'desktop-target.m', source_dir / 'host.mm', source_dir / 'media.mm',
               source_dir / 'captured-source.mm', source_dir / 'capture-listener.mm', source_dir / 'peer-identity.mm',
               source_dir / 'prepared-launch.mm', source_dir / 'recovery-endpoint.mm',
               ROOT / 'weal/native/macos/capture/event_stream.mm',
               provider if has_source else source_dir / 'unavailable.mm']
    subprocess.run(['xcrun', 'clang++', '-std=c++17', '-arch', cpu, '-mmacosx-version-min=13.0',
                    '-O2', '-fobjc-arc', '-Wall', '-Wextra', '-Werror', '-x', 'objective-c++',
                    '-I', ROOT / 'release-tools/mac-package', *sources, '-framework', 'AppKit',
                    '-framework', 'Security', '-L', contents / 'Frameworks', '-lWeALReceive',
                    '-Wl,-adhoc_codesign', '-Wl,-rpath,@executable_path/../../Frameworks', '-o', output], check=True)
    output.with_suffix('.json').write_text(json.dumps({
        'abi': 1, 'source': 'personal-wechat' if has_source else None
    }) + '\n', encoding='utf-8')


def build_weal_access(output, arch):
    cpu = {'arm64': 'arm64', 'x64': 'x86_64'}[arch]
    subprocess.run(['xcrun', 'clang', '-arch', cpu, '-mmacosx-version-min=13.0', '-O2', '-fobjc-arc',
                    '-bundle', '-undefined', 'dynamic_lookup', '-I', NODE_HEADERS / 'include',
                    '-I', ROOT / 'weal/native/macos/session', '-I', ROOT / 'release-tools/mac-package',
                    ROOT / 'weal/native/macos/session/desktop-target.m', ROOT / 'release-tools/mac-package/weal-scripting.m',
                    ROOT / 'release-tools/mac-package/weal-account-pane.m',
                    '-DWEAL_SELECTION_LIBRARY', ROOT / 'release-tools/mac-package/weal-access.m',
                    ROOT / 'release-tools/mac-selected-message.m', '-framework', 'AppKit',
                    '-framework', 'ApplicationServices', '-framework', 'Carbon', '-framework', 'Security', '-o', output], check=True)


def build(cache, out, arch, *, weal_only=False):
    cpu, wheel_tag = ('aarch64','11_0_arm64') if arch == 'arm64' else ('x86_64','10_13_x86_64')
    runtime = cache / f'electron-v{VERS}-darwin-{arch}.zip'
    python = cache / f'cpython-3.13.18+20261201-{cpu}-apple-darwin-install_only_stripped.tar.gz'
    wheel = cache / f'pillow-13.0.0-cp313-cp313-macosx_{wheel_tag}.whl'
    if tuple(digest(p) for p in (runtime,python,wheel)) != HASHES[arch]:
        raise ValueError('A build input does not match its pinned SHA-256')
    out.mkdir(exist_ok=True, parents=True)
    app_target = out / 'WeAL 公开版.app'
    if weal_only and app_target.exists():
        raise FileExistsError(app_target)
    with TemporaryDirectory(dir='/private/tmp', prefix='weal-bundles-') as tmp:
        stage = Path(tmp)
        distribution = stage / 'distribution'
        distribution.mkdir()
        for part, label, app_id, avatar in (
                ('dashboard','温迪 公开版','wendi','bot-icon.png'),
                ('weal','WeAL 公开版','weal','assets/alwe-icon.png')):
            if weal_only and part != 'weal':
                continue
            work = stage / part
            payload = work / 'app'
            for name, data in app_sources(part):
                target = payload / name
                target.parent.mkdir(exist_ok=True, parents=True)
                target.write_bytes(data)
            with zipfile.ZipFile(work/'python.zip','w',allowZip64=True) as z:
                add_python(z,'Contents',python,wheel,with_pillow=(part=='dashboard'))
            subprocess.run(['/usr/bin/ditto','-x','-k',work/'python.zip',work], check=True)
            resources = work / 'Contents/Resources'
            if part == 'dashboard':
                helpers = resources/'bin'
                helpers.mkdir()
                subprocess.run(['xcrun','clang','-arch',cpu if arch=='x64' else 'arm64',
                                '-mmacosx-version-min=13.0','-O2','-fobjc-arc',
                                ROOT/'release-tools/mac-package/video-frames.m','-framework','AppKit',
                                '-framework','AVFoundation','-framework','CoreMedia','-framework','CoreGraphics',
                                '-o',helpers/'wendi-video-frames'],check=True)
            else:
                subprocess.run([sys.executable, ROOT/'release-tools/mac-package/build_speech.py',
                                ROOT, cache, resources/'asr',
                                'arm64' if arch=='arm64' else 'x86_64'], check=True)
                helpers=resources/'bin'
                helpers.mkdir()
                build_image_codec(helpers/'weal-image-codec', arch)
                build_mcp_stdio(helpers/'werc-mcp-stdio', arch)
                subprocess.run([sys.executable, ROOT/'release-tools/mac-package/build_voice_codec.py',
                                '--out', helpers/'weal-voice-codec', '--arch', arch], check=True)
                emoticon_licenses = resources/'licenses/werc-emoticon-codec'
                subprocess.run([sys.executable, ROOT/'release-tools/mac-package/build_emoticon_codec.py',
                                '--out', helpers/'werc-emoticon-codec', '--arch', arch,
                                '--source-archive', emoticon_licenses/'werc-emoticon-codec-source.zip'], check=True)
                shutil.copyfile(ROOT/'weal-core/native/emoticon-codec/COPYING', emoticon_licenses/'COPYING')
                build_weal_access(helpers / 'weal-access.node', arch)
                attribution=resources/'licenses/node-api-headers'
                attribution.mkdir(parents=True)
                shutil.copyfile(NODE_HEADERS/'LICENSE',attribution/'LICENSE')
            for file in LICENSE_FILES:
                target = resources / 'licenses' / file
                target.parent.mkdir(exist_ok=True, parents=True)
                shutil.copyfile(license_source(file),target)
            with zipfile.ZipFile(runtime) as vendor:
                licenses=resources/'licenses/Electron'
                licenses.mkdir()
                for name in ('LICENSE','LICENSES.chromium.html'):
                    (licenses/name).write_bytes(vendor.read(name))
            iconfile = work / 'AppIcon.icns'
            iconfile.write_bytes(icon(ROOT/part/'app'/avatar))
            subprocess.run(['node',ROOT/'release-tools/mac-package/pack.mjs',payload,
                            work/'packed',cache,arch,VERS,label,'org.wendi.public.'+app_id,
                            iconfile],check=True)
            bundle = next((work/'packed').glob('*/*.app'))
            # Preserve relative interpreter and library symlinks when installing resources.
            subprocess.run(['/usr/bin/ditto','--noextattr','--norsrc',resources,
                            bundle/'Contents/Resources'],check=True)
            if part == 'weal':
                install_receive_component(bundle / 'Contents', arch)
                install_personal_host(bundle / 'Contents', arch)
            # A local development signature gives each preview a stable bundle name.
            # A Developer ID signature and notarization are separate distribution steps.
            clean = distribution/bundle.name
            subprocess.run(['/usr/bin/ditto','--norsrc','--noextattr',bundle,clean],check=True)
            for attribute in ('com.apple.FinderInfo', 'com.apple.ResourceFork'):
                subprocess.run(['/usr/bin/xattr', '-dr', attribute, clean],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            subprocess.run(['/usr/bin/codesign','--force','--deep','--sign','-',
                            '--timestamp=none',clean],check=True)
            subprocess.run(['/usr/bin/codesign', '--verify', '--deep', '--strict', clean], check=True)
        if weal_only:
            with TemporaryDirectory(dir=out, prefix='.weal-app-') as pending:
                ready = Path(pending) / app_target.name
                subprocess.run(['/usr/bin/ditto', '--norsrc', '--noextattr', distribution / app_target.name, ready], check=True)
                subprocess.run(['/usr/bin/codesign', '--verify', '--deep', '--strict', ready], check=True)
                ready.rename(app_target)
            return app_target
        shutil.copyfile(ROOT/'docs/MACOS.md',distribution/'macOS-使用说明.md')
        shutil.copyfile(ROOT/'docs/MACOS-MESSAGE-INTERFACE.md',distribution/'MACOS-MESSAGE-INTERFACE.md')
        target=out/f'Wendi-WeAL-macOS-{arch}-preview.zip'
        with NamedTemporaryFile(dir=out, prefix='.pack-', suffix='.zip', delete=False) as file:
            archive=Path(file.name)
        try:
            subprocess.run(['/usr/bin/ditto','-c','-k','--norsrc','--noextattr','--noqtn',
                            distribution,archive], check=True)
            archive.chmod(0o644)
            os.replace(archive,target)
        finally:
            archive.unlink(missing_ok=True)
        return target

if __name__ == '__main__':
    if sys.platform != 'darwin':
        raise SystemExit('This native bundle builder requires macOS.')
    parser=argparse.ArgumentParser()
    parser.add_argument('cache',type=Path)
    parser.add_argument('out',type=Path)
    parser.add_argument('--arch',choices=HASHES,required=True)
    parser.add_argument('--weal-app-only', action='store_true', help='Build the local WeAL app without a release ZIP')
    args=parser.parse_args()
    product=build(args.cache.resolve(),args.out.resolve(),args.arch,weal_only=args.weal_app_only)
    print(product if args.weal_app_only else f'{product.name} {digest(product)}')

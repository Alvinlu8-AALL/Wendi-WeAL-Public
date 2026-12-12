"""Build both public Mac apps without altering Apple's signature on the embedded Electron runtime."""
import argparse
import hashlib
import io
import os
from pathlib import Path, PurePosixPath
import plistlib
import posixpath
import re
import shutil
import stat
import struct
import subprocess
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERS = '45.0.0'
HASHES = {
    'arm64': ('896c3a50b148e89a158dca08a6996a022ddf39b23aac871e107f5b4087f8caa9', '268742d897c489ab565f7d6d00079ddf27cf5960abae4901dfb9abe51a774474', 'f11a3c1358bb3c68012a7b1f41b223c3db9f7bfde90b481df028cfe1c3363313'),
    'x64': ('7877c282e74a52f8d87949536a25735cf9982de1265b544c9cd258dd14eff4de', 'da5273ffab2c8ea9dcade58c3f9fbf9df8cc43c7838b7d1e65b0a00b8c2e4e06', 'ef5fe6b7db3f501c56000ba8fe7c7e1a35ca1d45824fbeb95a67daa85cff4dbe')
}
EXTRA = {'dashboard/app/platform-services.cjs', 'dashboard/app/media/emoticon_frames.py',
         'weal/app/mac/service.cjs','weal/app/mac/local.cjs','weal/app/mac/inspect_wechat.py','weal/app/mac/ui.js'}
WEAL = {'main.cjs', 'index.html', 'package.json', 'preload.cjs', 'style.css', 'appearance-store.cjs',
        'locales.js', 'ui.js', 'interface-mode.js', 'archive-files.cjs', 'backend.cjs', 'receive-channel.cjs',
        'outbox.cjs', 'incoming-media.cjs', 'received-media-assets.cjs', 'media-upload.cjs', 'image-codec.cjs', 'received-voice.cjs', 'received-voice-cache.cjs', 'outgoing-media.cjs',
        'asr.cjs', 'voice-codec.cjs', 'speech-ipc.cjs', 'mcp.cjs', 'service-contract.cjs',
        'sidebar-groups.js', 'management-frame.js', 'management-ipc.cjs', 'management-commands.json',
        'management-limits.cjs', 'received-row.cjs'}

def digest(p):
    with p.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def check_source(name, data):
    if re.search(r'(?i)(?:\.dpapi|\.sqlite3?|\.db|\.log|\.bak|\.exe|\.dll|\.pdb|\.pem|\.key)$', name):
        raise ValueError('Disallowed payload: '+name)
    patterns = [rb'(?<![a-zA-Z0-9_-])sk-[a-zA-Z0-9_-]{24,}',rb'Bearer [a-fA-F0-9]{48,}']
    if any(re.search(pattern,data) for pattern in patterns):
        raise ValueError('Credential-like payload: '+name)
    for marker in os.environ.get('RELEASE_PRIVATE_MARKERS','').split('|'):
        if marker and any(marker.encode(enc) in data for enc in ('utf-8','utf-16-le')):
            raise ValueError('Personal data marker: '+name)

def app_sources(part):
    tracked=subprocess.check_output(['git','ls-files','-z',part+'/app'],cwd=ROOT).decode().split('\0')
    for src in sorted(set(tracked)|EXTRA):
        if not src.startswith(part+'/app/'): continue
        rel=src[len(part+'/app/'):]
        if part=='weal':
            if rel not in WEAL and not rel.startswith(('assets/','mac/','management/')): continue
        elif rel.startswith('video/runtime-libs/'):continue
        elif rel.startswith('wechat-native/'):
            if not (rel.startswith('wechat-native/vendor/sax-1.6.1/') or (rel.count('/')==1 and rel.endswith(('.cjs','.js')) and rel!='wechat-native/transport.cjs')): continue
        elif rel.startswith('wechat-test/') and rel!='wechat-test/alpha-client.cjs': continue
        if rel.endswith(('.ps1','.cs','.cpp')): continue
        source=ROOT/src
        if source.is_symlink() or not source.is_file():raise ValueError(src)
        data=source.read_bytes()
        check_source(src,data)
        yield rel,data

def write(z,p,data,mode=0o100644):
    info=zipfile.ZipInfo(p,(2026,12,4,0,0,0))
    info.create_system=3
    info.external_attr=mode<<16
    info.compress_type=zipfile.ZIP_DEFLATED
    z.writestr(info,data,compresslevel=3)

def symlink_ok(name,target):
    resolved=posixpath.normpath(posixpath.join(posixpath.dirname(name),target))
    if posixpath.isabs(target) or resolved.split('/')[0]!=name.split('/')[0]:
        raise ValueError('Escaping dependency symlink: '+name)

def dependency_path(name):
    if not name or name.startswith('/') or '\\' in name or '..' in PurePosixPath(name).parts:
        raise ValueError('Invalid dependency entry')

def embedded_electron(z,root,archive):
    with zipfile.ZipFile(archive) as runtime:
        for member in runtime.infolist():
            name=member.filename
            dependency_path(name)
            if name.startswith('Electron.app/'):
                dest=root+'/Frameworks/'+name
            else:
                dest=root+'/Resources/Electron-licenses/'+name
            data=runtime.read(member)
            mode=member.external_attr >> 16
            if stat.S_ISLNK(mode):symlink_ok(name,data.decode())
            write(z,dest,data,mode or (0o40755 if name.endswith('/') else 0o100644))

def add_python(z,root,archive,wheel,with_pillow=True):
    prefix=root+'/Resources/'
    with tarfile.open(archive,'r:gz') as py:
        for m in py:
            dependency_path(m.name)
            if m.isdir():continue
            # pip vendors Windows launcher templates; the Mac apps never install Windows scripts.
            if m.name.startswith('python/lib/python3.13/site-packages/pip/_vendor/distlib/') and m.name.endswith('.exe'):continue
            if not m.name.startswith('python/'):raise ValueError(m.name)
            if m.issym():
                symlink_ok(m.name,m.linkname)
                write(z,prefix+m.name,m.linkname.encode(),0o120777)
            elif m.isfile():
                write(z,prefix+m.name,py.extractfile(m).read(),stat.S_IFREG|m.mode)
            else:raise ValueError('Unsupported Python member '+m.name)
    if not with_pillow:return
    with zipfile.ZipFile(wheel) as wh:
        for m in wh.infolist():
            if m.is_dir():continue
            dependency_path(m.filename)
            write(z,prefix+'python/lib/python3.13/site-packages/'+m.filename,wh.read(m),m.external_attr>>16 or 0o100644)

def icon(png):
    # PNG-backed ICNS slot; retain the existing public avatar.
    data=png.read_bytes()
    w,h=struct.unpack('>II',data[16:24])
    sizes={128:b'ic07',256:b'ic08',512:b'ic09',1024:b'ic10'}
    if w!=h or w not in sizes:
        from PIL import Image
        im=Image.open(io.BytesIO(data)).convert('RGBA').resize((256,256),Image.Resampling.LANCZOS)
        buf=io.BytesIO(); im.save(buf,'PNG');data=buf.getvalue();w=256
    return b'icns'+struct.pack('>I',len(data)+16)+sizes[w]+struct.pack('>I',len(data)+8)+data

def build(arch, cache, out):
    tag='aarch64' if arch=='arm64' else 'x86_64'
    plat='11_0_arm64' if arch=='arm64' else '10_13_x86_64'
    inputs=[cache/f'electron-v{VERS}-darwin-{arch}.zip',cache/f'cpython-3.13.18+20261201-{tag}-apple-darwin-install_only_stripped.tar.gz',cache/f'pillow-13.0.0-cp313-cp313-macosx_{plat}.whl']
    if tuple(map(digest,inputs))!=HASHES[arch]:raise ValueError('Runtime checksum mismatch')
    out.mkdir(parents=True,exist_ok=True)
    target=out/f'Wendi-WeAL-macOS-{arch}.zip'
    temp=target.with_suffix('.partial')
    with zipfile.ZipFile(temp,'w',allowZip64=True) as z:
        for part,label,app_id,asset in [('dashboard','温迪 公开版','wendi','bot-icon.png'),('weal','WeAL 公开版','weal','assets/alwe-icon.png')]:
            root=label+'.app/Contents'
            info={'CFBundleName':label,'CFBundleDisplayName':label,'CFBundlePackageType':'APPL','CFBundleInfoDictionaryVersion':'6.0','CFBundleExecutable':'launch','CFBundleIconFile':'AppIcon.icns','CFBundleIdentifier':'org.wendi.public.'+app_id,'CFBundleVersion':'1','CFBundleShortVersionString':'0.1.1','LSMinimumSystemVersion':'13.0','NSHighResolutionCapable':True}
            write(z,root+'/Info.plist',plistlib.dumps(info))
            launcher='#!/bin/sh\nset -eu\nbase="$(cd "$(dirname "$0")/.." && pwd -P)"\nexec "$base/Frameworks/Electron.app/Contents/MacOS/Electron" "$base/Resources/app" "$@"\n'
            write(z,root+'/MacOS/launch',launcher.encode(),0o100755)
            write(z,root+'/Resources/AppIcon.icns',icon(ROOT/part/'app'/asset))
            for name,data in app_sources(part): write(z,root+'/Resources/app/'+name,data)
            embedded_electron(z,root,inputs[0])
            add_python(z,root,*inputs[1:],with_pillow=part=='dashboard')
            for file in ['LICENSE','NOTICE.md','docs/RIGHTS-TODO.md']:
                write(z,root+'/Resources/licenses/'+Path(file).name,(ROOT/file).read_bytes())
        write(z,'Mac-Codex交接.md',(ROOT/'docs/MACOS-HANDOFF.md').read_bytes())
        write(z,'macOS-使用说明.md',(ROOT/'docs/MACOS.md').read_bytes())
        write(z,'检查运行环境.command',(ROOT/'release-tools/check-macos.command').read_bytes().replace(b'\r\n',b'\n'),0o100755)
    temp.replace(target)
    return target

if __name__=='__main__':
    args=argparse.ArgumentParser()
    args.add_argument('cache',type=Path);args.add_argument('out',type=Path)
    args.add_argument('--arch',required=True,choices=HASHES)
    opt=args.parse_args()
    artifact=build(opt.arch,opt.cache,opt.out)
    print(artifact.name,digest(artifact))

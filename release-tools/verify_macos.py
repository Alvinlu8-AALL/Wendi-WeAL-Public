"""Check the actual dual-app archive (format, machine code, links, privacy and runtime provenance)."""
import argparse, hashlib, json, posixpath, plistlib, stat, struct, zipfile
from pathlib import Path
from build_macos import VERS, check_source, digest

def verify(archive,reference,arch):
    outputs={}
    cpu={'arm64':0x100000c,'x64':0x1000007}[arch]
    def cpus(header):
        magic=header[:4]
        if magic==b'\xcf\xfa\xed\xfe':return [struct.unpack_from('<I',header,4)[0]]
        if magic in (b'\xca\xfe\xba\xbe',b'\xca\xfe\xba\xbf'):
            n=struct.unpack_from('>I',header,4)[0]
            return [struct.unpack_from('>I',header,8+i*(20 if magic[-1]==190 else 32))[0] for i in range(n)]
        raise ValueError('Expected a Mach-O executable')
    with zipfile.ZipFile(archive) as z,zipfile.ZipFile(reference/f'electron-v{VERS}-darwin-{arch}.zip') as runtime:
        names=set(z.namelist())
        assert len(names)==len(z.infolist()) and z.testzip() is None
        for label in ('温迪 公开版','WeAL 公开版'):
            root=label+'.app/Contents/'
            info=plistlib.loads(z.read(root+'Info.plist'))
            launch=z.getinfo(root+'MacOS/'+info['CFBundleExecutable'])
            assert launch.external_attr>>16 & stat.S_IXUSR
            assert z.read(launch).startswith(b'#!/bin/sh\n') and b'\r' not in z.read(launch)
            assert z.read(root+'Resources/AppIcon.icns').startswith(b'icns')
            assert info['LSMinimumSystemVersion']=='13.0'
            prefix=root+'Frameworks/'
            expected={m.filename:m for m in runtime.infolist() if m.filename.startswith('Electron.app/')}
            assert {n[len(prefix):] for n in names if n.startswith(prefix)}==set(expected)
            for n,m in expected.items():
                other=z.getinfo(prefix+n)
                assert other.CRC==m.CRC and other.file_size==m.file_size
                if not n.endswith('/'):assert (other.external_attr>>16)==(m.external_attr>>16)
            filename=prefix+'Electron.app/Contents/MacOS/Electron'
            with z.open(filename) as file:assert cpu in cpus(file.read(4096))
            app=root+'Resources/app/'
            manifest=json.loads(z.read(app+'package.json'))
            assert app+manifest['main'] in names and app+'preload.cjs' in names and app+'index.html' in names
            source=[n for n in names if n.startswith(app) and not n.endswith('/')]
            for n in source:check_source(n,z.read(n))
            outputs[label]={'bundle_id':info['CFBundleIdentifier'],'app_files':len(source),'electron_entries':len(expected)}
        assert len({o['bundle_id'] for o in outputs.values()})==2
        for m in z.infolist():
            if stat.S_ISLNK(m.external_attr>>16):
                target=z.read(m).decode()
                resolved=posixpath.normpath(posixpath.join(posixpath.dirname(m.filename),target))
                assert not target.startswith('/') and resolved.split('/')[0]==m.filename.split('/')[0]
                # Framework paths traverse Versions/Current, itself a symlink.
                seen=set()
                while resolved not in names and not any(n.startswith(resolved+'/') for n in names):
                    assert resolved not in seen,(m.filename,resolved)
                    seen.add(resolved)
                    pieces=resolved.split('/')
                    for i in range(1,len(pieces)):
                        part='/'.join(pieces[:i])
                        if part in names and stat.S_ISLNK(z.getinfo(part).external_attr>>16):
                            dest=z.read(part).decode()
                            resolved=posixpath.normpath(posixpath.join(posixpath.dirname(part),dest,*pieces[i:]))
                            break
                    else:raise ValueError('Unresolved symlink '+m.filename)
        prefix='温迪 公开版.app/Contents/Resources/python/'
        for key in ('bin/python3.13','lib/python3.13/site-packages/PIL/_imaging.'):
            item=prefix+key if key=='bin/python3.13' else next(n for n in names if n.startswith(prefix+key) and n.endswith('.so'))
            with z.open(item) as file:assert cpu in cpus(file.read(4096))
        assert not any('weal-core/' in n or n.endswith(('.exe','.dpapi','.sqlite3')) for n in names)
        assert not any('runtime-libs/av/' in n for n in names)
        outputs['archive']={'bytes':archive.stat().st_size,'sha256':digest(archive),'members':len(names)}
    return outputs

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('archives',type=Path);p.add_argument('cache',type=Path)
    a=p.parse_args()
    results={arch:verify(a.archives/f'Wendi-WeAL-macOS-{arch}.zip',a.cache,arch) for arch in ('arm64','x64')}
    out=a.archives
    (out/'verification.json').write_text(json.dumps(results,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    (out/'SHA256SUMS.txt').write_text(''.join(v['archive']['sha256']+'  Wendi-WeAL-macOS-'+k+'.zip\n' for k,v in results.items()),encoding='utf-8')
    print(json.dumps(results,ensure_ascii=True))

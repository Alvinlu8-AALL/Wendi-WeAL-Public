"""Build a Windows public update from committed application files and a prior portable manifest."""
import argparse
import hashlib
import json
import re
import subprocess
import zipfile
from pathlib import Path, PurePosixPath

APPS = {'dashboard': '温迪公开版', 'weal': 'WeAL公开版'}


def build(repo, base, target, old_manifest, output):
    def git(*args):
        return subprocess.check_output(['git', '-C', str(repo), *args])

    git('merge-base', '--is-ancestor', base, target)
    changes = git('diff', '--no-renames', '--name-status', '-z', base, target, '--',
                  'dashboard/app/', 'weal/app/').decode().rstrip('\0').split('\0')
    if not changes or len(changes) % 2:
        raise ValueError('Expected application changes')
    entries = {}
    for status, source in zip(changes[::2], changes[1::2]):
        p = PurePosixPath(source)
        corpus_file = source in {'dashboard/app/ai/corpus/starter.json', 'dashboard/app/ai/corpus/LICENSE-KdConv.txt', 'dashboard/app/ai/corpus/SOURCES.md'}
        if status not in ('A', 'M') or (not corpus_file and p.suffix not in ('.css', '.html', '.js', '.cjs', '.py', '.json')):
            raise ValueError('Update requires a separately reviewed full install: '+source)
        if p.suffix == '.json' and p.parts[2:] != ('package.json',) and not corpus_file:
            raise ValueError('Unexpected configuration file')
        entries[str(PurePosixPath(APPS[p.parts[0]], 'resources', 'app', *p.parts[2:]))] = git('show',target+':'+source)
    notes = git('ls-tree', '-r', '--name-only', target, 'docs').decode().splitlines()
    update_notes = [n for n in notes if re.fullmatch(r'docs/UPDATE-[0-9]{8}(?:-r[1-9][0-9]*)?\.md', n)]
    for name in ('README.md', 'NOTICE.md', 'LICENSE', *update_notes):
        entries[name] = git('show',target+':'+name)

    previous = json.loads(old_manifest.read_text(encoding='utf-8-sig'))
    hashes = {row['path']: row['sha256'] for row in previous}
    if len(hashes) != len(previous) or not all(label+'/resources/app/package.json' in hashes for label in APPS.values()):
        raise ValueError('Expected the manifest from the previous public portable package')
    hashes.update((name, hashlib.sha256(data).hexdigest()) for name,data in entries.items())
    entries['files.sha256.json'] = json.dumps([{'path':k,'sha256':v} for k,v in sorted(hashes.items())],
                                              indent=2,ensure_ascii=False).encode()
    with zipfile.ZipFile(output,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as archive:
        for name,data in sorted(entries.items()):
            info=zipfile.ZipInfo(name)
            info.compress_type=zipfile.ZIP_DEFLATED
            archive.writestr(info,data)
    with zipfile.ZipFile(output) as archive:
        if archive.testzip() or set(archive.namelist())!=set(entries):
            raise ValueError('Update verification failed')
        for name,data in entries.items():
            if archive.read(name)!=data:
                raise ValueError('Archive mismatch: '+name)
    return len(entries)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base',required=True)
    parser.add_argument('--target',default='HEAD')
    parser.add_argument('--old-manifest',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    print(build(Path(__file__).resolve().parents[1],args.base,args.target,args.old_manifest,args.output))

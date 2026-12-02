"""Export public runtime dependencies omitted from the source tree, without user data."""
from pathlib import Path
import argparse, hashlib, json, os, zipfile

def main():
 p=argparse.ArgumentParser();p.add_argument('public_root',type=Path);p.add_argument('staged_source',type=Path);p.add_argument('output',type=Path);a=p.parse_args()
 if a.output.exists():raise ValueError('Output already exists')
 rows=[]
 with zipfile.ZipFile(a.output,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
  for part in ('dashboard','weal'):
   base=a.public_root/'源码'/part/'app'
   for folder,dirs,files in os.walk(base,followlinks=False):
    if any((Path(folder)/d).is_symlink() for d in dirs):raise ValueError('Input link')
    dirs[:]=[d for d in dirs if d not in ('__pycache__','.git','node_modules')]
    for name in files:
     src=Path(folder)/name;rel=Path(part)/'app'/src.relative_to(base)
     if src.is_symlink():raise ValueError('Input link')
     if '.before-' in name or name.endswith('.before-relocation') or src.suffix in ('.pyc','.log','.bak'):continue
     if src.suffix in ('.db','.sqlite','.sqlite3','.dpapi') or name.startswith('.env'):raise ValueError('Private artifact')
     if (a.staged_source/rel).exists():continue
     z.write(src,rel.as_posix());rows.append({'path':rel.as_posix(),'sha256':hashlib.sha256(src.read_bytes()).hexdigest()})
  z.writestr('runtime-dependencies.sha256.json',json.dumps(rows,ensure_ascii=False,indent=2))
 print(json.dumps({'files':len(rows),'bytes':a.output.stat().st_size}))
if __name__=='__main__':main()

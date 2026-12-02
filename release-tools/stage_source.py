"""Stage reviewed public sources only; refuses links and existing outputs."""
from pathlib import Path
import argparse, hashlib, json, os, shutil
SKIP={'target','node_modules','.git','dist','__pycache__','runtime','build','native-build'}
BINARY={'.exe','.dll','.pyd','.pdb','.lib','.obj','.wasm','.zip','.7z','.gz','.traineddata','.pyc'}
BAD={'.db','.sqlite','.sqlite3','.dpapi','.log','.bak'}
def main():
 p=argparse.ArgumentParser();p.add_argument('public_root',type=Path);p.add_argument('output',type=Path);a=p.parse_args()
 root=a.public_root.resolve();out=a.output.resolve()
 if out.exists() or root==out or root not in out.parents:raise ValueError('Choose a new output below the public root')
 out.mkdir(parents=True);manifest=[]
 for part in ['dashboard','weal','weal-core']:
  base=root/'源码'/part
  for folder,dirs,files in os.walk(base,followlinks=False):
   for d in dirs:
    if (Path(folder)/d).is_symlink():raise ValueError('Input symlink')
   dirs[:]=[d for d in dirs if d not in SKIP]
   for name in files:
    src=Path(folder)/name;rel=src.relative_to(base)
    if src.is_symlink():raise ValueError('Input symlink')
    if '.before-' in name or name.endswith('.before-relocation') or name in ('weal-workspace-metadata.json',):continue
    if src.suffix.lower() in BAD or name.startswith('.env'):raise ValueError('Unexpected private artifact: '+str(rel))
    if src.suffix.lower() in BINARY or src.stat().st_size>50*1024*1024:continue
    dest=out/part/rel;dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(src,dest)
    manifest.append({'path':dest.relative_to(out).as_posix(),'sha256':hashlib.sha256(dest.read_bytes()).hexdigest()})
 (out/'source-files.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
 print(json.dumps({'files':len(manifest),'output':str(out)},ensure_ascii=False))
if __name__=='__main__':main()

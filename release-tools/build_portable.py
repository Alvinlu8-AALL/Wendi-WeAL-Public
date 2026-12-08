"""Assemble an isolated portable bundle from reviewed public sources and verified runtimes."""
from pathlib import Path
import argparse, json, hashlib, shutil, os, zipfile, sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from set_icon import apply
from sanitize_build_paths import sanitize
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def copy_tree(src,dst):
 for folder,dirs,files in os.walk(src,followlinks=False):
  if any((Path(folder)/d).is_symlink() for d in dirs):raise ValueError('Input symlink')
  dirs[:]=[d for d in dirs if d not in ('__pycache__','.git','node_modules')]
  for f in files:
   p=Path(folder)/f
   if p.is_symlink():raise ValueError('Input symlink')
   if '.before-' in f or '.before-relocation' in f or p.suffix in ('.log','.bak','.pyc','.dpapi','.db','.sqlite','.sqlite3'):continue
   q=dst/p.relative_to(src);q.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(p,q)
def main():
 p=argparse.ArgumentParser();p.add_argument('public_root',type=Path);p.add_argument('runtime',type=Path);p.add_argument('core',type=Path);p.add_argument('output',type=Path);p.add_argument('--runtime-exe',default='electron.exe');p.add_argument('--docs-root',type=Path);p.add_argument('--build-prefix',action='append',default=[]);a=p.parse_args()
 root=a.public_root.resolve();out=a.output.resolve()
 if out.exists() or root not in out.parents:raise ValueError('Output must be a new folder under public root')
 core=a.core.resolve();manifest=json.loads((core/'weal-build.json').read_text(encoding='utf-8-sig'))
 if manifest.get('native_components') not in ('compiled_from_weal_source','unmodified_official_release'):raise ValueError('Need a verified WeAL core manifest')
 for e in manifest['files']:
  q=(core/e['path']).resolve()
  if core not in q.parents or sha(q)!=e['sha256']:raise ValueError('Core manifest mismatch')
 out.mkdir(parents=True)
 for part,label,icon in [('dashboard','温迪公开版','bot.ico'),('weal','WeAL公开版','assets/alwe.ico')]:
  dest=out/label;dest.mkdir();runtime=a.runtime.resolve()
  for f in runtime.iterdir():
   if f.is_file() and (f.suffix.lower() in ('.exe','.dll','.pak','.bin','.dat') or f.name.startswith('LICENSE') or f.name in ('version','vk_swiftshader_icd.json')):
    if f.suffix.lower()=='.exe' and f.name!=a.runtime_exe:continue
    name=label+'.exe' if f.name==a.runtime_exe else label+'_wer.dll' if f.name in ('electron_wer.dll','WendiBot_wer.dll','WeAL_wer.dll') else f.name
    shutil.copy2(f,dest/name)
   elif f.name=='locales':copy_tree(f,dest/'locales')
  src=(root/'源码' if (root/'源码').is_dir() else root)/part/'app';copy_tree(src,dest/'resources/app');apply(dest/(label+'.exe'),src/icon)
  if part=='weal':
   for e in manifest['files']:
    q=dest/'native-core'/e['path'];q.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(core/e['path'],q)
   packaged=json.loads(json.dumps(manifest))
   if a.build_prefix:
    result=sanitize(dest/'native-core/WeALService.exe',a.build_prefix)
    for e in packaged['files']:
     if e['path']=='WeALService.exe':e['sha256']=result['sha256']
    packaged['build_path_redaction']={'replacements':result['replacements'],'code_sections_changed':False}
   (dest/'native-core/weal-build.json').write_text(json.dumps(packaged,ensure_ascii=False,indent=2),encoding='utf-8')
   # Rebuild input for the companion source tree. These are WeAL's verified
   # packaged components, not a claim that the modified bridge is upstream-original.
   build_inputs={'version':str(packaged.get('upstream','WeRC 1.2.16')).removeprefix('WeRC '),'origin':'WeAL packaged components; see weal-build.json and WEAL-MODIFICATIONS.md','files':[e for e in packaged['files'] if e['path'] not in ('WeALService.exe','WEAL-MODIFICATIONS.md')]}
   (dest/'native-core/manifest.json').write_text(json.dumps(build_inputs,ensure_ascii=False,indent=2),encoding='utf-8')
 docs=a.docs_root or root
 for name in ('README.md','NOTICE.md','LICENSE'):
  if not (docs/name).is_file():raise ValueError('Missing release document: '+name)
  shutil.copy2(docs/name,out/name)
 if not (docs/'docs').is_dir():raise ValueError('Missing documentation')
 copy_tree(docs/'docs',out/'docs')
 rows=[{'path':p.relative_to(out).as_posix(),'sha256':sha(p)} for p in out.rglob('*') if p.is_file()]
 (out/'files.sha256.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2),encoding='utf-8')
 print(json.dumps({'files':len(rows),'output':str(out)},ensure_ascii=False))
if __name__=='__main__':main()

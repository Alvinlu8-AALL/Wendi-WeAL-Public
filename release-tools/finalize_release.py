"""Create release ZIPs only after candidate audits pass."""
from pathlib import Path
import argparse,hashlib,json,zipfile,sys,os
sys.path.insert(0,str(Path(__file__).resolve().parent))
from scan_release import scan

def digest(p):
 h=hashlib.sha256()
 with p.open('rb') as f:
  for chunk in iter(lambda:f.read(4*1024*1024),b''):h.update(chunk)
 return h.hexdigest()

def release_files(root):
 for folder,dirs,files in os.walk(root,followlinks=False):
  dirs[:]=[d for d in dirs if d not in ('.git','.hg','.svn','__pycache__')]
  for name in dirs+files:
   p=Path(folder)/name
   if p.is_symlink() or (hasattr(p,'is_junction') and p.is_junction()):raise ValueError('Release input link')
  for name in sorted(files):
   if name not in ('.git','.hg','.svn') and not name.endswith('.pyc'):yield Path(folder)/name

def archive(root,out):
 if out.exists():raise ValueError('Refusing to overwrite archive')
 with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
  for p in sorted(release_files(root)):
   z.write(p,p.relative_to(root).as_posix())
 with zipfile.ZipFile(out) as z:
  if z.testzip():raise ValueError('ZIP integrity failure')

def check_portable(root):
 app=root/'温迪公开版/resources/app'
 runtime=app/'wechat-native/runtime'
 for config in runtime.glob('python*._pth'):
  for entry in config.read_text(encoding='utf-8-sig').splitlines():
   if entry.strip().endswith('.zip'):
    stdlib=runtime/entry.strip()
    if not stdlib.is_file():raise ValueError('Missing embedded Python standard library')
    with zipfile.ZipFile(stdlib) as z:
     if z.testzip() or not any(n.startswith('encodings/') for n in z.namelist()):raise ValueError('Invalid embedded Python standard library')
 for base in [app/'video/runtime-libs']:
  if any(base.glob('av*')):raise ValueError('Optional PyAV runtime must not be bundled in this public edition')

def main():
 p=argparse.ArgumentParser();p.add_argument('candidate',type=Path);p.add_argument('reports',type=Path);p.add_argument('--date',default='20261201');a=p.parse_args()
 if len(a.date)!=8 or not a.date.isdigit():raise ValueError('Date must be YYYYMMDD')
 for name,label in [('GitHub源码','source'),('Windows-x64','windows-x64')]:
  root=a.candidate/name
  if not root.is_dir():raise ValueError('Missing candidate '+name)
  if label=='windows-x64':check_portable(root)
  if label=='source':
   rows=[{'path':f.relative_to(root).as_posix(),'sha256':digest(f)} for f in sorted(release_files(root)) if f.name!='source-files.json']
   (root/'source-files.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2),encoding='utf-8')
  result=scan(root)
  (a.reports/(label+'-final-audit.json')).write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
  if result['findings']:
   print(json.dumps(result['findings'],ensure_ascii=False));raise ValueError('Audit findings must be resolved')
  archive(root,a.candidate/('Wendi-WeAL-'+label+'-'+a.date+'-preview.zip'))
 sums=[]
 for f in sorted(a.candidate.glob('*-'+a.date+'*.zip')):sums.append(digest(f)+'  '+f.name)
 (a.candidate/'SHA256SUMS.txt').write_text('\n'.join(sums)+'\n',encoding='utf-8')
 print(json.dumps({'archives':len(sums),'checksums':'SHA256SUMS.txt'}))
if __name__=='__main__':main()

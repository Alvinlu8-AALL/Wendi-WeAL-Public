"""Offline candidate audit. Prints paths and categories, never matching secrets."""
from pathlib import Path
import argparse,json,os,re,hashlib
TEXT={'.cjs','.mjs','.js','.json','.rs','.cpp','.c','.cs','.h','.hpp','.inc','.toml','.ps1','.cmd','.bat','.py','.css','.html','.ts','.tsx','.md','.txt','.yaml','.yml','.xml','.ini','.cfg','.config','.props','.targets',''}
def scan(root):
 findings=[];rows=[]
 markers=[m for m in os.environ.get('RELEASE_PRIVATE_MARKERS','').split('|') if m]
 binary_patterns=[m.encode(enc) for m in markers for enc in ('utf-8','utf-16-le')]
 for folder,dirs,files in os.walk(root,followlinks=False):
  for d in dirs:
   p=Path(folder)/d
   if p.is_symlink():findings.append({'path':p.relative_to(root).as_posix(),'kind':'symlink'})
  dirs[:]=[d for d in dirs if d not in ('.git','.hg','.svn','__pycache__') and not (Path(folder)/d).is_symlink()]
  for f in files:
   if f in ('.git','.hg','.svn') or f.endswith('.pyc'):continue
   p=Path(folder)/f;rel=p.relative_to(root).as_posix()
   if p.is_symlink():findings.append({'path':rel,'kind':'symlink'});continue
   if p.suffix.lower() in ('.dpapi','.db','.sqlite','.sqlite3','.log','.bak','.pdb') or f.startswith('.env') or f in ('ai-connection.json','bot-config.json','bot-config.dpapi','personas.json','runtime.ndjson'):
    findings.append({'path':rel,'kind':'runtime_or_private_file'})
   if p.suffix.lower() in TEXT and p.stat().st_size<16*1024*1024:
    text=p.read_text(encoding='utf-8-sig',errors='replace')
    # Owner markers are supplied only by the local caller, not embedded in a public scanner.
    for marker in markers:
     if marker and marker.casefold() in text.casefold():findings.append({'path':rel,'kind':'private_reference'});break
    if re.search(r'(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{24,}|Bearer [a-f0-9]{48,}',text):findings.append({'path':rel,'kind':'possible_credential'})
   elif binary_patterns:
    with p.open('rb') as stream:
     tail=b''
     for chunk in iter(lambda:stream.read(4*1024*1024),b''):
      block=tail+chunk
      if any(pattern in block for pattern in binary_patterns):findings.append({'path':rel,'kind':'private_reference_in_binary'});break
      tail=block[-max(map(len,binary_patterns)):]
   rows.append({'path':rel,'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()})
 return {'files':len(rows),'bytes':sum(r['bytes'] for r in rows),'findings':findings,'manifest':rows}
def main():
 p=argparse.ArgumentParser();p.add_argument('root',type=Path);p.add_argument('--report',type=Path,required=True);a=p.parse_args();result=scan(a.root.resolve());a.report.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8');print(json.dumps({k:v for k,v in result.items() if k!='manifest'},ensure_ascii=False));raise SystemExit(1 if result['findings'] else 0)
if __name__=='__main__':main()

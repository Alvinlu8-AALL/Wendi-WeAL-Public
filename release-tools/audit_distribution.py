"""Check packaged notices and corresponding-source archives; not legal certification."""
from pathlib import Path
import argparse,json,hashlib,zipfile

def audit(bundle):
 core=bundle/'WeAL公开版/native-core';app=bundle/'温迪公开版/resources/app'
 entries=json.loads((core/'licenses/dependency-inventory.json').read_text(encoding='utf-8-sig'))
 missing=[{'component':e['name'],'path':n} for e in entries for n in e.get('notices',[]) if not (core/n).is_file()]
 missing += [{'component':e['name'],'path':'notice list empty'} for e in entries if not e.get('notices')]
 archives=[]
 required={'werc-emoticon-codec-source.zip':['codec.cpp','CMakeLists.txt','COPYING','README.md','source/libde265-1.1.3/libde265/de265.cc','source/jbigkit-2.2/libjbig/jbig.c'],
           'mp4parse-source.zip':['mp4parse/LICENSE','mp4parse/README.md','mp4parse/src/lib.rs']}
 for name,paths in required.items():
  file=core/'open-source-components'/name
  if not file.is_file():archives.append({'archive':name,'missing':True});continue
  with zipfile.ZipFile(file) as z:
   archives.append({'archive':name,'sha256':hashlib.sha256(file.read_bytes()).hexdigest(),'crc_ok':z.testzip() is None,'missing_required_files':[p for p in paths if p not in z.namelist()]})
 video=[p.name for p in (app/'video/runtime-libs/av.libs').glob('*.dll')]
 return {'core_inventory_components':len(entries),'missing_notices':missing,'source_archives':archives,
         'video_bundled_dll_count':len(video),'video_encoder_libraries':[x for x in video if x.startswith(('libx264','libx265'))],
         'scope':'Checks file presence and ZIP integrity, not binary/source reproducibility or legal authorization',
         'video_distribution':'excluded; user-installed optional dependency' if not video else 'bundled; source/licensing review required',
         'open_items':(['Video FFmpeg and bundled library source/licensing review'] if video else [])+['Game artwork redistribution authorization','Clean-machine acceptance testing; unsigned build disclosure']}

if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('bundle',type=Path);p.add_argument('report',type=Path);a=p.parse_args()
 result=audit(a.bundle);a.report.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8');print(json.dumps(result,ensure_ascii=False))

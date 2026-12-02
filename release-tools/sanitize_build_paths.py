"""Redact build-machine prefixes in PE read-only data without changing offsets.

For source/debug paths only. Refuses executable sections and non-path matches.
Prefer compiler --remap-path-prefix for future clean builds. Rehash after use.
"""
from pathlib import Path
import argparse,hashlib,json,struct

def sanitize(file,prefixes):
 data=bytearray(file.read_bytes());pe=struct.unpack_from('<I',data,0x3c)[0]
 if data[pe:pe+4]!=b'PE\0\0':raise ValueError('Not PE')
 count=struct.unpack_from('<H',data,pe+6)[0];opt=struct.unpack_from('<H',data,pe+20)[0]
 sections=[]
 for i in range(count):
  off=pe+24+opt+40*i;size,start=struct.unpack_from('<II',data,off+16);flags=struct.unpack_from('<I',data,off+36)[0]
  sections.append((start,start+size,flags))
 replacements=0
 for prefix in sorted(prefixes,key=len,reverse=True):
  for enc in ('utf-8','utf-16-le'):
   old=prefix.encode(enc);pos=0
   while (at:=data.find(old,pos))>=0:
    end=at+len(old);sec=next((s for s in sections if s[0]<=at and end<=s[1]),None)
    if not sec or sec[2]&0x20000000 or sec[2]&0x20:raise ValueError('Path not in non-executable PE data')
    tail=data[end:end+600].decode(enc,errors='replace').split('\0')[0]
    if not tail.startswith(('\\','/')) or not any(x in tail for x in ('.rs','.pdb','.cpp','.h')):raise ValueError('Not a recognized source/debug path')
    base='C:\\build\\public';new=base.encode(enc);pad='_'.encode(enc)
    if len(new)>len(old) or (len(old)-len(new))%len(pad):raise ValueError('Cannot preserve encoding size')
    data[at:end]=new+pad*((len(old)-len(new))//len(pad));replacements+=1;pos=end
 file.write_bytes(data)
 return {'replacements':replacements,'sha256':hashlib.sha256(data).hexdigest()}

def main():
 p=argparse.ArgumentParser();p.add_argument('file',type=Path);p.add_argument('--prefix',action='append',required=True);p.add_argument('--report',type=Path,required=True);a=p.parse_args()
 result=sanitize(a.file,a.prefix);a.report.write_text(json.dumps(result,indent=2),encoding='utf-8');print(json.dumps(result))
if __name__=='__main__':main()

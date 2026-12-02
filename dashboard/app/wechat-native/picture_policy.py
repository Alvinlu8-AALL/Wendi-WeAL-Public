"""Resolve a locally approved picture, independent of model supplied paths."""
import json,hashlib,re
from pathlib import Path

def approved_picture(root,identifier):
 if not isinstance(identifier,str) or not re.fullmatch('[a-f0-9]{64}',identifier):raise ValueError('picture_unavailable')
 root=Path(root);catalog=root/'catalog.json'
 if root.is_symlink() or catalog.is_symlink() or catalog.stat().st_size>200000:raise ValueError('picture_unavailable')
 data=json.loads(catalog.read_text(encoding='utf-8'))
 if data.get('version')!=1 or not isinstance(data.get('rows'),list) or len(data['rows'])>100:raise ValueError('picture_unavailable')
 matches=[r for r in data['rows'] if isinstance(r,dict) and r.get('id')==identifier]
 if len(matches)!=1 or matches[0].get('enabled') is not True or matches[0].get('kind') not in ('png','jpeg'):raise ValueError('picture_unavailable')
 file=root/(identifier+'.'+matches[0]['kind'])
 if file.is_symlink() or not file.resolve().is_relative_to(root.resolve()) or not file.is_file() or not 12<=file.stat().st_size<=8*1024*1024:raise ValueError('picture_unavailable')
 b=file.read_bytes()
 if len(b)>8*1024*1024 or hashlib.sha256(b).hexdigest()!=identifier or not (b.startswith(b'\x89PNG\r\n\x1a\n') if matches[0]['kind']=='png' else b.startswith(b'\xff\xd8\xff')):raise ValueError('picture_unavailable')
 return file.resolve()

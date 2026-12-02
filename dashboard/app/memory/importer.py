"""Strict import preview. Explicit role mapping; never silently skips a line."""
import json,re,datetime,hashlib

def parse_import(content,format,mapping):
 if not isinstance(content,str) or len(content.encode('utf-8'))>80000 or not isinstance(mapping,dict):raise ValueError('invalid_import')
 if format=='json':
  raw=json.loads(content)
  if not isinstance(raw,list):raise ValueError('json_array_required')
 elif format=='txt':
  raw=[]
  for line in content.splitlines():
   if not line.strip():continue
   m=re.fullmatch(r'\[(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:[+-]\d\d:\d\d|Z))\] ([^:：]{1,100}): (.+)',line)
   if not m:raise ValueError('unsupported_txt_line')
   raw.append({'at':m[1],'sender':m[2],'content':m[3]})
 else:raise ValueError('unsupported_format')
 if not 1<=len(raw)<=200:raise ValueError('record_limit')
 records=[]
 for row in raw:
  if not isinstance(row,dict) or set(row)-{'at','sender','content'}:raise ValueError('invalid_record')
  sender=row.get('sender');body=row.get('content');at=row.get('at')
  if not isinstance(sender,str) or not isinstance(body,str) or not body.strip() or len(body)>16000 or '\0' in body:raise ValueError('invalid_record')
  if re.search(r'(?:sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S+|api.?key\s*[:=]|密码\s*[:：])',body,re.I):raise ValueError('sensitive_import')
  role=mapping.get(sender)
  if role not in ('user','assistant'):raise ValueError('unmapped_sender')
  if isinstance(at,str):
   t=datetime.datetime.fromisoformat(at.replace('Z','+00:00'))
   if t.tzinfo is None:raise ValueError('timezone_required')
   at=int(t.timestamp()*1000)
  if type(at) is not int or at<0:raise ValueError('invalid_time')
  records.append({'role':role,'content':body,'at':at,'original_sender':sender})
 if not any(row['role']=='user' for row in records):raise ValueError('user_required')
 records.sort(key=lambda row:row['at'])
 return records

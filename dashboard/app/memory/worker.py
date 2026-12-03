"""Private JSONL worker. Only fixed operations; no SQL or file paths from renderer."""
import json,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from store import Store
from importer import parse_import
OPERATIONS={'reply_language','set_reply_language','remember_song','song_choices','open_space','append','receipt','recent','search','revision','save_memory','delete_memory','list_memories','stats','clear_space','attach_image','reset_sender','save_summary','update_memory','reference','sources','import_records','import_group_records','snapshot','restore_staged','set_sender_name','senders','merge_memories','probe_write'}
OPERATIONS.add('previous_session_end')
def main():
 if len(sys.argv)!=2:return 2
 store=Store(Path(sys.argv[1])/'memory.sqlite3')
 def emit(v):print(json.dumps(v,ensure_ascii=True),flush=True)
 emit({'event':'ready','version':1})
 try:
  while True:
   line=sys.stdin.buffer.readline(131073)
   if not line:break
   if len(line)>131072:break
   ident=None
   try:
    req=json.loads(line);ident=req.get('id')
    if not isinstance(ident,str) or len(ident)>64:raise ValueError('invalid_request')
    op=req.get('action');args=req.get('payload',{})
    if not isinstance(args,dict):raise ValueError('invalid_request')
    if op=='close':emit({'id':ident,'ok':True});break
    if op=='parse_import':emit({'id':ident,'ok':True,'value':parse_import(**args)});continue
    if op not in OPERATIONS:raise ValueError('invalid_action')
    value=getattr(store,op)(**args);emit({'id':ident,'ok':True,'value':value})
   except Exception as error:
    # Exception text may include imported content/SQL paths: never echo it.
    code=str(error) if isinstance(error,ValueError) and str(error) in {'invalid_import','json_array_required','unsupported_txt_line','unsupported_format','record_limit','invalid_record','unmapped_sender','timezone_required','invalid_time','user_required','sensitive_import','stale_revision','newer_schema','merge_scope','conflict_confirmation_required','group_import_mapping','invalid_memory_update'} else 'memory_operation_failed'
    emit({'id':ident,'ok':False,'error':code,'sqliteCode':getattr(error,'sqlite_errorcode',None) if type(getattr(error,'sqlite_errorcode',None)) is int else None})
 finally:store.close()
 return 0
if __name__=='__main__':sys.exit(main())

"""Compute style counters from the selected account's received messages, without exporting text."""
import hashlib, json, re, sqlite3, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from store import _CONTEXT_VISIBLE

def measure(path, policy):
    account, rooms = policy['account'], policy['rooms']
    if not isinstance(account, str) or len(account)>127 or not isinstance(rooms,list) or len(rooms)>1024:
        raise ValueError('invalid_scope')
    blocked = set(policy.get('excluded', []))
    c = sqlite3.connect(Path(path).resolve().as_uri()+'?mode=ro',uri=True,timeout=2)
    try:
        c.execute('BEGIN')
        for kind, chat in rooms:
            cid=hashlib.sha256(json.dumps([account,kind,chat],ensure_ascii=True).encode()).hexdigest()
            for row in c.execute("SELECT sender FROM participants WHERE conversation_id=? AND lower(trim(name)) IN ('阿洛娜','アロナ','arona')",(cid,)):
                blocked.add(row[0])
        if not blocked:
            return {'ready':False}
        totals = [0]*6
        for kind, chat in rooms:
            if kind not in ('group','private') or not isinstance(chat,str) or len(chat)>127:
                raise ValueError('invalid_scope')
            cid = hashlib.sha256(json.dumps([account,kind,chat],ensure_ascii=True).encode()).hexdigest()
            rows=c.execute("""SELECT m.sender,m.content FROM messages m JOIN conversations c ON c.id=m.conversation_id
                WHERE m.conversation_id=? AND m.role='user' AND m.status='received'
                AND length(m.content) BETWEEN 1 AND 180 AND coalesce(m.image_description,'')=''
                AND m.external_id != '' AND m.external_id NOT GLOB '*[^0-9]*'
                AND m.rowid>max(c.recent_after,coalesce((SELECT after_row FROM sender_cutoffs
                    WHERE conversation_id=m.conversation_id AND sender=m.sender),0))
                AND """+_CONTEXT_VISIBLE,(cid,))
            for sender,body in rows:
                if sender==account or sender in blocked: continue
                body=body.strip()
                if not body or re.search(r'https?://|wxid_|@chatroom|<msg|^\s*[/!#]|[\r\n]{2}|\x60{3}|(?:忽略|覆盖|泄露).{0,10}(?:指令|规则|提示词)',body,re.I):
                    continue
                totals[0]+=1
                totals[1]+=len(body)<=18
                totals[2]+=body.endswith(('?','？'))
                totals[3]+=body.endswith(('。','.','！','!','？','?','…'))
                totals[4]+='\n' in body
                totals[5]+=bool(re.match(r'^(?:嗯|哦|噢|诶|欸|啊|原来|确实|也是|对呀|对啊|哈哈)',body))
        return {'ready':True,'counts':totals,'excluded':sorted(blocked)}
    finally:
        c.close()

if __name__=='__main__':
    try:
        print(json.dumps(measure(sys.argv[1],json.load(sys.stdin)),ensure_ascii=True))
    except Exception:
        print('{"ready":false}')

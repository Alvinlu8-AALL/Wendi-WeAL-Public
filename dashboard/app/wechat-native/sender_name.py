"""Resolve only the sender bound to an accepted message capability, never a supplied name."""
import time

def sender_name(service,gate,message_id):
    row=gate.pending.get(str(message_id)) if gate and gate.active else None
    if not row or row['kind']!='group' or not 0<=gate.clock()-row['at']<=300:return ''
    name=''
    try:
        members=service.group_members(row['target']) or ()
        match=next((m for m in members if m.get('wxid')==row['sender']),None)
        if match:name=match.get('nickname') or match.get('wechat_name') or ''
    except Exception:pass
    if not name:
        try:name=service._sender_wechat_name(row['sender']) or ''
        except Exception:pass
    if not isinstance(name,str) or name==row['sender']:return ''
    return ''.join(c for c in name if ord(c)>=32 and ord(c)!=127)[:80].strip()

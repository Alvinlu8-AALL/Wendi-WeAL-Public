'use strict';

// Only the desktop-side transport may bind a session and feed events.
// Bot HTTP clients get a read-only view scoped to one explicitly granted account.
class ReceiveChannel {
  constructor(db){
    this.db=db;
    this.session=null;
    this.listeners=new Map();
    db.exec(`CREATE TABLE IF NOT EXISTS receive_messages(
      position INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL,
      conversation TEXT NOT NULL, message_id TEXT NOT NULL, payload TEXT NOT NULL,
      UNIQUE(account,conversation,message_id));
      CREATE INDEX IF NOT EXISTS receive_by_account ON receive_messages(account,position);
      CREATE TABLE IF NOT EXISTS receive_identities(account TEXT PRIMARY KEY, self TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS receive_permissions(grant_id TEXT PRIMARY KEY, account TEXT NOT NULL);`);
  }
  bind(account, self, version, sender=null, readMedia=null){
    if(![account,self].every(x=>typeof x==='string'&&/^[a-zA-Z0-9_.-]{1,128}$/.test(x))||typeof version!=='string'||version.length>80)throw Error('invalid_binding');
    const identity=this.db.prepare('SELECT self FROM receive_identities WHERE account=?').get(account);
    if(identity&&identity.self!==self)throw Error('account_identity_mismatch');
    this.db.prepare('INSERT OR IGNORE INTO receive_identities VALUES(?,?)').run(account,self);
    this.disconnect();const session={account,self,version,sender,readMedia,abort:new AbortController()};this.session=session;
    return {accept:payload=>this.accept(session,payload),close:()=>{if(this.session===session)this.disconnect();}};
  }
  disconnect(){
    const previous=this.session;this.session=null;previous?.abort.abort();
    for(const res of this.listeners.keys())res.end('event: stream.closed\ndata: {}\n\n');
    this.listeners.clear();
  }
  accept(session,p){
    const m=p?.message,r=p?.route;
    if(session!==this.session||p?.schema_version!==3||p.account_id!==session.account||p.sender_id!==session.self||
       r?.receiver!==session.self||!r?.sender||!r?.conversation||r.conversation!==p.target_id||
       !Number.isFinite(Date.parse(p.observed_at))||typeof m?.native_message_id!=='string'||
       !/^[1-9]\d{0,19}$/.test(m.native_message_id)||!Number.isSafeInteger(m.message_type))throw Error('invalid_received_message');
    const json=JSON.stringify(p);if(Buffer.byteLength(json)>262144)throw Error('message_too_large');
    const result=this.db.prepare('INSERT INTO receive_messages(account,conversation,message_id,payload) VALUES(?,?,?,?) ON CONFLICT(account,conversation,message_id) DO NOTHING').run(session.account,r.conversation,m.native_message_id,json);
    if(!result.changes)return false;
    const frame='id: '+result.lastInsertRowid+'\nevent: message.received\ndata: {}\n\n';
    for(const res of this.listeners.keys())if(!res.write(frame))res.end();
    return true;
  }
  allow(grantId){
    if(!this.session)throw Error('wechat_channel_unavailable');
    this.db.prepare('INSERT INTO receive_permissions VALUES(?,?)').run(grantId,this.session.account);
  }
  revoke(id){
    this.db.prepare('DELETE FROM receive_permissions WHERE grant_id=?').run(id);
    for(const [res,owner] of this.listeners)if(owner===id){this.listeners.delete(res);res.end();}
  }
  handle(ep,req,res,reply,grant){
    const q=new URL(req.url,'http://localhost').searchParams,a=q.get('account_id');
    const row=this.db.prepare('SELECT account FROM receive_permissions WHERE grant_id=?').get(grant.id);
    if(!row||row.account!==a||q.getAll('account_id').length!==1)return reply(403,{error:'account_scope_required'});
    const session=this.session;
    if(!session||session.account!==a)return reply(503,{error:'wechat_channel_unavailable'});
    if(ep.endsWith('/connections'))return reply(200,{current_connection:{account_id:a,selection_required:false},data:{account_id:a,weal_binding:{version:1,self:session.self},installation:{version:session.version}}});
    const raw=q.get('after')??'0',limitText=q.get('limit')??'100';
    if(q.getAll('after').length>1||q.getAll('limit').length>1||!/^(-1|\d+)$/.test(raw)||!Number.isSafeInteger(Number(raw))||!/^\d+$/.test(limitText)||+limitText<1||+limitText>200)return reply(400,{error:'invalid_cursor_or_limit'});
    const after=Number(raw),limit=Number(limitText);
    const last=this.db.prepare('SELECT MAX(position) AS n FROM receive_messages WHERE account=?').get(a).n??0;
    if(after>last)return reply(409,{error:'cursor_ahead'});
    if(ep.endsWith('/stream')){
      if(after<0)return reply(400,{error:'invalid_cursor'});
      if(this.listeners.size>=16)return reply(429,{error:'stream_limit'});
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
      res.write('event: receive.status\ndata: {"health":{"connected":true}}\n\n');
      if(last>after)res.write('id: '+last+'\nevent: message.received\ndata: {}\n\n');
      this.listeners.set(res,grant.id);res.once('close',()=>this.listeners.delete(res));return;
    }
    const records=after===-1?
      this.db.prepare('SELECT position,payload FROM receive_messages WHERE account=? ORDER BY position DESC LIMIT ?').all(a,limit).reverse():
      this.db.prepare('SELECT position,payload FROM receive_messages WHERE account=? AND position>? ORDER BY position LIMIT ?').all(a,after,limit);
    const data=records.map(r=>({position:r.position,payload:JSON.parse(r.payload)}));
    return reply(200,{account_id:a,data,next_cursor:data.at(-1)?.position??Math.max(0,after)});
  }
}
module.exports={ReceiveChannel};
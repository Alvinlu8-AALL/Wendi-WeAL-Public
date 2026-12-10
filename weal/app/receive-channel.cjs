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
      conversation TEXT NOT NULL, message_id TEXT NOT NULL, payload TEXT NOT NULL, login_hash TEXT,
      UNIQUE(account,conversation,message_id));
      CREATE INDEX IF NOT EXISTS receive_by_account ON receive_messages(account,position);
      CREATE TABLE IF NOT EXISTS receive_file_previews(
        position INTEGER PRIMARY KEY, account TEXT NOT NULL, conversation TEXT NOT NULL,
        message_id TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS file_previews_by_account ON receive_file_previews(account,position);
      CREATE TABLE IF NOT EXISTS receive_recovered_text(
        account TEXT NOT NULL, conversation TEXT NOT NULL, message_id TEXT NOT NULL,
        at TEXT NOT NULL, direction TEXT NOT NULL, body TEXT NOT NULL, kind INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY(account,conversation,message_id));
      CREATE INDEX IF NOT EXISTS receive_recovered_by_account ON receive_recovered_text(account,at);
      CREATE VIEW IF NOT EXISTS receive_deliveries AS
        SELECT position,account,conversation,message_id,payload FROM receive_messages
        UNION ALL SELECT position,account,conversation,message_id,payload FROM receive_file_previews;
      CREATE TABLE IF NOT EXISTS receive_identities(account TEXT PRIMARY KEY, self TEXT NOT NULL, created_at TEXT);
      CREATE TABLE IF NOT EXISTS receive_live_logins(
        account TEXT PRIMARY KEY, login_hash TEXT, start_after INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS receive_intervals(
        account TEXT NOT NULL, start_after INTEGER NOT NULL, gaps INTEGER NOT NULL,
        dropped INTEGER NOT NULL, discarded_at_close INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(account,start_after));
      CREATE TABLE IF NOT EXISTS receive_permissions(grant_id TEXT PRIMARY KEY, account TEXT NOT NULL,
        directory INTEGER NOT NULL DEFAULT 0);`);
    if (!db.prepare('PRAGMA table_info(receive_messages)').all().some(col => col.name === 'login_hash'))
      db.exec('ALTER TABLE receive_messages ADD COLUMN login_hash TEXT');
    if (!db.prepare('PRAGMA table_info(receive_recovered_text)').all().some(col => col.name === 'kind'))
      db.exec('ALTER TABLE receive_recovered_text ADD COLUMN kind INTEGER NOT NULL DEFAULT 1');
    if (!db.prepare('PRAGMA table_info(receive_permissions)').all().some(col => col.name === 'directory'))
      db.exec('ALTER TABLE receive_permissions ADD COLUMN directory INTEGER NOT NULL DEFAULT 0');
    if (!db.prepare('PRAGMA table_info(receive_identities)').all().some(col => col.name === 'created_at')){
      db.exec('ALTER TABLE receive_identities ADD COLUMN created_at TEXT');
      db.prepare(`UPDATE receive_identities SET created_at=COALESCE((SELECT MIN(json_extract(payload,'$.observed_at'))
        FROM receive_messages WHERE receive_messages.account=receive_identities.account),?)`).run(new Date().toISOString());
    }
  }
  bind(account, self, version, sender=null, readMedia=null, verifyLogin=null, previousReplyFloor=null, loginHash=null){
    if(![account,self].every(x=>typeof x==='string'&&/^[a-zA-Z0-9_.-]{1,128}$/.test(x))||typeof version!=='string'||version.length>80)throw Error('invalid_binding');
    const identity=this.db.prepare('SELECT self FROM receive_identities WHERE account=?').get(account);
    if(identity&&identity.self!==self)throw Error('account_identity_mismatch');
    this.db.prepare('INSERT OR IGNORE INTO receive_identities(account,self,created_at) VALUES(?,?,?)')
      .run(account,self,new Date().toISOString());
    this.disconnect();
    const startAfter=this.db.prepare('SELECT MAX(position) AS n FROM receive_messages WHERE account=?').get(account).n??0;
    const lastLogin=this.db.prepare('SELECT login_hash,start_after FROM receive_live_logins WHERE account=?').get(account);
    let liveAfter=lastLogin?.start_after;
    if(!lastLogin || lastLogin.login_hash!==loginHash){
      // On upgrade recover the last observable change from the existing rows.
      // Going forward, remember even a different login that received no messages.
      liveAfter=lastLogin?startAfter:(this.db.prepare(
        'SELECT MAX(position) AS n FROM receive_messages WHERE account=? AND login_hash IS NOT ?'
      ).get(account,loginHash).n??0);
      this.db.prepare('INSERT OR REPLACE INTO receive_live_logins(account,login_hash,start_after) VALUES(?,?,?)')
        .run(account,loginHash,liveAfter);
    }
    const previous=this.db.prepare('SELECT gaps,dropped,discarded_at_close FROM receive_intervals WHERE account=? ORDER BY start_after DESC LIMIT 1').get(account);
    // Pre-attachment history is unproven. Rebinds without new messages share one boundary.
    this.db.prepare('INSERT OR REPLACE INTO receive_intervals(account,start_after,gaps,dropped) VALUES(?,?,?,?)')
      .run(account,startAfter,(previous?.gaps??0)+1,previous?previous.dropped+previous.discarded_at_close:0);
    const replyFloor = Number.isSafeInteger(previousReplyFloor) && previousReplyFloor >= liveAfter && previousReplyFloor <= startAfter
      ? previousReplyFloor : startAfter;
    const session={account,self,version,sender,readMedia,verifyLogin,replyFloor,liveAfter,loginHash,abort:new AbortController()};this.session=session;
    return {replyFloor,accept:payload=>this.accept(session,payload),
      setContactLabels:(labels,directory)=>{
        if(this.session===session){session.contactLabels=labels;session.contactDirectory=directory;}
      },
      storeHistoryText:records=>this.storeHistoryText(session,records),
      storeSentMessages:records=>this.storeObservedHistory(session,records),close:(discarded=0)=>{
      if(this.session!==session)return;
      if(Number.isSafeInteger(discarded)&&discarded>0)
        this.db.prepare('UPDATE receive_intervals SET discarded_at_close=? WHERE account=? AND start_after=?').run(discarded,account,startAfter);
      this.disconnect();
    }};
  }
  disconnect(){
    const previous=this.session;this.session=null;previous?.abort.abort();
    for(const res of this.listeners.keys())res.end('event: stream.closed\ndata: {}\n\n');
    this.listeners.clear();
  }
  storeHistoryText(session,records){
    return this.storeObservedHistory(session,records.map(row=>({...row,kind:1})));
  }
  storeObservedHistory(session,records){
    if(session!==this.session||!['mac-onebot-development','mac-personal-wechat'].includes(session.version))return 0;
    // This history is visible to the desktop user only. Separate storage
    // gives it no receive position, live notification, or reply origin.
    const add=this.db.prepare(`INSERT OR IGNORE INTO receive_recovered_text(account,conversation,message_id,at,direction,body,kind)
      SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS (
        SELECT 1 FROM receive_messages WHERE account=? AND conversation=? AND message_id=?)`);
    this.db.exec('SAVEPOINT recover_text');
    try{
      let added=0;
      for(const {chat,serverId,at,direction,text,kind=1} of records)
        added+=Number(add.run(session.account,chat,serverId,at,direction,text,kind,session.account,chat,serverId).changes);
      this.db.exec('RELEASE recover_text');
      return added;
    }catch(error){this.db.exec('ROLLBACK TO recover_text; RELEASE recover_text');throw error;}
  }
  accept(session,p){
    const m=p?.message,r=p?.route;
    if(session!==this.session||p?.schema_version!==3||p.account_id!==session.account||p.sender_id!==session.self||
       r?.receiver!==session.self||!r?.sender||!r?.conversation||r.conversation!==p.target_id||
       !Number.isFinite(Date.parse(p.observed_at))||typeof m?.native_message_id!=='string'||
       !/^[1-9]\d{0,19}$/.test(m.native_message_id)||!Number.isSafeInteger(m.message_type))throw Error('invalid_received_message');
    const json=JSON.stringify(p);if(Buffer.byteLength(json)>262144)throw Error('message_too_large');
    const keys=[session.account,r.conversation,m.native_message_id];
    if(session.version==='mac-personal-wechat'&&this.db.prepare(
      'SELECT 1 FROM receive_recovered_text WHERE account=? AND conversation=? AND message_id=?').get(...keys))return false;
    const insert=this.db.prepare('INSERT INTO receive_messages(account,conversation,message_id,payload,login_hash) VALUES(?,?,?,?,?) ON CONFLICT(account,conversation,message_id) DO NOTHING');
    let result=insert.run(...keys,json,session.loginHash);
    if(!result.changes){
      if(!['mac-personal-wechat','mac-onebot-development'].includes(p.source)||m.message_type!==49||m.attachment?.kind!=='file')return false;
      const original=this.db.prepare('SELECT position,payload FROM receive_messages WHERE account=? AND conversation=? AND message_id=? AND login_hash IS ?').get(...keys,session.loginHash);
      if(!original || original.position<=session.liveAfter)return false;
      const preview=JSON.parse(original.payload);
      if(preview.message.file_name_only!==true||preview.source!==p.source||preview.route.sender!==r.sender||
         preview.message.metadata!==m.metadata||preview.message.text!==m.text)return false;
      // Keep the first delivery and its cursor valid for readers already in flight.
      // History shows one file. A live subscriber can observe its bytes becoming available once.
      this.db.exec('SAVEPOINT complete_file');
      try{
        const moved=this.db.prepare(`INSERT INTO receive_file_previews(position,account,conversation,message_id,payload)
          SELECT position,account,conversation,message_id,payload FROM receive_messages WHERE position=?`).run(original.position);
        if(!moved.changes){this.db.exec('RELEASE complete_file');return false;}
        this.db.prepare('DELETE FROM receive_messages WHERE position=?').run(original.position);
        result=insert.run(...keys,JSON.stringify({...p,observed_at:preview.observed_at}),session.loginHash);
        if(!result.changes)throw Error('file_update_conflict');
        this.db.exec('RELEASE complete_file');
      }catch(error){this.db.exec('ROLLBACK TO complete_file; RELEASE complete_file');throw error;}
    }
    const frame='id: '+result.lastInsertRowid+'\nevent: message.received\ndata: {}\n\n';
    for(const res of this.listeners.keys())if(!res.write(frame))res.end();
    // A desktop notification is secondary to the committed message delivery.
    try{this.onObserved?.(Number(result.lastInsertRowid),p);}catch{}
    return true;
  }
  allow(grantId,directory=false){
    if(!this.session)throw Error('wechat_channel_unavailable');
    // Existing level 1 grants only authorized selected chat names.
    this.db.prepare('INSERT INTO receive_permissions(grant_id,account,directory) VALUES(?,?,?)')
      .run(grantId,this.session.account,directory===true?2:0);
  }
  revoke(id){
    this.db.prepare('DELETE FROM receive_permissions WHERE grant_id=?').run(id);
    for(const [res,owner] of this.listeners)if(owner===id){this.listeners.delete(res);res.end();}
  }
  mediaPayload(session, position) {
    if(position<=session.liveAfter)return null;
    const row = this.db.prepare('SELECT payload FROM receive_messages WHERE position=? AND account=? AND login_hash IS ?')
      .get(position, session.account, session.loginHash);
    return row ? JSON.parse(row.payload) : null;
  }
  matchesReplyOrigin(session, chat, origin) {
    return !!this.resolveReplyOrigin(session, chat, origin);
  }
  resolveReplyOrigin(session, chat, origin) {
    if (session !== this.session || origin.position <= session.replyFloor) return null;
    const native = session.version === 'mac-personal-wechat';
    const group = native && chat.endsWith('@chatroom');
    // Native group rows, including older rows and file previews, store the
    // verified speaker in the first envelope line. Private text is never needed.
    const field = group ? "substr(json_extract(payload,'$.message.text'),1,130) AS envelope" : '1';
    const row = this.db.prepare(`SELECT ${field} FROM receive_deliveries WHERE position=? AND account=? AND conversation=? AND message_id=?`)
      .get(origin.position, session.account, chat, origin.server_id);
    if (!row) return null;
    const result = {position:origin.position, server_id:origin.server_id};
    if (native) {
      const author = group ? /^([A-Za-z0-9_.-]{1,127}):\r?\n/.exec(row.envelope)?.[1] : chat;
      if (!author || author === session.self) return null;
      result.sender_id = author;
    }
    return result;
  }
  async verified(session) {
    if (!session || session !== this.session) return false;
    if (!session.verifyLogin) return true;
    // Coalesce simultaneous metadata requests, never cache a completed check.
    if (!session.checking) {
      session.checking = Promise.resolve().then(session.verifyLogin).catch(() => false)
        .finally(() => { session.checking = null; });
    }
    return await session.checking === true && this.session === session;
  }
  async handle(ep,req,res,reply,grant){
    const q=new URL(req.url,'http://localhost').searchParams,a=q.get('account_id');
    const directory=ep.startsWith('/api/v1/contacts/');
    const nativeIdentity=ep==='/api/v1/connections/native-identity';
    const requiredDirectory=ep==='/api/v1/contacts/directory'?1:2;
    const access=()=>{
      const permission=this.db.prepare('SELECT account,directory FROM receive_permissions WHERE grant_id=?').get(grant.id);
      return permission?.account===a&&(!directory||permission.directory>=requiredDirectory)?permission:null;
    };
    if(q.getAll('account_id').length!==1||!access())return reply(403,{error:'account_scope_required'});
    const session=this.session;
    if(!session||session.account!==a)return reply(503,{error:'wechat_channel_unavailable'});
    if((directory||nativeIdentity)&&[...q.keys()].some(name=>name!=='account_id'))return reply(400,{error:'invalid_query'});
    if(nativeIdentity&&(session.version!=='mac-personal-wechat'||!session.loginHash||!session.verifyLogin))
      return reply(503,{error:'native_required'});
    const connection=ep.endsWith('/connections'),stream=ep.endsWith('/stream');
    const raw=q.get('after')??'0',limitText=q.get('limit')??'100';
    if(!connection && (q.getAll('after').length>1||q.getAll('limit').length>1||!/^(-1|\d+)$/.test(raw)||!Number.isSafeInteger(Number(raw))||!/^\d+$/.test(limitText)||+limitText<1||+limitText>200))return reply(400,{error:'invalid_cursor_or_limit'});
    const after=Number(raw),limit=Number(limitText);
    if(stream && after<0)return reply(400,{error:'invalid_cursor'});
    const liveOnly=q.has('live_only');
    if(liveOnly && (connection || stream || after<0 || q.getAll('live_only').length!==1 || q.get('live_only')!=='1'))
      return reply(400,{error:'invalid_cursor_or_limit'});
    const split=q.has('split_on_gap');
    if(split && (connection || stream || after<0 || q.getAll('split_on_gap').length!==1 || q.get('split_on_gap')!=='1'))
      return reply(400,{error:'invalid_cursor_or_limit'});
    const valid=await this.verified(session);
    if(res.destroyed)return;
    const permission=access();
    if(!permission)return reply(403,{error:'account_scope_required'});
    if(!valid||session!==this.session)return reply(503,{error:'wechat_channel_unavailable'});
    if(nativeIdentity)return reply(200,{data:{version:1,account_id:a,self:session.self}});
    if(directory){
      const rows=permission.directory===2?session.contactDirectory??[]:session.contactLabels??[];
      if(ep==='/api/v1/contacts/group-names'){
        const data=Object.create(null);
        for(const {username,nickname,remark,category} of rows){
          if(category!=='group')continue;
          const name=[remark,nickname].find(label=>label?.trim()&&label.trim()!==username);
          if(name)data[username]=name.trim();
        }
        return reply(200,{account_id:a,data});
      }
      if(ep==='/api/v1/contacts/friends'){
        const data=rows.filter(row=>row.category==='friend').map(({username,nickname,remark})=>({username,nickname,remark}));
        return reply(200,{account_id:a,data_mode:'local_friend_directory',data});
      }
      const data=permission.directory===2?rows:rows.filter(row=>row.nickname?.trim()||row.remark?.trim())
        .map(({username,nickname,remark})=>({username,nickname:nickname??'',remark:remark??''}));
      return reply(200,{account_id:a,data_mode:'local_categorized_directory',data});
    }
    const last=this.db.prepare('SELECT MAX(position) AS n FROM receive_messages WHERE account=?').get(a).n??0;
    if(connection){
      const quoteMedia=session.sender?.quoteMediaKinds?.();
      return reply(200,{current_connection:{account_id:a,selection_required:false},
        data:{account_id:a,weal_binding:{version:1,self:session.self,receive_cursor:last,receive_grant_id:grant.id,reply_origin:true,
          ...(quoteMedia?.length?{quote_media_kinds:quoteMedia}:{}),
          ...(session.sender?.privateQuoteCards?.()===true?{private_quote_cards:true}:{})},installation:{version:session.version}}});
    }
    if(after>last)return reply(409,{error:'cursor_ahead'});
    if(stream){
      if(this.listeners.size>=16)return reply(429,{error:'stream_limit'});
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
      res.write('event: receive.status\ndata: {"health":{"connected":true}}\n\n');
      if(last>after)res.write('id: '+last+'\nevent: message.received\ndata: {}\n\n');
      this.listeners.set(res,grant.id);res.once('close',()=>this.listeners.delete(res));return;
    }
    // Each listener page belongs to one interval, including filtered catch-up.
    // History and directory queries can still span reconnects.
    const cursor=this.db.prepare(`SELECT gaps,dropped FROM receive_intervals WHERE account=? AND start_after<=?
      ORDER BY start_after DESC LIMIT 1`).get(a,split?after:last)??{gaps:0,dropped:0};
    const end=split?(this.db.prepare('SELECT MIN(start_after) AS n FROM receive_intervals WHERE account=? AND start_after>?')
      .get(a,after).n??last):last;
    if(split || liveOnly){
      // Use delivery positions so both the original filename and the later file
      // stay on their side of a login change without changing account history.
      const source=split?'receive_deliveries':'receive_messages';
      const times=[];
      if(liveOnly){
        const now=Date.now();
        times.push(new Date(now-10000).toISOString(),new Date(now+10000).toISOString());
      }
      const fresh=liveOnly?"AND julianday(json_extract(payload,'$.observed_at')) BETWEEN julianday(?) AND julianday(?)":'';
      const records=this.db.prepare(`SELECT position,payload FROM ${source}
        WHERE account=? AND position>? AND position<=? ${fresh}
        ORDER BY position LIMIT ?`).all(a,Math.max(after,session.liveAfter),end,...times,limit);
      const data=records.map(r=>({position:r.position,payload:JSON.parse(r.payload)}));
      return reply(200,{account_id:a,data,cursor,next_cursor:data.length===limit?data.at(-1).position:end});
    }
    const records=after===-1?
      this.db.prepare('SELECT position,payload FROM receive_messages WHERE account=? ORDER BY position DESC LIMIT ?').all(a,limit).reverse():
      this.db.prepare('SELECT position,payload FROM receive_messages WHERE account=? AND position>? AND position<=? ORDER BY position LIMIT ?').all(a,after,end,limit);
    const data=records.map(r=>({position:r.position,payload:JSON.parse(r.payload)}));
    return reply(200,{account_id:a,data,cursor,next_cursor:data.at(-1)?.position??Math.max(0,after)});
  }
}
module.exports={ReceiveChannel};

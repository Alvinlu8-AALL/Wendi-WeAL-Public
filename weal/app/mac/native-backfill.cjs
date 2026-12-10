'use strict';
const {createHash} = require('node:crypto');
const {person,room,validMessageId} = require('./onebot-message.cjs');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const uint = value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
function cursor(value) {
  return value && uint(value.created_at) && value.created_at > 0 && uint(value.local_id) && value.local_id > 0 &&
    typeof value.sort_id === 'string' && /^(0|[1-9]\d{0,19})$/.test(value.sort_id) &&
    BigInt(value.sort_id) <= 0xffffffffffffffffn;
}
function intervalReply(reply,request) {
  if (!reply || reply.self_id !== request.self_id || reply.login_session_id !== request.login_session_id ||
      reply.desktop_instance?.pid !== request.desktop_instance.pid ||
      reply.desktop_instance?.started_us !== request.desktop_instance.started_us ||
      reply.conversation_id !== request.conversation_id || reply.from_s !== request.from_s ||
      reply.to_s !== request.to_s || reply.limit !== request.limit || reply.complete !== false ||
      !uint(reply.native_count) || reply.native_count > request.limit || !Array.isArray(reply.items) ||
      reply.items.length > reply.native_count || (reply.next !== null && !cursor(reply.next))) throw Error('bridgeProtocol');
  if (reply.next && (reply.next.created_at < request.from_s || reply.next.created_at >= request.to_s ||
      (reply.next.created_at === request.cursor?.created_at && reply.next.sort_id === request.cursor?.sort_id &&
       reply.next.local_id === request.cursor?.local_id))) throw Error('bridgeProtocol');
  const seen = new Set(),chat = request.conversation_id,self = request.self_id;
  const rows = reply.items.map(item => {
    const sender = item.chat_user || (item.direction === 'outgoing' ? self : item.from_user);
    if (item.conversation !== chat || !person(sender) ||
        (!room(chat) && sender !== chat && sender !== self) ||
        !['incoming','outgoing'].includes(item.direction) ||
        (item.direction === 'outgoing') !== (sender === self) ||
        !uint(item.created_at) || item.created_at < request.from_s || item.created_at >= request.to_s ||
        !uint(item.local_id) || !uint(item.native_type) || !uint(item.native_subtype ?? 0) ||
        (item.server_id != null && !validMessageId(item.server_id))) throw Error('bridgeProtocol');
    let text = item.content;
    if (text != null && (typeof text !== 'string' || text.includes('\0') || Buffer.byteLength(text) > 16384))
      throw Error('bridgeProtocol');
    if (text == null && item.content_omitted !== true) throw Error('bridgeProtocol');
    if (room(chat) && text != null) {
      for (const separator of [':\r\n',':\n']) if (text.startsWith(sender + separator)) {
        text = text.slice(sender.length + separator.length); break;
      }
    }
    const local = `${item.created_at}:${item.local_id}`;
    const key = item.server_id ? `server:${item.server_id}` : `local:${local}`;
    if (seen.has(key)) throw Error('bridgeProtocol');
    seen.add(key);
    const message = {local_id:String(item.local_id),server_id:item.server_id ?? null,
      timestamp:item.created_at,message_type:String((BigInt(item.native_subtype ?? 0) << 32n) | BigInt(item.native_type)),
      text:text ?? null,sender_username:sender,content_status:text == null ? 'metadata_only' : 'plain_text'};
    return {key,kind:item.native_type,direction:item.direction,
      wire:{id:hash([chat,key]),content_digest:hash(message),username:chat,message}};
  });
  return {rows,next:reply.next};
}
class BackfillStore {
  constructor(db,receive) {
    this.db=db;this.receive=receive;this.listeners=new Map();
    db.exec(`CREATE TABLE IF NOT EXISTS mac_backfill_rows(account TEXT NOT NULL,chat TEXT NOT NULL,record_key TEXT NOT NULL,digest TEXT NOT NULL,
      PRIMARY KEY(account,chat,record_key));
      CREATE TABLE IF NOT EXISTS mac_backfill_batches(position INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,chat TEXT NOT NULL,batch TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS mac_backfill_account ON mac_backfill_batches(account,position);
      CREATE TABLE IF NOT EXISTS mac_backfill_progress(account TEXT NOT NULL,login TEXT NOT NULL,chat TEXT NOT NULL,state TEXT NOT NULL,
      PRIMARY KEY(account,login,chat));`);
  }
  state(account,login,chat) {
    const row=this.db.prepare('SELECT state FROM mac_backfill_progress WHERE account=? AND login=? AND chat=?').get(account,login,chat);
    return row ? JSON.parse(row.state) : {archive:null,last_head:null,last_archive:null,pages:0,rows:0,error:null};
  }
  saveState(account,login,chat,state) {
    this.db.prepare('INSERT OR REPLACE INTO mac_backfill_progress VALUES(?,?,?,?)').run(account,login,chat,JSON.stringify(state));
  }
  append(session,binding,request,rows,state) {
    if(session!==this.receive.session)throw Error('bridgeDisconnected');
    const account=session.account,chat=request.conversation_id,changed=[];
    const get=this.db.prepare('SELECT digest FROM mac_backfill_rows WHERE account=? AND chat=? AND record_key=?');
    const put=this.db.prepare('INSERT OR REPLACE INTO mac_backfill_rows VALUES(?,?,?,?)');
    this.db.exec('SAVEPOINT native_backfill');
    let batch;
    try {
      for(const row of rows) {
        if(get.get(account,chat,row.key)?.digest===row.wire.content_digest)continue;
        put.run(account,chat,row.key,row.wire.content_digest);changed.push(row);
      }
      if(changed.length) {
        batch={source_id:hash([account,chat]),observed_at:new Date().toISOString(),from:request.from_s,
          until:request.to_s,rows:changed.map(row=>row.wire)};
        const inserted=this.db.prepare('INSERT INTO mac_backfill_batches(account,chat,batch) VALUES(?,?,?)')
          .run(account,chat,JSON.stringify(batch));
        batch.position=Number(inserted.lastInsertRowid);
        binding.storeSentMessages(changed.map(row=>({chat,serverId:row.wire.message.server_id || row.key,
          at:new Date(row.wire.message.timestamp*1000).toISOString(),direction:row.direction,
          text:row.wire.message.text ?? '',kind:row.kind})));
      }
      state.pages++;state.rows+=changed.length;state.error=null;
      this.saveState(account,session.loginHash,chat,state);
      this.db.exec('RELEASE native_backfill');
    } catch(error) {this.db.exec('ROLLBACK TO native_backfill; RELEASE native_backfill');throw error;}
    if(batch)this.notify(account,chat,batch);
    return changed.length;
  }
  status(session=this.receive.session) {
    if(!session?.backfillChats?.length)return {source_count:0,pending_sources:0,pages:0,rows:0,observed_through:null,errors:[],historical_complete:false};
    const states=session.backfillChats.map(chat=>this.state(session.account,session.loginHash,chat));
    return {source_count:states.length,pending_sources:states.filter(s=>s.archive || s.last_archive===null).length,
      pages:states.reduce((n,s)=>n+s.pages,0),rows:states.reduce((n,s)=>n+s.rows,0),observed_through:null,
      errors:[...new Set(states.map(s=>s.error).filter(Boolean))],historical_complete:false};
  }
  permitted(grant,account) {
    return this.db.prepare('SELECT account FROM receive_permissions WHERE grant_id=?').get(grant)?.account===account;
  }
  page(session,after,limit) {
    const chats=session.backfillChats || [];
    const rows=chats.length ? this.db.prepare(`SELECT position,batch FROM mac_backfill_batches WHERE account=? AND position>? AND chat IN (${chats.map(()=>'?').join(',')}) ORDER BY position LIMIT ?`)
      .all(session.account,after,...chats,limit+1) : [];
    const data=rows.slice(0,limit).map(row=>({...JSON.parse(row.batch),position:row.position}));
    return {data,next:data.at(-1)?.position ?? after,has_more:rows.length>limit,status:this.status(session)};
  }
  notify(account,chat,batch) {
    for(const [res,entry] of this.listeners) {
      if(entry.session!==this.receive.session || !this.permitted(entry.grant,account)) {res.end();continue;}
      if(entry.session.account!==account || !entry.session.backfillChats?.includes(chat) || batch.position<=entry.after)continue;
      if(!entry.waiting){clearTimeout(entry.timer);entry.timer=setTimeout(entry.pump,0);}
    }
  }
  async handle(ep,req,res,reply,grant) {
    if(req.method!=='GET')return reply(405,{error:'method'});
    const q=new URL(req.url,'http://localhost').searchParams,account=q.get('account_id');
    const status=ep.endsWith('/status'),stream=ep.endsWith('/stream');
    if(q.getAll('account_id').length!==1 || !this.permitted(grant,account))return reply(403,{error:'account_scope_required'});
    if([...q.keys()].some(k=>!(status?['account_id']:['account_id','after','limit']).includes(k)) ||
        q.getAll('after').length>1 || q.getAll('limit').length>1)return reply(400,{error:'invalid_query'});
    const raw=stream&&req.headers['last-event-id']!==undefined?req.headers['last-event-id']:q.get('after')??'0',count=q.get('limit')??'1';
    if(!/^\d{1,16}$/.test(raw)||!Number.isSafeInteger(+raw)||!/^\d{1,2}$/.test(count)||+count<1||+count>10)
      return reply(400,{error:'invalid_cursor_or_limit'});
    const session=this.receive.session;
    if(session?.account!==account||!await this.receive.verified(session))return reply(503,{error:'wechat_channel_unavailable'});
    if(res.destroyed)return;
    if(!this.permitted(grant,account))return reply(403,{error:'account_scope_required'});
    if(status)return reply(200,this.status(session));
    const page=this.page(session,+raw,+count);
    if(!stream)return reply(200,page);
    if(this.listeners.size>=16)return reply(429,{error:'stream_limit'});
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
    const close=()=>res.end('event: stream.closed\ndata: {}\n\n');
    const entry={grant,session,after:+raw,status:null,timer:null,waiting:false,pump:null};
    entry.pump=()=>{
      if(res.destroyed || res.writableEnded)return;
      if(!this.permitted(grant,account)||session!==this.receive.session)return close();
      const result=this.page(session,entry.after,1),current=JSON.stringify(result.status);
      let frame='';
      if(current!==entry.status){frame=`event: recovery.status\ndata: ${current}\n\n`;entry.status=current;}
      for(const batch of result.data){frame+=`id: ${batch.position}\nevent: messages.recovered\ndata: ${JSON.stringify(batch)}\n\n`;entry.after=batch.position;}
      if(!frame)frame=': keep-alive\n\n';
      const next=()=>{entry.waiting=false;entry.timer=setTimeout(entry.pump,result.has_more?0:1000);entry.timer.unref?.();};
      if(res.write(frame))next();else{entry.waiting=true;res.once('drain',next);}
    };
    this.listeners.set(res,entry);
    session.abort.signal.addEventListener('abort',close,{once:true});
    res.once('close',()=>{clearTimeout(entry.timer);session.abort.signal.removeEventListener('abort',close);this.listeners.delete(res);});
    entry.pump();
  }
  revoke(grant){for(const [res,entry] of this.listeners)if(entry.grant===grant)res.end();}
  close(){for(const res of this.listeners.keys())res.end();this.listeners.clear();}
}
class NativeBackfill {
  constructor(store,{session,binding,chats,request,scope,verify,onStatus,now=()=>Date.now(),schedule=true}) {
    Object.assign(this,{store,session,binding,chats:[...chats],request,scope,verify,onStatus,now,schedule});
    this.controller=new AbortController();this.index=0;this.heads=new Map();
    this.abort=()=>this.close();session.abort.signal.addEventListener('abort',this.abort,{once:true});
    if(schedule)this.timer=setTimeout(()=>void this.tick(),0);
  }
  close(){this.controller.abort();clearTimeout(this.timer);this.session.abort.signal.removeEventListener('abort',this.abort);}
  async tick() {
    if(this.controller.signal.aborted || !this.chats.length)return;
    const chat=this.chats[this.index++%this.chats.length],state=this.store.state(this.session.account,this.session.loginHash,chat);
    const now=Math.min(0xffffffff,Math.floor(this.now()/1000)+1);
    // Historical pages are resumable. A separate head poll avoids starving new
    // records while a long archive is being walked. Neither claims completeness.
    let head=this.heads.get(chat),archive=false;
    if(!head && (state.last_head===null || now-state.last_head>=30)) {
      head={from:Math.max(0,(state.last_head ?? now)-120),to:now,cursor:null};this.heads.set(chat,head);
    }
    let work=head;
    if(!work) {
      if(!state.archive && (state.last_archive===null || now-state.last_archive>=86400))
        state.archive={from:0,to:now,cursor:null};
      work=state.archive;archive=true;
    }
    if(!work){this.next(1000);return;}
    const signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(15000)]);
    let failed=false;
    try {
      if(!await this.verify())throw Error('bridgeDisconnected');
      signal.throwIfAborted();
      const input={...this.scope,conversation_id:chat,from_s:work.from,to_s:work.to,limit:64,
        ...(work.cursor?{cursor:work.cursor}:{})};
      const reply=await this.request(input,signal),{rows,next}=intervalReply(reply,input);
      if(!await this.verify())throw Error('bridgeDisconnected');
      signal.throwIfAborted();
      // Advance a checkpoint in the same transaction as its records. A failed
      // append must leave the requested page available for the next attempt.
      const committed=structuredClone(state);
      if(archive){
        committed.archive=next?{...work,cursor:next}:null;
        if(!next)committed.last_archive=now;
      }else if(!next)committed.last_head=work.to;
      this.store.append(this.session,this.binding,input,rows,committed);
      if(!archive){if(next)this.heads.set(chat,{...work,cursor:next});else this.heads.delete(chat);}
    } catch(error) {
      failed=true;
      if(!this.controller.signal.aborted){state.error=error.message==='bridgeProtocol'?'NATIVE_HISTORY_INVALID':'NATIVE_HISTORY_UNAVAILABLE';
        try{this.store.saveState(this.session.account,this.session.loginHash,chat,state);}catch{/* Retry the unchanged page when storage becomes available. */}}
    }
    this.onStatus?.(this.store.status(this.session));this.next(failed?5000:250);
  }
  next(delay){if(this.schedule&&!this.controller.signal.aborted){this.timer=setTimeout(()=>void this.tick(),delay);this.timer.unref?.();}}
}
module.exports={BackfillStore,NativeBackfill,intervalReply};

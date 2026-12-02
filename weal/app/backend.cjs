'use strict';
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes,createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const digest=s=>createHash('sha256').update(s).digest('hex');

const contract=require('./service-contract.cjs');
const asr=require('./asr.cjs');
function cursorValue(raw, fallback, min, max){
  if(raw===null)return fallback;
  if(typeof raw!=='string'||!/^\d{1,16}$/.test(raw))return null;
  const value=Number(raw);
  return Number.isSafeInteger(value)&&value>=min&&value<=max?value:null;
}
function eventFrame({id,kind,at}){
  return 'id: '+id+'\nevent: activity\ndata: '+JSON.stringify({kind,at})+'\n\n';
}
class Backend {
  constructor(dir,port=5041){
    fs.mkdirSync(dir,{recursive:true});
    this.port=port;
    this.db=new DatabaseSync(path.join(dir,'alwe.sqlite'));
    try {
    this.db.exec("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY,label TEXT NOT NULL,created TEXT NOT NULL,hash TEXT UNIQUE NOT NULL); CREATE TABLE IF NOT EXISTS archive(chat TEXT,at TEXT,kind INTEGER,body TEXT,UNIQUE(chat,at,kind,body)); CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,kind TEXT NOT NULL,at TEXT NOT NULL)");
    // Earlier grants keep their original status/events permissions.
    if(!this.db.prepare('PRAGMA table_info(grants)').all().some(r=>r.name==='discovery')){
      this.db.exec('ALTER TABLE grants ADD COLUMN discovery INTEGER NOT NULL DEFAULT 0');
    }
    this.receive=new (require('./receive-channel.cjs').ReceiveChannel)(this.db);
    this.outbox=new (require('./outbox.cjs').Outbox)(this.db,this.receive);
    this.incomingMedia=new (require('./incoming-media.cjs').IncomingMedia)(this.db,this.receive);
    this.receivedVoice=new (require('./received-voice.cjs').ReceivedVoice)(this.db,this.receive);
    this.streams=new Map();
    }catch(error){try{this.db.close();}catch{}throw error;}
  }
  record(kind){
    const at=new Date().toISOString();
    const id=Number(this.db.prepare('INSERT INTO events(kind,at) VALUES(?,?)').run(kind,at).lastInsertRowid);
    for(const res of this.streams.keys())if(!res.writableEnded&&!res.destroyed&&!res.write(eventFrame({id,kind,at})))res.end();
  }
  state(){
    return {online:!!this.server?.listening,port:this.server?.address()?.port||this.port,
      receiveAccount:this.receive.session?.account||null,canSend:typeof this.receive.session?.sender?.text==='function',
      bots:this.db.prepare('SELECT id,label,created FROM grants ORDER BY created DESC').all(),
      total:this.db.prepare('SELECT count(*) AS n FROM archive').get().n,
      events:this.db.prepare('SELECT id,kind,at FROM events ORDER BY id DESC LIMIT 30').all()};
  }
  grant(label,{receive=false,send=false}={}){
    if(send&&(!receive||!this.receive.session?.sender))throw Error('wechat_channel_unavailable');
    if(receive&&!this.receive.session)throw Error('wechat_channel_unavailable');
    if(typeof label!=='string'||!label.trim()||label.length>60)throw Error('label');
    if(!this.server?.listening)throw Error('offline');
    const token=randomBytes(32).toString('hex'),id=randomBytes(12).toString('hex');
    this.db.exec('BEGIN');
    try{
      this.db.prepare('INSERT INTO grants(id,label,created,hash,discovery) VALUES(?,?,?,?,1)').run(id,label.trim(),new Date().toISOString(),digest(token));
      if(receive)this.receive.allow(id);
      if(send)this.outbox.allow(id,this.receive.session.account);
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
    this.record('grant');
    return {platform:'WeAL',...(receive?{account_id:this.receive.session.account}:{}),mcp:{type:'http',url:'http://127.0.0.1:'+this.server.address().port+'/mcp',headers:{Authorization:'Bearer '+token}},api_url:'http://127.0.0.1:'+this.server.address().port+'/api/v1',headers:{Authorization:'Bearer '+token},scope:['status','events','openapi:read','media:read:asr-status',...(receive?['messages:read']:[]),...(send?['messages:send']:[])]};
  }
  revoke(id){
    if(!this.db.prepare('DELETE FROM grants WHERE id=?').run(id).changes)return;
    this.receivedVoice.cancelGrant(id);this.receive.revoke(id);this.outbox.revoke(id);
    for(const [res,owner] of this.streams)if(owner===id){this.streams.delete(res);res.end();}
    this.record('revoke');
  }
  importArchive(value){
    if(value?.format!=='alwe-messages-v1'||!Array.isArray(value.rows)||value.rows.length>50000)throw Error('format');
    const add=this.db.prepare('INSERT OR IGNORE INTO archive VALUES(?,?,?,?)');
    this.db.exec('BEGIN');
    try{
      for(const r of value.rows){
        if(typeof r?.chat!=='string'||!r.chat||r.chat.length>256||typeof r.body!=='string'||r.body.length>100000||typeof r.at!=='string'||r.at.length>100||!Number.isSafeInteger(r.kind))throw Error('format');
        add.run(r.chat,r.at,r.kind,r.body);
      }
      this.db.exec('COMMIT');
    }catch(e){this.db.exec('ROLLBACK');throw e;}
    this.record('import');
  }
  rows(q=''){
    if(typeof q!=='string'||q.length>200)throw Error('query');
    return this.db.prepare('SELECT chat,at,kind,body FROM archive WHERE instr(chat,?) OR instr(body,?) ORDER BY at DESC LIMIT 100').all(q,q);
  }
  async serve(req,res){
    const reply=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
    const ep=req.url.split('?')[0];
    if(req.method==='GET'&&ep==='/health')return reply(200,{ok:true,service:'WeAL'});
    const auth=req.headers.authorization||'';
    if(req.headers.origin||!/^Bearer [a-f0-9]{64}$/.test(auth))return reply(401,{error:'unauthorized'});
    const tokenHash=digest(auth.slice(7));
    const authorize=()=>this.db.prepare('SELECT id,discovery FROM grants WHERE hash=?').get(tokenHash);
    const grant=authorize();
    if(!grant)return reply(401,{error:'unauthorized'});
    const media=/^\/api\/v1\/messages\/native\/([1-9]\d{0,15})\/(image|emoticon|file|video)$/.exec(ep);
    if(media&&Number.isSafeInteger(Number(media[1])))return this.incomingMedia.serve(req,res,reply,grant.id,Number(media[1]),media[2]);
    if(ep==='/api/v1/audio/transcribe'||ep==='/api/v1/browse/cancel')return this.receivedVoice.handle(ep,req,res,reply,grant.id);
    if(ep==='/mcp')return require('./mcp.cjs').handleMcp(req,res,reply,authorize);
    if((ep.startsWith('/api/v1/messages/send')||ep.startsWith('/api/v1/outbox/')||ep.startsWith('/api/v1/media/'))&&await this.outbox.handle(ep,req,res,reply,grant.id))return;
    if(ep.startsWith('/api/v1/messages/send'))return reply(503,{error:'wechat_channel_unavailable',submitted:false});
    if(req.method!=='GET')return reply(405,{error:'method'});
    if(ep==='/api/v1/openapi.json'||ep==='/api/v1/audio/asr-status'){
      if(!grant.discovery)return reply(403,{error:'scope_required'});
      return reply(200,ep.endsWith('openapi.json')?contract:asr.status());
    }
    if(['/api/v1/connections','/api/v1/messages/native','/api/v1/messages/native/stream'].includes(ep))return this.receive.handle(ep,req,res,reply,grant);
    if(ep==='/api/v1/status')return reply(200,{backend:'WeAL',version:contract.info.version,wechat_connected:!!this.receive.session});
    if(ep==='/api/v1/capabilities'){
      const account=this.receive.session?.account;
      const readable=!!account&&this.db.prepare('SELECT account FROM receive_permissions WHERE grant_id=?').get(grant.id)?.account===account;
      const ready=grant.discovery?['status','events','service-events','openapi','asr.status']:['status','events'];
      if(readable)ready.push('wechat.receive');
      const sender=this.receive.session?.sender,allowed=this.outbox.permitted(grant.id,account);
      const data=[],unavailable=readable?[]:['wechat.receive'];
      for(const [kind,id,cap] of [['text','messages.send_text','wechat.send'],['quote','messages.send_quote','wechat.quote'],['image','messages.send_image','wechat.image'],['emoticon','messages.send_emoticon','wechat.emoticon']]){
        const enabled=allowed&&typeof sender?.[kind]==='function';
        (enabled?ready:unavailable).push(cap);
        data.push({id,availability:enabled?'ready':'unavailable',requires_foreground:false});
      }
      return reply(200,{ready,unavailable,data});
    }
    if(ep==='/api/v1/service-events'){
      if(!grant.discovery)return reply(403,{error:'scope_required'});
      const query=new URL(req.url,'http://localhost').searchParams;
      const after=cursorValue(query.get('after'),0,0,Number.MAX_SAFE_INTEGER),limit=cursorValue(query.get('limit'),100,1,200);
      if([...query.keys()].some(k=>!['after','limit'].includes(k))||
        query.getAll('after').length>1||query.getAll('limit').length>1||after===null||limit===null)return reply(400,{error:'invalid_cursor_or_limit'});
      const rows=this.db.prepare('SELECT id,kind,at FROM events WHERE id>? ORDER BY id LIMIT ?').all(after,limit+1);
      const events=rows.slice(0,limit);
      return reply(200,{events,next_cursor:events.at(-1)?.id??after,has_more:rows.length>limit});
    }
    if(ep==='/api/v1/events/stream'){
      if(this.streams.size>=16)return reply(429,{error:'stream_limit'});
      const raw=req.headers['last-event-id'];
      let backlog=[];
      if(raw!==undefined){
        if(!grant.discovery)return reply(403,{error:'scope_required'});
        const after=cursorValue(raw,null,0,Number.MAX_SAFE_INTEGER);
        if(after===null)return reply(400,{error:'invalid_cursor'});
        const latest=this.db.prepare('SELECT COALESCE(MAX(id),0) AS id FROM events').get().id;
        if(after>latest)return reply(409,{error:'cursor_ahead',latest_cursor:latest});
        backlog=this.db.prepare('SELECT id,kind,at FROM events WHERE id>? ORDER BY id LIMIT 201').all(after);
        if(backlog.length>200)return reply(409,{error:'catch_up_required',history:'/api/v1/service-events'});
      }
      // Snapshot and subscription share one synchronous turn, so a live event cannot slip between them.
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
      res.write(': WeAL\n\n'+backlog.map(eventFrame).join(''));
      this.streams.set(res,grant.id);
      const heartbeat=setInterval(()=>{if(!res.write(': keep-alive\n\n'))res.end();},15000);
      heartbeat.unref();
      res.once('close',()=>{clearInterval(heartbeat);this.streams.delete(res);});
      return;
    }
    reply(404,{error:'unknown_endpoint'});
  }
  async start(){
    if(this.server?.listening)return;
    const server=http.createServer((req,res)=>{void this.serve(req,res).catch(()=>res.destroy());});
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(this.port,'127.0.0.1',resolve);});
    this.server=server;this.record('start');
  }
  async stop(){
    if(!this.server)return;
    const server=this.server;this.server=null;
    this.receive.disconnect();
    for(const res of this.streams.keys())res.end();this.streams.clear();
    await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});this.record('stop');
  }
  async close(){await this.stop();this.db.close();}
}
module.exports={Backend};

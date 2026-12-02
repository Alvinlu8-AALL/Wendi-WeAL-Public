'use strict';
const fs=require('node:fs'),path=require('node:path'),https=require('node:https'),crypto=require('node:crypto');
const {requestedMusic,songs,THEMES}=require('./request.cjs');
const {outputCount}=require('./quantity.cjs');
const fail=code=>Object.assign(Error(code),{code});
function officialSearch(query,key,{signal,transport=https,timeoutMs=10000}={}){
 return new Promise((resolve,reject)=>{
  let req,timer,done=false;const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);if(error){req?.destroy();reject(fail(error));}else resolve(value);};const abort=()=>finish('cancelled');
  if(signal?.aborted){abort();return;}signal?.addEventListener('abort',abort,{once:true});timer=setTimeout(()=>finish('timeout'),timeoutMs);
  try{req=transport.request('https://a.y.qq.com/discover/search',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/json'}},res=>{
   res.on('error',()=>finish('unavailable'));if(res.statusCode!==200){res.destroy();finish(res.statusCode===401||res.statusCode===403?'unauthorized':res.statusCode===429?'rate_limited':'unavailable');return;}
   if(!/application\/json/i.test(res.headers?.['content-type']||'')){res.destroy();finish('invalid_response');return;}
   const chunks=[];let size=0;res.on('data',v=>{if(done)return;size+=v.length;if(size>262144){res.destroy();finish('response_large');return;}chunks.push(Buffer.from(v));});res.on('aborted',()=>finish('unavailable'));res.on('end',()=>{if(done)return;try{finish(null,JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{finish('invalid_response');}});
  });req.on('error',()=>finish('unavailable'));req.end(JSON.stringify({params:{keyword:query,type:'0',page:0},comm:{skill_version:'0.0.3'}}));}catch{finish('unavailable');}
 });
}
// Keep a named recording separate from a general catalog search with several options.
function searchSelection(found,request,text){
 const fold=value=>String(value||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
 const quoted=Array.from(text.matchAll(/《([^《》\r\n]{1,80})》/gu),m=>m[1].trim());
 if(quoted.length>1)return found.slice(0,3);
 const target=request.targetTitle||(quoted.length===1&&fold(request.query).includes(fold(quoted[0]))?quoted[0]:'');
 if(!target)return found.slice(0,3);
 const artist=fold(request.targetArtist),title=fold(target);
 const live=/\blive\b|演唱会|现场|演唱會|現場/iu,instrumental=/\binstrumental\b|\boff vocal\b|伴奏|カラオケ/iu;
 const rows=found.filter(song=>{
  const name=fold(song.songName),singer=fold(song.singerName);
  if(artist&&singer!==artist&&!singer.split(/\s*[,，/&、；;]\s*/u).includes(artist))return false;
  const base=name.replace(/\s*[(（【\[].*?[)）】\]]\s*$/u,'').trim();
  if(name!==title&&base!==title)return false;
  const metadata=song.songName+' '+song.albumName;
  if(request.edition==='live')return live.test(metadata);
  if(request.edition==='instrumental')return instrumental.test(metadata);
  if(request.edition==='studio')return !live.test(metadata)&&!instrumental.test(metadata)&&!/(?:remix|翻唱)/iu.test(metadata);
  return true;
 });
 if(request.severalVersions)return rows.slice(0,3);
 const best=rows.find(song=>fold(song.songName)===title)||rows[0];
 return best?[best]:[];
}
class MusicService{
 constructor({directory,safeStorage,fetchSearch=officialSearch,now=Date.now,random=crypto.randomInt}){this.directory=directory;this.file=path.join(directory,'qqmusic.json');this.safeStorage=safeStorage;this.fetchSearch=fetchSearch;this.now=now;this.random=random;this.histories=new Map();this.active=new Set();this.attempts=[];this.generation=0;this.secret='';this.enabled=false;this.limit=1;this.invalid=false;this.load();}
 load(){try{if(!fs.existsSync(this.file))return;const bytes=fs.readFileSync(this.file);if(bytes.length>20000)throw 0;const r=JSON.parse(bytes);if(r.version!==1||typeof r.protected!=='string')throw 0;const v=JSON.parse(this.safeStorage.decryptString(Buffer.from(r.protected,'base64')));if(!/^qmk-[A-Za-z0-9_.-]{8,1000}$/.test(v.key)||typeof v.enabled!=='boolean'||v.consent!==true||!Number.isInteger(v.limit)||v.limit<1||v.limit>3)throw 0;this.secret=v.key;this.enabled=v.enabled;this.limit=v.limit;}catch{this.invalid=true;this.secret='';this.enabled=false;}}
 status(){return {hasKey:!!this.secret,enabled:this.enabled,limit:this.limit,invalid:this.invalid,configured:!!this.secret&&this.enabled&&!this.invalid};}
 validate(v){
  if(!v||v.consent!==true||typeof v.enabled!=='boolean'||!Number.isInteger(v.limit)||v.limit<1||v.limit>3)throw fail('settings');
  const key=typeof v.key==='string'&&v.key.trim()?v.key.trim():this.secret;if(!/^qmk-[A-Za-z0-9_.-]{8,1000}$/.test(key))throw fail('key_required');if(!this.safeStorage.isEncryptionAvailable())throw fail('secure_storage');
  return key;
 }
 configure(v){
  const key=this.validate(v);
  const protectedValue=this.safeStorage.encryptString(JSON.stringify({key,enabled:v.enabled,limit:v.limit,consent:true})).toString('base64');
  fs.mkdirSync(this.directory,{recursive:true});if(fs.existsSync(this.file))fs.copyFileSync(this.file,this.file+'.previous');fs.writeFileSync(this.file+'.writing',JSON.stringify({version:1,protected:protectedValue}));fs.renameSync(this.file+'.writing',this.file);
  this.cancel();this.secret=key;this.enabled=v.enabled;this.limit=v.limit;this.invalid=false;return this.status();
 }
 cancel(){this.generation++;for(const c of this.active)c.abort();}
 async lookup(text,{check=()=>{},scope="preview",plan,choices=[]}={}){
  check();const request=plan||requestedMusic(text);if(!request)return null;if(request.error)return {status:request.error,songs:[]};
  if(!this.status().configured)return {status:this.invalid?'connection_invalid':!this.secret?'not_configured':'disabled',songs:[]};
  const at=this.now();this.attempts=this.attempts.filter(t=>at-t<60000);if(this.active.size>=2||this.attempts.length>=10)return {status:'busy',songs:[]};
  const ctrl=new AbortController(),own=this.generation;this.active.add(ctrl);this.attempts.push(at);
  try{check();const history=this.histories.get(scope)||{themes:[],mids:[]};
   const themes=THEMES.filter(t=>!history.themes.includes(t));
   const reuse=request.reuseConstraints&&history.queriedAt&&at-history.queriedAt<20*60000?history.constraint:'';
   if(request.reuseConstraints&&!reuse)return {status:'unclear_music_terms',songs:[]};
   const rotate=request.random&&!reuse;
   const query=reuse||(rotate?themes[this.random(themes.length)]:request.query);const value=await this.fetchSearch(query,this.secret,{signal:ctrl.signal});check();if(ctrl.signal.aborted||own!==this.generation)throw fail('cancelled');
   if(!value||JSON.stringify(value).includes(this.secret)||value.ret!=null&&value.ret!==0||value.sub_ret!=null&&value.sub_ret!==0||!Array.isArray(value.songs))return {status:'unavailable',songs:[]};
   const found=songs(value.songs);if(!found.length)return {status:'empty',songs:[]};let selected=request.kind==='search'?searchSelection(found,request,text):[];if(request.kind==='search'&&!selected.length)return {status:'empty',songs:[]};if(request.kind==='recommend'){selected=[];const fresh=found.filter(s=>!history.mids.includes(s.songMid)&&!history.titles?.includes(s.songName));
    const repeated=found.filter(s=>!fresh.includes(s)).sort((a,b)=>history.mids.indexOf(a.songMid)-history.mids.indexOf(b.songMid));
    const limit=outputCount(text,request,this.limit);
    // Preferences affect at most one pick; never replace the requested search keywords.
    if(choices.length&&this.random(4)===0){
     const matches=fresh.filter(s=>choices.some(c=>c.endsWith(' · '+s.singerName)&&!c.startsWith('《'+s.songName+'》')||c==='《'+s.songName+'》'));
     if(matches.length){const pick=matches[this.random(matches.length)];selected.push(pick);fresh.splice(fresh.indexOf(pick),1);}
    }
    while(fresh.length&&selected.length<limit)selected.push(fresh.splice(this.random(fresh.length),1)[0]);
    if(!request.reuseConstraints)selected.push(...repeated.slice(0,limit-selected.length));
    if(!selected.length)return {status:'no_new_track',songs:[]};
    const mids=selected.map(s=>s.songMid);
    this.histories.delete(scope);
    this.histories.set(scope,{constraint:query,queriedAt:at,titles:[...(history.titles||[]),...selected.map(s=>s.songName)].slice(-60),themes:rotate?[...history.themes,query].slice(-Math.min(12,THEMES.length-1)):history.themes,mids:[...history.mids.filter(id=>!mids.includes(id)),...mids].slice(-60)});
    if(this.histories.size>512)this.histories.delete(this.histories.keys().next().value);}
   return {status:'ok',kind:request.kind,query,songs:selected.slice(0,outputCount(text,request,request.kind==='recommend'?this.limit:3))};
  }catch(e){if(ctrl.signal.aborted||own!==this.generation||['cancelled','permission_revoked','paused','memory_stale'].includes(e.code||e.message))throw fail('cancelled');return {status:['unauthorized','rate_limited','timeout','busy'].includes(e.code)?e.code:'unavailable',songs:[]};}finally{this.active.delete(ctrl);}
 }
}
function createMusicManager({dataDir,safeStorage,stopWechat=async()=>{},openAuth=async()=>{},...options}){
 const service=new MusicService({directory:path.join(dataDir,'QQ音乐连接'),safeStorage,...options});
 return {lookup:(...args)=>service.lookup(...args),cancel:()=>service.cancel(),async action(action,p={}){try{
  if(action==='status')return {ok:true,state:service.status()};
  if(action==='open-auth'){await openAuth();return {ok:true,state:service.status()};}
  if(action==='configure'){if(p.consent!==true)throw fail('consent_required');service.validate(p);await stopWechat();return {ok:true,state:service.configure(p),message:'QQ音乐设置已加密保存。请到微信接入重新开启自动回复。'};}
  if(action==='check'){const evidence=await service.lookup('搜歌：晴天');const reason=({not_configured:'请先填写并保存QQ音乐官方Key。',disabled:'请先启用QQ音乐查询。',connection_invalid:'本机加密连接暂时不可读。',unauthorized:'官方授权未通过，请检查本机Key。',rate_limited:'官方请求较多，请稍后重试。',busy:'本机查询较多，请稍后再试。',timeout:'官方搜索等待超时。',empty:'没有找到合适歌曲。'})[evidence?.status]||'官方服务暂时没有返回可用结果。';return {ok:evidence?.status==='ok',state:service.status(),evidence,message:evidence?.status==='ok'?'QQ音乐搜索已返回实际歌曲；未调用DeepSeek，也未发微信。':'尚未取得搜索结果：'+reason};}
  throw fail('settings');
 }catch(e){return {ok:false,state:service.status(),message:({settings:'请检查启用选项与推荐数量。',key_required:'请只在本页填写QQ音乐官方Key；留空可沿用已存Key。',consent_required:'请先确认音乐搜索关键词的发送范围。',secure_storage:'Windows本机加密当前不可用，未保存。',cancelled:'本次查询已取消。'})[e.code]||'操作未完成，请检查本机连接；没有输出密钥。'};}}};
}
module.exports={MusicService,createMusicManager,officialSearch};

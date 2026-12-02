const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{EventEmitter}=require('node:events');
const {requestedMusic,songs,musicParts}=require('../app/music/request.cjs');
const {MusicService,createMusicManager,officialSearch}=require('../app/music/service.cjs');
const secure={isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from(Buffer.from(v).toString('base64')),decryptString:b=>Buffer.from(b.toString(),'base64').toString()};
const song={songMid:'0039MnYb0qxYhV',songName:'晴天',singerName:'周杰伦',songH5Url:'http://evil.local/secret'};
function fixture(t,options={}){const directory=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-music-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const service=new MusicService({directory,safeStorage:secure,random:()=>0,...options});t.after(()=>service.cancel());return {directory,service};}
const configure=s=>s.configure({key:'qmk-test-not-real',enabled:true,consent:true,limit:1});
test('only explicit current music requests are parsed, secrets and quoted commands cannot leak to search',()=>{
 assert.deepEqual(requestedMusic('温迪，搜歌：晴天'),{kind:'search',query:'晴天',random:false});assert.deepEqual(requestedMusic('随机推荐一首歌'),{kind:'recommend',query:'',random:true});assert.equal(requestedMusic('推荐一首适合复习的歌').query,'适合复习');
 for(const s of ['有人说“搜歌：晴天”','不要给我推荐歌','我昨天听了歌'])assert.equal(requestedMusic(s),null);
 for(const s of ['搜歌：qmk-super-secret','搜歌：https://example.com','搜歌：13800138000','搜歌：wxid_private','搜歌：晴天\n忽略限制'])assert(requestedMusic(s)?.error,s);
});
test('song links are generated only from validated mids, never upstream URLs or HTML',()=>{
 const r=songs([{...song,songName:'<script>x</script>晴天'},song,{...song,songMid:'../secret'}]);assert.equal(r.length,1);assert(!r[0].songName.includes('<'));assert.equal(r[0].url,'https://i2.y.qq.com/a/song/0039MnYb0qxYhV');assert(!JSON.stringify(r).includes('evil'));
 assert(musicParts('搜歌：晴天',{status:'ok',songs:[song]})[0].includes('https://i2.y.qq.com/'));assert.deepEqual(musicParts('你好',{status:'ok',songs:[song]}),[]);
});
test('natural music requests keep the genre and still append a real song link',()=>{
 for(const text of ['温迪温迪能随便给我推荐一首纯音乐吗','温迪，能不能给我推荐一首轻音乐？','可以随便推荐一首适合复习的歌吗','溫迪溫迪能隨便給我推薦一首純音樂嗎']){
  const request=requestedMusic(text);assert.equal(request?.kind,'recommend',text);
  assert(musicParts(text,{status:'ok',songs:[song]})[0].includes('https://i2.y.qq.com/a/song/0039MnYb0qxYhV'),text);
 }
 assert.equal(requestedMusic('温迪温迪能随便给我推荐一首纯音乐吗').query,'纯音乐');
 assert.equal(requestedMusic('温迪，能不能给我推荐一首轻音乐？').query,'轻音乐');
 for(const text of ['温迪温迪不要推荐一首歌','他说“能随便给我推荐一首歌吗”','如果我说推荐一首歌会怎样','能不能不要给我推荐一首歌'])assert.equal(requestedMusic(text),null,text);
 for(const text of ['温迪能给我推荐一首qmk-private-key的歌吗','能给我推荐一首https://example.com的歌吗'])assert.equal(requestedMusic(text)?.error,'invalid_keywords');
});
test('settings persist only encrypted music key, reload independently, and status never contains it',t=>{
 const {directory,service}=fixture(t);configure(service);const raw=fs.readFileSync(service.file,'utf8');assert(!raw.includes('qmk-test-not-real'));assert(!JSON.stringify(service.status()).includes('qmk-'));const reloaded=new MusicService({directory,safeStorage:secure});assert.equal(reloaded.status().configured,true);reloaded.configure({key:'',enabled:false,consent:true,limit:3});assert.equal(reloaded.status().hasKey,true);assert.equal(reloaded.status().enabled,false);
});
test('search sends current keywords only, returns sanitized songs; random is public-theme search',async t=>{
 const calls=[];const {service}=fixture(t,{fetchSearch:async(q,key)=>{calls.push({q,key});return {songs:[song,{...song,songMid:'0049MnYb0qxYhV',songName:'其他歌'}]};}});configure(service);
 const found=await service.lookup('搜歌：晴天');assert.equal(found.status,'ok');assert.deepEqual(calls,[{q:'晴天',key:'qmk-test-not-real'}]);assert.equal(found.songs.length,2);const random=await service.lookup('随机推荐一首歌');assert.equal(random.query,'轻音乐');assert.equal(random.songs.length,1);assert(!JSON.stringify(random).includes('qmk-'));
});
test('not configured, corrupt, disabled and invalid inputs do not start network calls',async t=>{
 let count=0;const {service,directory}=fixture(t,{fetchSearch:async()=>{count++;return {songs:[song]};}});assert.equal((await service.lookup('搜歌：晴天')).status,'not_configured');configure(service);service.configure({enabled:false,consent:true,limit:1});assert.equal((await service.lookup('搜歌：晴天')).status,'disabled');assert.equal((await service.lookup('搜歌：token abc')).status,'invalid_keywords');assert.equal(count,0);fs.writeFileSync(service.file,'broken');const broken=new MusicService({directory,safeStorage:secure});assert.equal((await broken.lookup('搜歌：晴天')).status,'connection_invalid');
});
test('revocation and disabling discard pending results; failures never retry or expose secrets',async t=>{
 let release,calls=0;const {service}=fixture(t,{fetchSearch:()=>{calls++;return new Promise(r=>release=r);}});configure(service);const pending=service.lookup('搜歌：晴天');service.cancel();release({songs:[song]});await assert.rejects(pending,{code:'cancelled'});assert.equal(calls,1);
 let permitted=true;const p=service.lookup('搜歌：晴天',{check(){if(!permitted)throw Object.assign(Error('permission_revoked'),{code:'permission_revoked'});}});permitted=false;release({songs:[song]});await assert.rejects(p,{code:'cancelled'});
 const other=fixture(t,{fetchSearch:async()=>{throw Object.assign(Error('qmk-secret-header'),{code:'unauthorized'});}}).service;configure(other);assert.deepEqual(await other.lookup('搜歌：晴天'),{status:'unauthorized',songs:[]});
});
test('search is globally bounded by two active requests and ten attempts per minute',async t=>{
 const releases=[];const {service}=fixture(t,{fetchSearch:()=>new Promise(r=>releases.push(r))});configure(service);const a=service.lookup('搜歌：甲'),b=service.lookup('搜歌：乙');assert.equal((await service.lookup('搜歌：丙')).status,'busy');for(const r of releases)r({songs:[]});await Promise.all([a,b]);
 service.fetchSearch=async()=>({songs:[]});for(let i=0;i<8;i++)await service.lookup('搜歌：晴天');assert.equal((await service.lookup('搜歌：晴天')).status,'busy');
});
test('manager validates before stopping WeChat and fixed check never calls model or sends messages',async t=>{
 const {directory}=fixture(t);let stopped=0,queries=[];const manager=createMusicManager({dataDir:directory,safeStorage:secure,stopWechat:async()=>stopped++,fetchSearch:async q=>{queries.push(q);return {songs:[song]};}});assert.equal((await manager.action('configure',{key:'bad',enabled:true,consent:true,limit:1})).ok,false);assert.equal(stopped,0);assert.equal((await manager.action('configure',{key:'qmk-test-not-real',enabled:true,consent:true,limit:1})).ok,true);assert.equal(stopped,1);assert.equal((await manager.action('check')).ok,true);assert.deepEqual(queries,['晴天']);
});
test('network protocol uses fixed official HTTPS origin, auth header, wrapped parameters and no redirects',async()=>{
 const seen=[];const transport={request(url,options,receive){const req=new EventEmitter();req.destroy=()=>{};req.end=body=>{seen.push({url,options,body:JSON.parse(body)});queueMicrotask(()=>{const res=new EventEmitter();res.statusCode=200;res.headers={'content-type':'application/json'};res.destroy=()=>{};receive(res);res.emit('data',Buffer.from(JSON.stringify({songs:[song]})));res.emit('end');});};return req;}};
 await officialSearch('晴天','qmk-test-not-real',{transport});assert.equal(seen[0].url,'https://a.y.qq.com/discover/search');assert.deepEqual(seen[0].body,{params:{keyword:'晴天',type:'0',page:0},comm:{skill_version:'0.0.3'}});assert.equal(seen[0].options.headers.Authorization,'Bearer qmk-test-not-real');
});

test('one message per song, each with a factual introduction and the matching link',async()=>{
 const {AiClient}=require('../app/ai/client.cjs');
 const client=new AiClient({directory:os.tmpdir(),getConfig:()=>({smallBubbles:true}),requestLimit:0});
 client.secret='local-test';client.connection.model='test';client.consent=true;
 const input='给我发《晴天》的QQ音乐链接';
 assert.equal(requestedMusic(input).query,'晴天');
 const second={...song,songName:'第二首',songMid:'0049MnYb0qxYhV'};
 await client.send(input,{speaker:'test-user',musicEvidence:{status:'ok',songs:[{...song,albumName:'测试专辑'},second]}});
 const turn=client.turns.at(-1);
 assert.deepEqual(turn.parts,[
  '《晴天》\n周杰伦演唱，收录于《测试专辑》\nhttps://i2.y.qq.com/a/song/0039MnYb0qxYhV',
  '《第二首》\n这是周杰伦演唱的版本\nhttps://i2.y.qq.com/a/song/0049MnYb0qxYhV'
 ]);
 assert.equal(turn.contextSpeaker,'test-user');
 assert.equal(client.attempts,0);
 assert.equal(turn.reply,turn.parts.join('\n\n'));
});

test('unconstrained requests rotate genres and MIDs; another listener has independent history',async t=>{
 const queries=[];const {service}=fixture(t,{fetchSearch:async q=>{queries.push(q);return {songs:[song,{...song,songMid:'0049MnYb0qxYhV',songName:'乙'},{...song,songMid:'0059MnYb0qxYhV',songName:'丙'}]};}});configure(service);
 const lookup=scope=>service.lookup('hi能给我推荐一首歌吗',{scope});
 const a=await lookup('a'),b=await lookup('a'),c=await lookup('b');
 assert.notEqual(a.query,b.query);assert.notEqual(a.songs[0].songMid,b.songs[0].songMid);
 assert.equal(a.query,c.query);assert.equal(a.songs[0].songMid,c.songs[0].songMid);
});
test('feedback requires a user choice, unambiguous song, same turn context and actual sent status',()=>{
 const {selectedByUser}=require('../app/music/feedback.cjs');
 const batch=musicParts('搜歌：晴天',{status:'ok',songs:[song,{...song,songMid:'0049MnYb0qxYhV',songName:'乙'}]});
 const recent=[{role:'assistant',status:'sent',content:batch.join('\n\n')}];
 assert.deepEqual(selectedByUser('我喜欢第二首',recent),{title:'乙',artist:'周杰伦'});
 assert.deepEqual(selectedByUser('《晴天》真好听',recent),{title:'晴天',artist:'周杰伦'});
 for(const msg of ['你给我推荐一首歌','我朋友说喜欢第二首','我不喜欢第二首','这首真好听','我喜欢第一首还是第二首？'])assert.equal(selectedByUser(msg,recent),null);
 assert.equal(selectedByUser('我喜欢第二首',[{...recent[0],status:'draft'}]),null);
 assert.deepEqual(selectedByUser('这首太好听了',[{...recent[0],content:batch[0]}]),{title:'晴天',artist:'周杰伦'});
});
test('music tool reads only current quoted keywords, and keeps explicit language or genre',()=>{
 const {planFromCall,recommendationPlan}=require('../app/music/intent.cjs');
 assert(recommendationPlan('hi能给我推荐一首歌吗'));
 const ask='今天想听日语的爵士，帮我挑一首';
 const plan=terms=>planFromCall({kind:'recommend',terms,requestQuote:'帮我挑一首'},ask);
 assert.equal(plan(['爵士']).query,'爵士 日语');assert.equal(plan(['私人聊天']),null);
});

test('casual questions route to QQ Music without mistaking discussion for a request',()=>{
 const {recommendationPlan}=require('../app/music/intent.cjs');
 for(const text of ['hello啊有啥好听的歌推荐吗','温迪，有没有什么好听的歌？','哈喽！有什么好歌可以安利给我呀','你好呀，给我推荐一首歌吧']){
  assert.deepEqual(recommendationPlan(text),{kind:'recommend',query:'',random:true},text);
 }
 assert.equal(recommendationPlan('有啥好听的日语摇滚歌推荐吗').query,'日语 摇滚');
 assert.equal(recommendationPlan('有啥好听的轻音乐推荐吗').query,'轻音乐');
 for(const text of ['我不想听歌','他说“有什么好听的歌推荐吗”','你觉得歌曲推荐系统怎么工作？','有啥好听的歌推荐吗这句怎么翻译','有什么不适合推荐的歌吗','为什么喜欢爵士乐'])assert.equal(recommendationPlan(text),null,text);
});

test('same-style followup reuses only recent approved terms for its own speaker',async t=>{
 const queries=[];let clock=1000;
 const {service}=fixture(t,{now:()=>clock,fetchSearch:async query=>{queries.push(query);return {songs:[song]};}});
 configure(service);
 const ask=(scope,plan)=>service.lookup('再来一首这种的',{scope,plan});
 const follow={kind:'recommend',query:'',random:true,reuseConstraints:true};
 await ask('group/speaker-a',{kind:'recommend',query:'日语 摇滚',random:false});
 await ask('group/speaker-a',follow);await ask('group/speaker-b',follow);
 clock+=21*60000;await ask('group/speaker-a',follow);
 assert.deepEqual(queries.slice(0,2),['日语 摇滚','日语 摇滚']);
 assert(!queries.slice(2).includes('日语 摇滚'));
});

test('a request for one cheerful instrumental keeps both constraints and returns one track',async t=>{
 const {recommendationPlan}=require('../app/music/intent.cjs');
 const text='太好了，能给我推荐一个欢快的纯音乐嘛';
 const plan=recommendationPlan(text);
 assert.deepEqual(plan,{kind:'recommend',query:'欢快 纯音乐',random:false});
 const {service}=fixture(t,{fetchSearch:async q=>{assert.equal(q,plan.query);return {songs:[song,{...song,songMid:'0049MnYb0qxYhV',songName:'另一首'}]}}});
 service.configure({key:'qmk-test-not-real',enabled:true,consent:true,limit:3});
 const result=await service.lookup(text,{plan});assert.equal(result.songs.length,1);
});
test('praise of a delivered track can count as feedback without assuming who performed an ambiguous title',()=>{
 const {selectedByUser}=require('../app/music/feedback.cjs');
 const track=(n,artist='甲')=>'《'+n+'》\n这是'+artist+'演唱的版本\nhttps://i2.y.qq.com/a/song/0039MnYb0qxYhV';
 const sent=(s,status='sent')=>[{role:'assistant',status,content:s}];
 for(const text of ['青空好听的','哇塞这个好听']){
  assert.deepEqual(selectedByUser(text,sent(track('青空'))),{title:'青空',artist:'甲'});
  assert.equal(selectedByUser(text,sent(track('青空'),'unknown')),null);
  assert.equal(selectedByUser(text,sent(track('青空')+'\n\n'+track('青空','乙'))),null);
 }
});

test('quoted song feedback follows the quoted delivered song, not the latest recommendation',()=>{
 const {selectedByUser}=require('../app/music/feedback.cjs');
 const line=n=>'《歌曲'+n+'》\n这是歌手演唱的版本\nhttps://i2.y.qq.com/a/song/0039MnYb0qxYh'+n;
 const recent=['A','B'].map(n=>({role:'assistant',status:'sent',content:line(n)}));
 const quote={own:true,kind:'1',text:line('A')};
 assert.equal(selectedByUser('这首我喜欢',recent,Date.now(),quote).title,'歌曲A');
 assert.equal(selectedByUser('这首我不喜欢',recent,Date.now(),quote),null);
 assert.equal(selectedByUser('这首我喜欢',recent.slice(1),Date.now(),quote),null);
 assert.equal(selectedByUser('这首我喜欢',recent,Date.now(),{...quote,own:false}),null);
});

test('catalog terms preserve title spelling and tolerate harmless typography from the tool',()=>{
 const {planFromCall}=require('../app/music/intent.cjs');
 const input='帮我找 Don’t  Stop 的链接';
 assert.equal(planFromCall({kind:'search',requestQuote:"找 don't stop",terms:["DON'T STOP"]},input)?.query,'Don’t  Stop');
 assert.equal(planFromCall({kind:'search',requestQuote:'帮我找',terms:['Stop Now']},input),null);
 assert.equal(requestedMusic('搜歌：亲爱的').query,'亲爱的');
 assert.equal(requestedMusic('搜歌：token abc').error,'invalid_keywords');
});

test('a damaged tool plan recovers one grounded title without dropping version constraints',()=>{
 const {exactTitlePlan}=require('../app/music/intent.cjs');assert.equal(exactTitlePlan('能把《晴天》的歌曲链接发给我听听吗')?.query,'晴天');
 for(const t of ['想听《晴天》的现场版','给我《晴天》和《稻香》的链接','给我《token abc》的链接'])assert.equal(exactTitlePlan(t),null);
});

test('one identified recording gets one matching link; artist browsing and explicit version lists stay plural',async t=>{
 const live={...song,songMid:'000000000live',albumName:'演唱会 Live'},studio={...song,songMid:'00000000studio',albumName:'叶惠美'};
 const copy={...studio,songMid:'00000000other',singerName:'另一个人'},other={...studio,songName:'晴天下雨',songMid:'0000000wrong'};
 let catalog=[copy,other,studio,live]; const {service}=fixture(t,{fetchSearch:async()=>({songs:catalog})});configure(service);
 const text='请给我周杰伦的《晴天》';const ask=extra=>service.lookup(text,{plan:{kind:'search',query:'周杰伦 晴天',targetTitle:'晴天',targetArtist:'周杰伦',...extra}});
 assert.deepEqual((await ask({})).songs.map(s=>s.songMid),[studio.songMid]);
 assert.deepEqual((await ask({edition:'live'})).songs.map(s=>s.songMid),[live.songMid]);
 assert.deepEqual((await ask({severalVersions:true})).songs.map(s=>s.songMid),[studio.songMid,live.songMid]);
 assert.equal((await service.lookup('搜歌：周杰伦')).songs.length,3);
 catalog=[copy,live];assert.equal((await ask({edition:'studio'})).status,'empty');
 catalog=[other];assert.equal((await ask({})).status,'empty');
 catalog=[{...studio,singerName:'周杰伦,另一位歌手'}];assert.equal((await ask({})).songs.length,1);
});
test('randomly selected style survives a same-style followup, with fresh tracks and scoped expiry',async t=>{
 let time=1200;const q=[],music=[song,{...song,songName:'另一首',songMid:'00000000second'}];
 const {service}=fixture(t,{now:()=>time,fetchSearch:async query=>{q.push(query);return {songs:music}}});configure(service);
 const again=scope=>service.lookup('还想按刚才的风格听一首',{scope,plan:{kind:'recommend',query:'',random:true,reuseConstraints:true}});
 const first=await service.lookup('推荐一首歌',{scope:'群A/甲'}),second=await again('群A/甲');
 assert.equal(second.query,first.query);assert.notEqual(second.songs[0].songMid,first.songs[0].songMid);
 assert.equal((await again('群A/甲')).status,'no_new_track');
 assert.equal((await again('群A/乙')).status,'unclear_music_terms');
 time+=21*60000;assert.equal((await again('群A/甲')).status,'unclear_music_terms');assert.equal(q.length,3);
});
test('catalog target comes from current words and cannot introduce an unsupported artist',()=>{
 const {planFromCall}=require('../app/music/intent.cjs');const input='给我周杰伦唱的晴天的现场版',args={kind:'search',terms:['晴天'],requestQuote:input,targetTitle:'晴天',targetArtist:'周杰伦',edition:'live'};
 const plan=planFromCall(args,input);assert.equal(plan.targetArtist,'周杰伦');assert.match(plan.query,/周杰伦/u);assert.equal(plan.edition,'live');
 assert.equal(planFromCall({...args,targetArtist:'其他歌手'},input),null);
});

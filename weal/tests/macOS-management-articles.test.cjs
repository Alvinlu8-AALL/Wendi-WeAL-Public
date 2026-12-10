'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {randomUUID,randomBytes,createCipheriv,createDecipheriv}=require('node:crypto');
const {crc32,deflateSync,inflateRawSync}=require('node:zlib');
const {DatabaseSync}=require('node:sqlite');
const {MacManagementStore}=require('../app/mac/management-store.cjs');
const {MacManagementArticles,canonicalURL,parseArticle}=require('../app/mac/management-articles.cjs');
const {decodeImageUpload}=require('../app/image-codec.cjs');
const imageHelper=process.env.WEAL_IMAGE_CODEC_TEST_BINARY;
const url='https://mp.weixin.qq.com/s/owned-article';
const imageURL='https://mmbiz.qpic.cn/owned-image';
const html=`<!doctype html><meta property="og:title" content="Owned &amp; title"><span id="js_name">Owned author</span><em id="publish_time">2026-12-09</em><div id="js_content"><p>Owned &lt;first&gt; paragraph.</p><script>globalThis.invalid=true;"<p>Never text</p>";</script><style>secret{}</style><template>not visible</template><p>Second &#128512;<br>line<img data-src="${imageURL}"></p></div><footer>Never footer</footer>`;
const rejects=(work,code)=>assert.rejects(work,e=>e.code===code);
function storage(){const key=randomBytes(32);return {isEncryptionAvailable:()=>true,encryptString(s){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);return Buffer.concat([iv,Buffer.concat([c.update(s,'utf8'),c.final()]),c.getAuthTag()]);},decryptString(b){const c=createDecipheriv('aes-256-gcm',key,b.subarray(0,12));c.setAuthTag(b.subarray(-16));return Buffer.concat([c.update(b.subarray(12,-16)),c.final()]).toString();}};}
function png(){const pieces=[Buffer.from('89504e470d0a1a0a','hex')];const chunk=(name,data)=>{const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(name,4);data.copy(b,8);b.writeUInt32BE(crc32(b.subarray(4,-4)),b.length-4);pieces.push(b);};const header=Buffer.alloc(13);header.writeUInt32BE(1);header.writeUInt32BE(1,4);header[8]=8;header[9]=6;chunk('IHDR',header);chunk('IDAT',deflateSync(Buffer.from([0,30,90,160,255])));chunk('IEND',Buffer.alloc(0));return Buffer.concat(pieces);}
function unzip(bytes){const out={};let i=0;while(bytes.readUInt32LE(i)===0x04034b50){const size=bytes.readUInt32LE(i+18),n=bytes.readUInt16LE(i+26),e=bytes.readUInt16LE(i+28),name=bytes.subarray(i+30,i+30+n).toString(),start=i+30+n+e;out[name]=inflateRawSync(bytes.subarray(start,start+size));i=start+size;}return out;}
async function fixture(t){
  const s={dir:fs.mkdtempSync(path.join(os.tmpdir(),'weal-owned-articles-')),storage:storage(),time:1800000000,requests:[],html,allowSave:true};
  const server=http.createServer((req,res)=>{s.requests.push({path:req.url,headers:req.headers});if(s.serve)return s.serve(req,res);res.writeHead(200,{'content-type':req.url.startsWith('/owned-image')?'image/png':'text/html; charset=utf-8'});res.end(req.url.startsWith('/owned-image')?png():s.html);});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));s.base='http://127.0.0.1:'+server.address().port;
  s.request=(publicURL,options)=>{const u=new URL(publicURL);assert(['mp.weixin.qq.com','mmbiz.qpic.cn','mmbiz.qlogo.cn'].includes(u.hostname));return fetch(s.base+u.pathname+u.search,options);};
  s.open=()=>{s.db=new DatabaseSync(path.join(s.dir,'alwe.sqlite'));s.backend={db:s.db};s.store=new MacManagementStore(s.dir,{backend:s.backend,safeStorage:s.storage});
    s.manager=new MacManagementArticles({backend:s.backend,store:s.store,fetch:s.request,now:()=>s.time,
      consumeSaveTarget:async({path:filename,format})=>{assert.equal(path.basename(filename),filename);assert.equal(path.extname(filename),'.'+format);if(!s.allowSave)throw Object.assign(Error('unselected'),{code:'SAVE_PATH_REQUIRED'});return path.join(s.dir,filename);},
      decodeImage:(b,k,signal)=>decodeImageUpload(b,k,signal,imageHelper)});
  };s.open();s.db.prepare('INSERT INTO management_accounts VALUES(?,?,?)').run('slot','Own article workspace',new Date().toISOString());s.db.prepare('INSERT INTO management_accounts VALUES(?,?,?)').run('other','Other workspace',new Date().toISOString());
  s.action=(operation,requestId=randomUUID())=>s.manager.call('article_action',{accountId:'slot',operation,requestId});
  s.job=operation=>s.manager.call('article_job_action',{accountId:'slot',operation});
  s.fetch=()=>s.action({action:'fetch',url});s.save=async()=>{const a=await s.fetch();return s.action({action:'confirm',id:a.id,revision:a.revision,save:true});};
  s.settle=async()=>{for(let i=0;i<100;i++){await Promise.allSettled([...s.manager.workers.values()]);await new Promise(resolve=>setImmediate(resolve));if(!s.manager.workers.size)return;}throw Error('worker failed to settle');};
  s.reopen=async()=>{await s.manager.dispose();await s.store.dispose();s.db.close();s.open();};
  t.after(async()=>{await s.manager.dispose();await s.store.dispose();s.db.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));fs.rmSync(s.dir,{recursive:true,force:true});});return s;
}
function spec(overrides={}){return {title:'Own explicit plan',urls:[url],publishers:[],cache_images:false,interval_seconds:3600,next_run:1800000060,enabled:false,formats:['json'],directory:'Owned-articles',...overrides};}

test('fixed Windows HTML projection decodes entities and excludes scripts, templates, footer and login pages',()=>{
  const a=parseArticle(url,html,1);assert.equal(a.title,'Owned & title');assert.equal(a.author,'Owned author');assert.equal(a.published,'2026-12-09');assert.equal(a.text,'Owned <first> paragraph.\nSecond 😀\nline');assert.deepEqual(a.images,[imageURL]);assert.equal(a.source_mode,'public_web');
  assert.throws(()=>parseArticle(url,'<h1>Sign in</h1>'),e=>e.code==='ARTICLE_CONTENT_UNAVAILABLE');
  assert.throws(()=>parseArticle(url,'<h1 id=activity-name>T</h1><div id=js_content>a</div><div id=js_content>b</div>'),e=>e.code==='ARTICLE_CONTENT_UNAVAILABLE');
  assert.equal(canonicalURL(url+'?key=private&pass_ticket=private#fragment'),url);
  assert.equal(canonicalURL('https://mp.weixin.qq.com/s?pass_ticket=x&sn=0123456789abcdef0123456789abcdef&idx=1&__biz=biz&mid=123'),
    'https://mp.weixin.qq.com/s?__biz=biz&idx=1&mid=123&sn=0123456789abcdef0123456789abcdef');
  for(const u of ['http://mp.weixin.qq.com/s/a','https://example.org/s/a','https://mp.weixin.qq.com/private','https://x@mp.weixin.qq.com/s/a'])assert.throws(()=>canonicalURL(u));
});

test('explicit public fetch, encrypted pending/save/edit/list/delete and library article copies survive restart',async t=>{
  const s=await fixture(t);await new Promise(resolve=>setImmediate(resolve));assert.equal(s.requests.length,0);
  let item=await s.fetch();assert.equal(s.requests.length,1);assert.equal(s.requests[0].headers.cookie,undefined);assert.equal(s.requests[0].headers.authorization,undefined);
  assert.equal(item.record.saved,null);assert.equal(item.record.pending.text.includes('Never'),false);assert.equal(s.store.page({accountId:'slot',category:'article'}).data.length,0);
  const encrypted=s.db.prepare('SELECT ciphertext FROM mac_management_articles WHERE id=?').get(item.id);assert(!Buffer.from(encrypted.ciphertext).includes(Buffer.from('Owned author')));
  item=await s.action({action:'confirm',id:item.id,revision:item.revision,save:true});assert.equal(item.record.pending,null);
  assert.equal(s.store.page({accountId:'slot',category:'article'}).data[0].entry.source,url);
  const savedRevision=item.revision;await rejects(s.action({action:'edit',id:item.id,revision:1,article:{text:'Changed'}}),'DOCUMENT_CONFLICT');
  item=await s.action({action:'edit',id:item.id,revision:item.revision,article:{title:'Edited owned title',text:'Edited saved body'}});assert.equal(item.revision,savedRevision+1);
  assert.equal(s.store.page({accountId:'slot',category:'article'}).data[0].entry.text,'Edited saved body');
  s.html=html.replace('Owned &amp; title','Newer preview');item=await s.fetch();assert.equal(item.record.saved.title,'Edited owned title');
  item=await s.action({action:'confirm',id:item.id,revision:item.revision,save:false});assert.equal(item.record.saved.title,'Edited owned title');
  await s.reopen();assert.equal((await s.action({action:'get',id:item.id})).record.saved.text,'Edited saved body');
  await rejects(s.manager.call('article_action',{accountId:'other',operation:{action:'get',id:item.id}}),'NOT_FOUND');
  const list=await s.action({action:'list',before:null});assert.equal(list.data.length,1);assert.equal(list.next_cursor,null);
  await s.action({action:'delete',id:item.id,revision:item.revision});assert.equal(s.store.page({accountId:'slot',category:'article'}).data.length,0);
});

test('login redirects, invalid UTF-8 and canceled fetch do not save invented body or credentials',async t=>{
  const s=await fixture(t);
  s.serve=(req,res)=>{res.writeHead(302,{location:'https://mp.weixin.qq.com/mp/verify?pass_ticket=private'});res.end();};
  await rejects(s.fetch(),'ARTICLE_LOGIN_REQUIRED');assert.equal(s.requests.length,1);
  s.serve=(req,res)=>{res.end(Buffer.from([0xff]));};await rejects(s.fetch(),'ARTICLE_ENCODING_UNSUPPORTED');
  let entered;const started=new Promise(resolve=>{entered=resolve;});s.serve=()=>entered();const id=randomUUID(),work=s.action({action:'fetch',url},id);await started;s.manager.cancel(id);await rejects(work,'QUERY_CANCELED');
  assert.equal((await s.action({action:'list'})).data.length,0);
});

test('all five exports contain saved content and honest external image inventories through selected targets',async t=>{
  const s=await fixture(t),item=await s.save();s.html=html.replace('Owned &amp; title','Not yet saved');await s.fetch();
  for(const format of ['json','md','html','xlsx','zip']){
    const file='owned.'+format,result=await s.manager.call('article_export',{accountId:'slot',ids:[item.id],format,path:file,requestId:randomUUID()});
    assert.equal(result.rows,1);assert.equal(result.external_images,1);const bytes=fs.readFileSync(result.path);assert.equal(bytes.length,result.bytes);
    if(format==='zip'){const files=unzip(bytes);assert.equal(JSON.parse(files['images.json'])[0].missing,true);assert(!Object.keys(files).some(n=>n.endsWith('.png')));assert.match(files['article-0001/article.html'].toString(),/Owned &amp; title/);}
    else if(format==='xlsx'){const files=unzip(bytes);assert.match(files['xl/worksheets/sheet1.xml'].toString(),/Owned &amp; title/);assert.match(files['xl/worksheets/sheet2.xml'].toString(),/mmbiz.qpic.cn/);}
    else{assert.match(bytes.toString(),/Owned (&|&amp;) title/);assert(!bytes.includes(Buffer.from('Not yet saved')));}
  }
  s.allowSave=false;await rejects(s.manager.call('article_export',{accountId:'slot',ids:[item.id],format:'json',path:'unselected.json',requestId:randomUUID()}),'SAVE_PATH_REQUIRED');assert(!fs.existsSync(path.join(s.dir,'unselected.json')));
});

test('actual image decoder persists public bytes encrypted and ZIP embeds only verified cached images',{skip:!imageHelper},async t=>{
  const s=await fixture(t),item=await s.save();assert.deepEqual(await s.action({action:'images',id:item.id}),[null]);
  const image=await s.action({action:'cache_image',id:item.id,index:0});assert.equal(image.mime,'image/png');assert.equal(s.requests.length,2);
  const result=await s.action({action:'image',id:image.id});assert.equal(Buffer.from(result.hex,'hex').length,image.size);
  await s.reopen();assert.equal((await s.action({action:'images',id:item.id}))[0].sha256,image.sha256);assert.equal(s.requests.length,2);
  const output=await s.manager.call('article_export',{accountId:'slot',ids:[item.id],format:'zip',path:'cached.zip',requestId:randomUUID()});assert.equal(output.external_images,0);
  const files=unzip(fs.readFileSync(output.path));assert.deepEqual(files['article-0001/images/0001.png'],Buffer.from(result.hex,'hex'));assert.equal(JSON.parse(files['images.json'])[0].sha256,image.sha256);
});

test('manual multi-article jobs persist partial results, await confirmation and publish real artifacts',async t=>{
  const s=await fixture(t);s.serve=(req,res)=>{if(req.url==='/s/missing'){res.end('<h1>Not readable</h1>');}else res.end(html);};
  const plan=await s.job({action:'save',id:null,revision:0,spec:spec({urls:[url,'https://mp.weixin.qq.com/s/missing']})});assert.equal(s.requests.length,0);
  let run=await s.job({action:'start',id:plan.id});await s.settle();run=await s.job({action:'get_run',id:run.id});assert.equal(run.run.state,'pending');assert.equal(run.run.results.length,2);assert.equal(run.run.results[1].error.code,'ARTICLE_CONTENT_UNAVAILABLE');
  const article=await s.action({action:'get',id:run.run.results[0].id});await rejects(s.action({action:'confirm',id:article.id,revision:article.revision,save:true}),'BUSY');
  run=await s.job({action:'confirm',id:run.id,revision:run.revision,save:true});await s.settle();run=await s.job({action:'get_run',id:run.id});
  assert.equal(run.run.state,'partial');assert.equal(run.run.artifacts.length,1);assert.equal(JSON.parse(fs.readFileSync(run.run.artifacts[0].path))[0].title,'Owned & title');
  await s.reopen();assert.equal((await s.job({action:'get_run',id:run.id})).run.state,'partial');assert.equal(s.requests.length,2);
  const archived=await s.job({action:'archive',id:run.id,revision:run.revision});assert.equal(archived.run.archived,true);
});

test('only explicitly enabled due plans fetch automatically and pending batches never repeat',async t=>{
  const s=await fixture(t);const manual=await s.job({action:'save',id:null,revision:0,spec:spec({next_run:s.time})});
  await s.reopen();await s.settle();assert.equal(s.requests.length,0);
  const enabled=await s.job({action:'save',id:null,revision:0,spec:spec({title:'Authorized recurring plan',enabled:true,next_run:s.time+5})});
  await s.settle();assert.equal(s.requests.length,0);s.time+=6;await s.reopen();await s.settle();assert.equal(s.requests.length,1);
  const plans=(await s.job({action:'plans'}))[0],runId=plans.find(p=>p.id===enabled.id).plan.active_run;assert(runId);assert.equal(plans.find(p=>p.id===manual.id).plan.active_run,null);
  s.time+=7200;s.manager.tick();await s.settle();assert.equal(s.requests.length,1);
  const pending=await s.job({action:'get_run',id:runId});await s.job({action:'confirm',id:runId,revision:pending.revision,save:false});
  s.manager.tick();await s.settle();assert.equal(s.requests.length,2);
});

test('cancel and restart resume owned progress without claiming unread articles; shutdown waits for pending network',async t=>{
  const s=await fixture(t);let entered;const started=new Promise(resolve=>{entered=resolve;});s.serve=()=>entered();
  const plan=await s.job({action:'save',id:null,revision:0,spec:spec()}),initial=await s.job({action:'start',id:plan.id});await started;
  await s.manager.dispose();assert.equal(s.manager.workers.size,0);assert.equal(s.manager.jobs.size,0);
  assert.equal(s.manager.run('slot',initial.id).run.state,'canceled');assert.equal(s.manager.run('slot',initial.id).run.results.length,0);
  await s.store.dispose();s.db.close();s.serve=null;s.open();assert.equal(s.requests.length,1);
  await s.job({action:'resume',id:initial.id});await s.settle();const result=await s.job({action:'get_run',id:initial.id});assert.equal(result.run.state,'pending');assert.equal(result.run.results.length,1);
  await rejects(s.job({action:'save',id:null,revision:0,spec:spec({publishers:['gh_owned']})}),'ARTICLE_HISTORY_UNSUPPORTED');
});

test('article links come only from the selected real encrypted capture page, without inventing title-only URLs',async t=>{
  const {Backend}=require('../app/backend.cjs'),{MacManagementHistory}=require('../app/mac/management-history.cjs'),{MacManagementCaptures}=require('../app/mac/management-captures.cjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'weal-owned-article-capture-')),safeStorage=storage(),backend=new Backend(dir,0);
  const store=new MacManagementStore(dir,{backend,safeStorage});for(const id of ['slot','other'])backend.db.prepare('INSERT INTO management_accounts VALUES(?,?,?)').run(id,id,new Date().toISOString());
  const accountExists=id=>['slot','other'].includes(id),history=new MacManagementHistory({backend:()=>backend,accountExists});
  const captures=new MacManagementCaptures({backend:()=>backend,history:()=>history,accountExists,safeStorage});
  const articles=new MacManagementArticles({backend,store,captures:()=>captures,fetch:()=>{throw Error('link extraction must not fetch');}});
  t.after(async()=>{await articles.dispose();captures.close();await store.dispose();await backend.close();fs.rmSync(dir,{recursive:true,force:true});});
  const binding=backend.receive.bind('slot','wxid_owned_self','mac-personal-wechat'),epoch=1780000000;
  for(const [index,text] of [url+'?pass_ticket=removed','Owned title without original URL'].entries())binding.accept({schema_version:3,account_id:'slot',sender_id:'wxid_owned_self',target_id:'wxid_owned_friend',source:'mac-personal-wechat',observed_at:new Date((epoch+index)*1000).toISOString(),route:{sender:'wxid_owned_friend',receiver:'wxid_owned_self',conversation:'wxid_owned_friend'},message:{native_message_id:String(index+1),message_type:1,text}});
  const source=(await captures.call('capture_sources',{accountId:'slot'})).data[0];
  const capture=await captures.call('capture_start',{accountId:'slot',sourceId:source.id,from:epoch,until:epoch+10,requestId:'owned-article-capture'});
  await captures.call('capture_step',{accountId:'slot',id:capture.id,requestId:'owned-article-page'});
  const operation={action:'capture_links',capture_id:capture.id,page:0};
  const result=await articles.call('article_action',{accountId:'slot',operation});assert.deepEqual(result.data,[{url,title:''}]);assert.equal(result.rows_without_public_url,1);assert.equal(result.visible_text_only,true);assert.equal(result.complete_remote_history,false);
  await assert.rejects(articles.call('article_action',{accountId:'other',operation}),e=>['NOT_FOUND','CAPTURE_NOT_FOUND'].includes(e.code));
});

test('enabled plan restart resumes the same saved unfinished URLs without fetching completed rows again',async t=>{
  const s=await fixture(t);let entered;const paused=new Promise(resolve=>{entered=resolve;});
  s.serve=(req,res)=>{if(req.url==='/s/second-owned')entered();else res.end(html);};
  const plan=await s.job({action:'save',id:null,revision:0,spec:spec({enabled:true,next_run:s.time,urls:[url,'https://mp.weixin.qq.com/s/second-owned']})});
  await paused;const id=s.manager.plan('slot',plan.id).plan.active_run;assert.equal(s.manager.run('slot',id).run.results.length,1);
  await s.manager.dispose();assert.equal(s.manager.run('slot',id).run.state,'reading');assert.equal(s.manager.plan('slot',plan.id).plan.active_run,id);
  await s.store.dispose();s.db.close();s.serve=null;s.open();await s.settle();
  const resumed=await s.job({action:'get_run',id});assert.equal(resumed.run.state,'pending');assert.equal(resumed.run.results.length,2);
  assert.equal(s.requests.filter(r=>r.path==='/s/owned-article').length,1);assert.equal(s.requests.filter(r=>r.path==='/s/second-owned').length,2);
});

test('another account cannot interrupt a running article request by supplying its run ID',async t=>{
  const s=await fixture(t);let entered;const started=new Promise(resolve=>{entered=resolve;});s.serve=()=>entered();
  const plan=await s.job({action:'save',id:null,revision:0,spec:spec()}),run=await s.job({action:'start',id:plan.id});await started;
  const request=s.manager.jobs.get(run.id);assert(request);assert.equal(request.signal.aborted,false);
  await rejects(s.manager.call('article_job_action',{accountId:'other',operation:{action:'cancel',id:run.id}}),'NOT_FOUND');
  assert.equal(request.signal.aborted,false);assert.equal(s.manager.run('slot',run.id).run.state,'queued');
  await s.job({action:'cancel',id:run.id});await s.settle();assert.equal(request.signal.aborted,true);assert.equal(s.manager.run('slot',run.id).run.state,'canceled');
});

test('published task artifacts are recognized after restart only when the real file still matches its encrypted record',async t=>{
  const s=await fixture(t),plan=await s.job({action:'save',id:null,revision:0,spec:spec()});
  let run=await s.job({action:'start',id:plan.id});await s.settle();run=await s.job({action:'get_run',id:run.id});
  await s.job({action:'confirm',id:run.id,revision:run.revision,save:true});await s.settle();run=await s.job({action:'get_run',id:run.id});
  const artifact=run.run.artifacts[0],bytes=fs.readFileSync(artifact.path);assert.equal(await s.manager.hasArtifact(artifact.path),true);
  await s.reopen();assert.equal(await s.manager.hasArtifact(artifact.path),true);
  const unknown=path.join(s.dir,'unregistered.json');fs.writeFileSync(unknown,bytes);assert.equal(await s.manager.hasArtifact(unknown),false);
  const modified=Buffer.from(bytes);modified[0]^=1;fs.writeFileSync(artifact.path,modified);assert.equal(await s.manager.hasArtifact(artifact.path),false);
  fs.rmSync(artifact.path);fs.symlinkSync(unknown,artifact.path);assert.equal(await s.manager.hasArtifact(artifact.path),false);
  fs.rmSync(artifact.path);fs.writeFileSync(artifact.path,bytes);assert.equal(await s.manager.hasArtifact(artifact.path),true);
  s.db.prepare('DELETE FROM management_accounts WHERE id=?').run('slot');assert.equal(await s.manager.hasArtifact(artifact.path),false);
});

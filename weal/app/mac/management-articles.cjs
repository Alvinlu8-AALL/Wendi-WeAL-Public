'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {createHash,createDecipheriv,randomUUID}=require('node:crypto');
const Tokenizer=require('./vendor/parse5-6.0.1/lib/tokenizer');
const {publish,zipEntries}=require('./management-history.cjs');
const {decodeImageUpload}=require('../image-codec.cjs');
const commands=new Set(['article_action','article_export','article_job_action']);
const maxHTML=4*1024*1024,maxImages=8*1024*1024;
const failure=(code,message)=>Object.assign(Error(message||code),{code});
const hash=value=>createHash('sha256').update(value).digest('hex');
const utf=value=>typeof value==='string'?Buffer.byteLength(value):Infinity;
const active=state=>['queued','reading','pending','exporting'].includes(state);
const formats=new Set(['html','md','json','xlsx','zip']);
const escaped=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function canonicalURL(value){
  const invalid=()=>failure('INVALID_ARGUMENT','请输入有效的微信公众号文章链接');
  if(typeof value!=='string'||utf(value)>4096)throw invalid();
  let u;try{u=new URL(value);}catch{throw invalid();}
  if(u.protocol!=='https:'||u.hostname!=='mp.weixin.qq.com'||u.port||u.username||u.password)throw invalid();
  if(/^\/s\/[A-Za-z0-9_-]+$/.test(u.pathname))u.search='';
  else if(u.pathname==='/s'){
    const fields=new Map();for(const [key,item] of u.searchParams)if(['__biz','mid','idx','sn'].includes(key)){
      if(fields.has(key))throw invalid();fields.set(key,item);
    }
    if(fields.size!==4||[...fields.values()].some(v=>!v||utf(v)>256)||!/^\d+$/.test(fields.get('mid'))||
      !/^\d+$/.test(fields.get('idx'))||!/^[a-f0-9]{32}$/i.test(fields.get('sn')))throw invalid();
    u.search='';for(const key of [...fields.keys()].sort())u.searchParams.append(key,fields.get(key));
  }else throw invalid();
  u.hash='';return u.href;
}
function imageURL(value){
  let u;try{u=new URL(value);}catch{throw failure('ARTICLE_IMAGE_URL_INVALID','文章图片地址不属于微信图片服务');}
  if(utf(value)>4096||u.protocol!=='https:'||!['mmbiz.qpic.cn','mmbiz.qlogo.cn'].includes(u.hostname)||u.port||u.username||u.password)
    throw failure('ARTICLE_IMAGE_URL_INVALID','文章图片地址不属于微信图片服务');
  u.hash='';return u.href;
}
function validArticle(a){
  try{return a&&canonicalURL(a.url)===a.url&&a.title.trim()&&utf(a.title)<=4096&&utf(a.author)<=4096&&utf(a.published)<=256&&
    utf(a.text)<=maxHTML&&Array.isArray(a.images)&&a.images.length<=2048&&(a.text.trim()||a.images.length)&&
    a.images.every(u=>utf(u)<=4096&&u.startsWith('https://'))&&Number.isSafeInteger(a.fetched_at)&&a.source_mode==='public_web';}catch{return false;}
}
// Match the token projection in core 1.2.16 domain/articles.rs. The tokenizer
// decodes HTML entities but never creates a web view or executes page scripts.
function parseArticle(url,html,now=Math.floor(Date.now()/1000)){
  if(utf(html)>maxHTML||html.includes('\0'))throw failure('ARTICLE_TOO_LARGE','文章超过读取上限');
  const tokenizer=new Tokenizer();tokenizer.write(html,true);
  const stack=[],blockedTags=new Set(['script','style','noscript','template','iframe','object','noembed','noframes']);
  const voidTags=new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
  const paragraphs=new Set(['p','section','div','li','h1','h2','h3','blockquote']);
  let depth=null,blocked=0,seen=false,invalid=false,title='',heading='',author='',published='',text='';const images=[];
  for(let token;(token=tokenizer.getNextToken())&&token.type!==Tokenizer.EOF_TOKEN;){
    if(token.type===Tokenizer.END_TAG_TOKEN){
      const at=stack.findLastIndex(([name])=>name===token.tagName);
      if(at>=0){stack.length=at;blocked=stack.filter(([name])=>blockedTags.has(name)).length;if(depth!==null&&at<depth)depth=null;}
      if(depth!==null&&paragraphs.has(token.tagName)&&!text.endsWith('\n'))text+='\n';
    }else if(token.type===Tokenizer.START_TAG_TOKEN){
      const name=token.tagName,attr=key=>Tokenizer.getTokenAttr(token,key)||'',id=attr('id');
      if(!blocked&&name==='meta'&&attr('property')==='og:title')title=attr('content');
      if(!blocked&&depth!==null){
        if(name==='br')text+='\n';
        if(name==='img'){
          let u=attr('data-src')||attr('src');if(u.startsWith('//'))u='https:'+u;
          if(u.startsWith('https://')&&utf(u)<=4096&&!images.includes(u))images.push(u);
        }
      }
      if(!voidTags.has(name)){
        if(stack.length>=512){invalid=true;continue;}
        stack.push([name,id]);if(blockedTags.has(name))blocked++;
        if(!blocked&&id==='js_content'){if(seen)invalid=true;seen=true;depth=stack.length;}
      }
      if(name==='script')tokenizer.state=Tokenizer.MODE.SCRIPT_DATA;
      else if(['style','iframe','noembed','noframes'].includes(name))tokenizer.state=Tokenizer.MODE.RAWTEXT;
      else if(['title','textarea'].includes(name))tokenizer.state=Tokenizer.MODE.RCDATA;
    }else if(!blocked&&[Tokenizer.CHARACTER_TOKEN,Tokenizer.WHITESPACE_CHARACTER_TOKEN].includes(token.type)){
      if(depth!==null)text+=token.chars;
      else if(stack.some(([,id])=>id==='js_name'))author+=token.chars;
      else if(stack.some(([,id])=>id==='publish_time'))published+=token.chars;
      else if(stack.some(([,id])=>id==='activity-name'))heading+=token.chars;
    }
  }
  if(!seen||invalid)throw failure('ARTICLE_CONTENT_UNAVAILABLE','页面没有可读取正文，可能需要登录、验证或文章已失效');
  const article={url:canonicalURL(url),title:(title.trim()||heading.trim()),author:author.trim(),published:published.trim(),
    text:text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).join('\n'),images,fetched_at:now,source_mode:'public_web'};
  if(!validArticle(article))throw failure('ARTICLE_CONTENT_INVALID','文章字段或正文无效');return article;
}
async function fetchPublic(value,signal,request=fetch,images=false){
  const canonical=images?imageURL:canonicalURL,limit=images?maxImages:maxHTML;
  const abort=AbortSignal.any([signal,AbortSignal.timeout(images?20000:30000)]);let url=canonical(value);
  try{
    for(let hop=0;hop<=3;hop++){
      abort.throwIfAborted();const response=await request(url,{method:'GET',redirect:'manual',credentials:'omit',signal:abort,
        headers:{'Accept-Encoding':'identity','User-Agent':'Mozilla/5.0 WeAL Article Reader'}});
      if(response.status>=300&&response.status<400){
        await response.body?.cancel();if(hop===3)throw failure('ARTICLE_REDIRECT_LIMIT','文章跳转次数过多');
        try{url=canonical(new URL(response.headers.get('location'),url).href);}catch{throw failure('ARTICLE_LOGIN_REQUIRED','文章跳转至登录、验证或不支持的地址');}
        continue;
      }
      if(!response.ok){await response.body?.cancel();throw failure('ARTICLE_UNAVAILABLE',`公开服务返回 ${response.status}`);}
      if(Number(response.headers.get('content-length'))>limit){await response.body?.cancel();throw failure('ARTICLE_TOO_LARGE','公开内容超过读取上限');}
      const pieces=[];let size=0;
      for await(const piece of response.body||[]){abort.throwIfAborted();size+=piece.length;if(size>limit)throw failure('ARTICLE_TOO_LARGE','公开内容超过读取上限');pieces.push(Buffer.from(piece));}
      abort.throwIfAborted();return {url,bytes:Buffer.concat(pieces,size)};
    }
  }catch(error){
    if(signal.aborted)throw failure('QUERY_CANCELED','文章读取已取消');
    if(error.code?.startsWith('ARTICLE_'))throw error;
    throw failure('ARTICLE_NETWORK','公开内容连接失败或超时');
  }
  throw failure('ARTICLE_NETWORK','公开内容读取未完成');
}
function articleHTML(a){return `<!doctype html><meta charset=utf-8><meta http-equiv=Content-Security-Policy content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"><title>${escaped(a.title)}</title><style>body{max-width:70ch;margin:2em auto;padding:1em;font:18px/1.7 sans-serif}pre{white-space:pre-wrap;overflow-wrap:anywhere}img{max-width:100%}</style><h1>${escaped(a.title)}</h1><p>${escaped(a.author)} · ${escaped(a.published)}</p><p>来源：${escaped(a.url)}</p><pre>${escaped(a.text)}</pre>`;}
function articleMD(a){return `# ${a.title}\n\n${a.author} · ${a.published}\n\n来源：${a.url}\n\n${a.text}\n\n`;}
function xlsx(rows){
  const ns='http://schemas.openxmlformats.org',sheets=[[],[]];
  sheets[0].push(['标题','公众号/作者','发布日期','来源链接','正文分段','段号']);sheets[1].push(['标题','原文链接','图片序号','图片链接']);
  for(const a of rows){const chars=[...a.text];for(let i=0;i<Math.max(1,chars.length);i+=16000)sheets[0].push([a.title,a.author,a.published,a.url,chars.slice(i,i+16000).join(''),String(i/16000+1)]);
    a.images.forEach((u,i)=>sheets[1].push([a.title,a.url,String(i+1),u]));}
  const files={'[Content_Types].xml':`<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${[1,2].map(i=>`<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels':`<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml':`<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets><sheet name="文章" sheetId="1" r:id="rId1"/><sheet name="图片链接" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':`<Relationships xmlns="${ns}/package/2006/relationships">${[1,2].map(i=>`<Relationship Id="rId${i}" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('')}</Relationships>`};
  sheets.forEach((sheet,i)=>{files[`xl/worksheets/sheet${i+1}.xml`]=`<worksheet xmlns="${ns}/spreadsheetml/2006/main"><sheetData>${sheet.map((row,r)=>`<row r="${r+1}">${row.map((cell,c)=>`<c r="${String.fromCharCode(65+c)}${r+1}" t="inlineStr"><is><t xml:space="preserve">${escaped(cell).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'')}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`;});
  return zipEntries(files);
}
class MacManagementArticles{
  constructor({backend,store,captures,consumeSaveTarget,fetch:request=globalThis.fetch,decodeImage=decodeImageUpload,onChange=()=>{},now=()=>Math.floor(Date.now()/1000)}){
    Object.assign(this,{backend,store,captures,consumeSaveTarget,request,decodeImage,onChange,now});this.db=backend.db;this.closed=false;this.jobs=new Map();this.pending=new Set();this.workers=new Map();
    this.db.exec(`CREATE TABLE IF NOT EXISTS mac_management_articles(position INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,id TEXT NOT NULL,
      kind TEXT NOT NULL,revision INTEGER NOT NULL,wrapped_key BLOB NOT NULL,nonce BLOB NOT NULL,tag BLOB NOT NULL,ciphertext BLOB NOT NULL,UNIQUE(account,id));`);
    this.timer=setInterval(()=>this.tick(),30000);this.timer.unref?.();queueMicrotask(()=>this.tick());
  }
  supports(command){return commands.has(command);}
  account(id){return this.store.account(id);}
  track(work){this.pending.add(work);work.then(()=>this.pending.delete(work),()=>this.pending.delete(work));return work;}
  begin(id=randomUUID()){
    if(this.closed)throw failure('UNAVAILABLE','文章组件已关闭');
    if(typeof id!=='string'||!id||id.length>128)throw failure('INVALID_ARGUMENT','请求编号无效');
    if(this.jobs.has(id))throw failure('QUERY_IN_PROGRESS','文章操作仍在进行');
    const abort=new AbortController();this.jobs.set(id,abort);return {signal:abort.signal,check:()=>{if(abort.signal.aborted||this.closed)throw failure('QUERY_CANCELED','文章操作已取消');},end:()=>this.jobs.delete(id)};
  }
  cancel(id){this.jobs.get(id)?.abort();return null;}
  row(account,id,kind){this.account(account);const row=this.db.prepare('SELECT * FROM mac_management_articles WHERE account=? AND id=? AND kind=?').get(account,id,kind);if(!row)throw failure('NOT_FOUND','文章资料不存在');return row;}
  decode(row){
    let key,plain;try{key=Buffer.from(this.store.protectedStorage().decryptString(Buffer.from(row.wrapped_key)),'base64');
      const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(row.nonce));decipher.setAAD(Buffer.from(JSON.stringify({account_id:row.account,id:row.id,kind:row.kind,revision:row.revision})));decipher.setAuthTag(Buffer.from(row.tag));
      plain=Buffer.concat([decipher.update(Buffer.from(row.ciphertext)),decipher.final()]);return JSON.parse(plain.toString('utf8'));
    }catch(error){if(error.code==='PROTECTION_UNAVAILABLE')throw error;throw failure('DOCUMENT_CORRUPTED','文章资料完整性校验失败');}finally{key?.fill(0);plain?.fill(0);}
  }
  doc(account,id,kind){const row=this.row(account,id,kind);return {id,revision:row.revision,value:this.decode(row)};}
  write(account,id,kind,revision,value){
    const row=this.store.seal(account,id,kind,revision+1,value);
    if(revision===0)this.db.prepare('INSERT INTO mac_management_articles(account,id,kind,revision,wrapped_key,nonce,tag,ciphertext) VALUES(?,?,?,?,?,?,?,?)')
      .run(account,id,kind,row.revision,row.wrapped_key,row.nonce,row.tag,row.ciphertext);
    else if(!this.db.prepare('UPDATE mac_management_articles SET revision=?,wrapped_key=?,nonce=?,tag=?,ciphertext=? WHERE account=? AND id=? AND kind=? AND revision=?')
      .run(row.revision,row.wrapped_key,row.nonce,row.tag,row.ciphertext,account,id,kind,revision).changes)throw failure('DOCUMENT_CONFLICT','文章资料已更新，请刷新');
    return {id,revision:row.revision,value};
  }
  transaction(work){this.db.exec('SAVEPOINT articles_write');try{const value=work();this.db.exec('RELEASE articles_write');return value;}catch(error){this.db.exec('ROLLBACK TO articles_write; RELEASE articles_write');throw error;}}
  page(account,kind,before=null){
    this.account(account);if(before!==null&&(!Number.isSafeInteger(before)||before<=0))throw failure('INVALID_ARGUMENT','分页位置无效');
    const rows=this.db.prepare('SELECT * FROM mac_management_articles WHERE account=? AND kind=? AND (? IS NULL OR position<?) ORDER BY position DESC LIMIT 21').all(account,kind,before,before);
    return [rows.slice(0,20).map(row=>({id:row.id,revision:row.revision,value:this.decode(row)})),rows.length>20?rows[19].position:null];
  }
  article(account,id){const doc=this.doc(account,id,'web_article');for(const v of [doc.value.record.saved,doc.value.record.pending])if(v&&!validArticle(v))throw failure('DOCUMENT_CORRUPTED','文章字段无效');return {id:doc.id,revision:doc.revision,record:doc.value.record};}
  editable(account,record){if(record.owner_run&&active(this.doc(account,record.owner_run,'article_run').value.state))throw failure('BUSY','请在文章任务中确认或放弃这批预览');}
  removeMirrors(account,items){for(const item of items||[]){try{const current=this.store.item(account,item.id,'article');if(current.header.revision===item.revision)this.store.remove({accountId:account,id:item.id,category:'article',revision:item.revision});}catch(error){if(error.code!=='NOT_FOUND')throw error;}}}
  mirror(account,article,old=[]){
    this.removeMirrors(account,old);const chunks=[];let current='',bytes=0;
    for(const c of article.text){const n=Buffer.byteLength(c);if(bytes+n>2*1024*1024){chunks.push(current);current='';bytes=0;}current+=c;bytes+=n;}chunks.push(current);
    let title='';for(const c of article.title){if(utf(title+c)>450)break;title+=c;}
    return chunks.map((text,i)=>{const row=this.store.save({accountId:account,category:'article',revision:0,entry:{title:title+(chunks.length>1?` (${i+1}/${chunks.length})`:''),text,tags:['公众号文章'],source:article.url}});return {id:row.header.id,revision:row.header.revision};});
  }
  async fetchArticle(account,url,requestId){
    this.account(account);const job=this.begin(requestId);
    try{const response=await fetchPublic(url,job.signal,this.request);let html;try{html=new TextDecoder('utf-8',{fatal:true}).decode(response.bytes);}catch{throw failure('ARTICLE_ENCODING_UNSUPPORTED','文章编码不是UTF-8');}
      const article=parseArticle(response.url,html,this.now()),id='article-'+hash(article.url);job.check();this.account(account);
      let old;try{old=this.doc(account,id,'web_article');}catch(error){if(error.code!=='NOT_FOUND')throw error;}
      const value=old?.value||{record:{saved:null,pending:null,owner_run:null},library:[]};this.editable(account,value.record);value.record.pending=article;
      this.write(account,id,'web_article',old?.revision||0,value);this.onChange();return this.article(account,id);
    }finally{job.end();}
  }
  confirm(account,{id,revision,save},forRun=false){
    if(typeof save!=='boolean')throw failure('INVALID_ARGUMENT','请明确保存或放弃预览');
    const doc=this.doc(account,id,'web_article');if(doc.revision!==revision)throw failure('DOCUMENT_CONFLICT','文章已更新，请刷新');
    if(!forRun)this.editable(account,doc.value.record);
    const article=doc.value.record.pending;if(!article)throw failure('INVALID_ARGUMENT','文章没有待确认内容');
    return this.transaction(()=>{if(save){doc.value.record.saved=article;doc.value.library=this.mirror(account,article,doc.value.library);}doc.value.record.pending=null;
      this.write(account,id,'web_article',revision,doc.value);return this.article(account,id);});
  }
  edit(account,{id,revision,article}){
    const doc=this.doc(account,id,'web_article');this.editable(account,doc.value.record);
    if(doc.revision!==revision)throw failure('DOCUMENT_CONFLICT','文章已更新，请刷新');
    if(!doc.value.record.saved||doc.value.record.pending)throw failure('ARTICLE_SAVE_REQUIRED','请先确认并保存文章');
    if(!article||Object.keys(article).some(k=>!['title','author','published','text'].includes(k)))throw failure('INVALID_ARGUMENT','可编辑标题、署名、日期和正文');
    const edited={...doc.value.record.saved,...article};if(!validArticle(edited))throw failure('ARTICLE_CONTENT_INVALID','文章字段无效');
    return this.transaction(()=>{doc.value.record.saved=edited;doc.value.library=this.mirror(account,edited,doc.value.library);this.write(account,id,'web_article',revision,doc.value);return this.article(account,id);});
  }
  saved(account,id){const a=this.article(account,id).record.saved;if(!a)throw failure('ARTICLE_SAVE_REQUIRED','请先保存文章');return a;}
  cached(account,url){try{return this.doc(account,'articleimage-'+hash(url),'article_image').value.metadata;}catch(error){if(error.code==='NOT_FOUND')return null;throw error;}}
  image(account,id){const {value}=this.doc(account,id,'article_image'),bytes=Buffer.from(value.data,'base64'),m=value.metadata;
    if(m.id!==id||bytes.length!==m.size||hash(bytes)!==m.sha256)throw failure('DOCUMENT_CORRUPTED','文章图片完整性校验失败');return {image:m,bytes};}
  async cacheImage(account,id,index,requestId){
    const article=this.saved(account,id);if(!Number.isSafeInteger(index)||index<0||index>=article.images.length)throw failure('NOT_FOUND','文章图片不存在');
    const url=article.images[index],known=this.cached(account,url);if(known)return known;
    const job=this.begin(requestId);
    try{const response=await fetchPublic(url,job.signal,this.request,true);let decoded;
      if(response.bytes.subarray(0,4).toString()==='RIFF')throw failure('ARTICLE_IMAGE_CODEC_UNAVAILABLE','此 Mac 图片组件尚未提供 WebP 完整帧验证');
      try{decoded=await this.decodeImage(response.bytes,response.bytes.subarray(0,4).toString()==='GIF8'?'emoticon':'image',job.signal);}
      catch(error){if(job.signal.aborted)throw failure('QUERY_CANCELED','图片保存已取消');throw failure('ARTICLE_IMAGE_CONTENT_INVALID','图片未通过真实解码校验；支持PNG/JPEG和不超过1MiB的GIF');}
      job.check();if(this.saved(account,id).images[index]!==url)throw failure('DOCUMENT_CONFLICT','文章图片来源已变化');
      const bytes=decoded.bytes,m={id:'articleimage-'+hash(url),url,blob_id:randomUUID(),chunks:Math.ceil(bytes.length/1048576),size:bytes.length,
        sha256:hash(bytes),mime:decoded.mime,extension:decoded.mime==='image/gif'?'gif':'png'};
      const old=this.cached(account,url);if(old)return old;
      this.write(account,m.id,'article_image',0,{metadata:m,data:bytes.toString('base64')});return m;
    }finally{job.end();}
  }
  render(account,ids,format,check){
    if(!formats.has(format)||!Array.isArray(ids)||ids.length<1||ids.length>500||new Set(ids).size!==ids.length)throw failure('INVALID_ARGUMENT','请选择1至500篇不同文章及有效格式');
    const rows=ids.map(id=>{check();return this.saved(account,id);});if(rows.reduce((n,a)=>n+utf(a.text),0)>64*1024*1024)throw failure('EXPORT_TOO_LARGE','请分批导出文章');
    let external_images=rows.reduce((n,a)=>n+a.images.length,0),bytes;
    if(format==='json')bytes=Buffer.from(JSON.stringify(rows,null,2));
    else if(format==='md')bytes=Buffer.from(rows.map(a=>articleMD(a)+a.images.map(u=>'图片链接：'+u+'\n').join('')).join('\n---\n\n'));
    else if(format==='html')bytes=Buffer.from(rows.map(a=>articleHTML(a)+'<details><summary>原文图片链接（未嵌入文件）</summary>'+a.images.map(u=>'<p>'+escaped(u)+'</p>').join('')+'</details>').join('\n'));
    else if(format==='xlsx')bytes=xlsx(rows);
    else{
      const files={},manifest=[];external_images=0;let total=0,index='<!doctype html><meta charset=utf-8><title>WeAL 文章目录</title><h1>文章目录</h1><ol>';
      rows.forEach((a,i)=>{const dir=`article-${String(i+1).padStart(4,'0')}`;let html=articleHTML(a),md=articleMD(a);
        a.images.forEach((url,j)=>{check();const cached=this.cached(account,url);
          if(cached){const {image,bytes}=this.image(account,cached.id);total+=bytes.length;if(total>256*1024*1024)throw failure('EXPORT_TOO_LARGE','离线图片超过256MiB，请分批导出');
            const relative=`images/${String(j+1).padStart(4,'0')}.${image.extension}`;files[dir+'/'+relative]=bytes;
            html+=`<figure><img src="${relative}" alt="图片 ${j+1}"></figure>`;md+=`\n![图片 ${j+1}](${relative})\n`;
            manifest.push({article:i+1,image:j+1,path:dir+'/'+relative,sha256:image.sha256,size:image.size});
          }else{external_images++;html+=`<p>图片 ${j+1} 未离线保存：${escaped(url)}</p>`;md+=`\n图片 ${j+1} 未离线保存：${url}\n`;manifest.push({article:i+1,image:j+1,missing:true,url});}
        });files[dir+'/article.html']=html;files[dir+'/article.md']=md;files[dir+'/article.json']=JSON.stringify(a,null,2);index+=`<li><a href="${dir}/article.html">${escaped(a.title)}</a></li>`;
      });files['index.html']=index+'</ol>';files['images.json']=JSON.stringify(manifest,null,2);bytes=zipEntries(files);
    }
    check();return {bytes,rows:rows.length,external_images};
  }
  async exportArticles({accountId,ids,format,path:requested,requestId},suppliedJob){
    this.account(accountId);const job=suppliedJob||this.begin(requestId);
    try{const revisions=ids.map(id=>this.article(accountId,id).revision),output=this.render(accountId,ids,format,job.check);
      const destination=await this.consumeSaveTarget?.({path:requested,format});
      if(typeof destination!=='string'||!path.isAbsolute(destination)||path.extname(destination)!=='.'+format)throw failure('SAVE_PATH_REQUIRED','请确认文章导出位置');
      const check=()=>{job.check();this.account(accountId);ids.forEach((id,i)=>{if(this.article(accountId,id).revision!==revisions[i])throw failure('DOCUMENT_CONFLICT','选择导出位置时文章已变化');});};
      check();await publish(destination,output.bytes,check);return {rows:output.rows,external_images:output.external_images,bytes:output.bytes.length,path:destination,sha256:hash(output.bytes)};
    }finally{if(!suppliedJob)job.end();}
  }
  async captureLinks(account,{capture_id,page}){
    if(!this.captures)throw failure('ARTICLE_CAPTURE_UNSUPPORTED','当前文章组件未提供归档来源');
    const result=await this.captures().call('capture_page',{accountId:account,id:capture_id,index:page});
    const urls=new Map();let without=0;
    for(const row of result.rows){
      const text=row.message?.text;let found=false;
      if(typeof text==='string')for(const match of text.matchAll(/https:\/\/mp\.weixin\.qq\.com\/s(?:\/[A-Za-z0-9_-]+|\?[A-Za-z0-9%_=&+./~:@;-]+)/g)){
        try{const url=canonicalURL(match[0].replaceAll('&amp;','&').replace(/[.;]+$/,''));urls.set(url,{url,title:''});found=true;}catch{/* A visible title alone does not supply an article URL. */}
      }
      if(!found)without++;
    }
    return {data:[...urls.values()].sort((a,b)=>a.url.localeCompare(b.url)),next_page:result.next_page,source:'selected_capture',
      complete_remote_history:false,visible_text_only:true,rows_without_public_url:without};
  }
  hasArtifact(file){return this.track(this.checkArtifact(file));}
  async checkArtifact(file){
    if(this.closed||typeof file!=='string'||!path.isAbsolute(file))return false;
    let handle;
    try{
      let match;
      for(const row of this.db.prepare("SELECT * FROM mac_management_articles WHERE kind='article_run'").iterate()){
        let run;try{this.account(row.account);run=this.decode(row);}catch{continue;}
        const artifact=run.artifacts.find(a=>a.published===true&&a.path===file&&formats.has(a.format)&&path.extname(file)==='.'+a.format&&
          Number.isSafeInteger(a.size)&&a.size>0&&typeof a.sha256==='string'&&/^[a-f0-9]{64}$/.test(a.sha256));
        if(artifact){match={account:row.account,id:row.id,artifact};break;}
      }
      if(!match)return false;
      handle=await fs.promises.open(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
      const info=await handle.stat();if(!info.isFile()||info.size!==match.artifact.size)return false;
      const digest=createHash('sha256');for await(const chunk of handle.createReadStream({autoClose:false}))digest.update(chunk);
      if(digest.digest('hex')!==match.artifact.sha256)return false;
      if(this.closed)return false;
      const current=this.run(match.account,match.id);
      return current.run.artifacts.some(a=>a.published===true&&a.path===file&&a.size===match.artifact.size&&a.sha256===match.artifact.sha256);
    }catch{return false;}finally{if(handle)await handle.close().catch(()=>{});}
  }
  planSpec(spec){
    if(!spec||typeof spec.title!=='string'||!spec.title.trim()||utf(spec.title)>256||!Array.isArray(spec.urls)||spec.urls.length<1||spec.urls.length>100||
      !Number.isSafeInteger(spec.interval_seconds)||spec.interval_seconds<3600||spec.interval_seconds>31536000||!Number.isSafeInteger(spec.next_run)||spec.next_run<0||
      typeof spec.enabled!=='boolean'||!Array.isArray(spec.formats)||!spec.formats.length||spec.formats.length>5||spec.formats.some(v=>!formats.has(v))||new Set(spec.formats).size!==spec.formats.length||
      typeof spec.directory!=='string'||!spec.directory||utf(spec.directory)>256||path.isAbsolute(spec.directory)||/[\x00-\x1f\x7f:<>"|?*\\]/.test(spec.directory)||spec.directory.split('/').some(v=>!v||v==='.'||v==='..'))
      throw failure('INVALID_ARGUMENT','请检查计划名称、文章链接、间隔、格式与相对目录');
    if(spec.publishers!=null&&(!Array.isArray(spec.publishers)||spec.publishers.length))throw failure('ARTICLE_HISTORY_UNSUPPORTED','当前 Mac 仅支持明确提供的公开文章链接，不自动读取公众号历史');
    if(spec.cache_images!=null&&typeof spec.cache_images!=='boolean')throw failure('INVALID_ARGUMENT','图片保存选项无效');
    const urls=spec.urls.map(canonicalURL);if(new Set(urls).size!==urls.length)throw failure('INVALID_ARGUMENT','计划含有重复文章链接');
    return {title:spec.title,urls,publishers:[],cache_images:spec.cache_images===true,interval_seconds:spec.interval_seconds,next_run:spec.next_run,enabled:spec.enabled,formats:[...spec.formats],directory:spec.directory};
  }
  plan(account,id){const doc=this.doc(account,id,'article_plan');return {id,revision:doc.revision,plan:doc.value};}
  run(account,id){const doc=this.doc(account,id,'article_run');return {id,revision:doc.revision,run:doc.value};}
  savePlan(account,{id=null,revision,spec}){
    spec=this.planSpec(spec);if(!Number.isSafeInteger(revision)||revision<0)throw failure('INVALID_ARGUMENT','计划版本无效');
    let value={spec,active_run:null,deleted:false,run_count:0};
    if(id!==null){const old=this.plan(account,id);if(old.revision!==revision)throw failure('DOCUMENT_CONFLICT','计划已变化');if(old.plan.deleted||old.plan.active_run)throw failure('BUSY','计划有未结束的采集');value={...old.plan,spec};}
    else if(revision!==0)throw failure('DOCUMENT_CONFLICT','新计划版本应为0');
    id??=randomUUID();this.write(account,id,'article_plan',revision,value);const result=this.plan(account,id);queueMicrotask(()=>this.tick());return result;
  }
  start(account,id,manual=true){
    const item=this.plan(account,id),p=item.plan;if(p.deleted)throw failure('NOT_FOUND','计划已删除');
    if(p.active_run)return this.run(account,p.active_run);
    if(!manual&&(!p.spec.enabled||p.spec.next_run>this.now()))throw failure('NOT_DUE','计划未到执行时间');
    const runId=randomUUID(),run={plan_id:id,spec:structuredClone(p.spec),state:'queued',results:[],discovered_publishers:0,discovery_errors:[],image_errors:[],started_at:this.now(),ended_at:null,archived:false,artifacts:[],error:null};
    p.active_run=runId;p.run_count++;p.spec.next_run=this.now()+p.spec.interval_seconds;
    this.transaction(()=>{this.write(account,runId,'article_run',0,run);this.write(account,id,'article_plan',item.revision,p);});
    this.kick(account,runId);return this.run(account,runId);
  }
  finish(account,id,state,error=null){
    const item=this.run(account,id);if(!active(item.run.state))return item;
    const plan=this.plan(account,item.run.plan_id);if(plan.plan.active_run!==id)throw failure('DOCUMENT_CONFLICT','计划运行归属变化');
    item.run.state=state;item.run.error=error;item.run.ended_at=this.now();plan.plan.active_run=null;
    this.transaction(()=>{this.write(account,id,'article_run',item.revision,item.run);this.write(account,plan.id,'article_plan',plan.revision,plan.plan);});
    this.onChange();return this.run(account,id);
  }
  async step(account,id){
    const item=this.run(account,id);if(!['queued','reading'].includes(item.run.state))return item;
    const index=item.run.results.length,url=item.run.spec.urls[index];if(!url)throw failure('DOCUMENT_CORRUPTED','采集来源缺失');
    const job=this.begin(id);let result,article;
    try{
      try{const response=await fetchPublic(url,job.signal,this.request);let html;try{html=new TextDecoder('utf-8',{fatal:true}).decode(response.bytes);}catch{throw failure('ARTICLE_ENCODING_UNSUPPORTED','文章编码不是UTF-8');}
        article=parseArticle(response.url,html,this.now());result={url,id:'article-'+hash(id+':'+index),revision:1,error:null};
      }catch(error){job.check();result={url,id:null,revision:null,error:{code:error.code||'ARTICLE_NETWORK',message:error.message}};}
      job.check();const latest=this.run(account,id);if(latest.revision!==item.revision||!['queued','reading'].includes(latest.run.state))throw failure('QUERY_CANCELED','采集任务已变化');
      item.run.results.push(result);item.run.state=item.run.results.length===item.run.spec.urls.length?'pending':'reading';
      this.transaction(()=>{if(article)this.write(account,result.id,'web_article',0,{record:{saved:null,pending:article,owner_run:id},library:[]});this.write(account,id,'article_run',item.revision,item.run);});
      this.onChange();return this.run(account,id);
    }finally{job.end();}
  }
  confirmRun(account,{id,revision,save}){
    const item=this.run(account,id);if(item.revision!==revision)throw failure('DOCUMENT_CONFLICT','任务已更新，请刷新');
    if(item.run.state!=='pending'||typeof save!=='boolean')throw failure('INVALID_ARGUMENT','采集尚未进入待确认状态');
    this.transaction(()=>{for(const result of item.run.results)if(result.id){const updated=this.confirm(account,{id:result.id,revision:result.revision,save},true);result.revision=updated.revision;}
      const success=item.run.results.some(v=>v.id);item.run.state=save&&success?'exporting':save?'failed':'discarded';
      if(item.run.state!=='exporting'){const plan=this.plan(account,item.run.plan_id);if(plan.plan.active_run!==id)throw failure('DOCUMENT_CONFLICT','计划已变化');plan.plan.active_run=null;item.run.ended_at=this.now();this.write(account,plan.id,'article_plan',plan.revision,plan.plan);}
      this.write(account,id,'article_run',item.revision,item.run);});
    if(item.run.state==='exporting')this.kick(account,id);this.onChange();return this.run(account,id);
  }
  async exportRun(account,id){
    let item=this.run(account,id);if(item.run.state!=='exporting')return;
    const ids=item.run.results.filter(v=>v.id).map(v=>v.id);
    if(item.run.spec.cache_images){
      for(const articleId of ids){const article=this.saved(account,articleId);for(let index=0;index<article.images.length;index++){
        if(this.run(account,id).run.state!=='exporting'||this.closed)throw failure('QUERY_CANCELED','文章任务已停止');
        let error=null;try{await this.cacheImage(account,articleId,index,id);}catch(e){if(e.code==='QUERY_CANCELED')throw e;error={code:e.code||'ARTICLE_IMAGE_NETWORK',message:e.message};}
        item=this.run(account,id);if(item.run.state!=='exporting')throw failure('QUERY_CANCELED','文章任务已停止');
        item.run.image_errors=item.run.image_errors.filter(v=>v.article_id!==articleId||v.index!==index);if(error)item.run.image_errors.push({article_id:articleId,index,error});
        this.write(account,id,'article_run',item.revision,item.run);
      }}
    }
    for(const format of item.run.spec.formats){
      item=this.run(account,id);if(item.run.state!=='exporting'||this.closed)throw failure('QUERY_CANCELED','文章任务已停止');
      if(item.run.artifacts.some(a=>a.format===format&&a.published))continue;
      for(const result of item.run.results)if(result.id){const article=this.article(account,result.id);if(article.revision!==result.revision||article.record.owner_run!==id)throw failure('ARTICLE_RUN_CONTENT_CHANGED','本轮文章已变化，请创建新任务');}
      const job=this.begin(id);
      try{const output=await this.exportArticles({accountId:account,ids,format,path:`${item.run.spec.directory.replaceAll('/','-')}-${id}.${format}`},job);
        job.check();item=this.run(account,id);if(item.run.state!=='exporting')throw failure('QUERY_CANCELED','文章任务已停止');
        item.run.artifacts=item.run.artifacts.filter(a=>a.format!==format);item.run.artifacts.push({format,path:output.path,sha256:output.sha256,size:output.bytes,rows:output.rows,published:true});
        this.write(account,id,'article_run',item.revision,item.run);
      }finally{job.end();}
    }
    item=this.run(account,id);this.finish(account,id,item.run.results.some(r=>r.error)||item.run.image_errors.length?'partial':'succeeded');
  }
  kick(account,id){
    if(this.closed||this.workers.has(id))return;
    const work=(async()=>{await new Promise(resolve=>setImmediate(resolve));
      try{for(;;){if(this.closed)throw failure('QUERY_CANCELED','文章任务已停止');const item=this.run(account,id);
        if(['queued','reading'].includes(item.run.state)){await this.step(account,id);continue;}
        if(item.run.state==='exporting')await this.exportRun(account,id);break;
      }}catch(error){try{
        const current=this.run(account,id);
        // An explicitly enabled plan may resume the same saved URLs after an
        // application restart. Manual runs require another Resume action.
        if(!(this.closed&&current.run.spec.enabled&&['queued','reading'].includes(current.run.state)))
          this.finish(account,id,error.code==='QUERY_CANCELED'?'canceled':'failed',{code:error.code||'ARTICLE_FAILED',message:error.message});
      }catch{/* The owning account may have been removed by the local user. */}}
      finally{this.workers.delete(id);}
    })();this.workers.set(id,work);this.track(work);
  }
  tick(){
    if(this.closed)return;
    for(const row of this.db.prepare("SELECT * FROM mac_management_articles WHERE kind='article_plan'").all()){
      try{this.account(row.account);const plan=this.decode(row);if(plan.deleted||!plan.spec.enabled)continue;
        if(plan.active_run){const run=this.run(row.account,plan.active_run);if(['queued','reading'].includes(run.run.state))this.kick(row.account,run.id);}
        else if(plan.spec.next_run<=this.now())this.start(row.account,row.id,false);
      }catch{/* A broken or removed account cannot authorize a new request. */}
    }
  }
  resume(account,id){
    const item=this.run(account,id),plan=this.plan(account,item.run.plan_id);
    if(active(item.run.state)){this.kick(account,id);return item;}
    if(plan.plan.deleted||plan.plan.active_run||!['failed','canceled'].includes(item.run.state))throw failure('BUSY','此任务不能继续');
    const articles=item.run.results.filter(r=>r.id).map(r=>{const a=this.article(account,r.id);if(a.revision!==r.revision||a.record.owner_run!==id)throw failure('ARTICLE_RUN_CONTENT_CHANGED','本轮文章已修改，请新建任务');return a;});
    item.run.state=articles.length&&articles.every(a=>a.record.saved&&!a.record.pending)?'exporting':item.run.results.length===item.run.spec.urls.length?'pending':'queued';
    item.run.error=null;item.run.ended_at=null;item.run.archived=false;plan.plan.active_run=id;
    this.transaction(()=>{this.write(account,id,'article_run',item.revision,item.run);this.write(account,plan.id,'article_plan',plan.revision,plan.plan);});
    this.kick(account,id);return this.run(account,id);
  }
  async jobsAction(account,operation){
    const {action,id}=operation;
    switch(action){
      case 'plans':{const [items,next]=this.page(account,'article_plan',operation.before??null);return [items.map(v=>({id:v.id,revision:v.revision,plan:v.value})),next];}
      case 'runs':{const [items,next]=this.page(account,'article_run',operation.before??null);return [items.map(v=>({id:v.id,revision:v.revision,run:v.value})),next];}
      case 'get_run':return this.run(account,id);
      case 'save':return this.savePlan(account,operation);
      case 'start':return this.start(account,id);
      case 'step':if(this.workers.has(id))return this.run(account,id);return this.step(account,id);
      case 'cancel':this.run(account,id);this.cancel(id);return this.finish(account,id,'canceled');
      case 'confirm':return this.confirmRun(account,operation);
      case 'resume':return this.resume(account,id);
      case 'delete':{const item=this.plan(account,id);if(item.revision!==operation.revision)throw failure('DOCUMENT_CONFLICT','计划已变化');if(item.plan.active_run)throw failure('BUSY','请先结束当前采集');item.plan.deleted=true;item.plan.spec.enabled=false;this.write(account,id,'article_plan',item.revision,item.plan);return {deleted:true};}
      case 'archive':{const item=this.run(account,id);if(item.revision!==operation.revision)throw failure('DOCUMENT_CONFLICT','任务已变化');if(active(item.run.state))throw failure('BUSY','当前任务尚未结束');item.run.archived=true;this.write(account,id,'article_run',item.revision,item.run);return this.run(account,id);}
      default:throw failure('INVALID_ARGUMENT','文章任务操作无效');
    }
  }
  call(command,args={}){return this.track(this.dispatch(command,args));}
  async dispatch(command,args){
    if(this.closed)throw failure('UNAVAILABLE','文章组件已关闭');this.account(args.accountId);
    if(command==='article_export')return this.exportArticles(args);
    const op=args.operation;if(!op||typeof op.action!=='string')throw failure('INVALID_ARGUMENT','文章操作无效');
    if(command==='article_job_action')return this.jobsAction(args.accountId,op);
    if(command!=='article_action')throw failure('UNSUPPORTED_PLATFORM','文章命令未实现');
    const account=args.accountId;
    switch(op.action){
      case 'list':{const [items,next]=this.page(account,'web_article',op.before??null);return {data:items.map(v=>this.article(account,v.id)),next_cursor:next};}
      case 'get':return this.article(account,op.id);
      case 'fetch':return this.fetchArticle(account,op.url,args.requestId);
      case 'confirm':return this.confirm(account,op);
      case 'edit':return this.edit(account,op);
      case 'delete':{const doc=this.doc(account,op.id,'web_article');this.editable(account,doc.value.record);if(doc.revision!==op.revision)throw failure('DOCUMENT_CONFLICT','文章已更新，请刷新');
        this.transaction(()=>{this.removeMirrors(account,doc.value.library);this.db.prepare('DELETE FROM mac_management_articles WHERE account=? AND id=?').run(account,op.id);});return {deleted:true};}
      case 'images':return this.saved(account,op.id).images.map(url=>this.cached(account,url));
      case 'cache_image':return this.cacheImage(account,op.id,op.index,args.requestId);
      case 'image':{const value=this.image(account,op.id);return {image:value.image,hex:value.bytes.toString('hex')};}
      case 'history':throw failure('ARTICLE_HISTORY_UNSUPPORTED','当前 Mac 不读取公众号历史，请提供公开文章链接');
      case 'capture_links':return this.captureLinks(account,op);
      default:throw failure('INVALID_ARGUMENT','文章操作无效');
    }
  }
  async dispose(){this.closed=true;clearInterval(this.timer);for(const controller of this.jobs.values())controller.abort();await Promise.allSettled([...this.pending,...this.workers.values()]);}
}
module.exports={MacManagementArticles,commands,canonicalURL,imageURL,parseArticle,fetchPublic};

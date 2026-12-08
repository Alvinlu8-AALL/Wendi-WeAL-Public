'use strict';
const sax=require('./vendor/sax-1.6.1/lib/sax.js');
const plain=(s,max)=>typeof s==='string'&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(s)?s.trim().slice(0,max):'';
// Decode only visible app-card text from the authenticated receive envelope.
// No URL loading, attachment credentials, XML entities, or sender authority.
function fields(raw){
 if(typeof raw!=='string'||raw.length>65536||/<!\s*(?:DOCTYPE|ENTITY)/iu.test(raw))return null;
 const p=sax.parser(true,{strictEntities:true}),stack=[],out={};let roots=0,apps=0,refs=0;
 const wanted=new Set(['title','des','type','refermsg/type','refermsg/content','refermsg/displayname','refermsg/chatusr','refermsg/fromusr','refermsg/svrid']);
 p.onopentag=t=>{stack.push(t.name);if(stack.length>24||stack.length===1&&++roots>1)throw Error();
  const s=stack.join('/').replace(/^msg\//,'');
  if(s==='appmsg'&&++apps>1||s==='appmsg/refermsg'&&++refs>1)throw Error();
  const k=s.replace(/^appmsg\//,'');
  if(s.startsWith('appmsg/')&&wanted.has(k)){if(Object.hasOwn(out,k))throw Error();out[k]='';}
  else if([...wanted].some(k=>s.startsWith('appmsg/'+k+'/')))throw Error();
 };
 p.ontext=p.oncdata=t=>{const s=stack.join('/').replace(/^msg\//,'');const k=s.replace(/^appmsg\//,'');if(s.startsWith('appmsg/')&&wanted.has(k))out[k]+=t;};
 p.onclosetag=()=>stack.pop();p.onerror=e=>{throw e;};
 try{p.write(raw.trim()).close();}catch{return null;}
 return apps===1?{...out,refs}:null;
}
function decodeAppCard(raw,depth=0){
 const f=fields(raw);if(!f)return null;
 const text=plain(f.title,2000),type=f.type?.trim();if(!text||f.title.trim().length>2000)return null;
 if(type==='5')return {kind:'link',text,description:plain(f.des,600)};
 if(type==='6')return {kind:'file',text};
 if(type!=='57'||f.refs!==1)return null;
 const quotedType=f['refermsg/type']?.trim()||'';
 const nested=quotedType==='49'&&depth<2?decodeAppCard(f['refermsg/content'],depth+1):null;
 // WeChat often embeds only a card title/type, without the original refermsg.
 // That still supplies a visible title, but never a complete nested quotation.
 const nestedFields=quotedType==='49'?fields(f['refermsg/content']):null;
 const nestedTitle=nestedFields&&['5','6','57'].includes(nestedFields.type?.trim())?plain(nestedFields.title,1600):'';
 const quoted=quotedType==='1'?plain(f['refermsg/content'],1600):nested?.text||nestedTitle;
 const authorId=f['refermsg/chatusr']||f['refermsg/fromusr']||'';
 return {kind:'quote',text,quoted_text:quoted,quoted_type:quotedType,
  author:plain(f['refermsg/displayname'],80),
  authorId:/^[A-Za-z0-9_.-]{1,127}$/.test(authorId)?authorId:'',
  ...(nested?.kind==='quote'&&nested.quoted_text?{nested_quote:{text:nested.quoted_text,name:nested.author,kind:nested.quoted_type}}:{})};
}
// Only describes the reference embedded in this received card. It grants no
// access to history and must never be used as a send locator or routing target.
function quoteIdentity(raw){
 const f=fields(raw);if(!f||f.type?.trim()!=='57'||f.refs!==1)return null;
 return {from:f['refermsg/fromusr']||'',chat:f['refermsg/chatusr']||'',serverId:f['refermsg/svrid']||''};
}
module.exports={decodeAppCard,quoteIdentity};

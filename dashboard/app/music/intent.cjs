'use strict';

const {requestedMusic} = require('./request.cjs');
const MUSIC_LABELS=/西班牙语|纯音乐|轻音乐|英语|英文|日语|日文|韩语|韩文|粤语|国语|中文|华语|法语|德语|俄语|民谣|爵士|摇滚|电子|古典|嘻哈|流行|朋克|蓝调|乡村|金属|雷鬼|欢快|轻快|舒缓|安静/gu;

const MUSIC_TOOL = {type:'function',function:{
 name:'find_qq_music',
 description:'当用户现在要听歌、点歌、找歌曲链接、要推荐或承接上次推荐说换一首时调用。不要凭印象报歌名。只谈音乐、引用、否定、写歌、翻译歌名时不调用。根据本次原话提取歌手、歌名、语种、风格、用途等限制；没指定就留空，由插件随机选曲风，不自行加偏好。只转交当前用户说出的公开音乐关键词。找特定歌曲用 search，逐字填写 targetTitle 和明确指定的 targetArtist。只限具体版本时填写 edition；对方明确想比较多个版本时填 severalVersions 为 true；随意浏览歌手作品或风格时不要填歌名。指向上首的曲风不属于搜索词。',
 parameters:{type:'object',properties:{count:{type:'integer',minimum:1,maximum:3,description:'本轮实际要发几首，与search/recommend分类无关。只挑最合适的一首、只要一个等也应解析；未指定可省略。'},countQuote:{type:'string',maxLength:160,description:'支持数量的当前用户连续原话。不能用历史数量、歌名里的数字或自己编的理由。'},severalVersions:{type:'boolean'},targetTitle:{type:'string',maxLength:80},targetArtist:{type:'string',maxLength:80},edition:{type:'string',enum:['live','studio','instrumental']},kind:{type:'string',enum:['search','recommend']},requestQuote:{type:'string',maxLength:160},reuseConstraints:{type:'boolean',description:'用户指向之前推荐且明确要相同条件时为true；当前已给新要求或想换风格时为false。terms只从本轮摘录，不复制历史。'},terms:{type:'array',maxItems:8,items:{type:'string',maxLength:60}}},required:['kind','requestQuote','terms'],additionalProperties:false}
}};

// Match harmless typography changes while returning only text that the user actually supplied.
function sourceSpan(input,term){
 if(typeof term!=='string'||!term.trim())return null;
 if(input.includes(term))return term;
 const fold=c=>c.normalize('NFKC').toLowerCase().replace(/[’‘]/gu,"'").replace(/[“”]/gu,'"');
 let canonical='',ends=[],starts=[],offset=0;
 for(const char of input){
  const next=offset+char.length;
  const part=fold(char);
  if(/^\s+$/u.test(part)&&canonical.endsWith(' ')){ends[ends.length-1]=next;offset=next;continue;}
  const unit=/^\s+$/u.test(part)?' ':part;
  canonical+=unit;for(let i=0;i<unit.length;i++){starts.push(offset);ends.push(next);}
  offset=next;
 }
 const wanted=Array.from(term,fold).join('').replace(/\s+/gu,' ').trim();
 const index=wanted?canonical.indexOf(wanted):-1;
 if(index<0)return null;
 return input.slice(starts[index],ends[index+wanted.length-1]);
}

function planFromCall(args,text,contextText='') {
 const keywordSource=text+(contextText?'\n'+contextText:'');
 if (!args || !['search','recommend'].includes(args.kind) || typeof args.requestQuote!=='string' ||
     !args.requestQuote.trim() || args.requestQuote.length>160 || !sourceSpan(text,args.requestQuote) ||
     !Array.isArray(args.terms) || args.terms.length>8 ||
     Object.keys(args).some(k=>!['kind','requestQuote','terms','reuseConstraints','targetTitle','targetArtist','edition','severalVersions','count','countQuote'].includes(k))) return null;
 if(args.reuseConstraints!==undefined&&typeof args.reuseConstraints!=='boolean')return null;
 if(args.severalVersions!==undefined&&typeof args.severalVersions!=='boolean')return null;
 if(args.edition!==undefined&&!['live','studio','instrumental'].includes(args.edition))return null;
 const targets={};
 for(const field of ['targetTitle','targetArtist']){
  if(!args[field])continue;
  const value=sourceSpan(keywordSource,args[field]);
  if(!value||value.length>80||requestedMusic('搜歌：'+value)?.kind!=='search')return null;
  targets[field]=value;
 }
 const quantity={};
 if(args.count!==undefined&&args.countQuote===undefined)args={...args,countQuote:args.requestQuote};
 if(args.count!==undefined){if(!Number.isInteger(args.count)||args.count<1||args.count>3||typeof args.countQuote!=='string'||!args.countQuote.trim()||args.countQuote.length>160||!sourceSpan(text,args.countQuote))return null;quantity.count=args.count;quantity.countQuote=sourceSpan(text,args.countQuote);}
 const explicit=recommendationPlan(text);
 if(explicit)return {...explicit,...quantity};
 const terms=args.terms.map(t=>typeof t==='string'&&t.length<=60?sourceSpan(keywordSource,t):null);
 if (terms.some(t=>typeof t!=='string'||!t.trim()||t.length>60||!keywordSource.includes(t))) return null;
 const queryParts=terms.map(t=>t.trim());
 // Recover explicit positive language/genre labels if the model omitted one.
 // With a negated or mixed request, keep the model's selected positive terms.
 if(args.kind==='recommend'&&!/不|别|除了|除外|不要|排除|except|without/iu.test(keywordSource)){
  const labels=keywordSource.match(MUSIC_LABELS)||[];
  for(const label of labels)if(!queryParts.some(t=>t.includes(label)))queryParts.push(label);
 }
 if(args.kind==='search')for(const value of Object.values(targets))if(!queryParts.some(part=>part.includes(value)))queryParts.push(value);
 const query=[...new Set(queryParts)].join(' ');
 if (query && requestedMusic('搜歌：'+query)?.kind!=='search') return null;
 if (!query && (args.kind==='search'||/(?:只要|限定|不要|不想听|除了|排除)/u.test(text))) return null;
 return {kind:args.kind,query,random:!query,...quantity,...args.kind==='search'?targets:{},...args.kind==='search'&&args.severalVersions?{severalVersions:true}:{},...args.kind==='search'&&args.edition?{edition:args.edition}:{},...args.kind==='recommend'&&!query&&args.reuseConstraints?{reuseConstraints:true}:{}};
}

// Parse standalone requests in either word order. The model still handles open-ended
// dialogue; a clear request always has a local catalog plan if it answers in prose.
function recommendationPlan(text) {
 if (typeof text !== 'string' || text.length > 180) return null;
 const input=text.normalize('NFKC').trim()
  .replace(/^(?:太好了|好呀|好啊)[，,！!。]\s*/u,'')
  .replace(/^(?:(?:hi|hey|hello|哈喽|哈啰|嗨|嘿|你好|温迪)[啊呀哇吖喵]*[\s，,！!。]*)+/iu,'')
  .replace(/[吗嘛么吧呀啊呗呢哇喵吖？?！!。~～\s]+$/u,'').trim();
 const start=/^(?:(?:能不能|可不可以|可以|能|请|麻烦|帮我|给我|随机|随便)\s*)*(?:推荐|来|推)(?:一下|给我)?(?:一首|一个|几首|两首|三首|一些|个|首|点)?(.*?)(?:歌曲|歌|音乐)(?:听听|听一下)?$/u;
 const question=/^(?:你(?:这儿|这里|最近)?|最近)?(?:有没有|有啥|有什么|有啥子|有没有啥|有没有什么|哪些|有什么样的)(.*?)(?:歌曲|歌|音乐)(?:可以|能|值得|想)?(?:给我|向我)?(?:推荐|安利)?(?:给我|一下|听听)?$/u;
 const match=input.match(start)||input.match(question);
 if(!match)return null;
 const descriptor=match[1].replace(/(?:好听|好歌|适合听|可以听|不错|值得听|推荐|什么|啥|比较|一点|的|些|\s)+/gu,'');
 if(!descriptor||descriptor==='好')return {kind:'recommend',query:'',random:true};
 // Only promote recognized, explicitly supplied genre/language constraints to a
 // forced plan. Other modifiers remain available to the model in the original text.
 const genre=/[轻纯]$/u.test(descriptor)&&input.includes(descriptor.slice(-1)+'音乐')?descriptor+'音乐':descriptor;
 const labels=genre.match(MUSIC_LABELS)||[];
 if(!labels.length||labels.join('')!==genre)return null;
 return {kind:'recommend',query:[...new Set(labels)].join(' '),random:false};
}
// A confirmed request with one explicit title can survive a malformed tool response.
function exactTitlePlan(text){
 if(typeof text!=='string'||text.length>180)return null;
 const quoted=[...text.matchAll(/《([^《》\r\n]{1,60})》/gu)];
 if(quoted.length!==1)return null;
 const title=quoted[0][1].trim(),rest=text.replace(quoted[0][0],'');
 const filler=/^(?:麻烦|可以|能不能|可不可以|能|请|温迪|给我|帮我|把|找|搜|听|发|来|分享|这首|那首|这个|一首|一下|个|歌名|歌曲|歌|链接|音乐|QQ|的|过来|给|我|吧|吗|嘛|呢|想|要|只|听听|[，。？！,.!?\s])+$/iu;
 if(!filler.test(rest)||!title||requestedMusic('搜歌：'+title)?.kind!=='search')return null;
 return {kind:'search',query:title,random:false};
}
function directMusicCommand(text) {
 return /^(?:温迪[，,\s]*)?(?:QQ音乐)?(?:搜歌|找歌|推荐歌曲|搜索歌曲|推荐音乐)[：:]/u.test(text.trim());
}
module.exports={MUSIC_TOOL,planFromCall,recommendationPlan,directMusicCommand,exactTitlePlan};

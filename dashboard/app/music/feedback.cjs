'use strict';

// Recognize only a previously delivered three-line QQ Music reply. A model
// mentioning an artist in ordinary chat never supplies taste evidence.
const {requestedMusic}=require('./request.cjs');
function offeredSongs(reply) {
 if (typeof reply !== 'string') return [];
 const rows=reply.split(/\n+/);
 const songs=[];
 for(let n=0;n+2<rows.length;n++){
  const title=/^《(.{1,100})》$/u.exec(rows[n]);
  if(!title||!/^https:\/\/i2\.y\.qq\.com\/a\/song\/[A-Za-z0-9]{10,32}$/u.test(rows[n+2]))continue;
  const artist=/^这是(.+)演唱的版本$/u.exec(rows[n+1])||/^(.+)演唱(?:，收录于《.*》)?$/u.exec(rows[n+1]);
  if(artist)songs.push({title:title[1],artist:artist[1]});
 }
 return songs;
}

function selectedByUser(text,recent,now=Date.now(),quote){
 if(quote){
  if(quote.own!==true||quote.kind!=='1'||typeof quote.text!=='string'||offeredSongs(quote.text).length!==1)return null;
  const match=(recent||[]).some(row=>row.role==='assistant'&&row.status==='sent'&&typeof row.content==='string'&&row.content.split(/\n\s*\n/).some(part=>part.trim()===quote.text.trim()));
  if(!match)return null;
  recent=[{role:'assistant',status:'sent',content:quote.text}];
 }
 if(typeof text!=='string'||text.length>160||/[?？]|不喜欢|不想|不爱|难听|一般般|封面|歌名好听|不选|不好听|不太|别记|不要|但是|其实不|别人|朋友说|他说|她说|如果|假如|比如|例如|[“”「」]/u.test(text))return null;
 const liked=/^(?:温迪[，,\s]*)?(?:(?:我(?:真的很|真的|很|好|超|挺|特别|最)?|真的|很|好|超|挺|特别)?(?:喜欢|爱听|想听|选)|(?:那就|就选)|(?:第[一二三123]首|这首(?:歌)?|《[^》]+》).{0,12}(?:好听|喜欢|对我胃口)|(?:太|真|好|超)(?:好听|对我胃口))/u.test(text.trim());
 const last=[...(recent||[])].reverse().find(r=>r.role==='assistant'&&(!r.status||r.status==='sent'));
 const offered=last&&(!last.at||now-last.at<20*60000)?offeredSongs(last.content):[];
 // Resolve praise against a delivered track before treating it as a choice.
 const praise=text.trim().replace(/^(?:(?:哇塞|哇|哦|嗯|诶|欸)[，,\s]*)+/u,'')
   .match(/^(.+?)(?:真的|真|挺|蛮|很好|很|太|超)?好听[的了呀啊哦啦诶！!。\s]*$/u);
 if(praise){
  const subject=praise[1].trim();
  const matches=offered.filter(s=>subject===s.title||subject==='《'+s.title+'》');
  if(matches.length===1)return matches[0];
  if(offered.length===1&&['这个','这首','这首歌','这歌','这支曲子'].includes(subject))return offered[0];
 }
 if(!liked)return null;
 const named=text.match(/《([^《》\n]{1,100})》/gu)||[];
 if(named.length>1)return null;
 if(named.length===1){
  const title=named[0].slice(1,-1);
  if(!/^(?:我(?:真的|很|好|超|挺|特别|最)?(?:喜欢|爱听|想听|选)|喜欢|想听|就选|那就)\s*《[^》]+》(?:[呀吖啊哦啦呢了！!。\s]*)$|^《[^》]+》(?:这首(?:歌)?)?(?:真|太|很|超)?好听[呀啊哦啦呢了！!。\s]*$/u.test(text.trim()))return null;
  const exact=offered.filter(s=>s.title===title);
  if(exact.length===1)return exact[0];
  // A book or film in title brackets is not, by itself, a music preference.
  if(!/(?:想听|爱听|这首歌|好听)/u.test(text)||requestedMusic('搜歌：'+title)?.kind!=='search')return null;
  return {title,artist:''};
 }
 const names=offered.filter(s=>text.includes(s.title));
 if(names.length===1)return names[0];
 const indexes=[...text.matchAll(/第([一二三123])首/gu)];
 if(indexes.length===1)return offered['一二三'.includes(indexes[0][1])?'一二三'.indexOf(indexes[0][1]):Number(indexes[0][1])-1]||null;
 if(offered.length===1&&/这首|这歌|太好听了|真好听|好喜欢这首/u.test(text))return offered[0];
 return null;
}
module.exports={selectedByUser,offeredSongs};

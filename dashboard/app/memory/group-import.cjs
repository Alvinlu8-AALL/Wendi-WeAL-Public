'use strict';
const bad=()=>Object.assign(Error('group_import_mapping'),{code:'group_import_mapping'});
function groupMapping(rows,known,botName){
 if(!Array.isArray(rows)||!rows.length||rows.length>40||typeof botName!=='string'||!botName.trim()||botName.length>100)throw bad();
 const aliases=Object.create(null),roles=Object.create(null),people=new Map(known.map(s=>[s.sender,s.name||'已有群成员']));
 roles[botName]='assistant';
 for(const row of rows){
  if(!row||Object.keys(row).some(k=>!['name','sender'].includes(k))||typeof row.name!=='string'||!row.name.trim()||row.name.length>100||row.name===botName||Object.hasOwn(roles,row.name)||!people.has(row.sender))throw bad();
  aliases[row.name]=row.sender;roles[row.name]='user';
 }
 return {roles,aliases,people:[...new Set(Object.values(aliases))].map(sender=>({sender,name:people.get(sender)}))};
}
function assignGroupRecords(records,mapping,owners,known){
 if(!Array.isArray(owners)||owners.length>200)throw bad();
 const valid=new Set(known.map(s=>s.sender));
 if(Object.values(mapping.aliases).some(s=>!valid.has(s)))throw bad();
 const selected=new Set(mapping.people.map(s=>s.sender)),assigned=new Map();
 for(const row of owners){
  if(!row||Object.keys(row).some(k=>!['index','sender'].includes(k))||!Number.isInteger(row.index)||assigned.has(row.index)||records[row.index]?.role!=='assistant'||!selected.has(row.sender))throw bad();
  assigned.set(row.index,row.sender);
 }
 return records.map((r,index)=>{
  const sender=r.role==='user'?mapping.aliases[r.original_sender]:assigned.get(index);
  if(!sender||!valid.has(sender)||!selected.has(sender))throw bad();
  return {role:r.role,content:r.content,at:r.at,sender};
 });
}
module.exports={groupMapping,assignGroupRecords};

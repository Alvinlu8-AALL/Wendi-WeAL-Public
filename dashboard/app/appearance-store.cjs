'use strict';
const fs=require('node:fs'),path=require('node:path');
const defaults=Object.freeze({version:1,theme:'light',locale:'zh-CN',scenery:'wind',decoration:true,detailMode:'professional'});
const locales=['zh-CN','zh-TW','en-US','en-GB','ja-JP','ko-KR'];
function validate(value){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid appearance settings');
 if(!['light','dark'].includes(value.theme)||!locales.includes(value.locale)||!['wind','city','plain'].includes(value.scenery)||typeof value.decoration!=='boolean')throw Error('Invalid appearance settings');
 const detailMode=value.detailMode===undefined?'professional':value.detailMode;
 if(!['simple','professional'].includes(detailMode))throw Error('Invalid appearance settings');
 return {detailMode,version:1,theme:value.theme,locale:value.locale,scenery:value.scenery,decoration:value.decoration};
}
function createAppearanceStore(dataDir){
 const file=path.join(dataDir,'appearance.json');
 return {load(){try{return validate(JSON.parse(fs.readFileSync(file,'utf8')));}catch(error){if(error.code==='ENOENT')return {...defaults};return {...defaults,readError:true};}},save(value){
  const clean=validate(value);fs.mkdirSync(dataDir,{recursive:true});
  const temp=file+'.tmp';fs.writeFileSync(temp,JSON.stringify(clean,null,2),'utf8');fs.renameSync(temp,file);return clean;
 }};
}
module.exports={createAppearanceStore,validate,defaults,locales};

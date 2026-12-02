'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
// Local selection is bound to the encrypted connection file and its loopback origin.
// Importing different credentials cannot silently keep an old provider label.
function backendProvider(file,config){
 try{
  if(path.basename(path.dirname(file))==='WeAL 本机连接'){
   const origin=new URL(config.origin);return origin.protocol==='http:'&&origin.hostname==='127.0.0.1'&&!origin.username&&!origin.password&&origin.pathname==='/'&&!origin.search&&!origin.hash?'WeAL':'WeRC';
  }
  const marker=JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(file)),'微信原生连接','backend-provider.json'),'utf8'));
  if(marker.version!==1||marker.provider!=='WeAL'||marker.origin!==(config.origin||'http://127.0.0.1:5031'))return 'WeRC';
  const origin=new URL(marker.origin);if(origin.protocol!=='http:'||origin.hostname!=='127.0.0.1'||origin.pathname!=='/'||origin.username||origin.password||origin.search||origin.hash)return 'WeRC';
  return marker.configDigest===createHash('sha256').update(fs.readFileSync(file)).digest('hex')?'WeAL':'WeRC';
 }catch{return 'WeRC';}
}
function selectedBackend(dir){try{const v=JSON.parse(fs.readFileSync(path.join(dir,'微信原生连接','backend-selection.json'),'utf8'));return v.version===1&&v.provider==='weal'?'weal':'werc';}catch{return 'werc';}}
function connectionFile(dir,provider=selectedBackend(dir)){if(!['weal','werc'].includes(provider))throw Error('invalid_backend');return path.join(dir,provider==='weal'?'WeAL 本机连接':'WeRC 本机连接','bot-config.dpapi');}
function saveSelection(dir,provider){connectionFile(dir,provider);const file=path.join(dir,'微信原生连接','backend-selection.json');fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file+'.writing',JSON.stringify({version:1,provider}));fs.renameSync(file+'.writing',file);}
function backendChoices(dir){return ['weal','werc'].map(id=>({id,name:id==='weal'?'WeAL':'WeRC',configured:fs.existsSync(connectionFile(dir,id))}));}
module.exports={backendProvider,selectedBackend,connectionFile,saveSelection,backendChoices};

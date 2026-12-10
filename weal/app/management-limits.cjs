'use strict';
// JSON byte arrays can use four wire bytes per payload byte. Keep upstream file
// limits, with a separate small limit for ordinary administration commands.
const uploads=new Map([['upload_audio',8],['upload_image',8],['upload_file',8],['upload_video',16],['upload_emoticon',1]]);
const MiB=1024*1024;
function requestLimit(command,args){
 if(command==='article_action'&&args?.operation?.action==='edit')return 8*MiB;
 const mib=uploads.get(command);
 if(!mib)return MiB;
 if(!Array.isArray(args?.bytes)||args.bytes.length>mib*MiB||args.bytes.some(v=>!Number.isInteger(v)||v<0||v>255))throw Object.assign(Error('Invalid media payload'),{code:'INVALID_ARGUMENT'});
 return mib*MiB*4+MiB;
}
function decodeReply(value){
 if(!value||typeof value!=='object'||value.__wealBinary!=='base64')return value;
 if(typeof value.data!=='string'||value.data.length>48*MiB||value.data.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(value.data))throw Object.assign(Error('Invalid binary response'),{code:'CORE_PROTOCOL'});
 const bytes=Buffer.from(value.data,'base64');return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
}
module.exports={requestLimit,decodeReply};

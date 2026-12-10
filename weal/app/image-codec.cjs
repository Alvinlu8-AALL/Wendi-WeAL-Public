'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {crc32,deflate}=require('node:zlib');
const compress=require('node:util').promisify(deflate);
const executable=path.resolve(__dirname,'../bin/weal-image-codec'),magic=0x43494c57;
const invalid=()=>Object.assign(Error('unsupported_image'),{status:415});
function decode(bytes,operation,signal,helper){
 const header=Buffer.alloc(16);[magic,1,operation,bytes.length].forEach((n,i)=>header.writeUInt32LE(n,i*4));
 return new Promise((resolve,reject)=>{
  const child=spawn(helper,[],{stdio:['pipe','pipe','ignore'],signal}),chunks=[];let size=0;
  child.once('error',reject);child.stdin.on('error',()=>{});
  child.stdout.on('data',part=>{size+=part.length;if(size>32+4194304*4)child.kill();else chunks.push(part);});
  child.once('close',code=>{
   const output=Buffer.concat(chunks);
   if(code!==0||size!==output.length||output.length<32||output.readUInt32LE(0)!==magic||output.readUInt32LE(4)!==1||
      output.readUInt32LE(8)!==operation||output.readUInt32LE(28)!==output.length-32)return reject(invalid());
   resolve(output);
  });
  child.stdin.end(Buffer.concat([header,bytes]));
 });
}
async function decodeImageUpload(bytes,kind,signal,helper=executable){
 const operation=kind==='emoticon'?2:1;
 if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>(operation===2?1048576:8*1024*1024))throw invalid();
 const bounded=AbortSignal.any([signal,AbortSignal.timeout(10000)]);
 bounded.throwIfAborted();
 const output=await decode(bytes,operation,bounded,helper),width=output.readUInt32LE(12),height=output.readUInt32LE(16);
 if(operation===2)return {bytes,mime:'image/gif',emoticon:{width,height,frames:output.readUInt32LE(20),duration_ms:output.readUInt32LE(24)}};
 if(!width||!height||width>4096||height>4096||width*height>4194304||output.length-32!==width*height*4)throw invalid();
 const stride=width*4,scanlines=Buffer.alloc((stride+1)*height);
 for(let y=0;y<height;y++)output.copy(scanlines,y*(stride+1)+1,32+y*stride,32+(y+1)*stride);
 const pieces=[Buffer.from('89504e470d0a1a0a','hex')];
 const chunk=(type,data)=>{
  const encoded=Buffer.alloc(data.length+12);encoded.writeUInt32BE(data.length);encoded.write(type,4,'ascii');data.copy(encoded,8);
  encoded.writeUInt32BE(crc32(encoded.subarray(4,-4)),encoded.length-4);pieces.push(encoded);
 };
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=6;
 chunk('IHDR',ihdr);chunk('IDAT',await compress(scanlines));chunk('IEND',Buffer.alloc(0));bounded.throwIfAborted();
 const png=Buffer.concat(pieces);if(png.length>8*1024*1024)throw invalid();
 return {bytes:png,mime:'image/png',image:{width,height},source_sha256:createHash('sha256').update(bytes).digest('hex')};
}
module.exports={decodeImageUpload};

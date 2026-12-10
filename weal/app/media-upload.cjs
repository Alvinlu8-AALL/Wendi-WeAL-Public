'use strict';
const maxBytes=8*1024*1024;
const fail=(status,message)=>Object.assign(Error(message),{status});

// Match the Windows public file asset contract; this name is metadata only.
function fileName(name){
 const stem=typeof name==='string'?name.split('.')[0].toUpperCase():'';
 if(typeof name!=='string'||!name||Buffer.byteLength(name)>120||name!==name.trim()||name.endsWith('.')||
    /[\p{Cc}/\\:*?"<>|]/u.test(name)||['CON','PRN','AUX','NUL'].includes(stem)||/^(COM|LPT)[1-9]$/.test(stem))
  throw fail(400,'invalid_file_name');
 return name;
}

// PCM is read as samples, not guessed from an extension or declared MIME.
function audioInfo(bytes){
 const invalid=()=>fail(415,'unsupported_audio');
 if(!Buffer.isBuffer(bytes)||bytes.length<44||bytes.length>maxBytes||bytes.toString('ascii',0,4)!=='RIFF'||
    bytes.toString('ascii',8,12)!=='WAVE'||bytes.readUInt32LE(4)+8!==bytes.length)throw invalid();
 let format,data,chunks=0;
 for(let offset=12;offset<bytes.length;){
  if(++chunks>256||offset+8>bytes.length)throw invalid();
  const length=bytes.readUInt32LE(offset+4),start=offset+8,end=start+length;
  if(end+length%2>bytes.length)throw invalid();
  const type=bytes.toString('ascii',offset,offset+4);
  if(type==='fmt '){
   if(format||length<16||length>40)throw invalid();
   const channels=bytes.readUInt16LE(start+2),rate=bytes.readUInt32LE(start+4),align=bytes.readUInt16LE(start+12);
   if(bytes.readUInt16LE(start)!==1||![1,2].includes(channels)||rate<8000||rate>96000||
      bytes.readUInt16LE(start+14)!==16||align!==channels*2||bytes.readUInt32LE(start+8)!==rate*align)throw invalid();
   format={channels,rate,align};
  }else if(type==='data'){
   if(data||!length)throw invalid();
   data=bytes.subarray(start,end);
  }
  offset=end+length%2;
 }
 if(!format||!data||data.length%format.align)throw invalid();
 const frames=data.length/format.align;
 if(!frames||frames>format.rate*600)throw fail(400,'audio_duration');
 let peak=0,squares=0;
 for(let offset=0;offset<data.length;offset+=2){
  const sample=data.readInt16LE(offset)/32768;
  peak=Math.max(peak,Math.abs(sample));squares+=sample*sample;
 }
 return {format:'wav_pcm16',sample_rate:format.rate,channels:format.channels,bits_per_sample:16,frames,
  duration_ms:Math.floor(frames*1000/format.rate),peak,rms:Math.sqrt(squares/(data.length/2))};
}

function uploadBytes(req,signal){
 return new Promise((resolve,reject)=>{
  const chunks=[];let size=0;
  const finish=(error)=>{
   req.removeListener('data',data);req.removeListener('end',end);req.removeListener('error',failed);
   req.removeListener('aborted',aborted);signal.removeEventListener('abort',aborted);
   if(error){req.resume();reject(error);}else resolve(Buffer.concat(chunks,size));
  };
  const data=chunk=>{
   size+=chunk.length;
   if(size>maxBytes+65536)return finish(fail(413,'asset_too_large'));
   chunks.push(chunk);
  };
  const end=()=>finish(),failed=()=>finish(fail(400,'invalid_upload'));
  const aborted=()=>finish(fail(408,'upload_interrupted'));
  req.on('data',data);req.once('end',end);req.once('error',failed);req.once('aborted',aborted);
  signal.addEventListener('abort',aborted,{once:true});
  if(signal.aborted)aborted();
 });
}
async function readUpload(req,signal,kind){
 const type=req.headers['content-type']||'';
 if(!/^multipart\/form-data\s*;/i.test(type))throw fail(415,'multipart_required');
 const body=await uploadBytes(req,signal);
 let form;
 try{form=await new Response(body,{headers:{'Content-Type':type}}).formData();}
 catch{throw fail(400,'invalid_upload');}
 const entries=[...form.entries()];
 if(entries.length!==1||entries[0][0]!=='file'||typeof entries[0][1]?.arrayBuffer!=='function')throw fail(400,'invalid_upload');
 const file=entries[0][1];
 if(!file.size||file.size>(kind==='emoticon'?1048576:maxBytes))throw fail(413,'asset_too_large');
 const name=kind==='audio'?'audio.wav':kind==='image'?'image.png':fileName(file.name);
 if(kind==='emoticon'&&!name.toLowerCase().endsWith('.gif'))throw fail(415,'unsupported_emoticon');
 const bytes=Buffer.from(await file.arrayBuffer());
 signal.throwIfAborted();
 return {bytes,name};
}
module.exports={readUpload,audioInfo,fileName};

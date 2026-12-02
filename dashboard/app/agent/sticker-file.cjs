'use strict';
function checkSticker(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length<14||bytes.length>1048576||!/^GIF8[79]a$/u.test(bytes.toString('ascii',0,6)))throw Error('invalid_sticker');
 const w=bytes.readUInt16LE(6),h=bytes.readUInt16LE(8);
 if(w<1||h<1||w>1024||h>1024)throw Error('invalid_sticker');
 let at=13,frames=0,delay=0,total=0;
 const take=n=>{if(at+n>bytes.length)throw Error('invalid_sticker');const start=at;at+=n;return start;};
 function palette(packed){if(packed&128)take(3*(1<<((packed&7)+1)));}
 function subblocks(){for(;;){const length=bytes[take(1)];if(length===0)return;take(length);}}
 palette(bytes[10]);
 while(at<bytes.length){
  const block=bytes[take(1)];
  if(block===0x3b&&frames>0&&at===bytes.length)return {frames,durationMs:total*10};
  if(block===0x21){
   if(bytes[take(1)]===0xf9){
    const start=take(6);if(bytes[start]!==4||bytes[start+5]!==0)throw Error('invalid_sticker');
    delay=bytes.readUInt16LE(start+2);
   }else subblocks();
  }else if(block===0x2c){
   const start=take(9);const width=bytes.readUInt16LE(start+4),height=bytes.readUInt16LE(start+6);
   if(!width||!height||width+bytes.readUInt16LE(start)>w||height+bytes.readUInt16LE(start+2)>h)throw Error('invalid_sticker');
   palette(bytes[start+8]);take(1);subblocks();total+=delay;delay=0;
   if(++frames>120||total>6000)throw Error('invalid_sticker');
  }else throw Error('invalid_sticker');
 }
 throw Error('invalid_sticker');
}
module.exports={checkSticker};

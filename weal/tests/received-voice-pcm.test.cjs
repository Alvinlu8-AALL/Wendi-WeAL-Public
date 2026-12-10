'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {normalizeReceivedWav,validateWav}=require('../app/asr.cjs');

function pcm(sampleRate,channels,samples){
 const bytes=Buffer.alloc(44+samples.length*2);
 bytes.write('RIFF',0);
 bytes.writeUInt32LE(bytes.length-8,4);
 bytes.write('WAVEfmt ',8);
 bytes.writeUInt32LE(16,16);
 bytes.writeUInt16LE(1,20);
 bytes.writeUInt16LE(channels,22);
 bytes.writeUInt32LE(sampleRate,24);
 bytes.writeUInt32LE(sampleRate*channels*2,28);
 bytes.writeUInt16LE(channels*2,32);
 bytes.writeUInt16LE(16,34);
 bytes.write('data',36);
 bytes.writeUInt32LE(samples.length*2,40);
 samples.forEach((sample,index)=>bytes.writeInt16LE(sample,44+index*2));
 return bytes;
}

test('received WAV mixes stereo and resamples unequal intervals including the final partial interval',async()=>{
 const source=pcm(24000,2,[100,300,400,800,-1000,-600,1000,1400]);
 const output=await normalizeReceivedWav(source,new AbortController().signal);
 assert.deepEqual(output,pcm(16000,1,[333,-333,1200]));
 validateWav(output);
});

test('received WAV preserves valid 16 kHz data and rejects a misaligned frame',async()=>{
 const signal=new AbortController().signal;
 const valid=pcm(16000,1,[42,-42]);
 assert.strictEqual(await normalizeReceivedWav(valid,signal),valid);
 const incomplete=pcm(16000,2,[42]);
 await assert.rejects(normalizeReceivedWav(incomplete,signal),{message:'wavFormat'});
});

test('received WAV conversion remains cancellable while processing a larger input',async()=>{
 const abort=new AbortController();
 const source=pcm(8000,1,new Int16Array(33000));
 const conversion=normalizeReceivedWav(source,abort.signal);
 abort.abort();
 await assert.rejects(conversion,{name:'AbortError'});
});

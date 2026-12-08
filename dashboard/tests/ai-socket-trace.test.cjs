'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {requestJson}=require('../app/ai/client.cjs');
for(const connecting of [true,false])test('socket diagnostics leave no retained handlers after repeated '+(connecting?'new':'reused')+' connections',async()=>{
 const socket=new EventEmitter();socket.connecting=connecting;
 const transport={request(url,options,onResponse){const req=new EventEmitter();req.reusedSocket=!connecting;req.destroy=()=>{};
  req.end=()=>queueMicrotask(()=>{req.emit('socket',socket);const res=new EventEmitter();res.statusCode=200;res.destroy=()=>{};onResponse(res);res.emit('data',Buffer.from('{"ok":true}'));res.emit('end');});return req;}};
 for(let i=0;i<25;i++){assert.deepEqual(await requestJson({url:'https://example.invalid',transport,body:{synthetic:true}}),{ok:true});for(const event of ['lookup','connect','secureConnect'])assert.equal(socket.listenerCount(event),0);}
});

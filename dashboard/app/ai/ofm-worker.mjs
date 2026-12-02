// Starts the separately pinned OFM source. No credentials or management links
// are written to stdout, IPC, or Wendi's exported state.
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const [source,dataDir]=process.argv.slice(2);
let service;
try{
 const {startStandalone}=await import(pathToFileURL(path.join(source,'packages/standalone/service.mjs')));
 const quiet={info(){},log(){},warn(){},error(){},debug(){}};
 service=await startStandalone({dataDir,host:'127.0.0.1',port:18900,lanEnabled:false,probe:false,logger:quiet});
 process.on('message',message=>{if(message==='shutdown')void service.close().finally(()=>process.exit(0));});
 process.on('disconnect',()=>{void service.close().finally(()=>process.exit(0));});
 await service.ready;
 process.send?.({kind:'ready',port:service.port});
}catch{process.send?.({kind:'failed'});process.exitCode=1;}

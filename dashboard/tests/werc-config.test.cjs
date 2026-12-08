const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createConfigReader}=require('../app/wechat-native/werc-config.cjs');
async function fixture(t){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wendi-config-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'sealed');await fs.writeFile(file,'synthetic-a');return {dir,file};}
test('reconnections share one decrypt, including simultaneous readers, but never share mutable results',async t=>{
 const {file}=await fixture(t);let calls=0,release;
 const read=createConfigReader(async()=>{calls++;await new Promise(r=>release=r);return {account:'synthetic',headers:{Authorization:'test-only'}};});
 const a=read(file),b=read(file);while(!release)await new Promise(r=>setImmediate(r));release();
 const [x,y]=await Promise.all([a,b]);assert.equal(calls,1);x.headers.Authorization='changed';assert.equal(y.headers.Authorization,'test-only');assert.equal((await read(file)).headers.Authorization,'test-only');assert.equal(calls,1);
});
test('encrypted file replacement, expiry, deletion and recreated files invalidate the cache',async t=>{
 const {file}=await fixture(t);let calls=0,clock=1;
 const read=createConfigReader(async f=>({revision:await fs.readFile(f,'utf8'),count:++calls}),{ttlMs:10,now:()=>clock});
 assert.equal((await read(file)).count,1);assert.equal((await read(file)).count,1);
 await fs.writeFile(file,'synthetic-b');assert.equal((await read(file)).count,2);
 clock=11;assert.equal((await read(file)).count,3);
 await fs.unlink(file);await assert.rejects(read(file),{code:'werc_credentials_unavailable'});
 await fs.writeFile(file,'synthetic-b');assert.equal((await read(file)).count,4);
});
test('failed and rotated in-flight decrypts are never cached as valid credentials',async t=>{
 const {file}=await fixture(t);let fail=true,calls=0;
 const read=createConfigReader(async f=>{calls++;if(fail)throw Object.assign(Error('timeout'),{code:'werc_status_unavailable'});if(calls===2)await fs.writeFile(f,'rotated');return {synthetic:true};});
 await assert.rejects(read(file),{code:'werc_status_unavailable'});fail=false;
 await assert.rejects(read(file),{code:'werc_credentials_unavailable'});
 assert.deepEqual(await read(file),{synthetic:true});assert.equal(calls,3);
});
test('distinct connection files stay isolated and the cache is bounded',async t=>{
 const {dir,file}=await fixture(t);const second=path.join(dir,'second');await fs.writeFile(second,'synthetic-b');let calls=0;
 const read=createConfigReader(async f=>({revision:await fs.readFile(f,'utf8'),count:++calls}),{maxEntries:1});
 assert.equal((await read(file)).revision,'synthetic-a');assert.equal((await read(second)).revision,'synthetic-b');assert.equal((await read(file)).count,3);
});

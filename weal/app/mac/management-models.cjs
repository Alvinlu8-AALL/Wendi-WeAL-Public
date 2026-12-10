'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID,createHash} = require('node:crypto');
const asr = require('../asr.cjs');
const commands = new Set(['model_catalog','install_model','cancel_model_install','remove_model','asr_status','sherpa_catalog']);
const phases = new Set(['starting','downloading','importing','verifying']);
const failure = (code,message)=>Object.assign(new Error(message),{code});

// The renderer chooses only a registry id and official/mirror/local source.
// Network work starts exclusively in install_model, never in the constructor.
class MacManagementModels {
  constructor({store,speech=asr,consumeLocalFile,fetch:request=globalThis.fetch,registry=speech.modelRegistry,onChange=()=>{}}) {
    Object.assign(this,{store,speech,consumeLocalFile,request,registry,onChange});
    this.job = null; this.closed = false; store.models = this;
  }
  assertIdle() { if (this.job && phases.has(this.job.progress.phase)) throw failure('MODEL_BUSY','模型安装期间不能更改目录或移除模型'); }
  directory() { return this.store.resolveModels(this.store.preferences().model_directory); }
  writableDirectory() {
    const directory = this.directory(),bundled = this.speech.bundledModelDirectory;
    const real = value=>{try{return fs.realpathSync(value);}catch{return path.resolve(value);}};
    if (real(directory) === real(bundled)) throw failure('MODEL_DIRECTORY_READ_ONLY','随包模型目录不可修改，请选择 WeAL 用户模型目录');
    return directory;
  }
  catalog() {
    const directory = this.directory(),bundled = this.speech.bundledModelDirectory;
    const same = path.resolve(directory) === path.resolve(bundled) ||
      (fs.existsSync(directory) && fs.existsSync(bundled) && fs.realpathSync(directory) === fs.realpathSync(bundled));
    return {models:this.registry.models.map(({id,file,sha256,size})=>({id,file,sha256,size})),
      installed:this.speech.status().models,removable:same ? [] : this.registry.models.filter(spec=>
        fs.lstatSync(path.join(directory,spec.file),{throwIfNoEntry:false})?.isFile()).map(spec=>spec.id),
      engine_available:this.speech.engineAvailable(),directory,job:this.job ? structuredClone(this.job.progress) : null};
  }
  update(job,phase,bytes=job.progress.bytes,error=null) {
    job.progress = {...job.progress,phase,bytes,error:error ? {code:error.code,message:error.message} : null};
    if (!this.closed) this.onChange();
  }
  async *download(spec,source,signal) {
    const network = new AbortController(),combined = AbortSignal.any([signal,network.signal]);
    let timer,reader;
    const arm = ms=>{clearTimeout(timer);timer=setTimeout(()=>network.abort(),ms);timer.unref?.();};
    const host = source === 'mirror' ? 'hf-mirror.com' : 'huggingface.co';
    let url = `https://${host}/ggerganov/whisper.cpp/resolve/${this.registry.revision}/${spec.file}`;
    try {
      let response;
      for(let redirects=0;;redirects++) {
        arm(20000);response = await this.request(url,{signal:combined,redirect:'manual'});
        if (![301,302,303,307,308].includes(response.status)) break;
        const location=response.headers.get('location');await response.body?.cancel();
        if (!location || redirects >= 8) throw failure('MODEL_NETWORK_FAILED','模型下载重定向无效');
        url = new URL(location,url).href;
        if (new URL(url).protocol !== 'https:') throw failure('MODEL_NETWORK_FAILED','模型下载须使用 HTTPS');
      }
      if (!response.ok || !response.body) throw failure('MODEL_NETWORK_FAILED','下载源拒绝了请求');
      reader = response.body.getReader();
      while(true) {
        arm(45000);const {value,done}=await reader.read();if(done)break;yield Buffer.from(value);
      }
    } catch (error) {
      if (signal.aborted) throw failure('QUERY_CANCELED','模型下载已取消');
      if (error.code === 'MODEL_NETWORK_FAILED') throw error;
      throw failure('MODEL_NETWORK_FAILED','模型下载中断，可重新选择下载源');
    } finally {clearTimeout(timer);await reader?.cancel().catch(()=>{});}
  }
  install({model,source,path:chosen=null}) {
    this.assertIdle();
    const spec = this.registry.models.find(row=>row.id === model);
    if (!spec || !['official','mirror','local'].includes(source) ||
      (source === 'local' && (typeof chosen !== 'string' || !chosen.trim())))
      throw failure('INVALID_ARGUMENT','请选择固定清单中的模型和下载源或本地文件');
    const directory = this.writableDirectory(),destination = path.join(directory,spec.file);
    if (fs.existsSync(destination)) throw failure('MODEL_EXISTS','用户目录中模型已存在，请先移除旧文件');
    const job = {abort:new AbortController(),progress:{id:randomUUID(),model:spec.id,phase:'starting',bytes:0,total:spec.size,error:null}};
    this.job = job;
    // Return a progress handle immediately; the UI polls model_catalog and can cancel.
    job.promise = Promise.resolve().then(()=>this.run(job,spec,source,chosen,directory,destination));
    this.onChange();return structuredClone(job.progress);
  }
  async run(job,spec,source,chosen,directory,destination) {
    const signal = job.abort.signal,temporary = path.join(directory,'.weal-model-'+job.progress.id+'.partial');
    let input,output;
    try {
      signal.throwIfAborted();
      if (source === 'local') {
        if (!this.consumeLocalFile) throw failure('FILE_SELECTION_REQUIRED','请先在应用内选择本地模型文件');
        input = await this.consumeLocalFile(chosen);
        if (!input || typeof input.stat !== 'function' || typeof input.createReadStream !== 'function')
          throw failure('FILE_SELECTION_REQUIRED','本地模型选择已失效');
        const stat = await input.stat();
        if (!stat.isFile() || stat.size !== spec.size) throw failure('MODEL_HASH_MISMATCH','文件大小与所选模型不符');
      }
      signal.throwIfAborted();await fs.promises.mkdir(directory,{recursive:true});
      output = await fs.promises.open(temporary,'wx',0o600);
      const chunks = source === 'local' ? input.createReadStream({autoClose:false,signal}) : this.download(spec,source,signal);
      const hash = createHash('sha256');let bytes=0;
      this.update(job,source === 'local' ? 'importing' : 'downloading');
      for await (const chunk of chunks) {
        signal.throwIfAborted();bytes+=chunk.length;
        if (bytes > spec.size) throw failure('MODEL_HASH_MISMATCH','模型文件超过预期大小');
        hash.update(chunk);await output.writeFile(chunk);this.update(job,source === 'local' ? 'importing' : 'downloading',bytes);
      }
      signal.throwIfAborted();this.update(job,'verifying',bytes);
      if (bytes !== spec.size || hash.digest('hex') !== spec.sha256) throw failure('MODEL_HASH_MISMATCH','模型大小或SHA-256不符，未安装');
      await output.sync();await output.close();output=null;signal.throwIfAborted();
      try { await fs.promises.link(temporary,destination); }
      catch(error) {if(error.code==='EEXIST')throw failure('MODEL_EXISTS','目标模型已存在，未覆盖');throw error;}
      this.update(job,'complete',spec.size);
    } catch(error) {
      const problem = signal.aborted ? failure('QUERY_CANCELED','模型安装已取消') : error.code && !/^E[A-Z]+$/.test(error.code) ? error :
        failure('MODEL_IO_FAILED','模型文件无法读写，请检查目录和可用空间');
      this.update(job,problem.code === 'QUERY_CANCELED' ? 'canceled' : 'failed',job.progress.bytes,problem);
    } finally {
      await output?.close().catch(()=>{});await input?.close?.().catch(()=>{});
      await fs.promises.rm(temporary,{force:true}).catch(()=>{});
    }
  }
  remove(id) {
    this.assertIdle();const spec = this.registry.models.find(row=>row.id === id);
    if (!spec) throw failure('INVALID_ARGUMENT','未知模型');
    const file = path.join(this.writableDirectory(),spec.file),stat = fs.lstatSync(file,{throwIfNoEntry:false});
    if (!stat?.isFile()) throw failure('MODEL_IO_FAILED','未找到用户模型；随程序附带的模型保留');
    if (this.speech.isModelInUse(file)) throw failure('ASR_BUSY','该模型正在转写，完成后可以移除');
    try {fs.unlinkSync(file);} catch {throw failure('MODEL_IO_FAILED','无法移除用户模型');}
    this.onChange();return null;
  }
  cancel(id) { if (this.job?.progress.id === id && phases.has(this.job.progress.phase)) this.job.abort.abort();return null; }
  async dispose() {this.closed=true;this.job?.abort.abort();await this.job?.promise;if(this.store.models===this)this.store.models=null;}
  async call(command,args={}) {
    if (this.closed) throw failure('UNAVAILABLE','模型管理已关闭');
    switch(command) {
      case 'model_catalog':return this.catalog();
      case 'install_model':return this.install(args);
      case 'cancel_model_install':return this.cancel(args.id);
      case 'remove_model':return this.remove(args.model);
      case 'asr_status':return this.speech.status();
      case 'sherpa_catalog':return {runtime_available:false,cpu_runtime_available:false,cuda_runtime_available:false,
        provider:'cpu',removable_runtime:false,removable_cuda_runtime:false,models:[]};
      default:throw failure('UNSUPPORTED_PLATFORM','此 Mac 版本未提供该模型运行时');
    }
  }
}
module.exports={MacManagementModels,commands};

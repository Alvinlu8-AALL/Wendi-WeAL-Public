'use strict';
const {randomUUID,createHash} = require('node:crypto');
const {setImmediate:yieldToIO} = require('node:timers/promises');
const asr = require('../asr.cjs');
const {audioInfo,fileName} = require('../media-upload.cjs');
const {videoInfo} = require('../received-media-assets.cjs');
const {decodeReceivedVoice} = require('../voice-codec.cjs');
const digest = value=>createHash('sha256').update(value).digest('hex');
const failure = (code,message)=>Object.assign(new Error(message),{code});
const fileFamily = row=>row && !['audio','image_upload','video'].includes(row.kind);
const commands = new Set(['upload_audio','upload_image','upload_file','upload_video','upload_emoticon',
  'read_audio_preview','read_image_preview','read_file_preview','read_video_preview','read_emoticon_preview',
  'preview_video_content','preview_emoticon_content','delete_audio','delete_image','delete_file',
  'transcribe_audio','asr_status','inspect_audio_task','cancel_operation']);
function errorFor(error) {
  if (error.code === 'ENOENT') return failure('MEDIA_CODEC_UNAVAILABLE','随包媒体解码组件不可用');
  if (error.code && /^[A-Z][A-Z_]+$/.test(error.code) && !error.code.startsWith('ERR_')) return error;
  const codes = {media_storage_unavailable:'PROTECTION_UNAVAILABLE',media_storage_full:'QUOTA_EXCEEDED',
    media_storage_corrupted:'ASSET_CORRUPTED',invalid_file_name:'INVALID_ARGUMENT',unsupported_image:'UNSUPPORTED_IMAGE',
    unsupported_video:'UNSUPPORTED_VIDEO',unsupported_audio:'UNSUPPORTED_MEDIA',audio_duration:'UNSUPPORTED_MEDIA',
    voiceFormat:'UNSUPPORTED_MEDIA',asrMissing:'ASR_UNAVAILABLE',asrInvalidResult:'ASR_INVALID_RESULT',asrModelHashMismatch:'MODEL_HASH_MISMATCH',
    asrConfiguration:'INVALID_ARGUMENT',asrModelChanged:'ASR_MODEL_CHANGED',wavFormat:'UNSUPPORTED_MEDIA'};
  return failure(codes[error.message] ?? 'LOCAL_MEDIA_FAILED','本机媒体操作未完成');
}
function bytesValue(value,kind) {
  const max = kind === 'emoticon' ? 1048576 : 8*1048576;
  if ((!Array.isArray(value) && !Buffer.isBuffer(value) && !(value instanceof Uint8Array)) || !value.length || value.length > max)
    throw failure('QUOTA_EXCEEDED','媒体须非空且不超过此类型的大小限制');
  if (Array.isArray(value) && value.some(v=>!Number.isInteger(v) || v < 0 || v > 255))
    throw failure('INVALID_ARGUMENT','媒体字节无效');
  return Buffer.from(value);
}
function identifier(id) { if (typeof id !== 'string' || !id || id.length > 128) throw failure('INVALID_ARGUMENT','资产编号无效'); return id; }
function requestId(id) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    throw failure('INVALID_ARGUMENT','请求编号无效');
  return id;
}
function fileDescriptor(row,asset) { return {asset_id:row.id,sha256:row.sha256,file_name:asset.name,size:row.size}; }
function voiceMime(bytes) {
  if (bytes.subarray(0,4).toString() === 'RIFF') return 'audio/wav';
  if (bytes.subarray(0,6).toString() === '#!AMR\n') return 'audio/amr';
  if (bytes.subarray(0,9).toString() === '#!SILK_V3' || (bytes[0] === 2 && bytes.subarray(1,10).toString() === '#!SILK_V3')) return 'audio/silk';
  throw failure('UNSUPPORTED_MEDIA','保存的文件不是已支持的 WAV、SILK 或 AMR 语音');
}

// Local file-input bytes are explicit desktop uploads. They share the same
// encrypted asset pool as the API without creating a Bot grant or login session.
class MacManagementMedia {
  constructor({backend,store,speech=asr,decodeVoice=decodeReceivedVoice,onChange=()=>{}}) {
    this.backend = backend; this.store = store; this.speech = speech; this.decodeVoice = decodeVoice; this.onChange = onChange;
    this.db = backend.db; this.assets = backend.incomingMedia.assets;
    this.jobs = new Map(); this.uploads = new Set(); this.pending = new Set(); this.closed = false; this.draining = false;
    this.db.exec(`CREATE TABLE IF NOT EXISTS mac_management_operations(
      id TEXT PRIMARY KEY,account TEXT NOT NULL,request_key TEXT NOT NULL,asset_id TEXT NOT NULL,
      request_digest TEXT NOT NULL,state TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
      result TEXT,error_code TEXT,UNIQUE(account,request_key));
      CREATE TABLE IF NOT EXISTS mac_management_asr_cache(account TEXT NOT NULL,cache_key TEXT NOT NULL,
      document_id TEXT NOT NULL,PRIMARY KEY(account,cache_key));
      UPDATE mac_management_operations SET state='queued' WHERE state='preparing';`);
    this.kickDrain();
  }
  snapshot(accounts) {
    const result = {audio_assets:[],image_assets:[],file_assets:[],operations:[]};
    for (const account of accounts) {
      this.store.account(account);
      result.audio_assets.push(...this.assets.audio(account));
      result.image_assets.push(...this.assets.images(account));
      result.file_assets.push(...this.assets.files(account));
      result.operations.push(...this.db.prepare('SELECT * FROM mac_management_operations WHERE account=? ORDER BY created_at DESC,id LIMIT 200')
        .all(account).map(row=>this.operation(row)));
    }
    return result;
  }
  record(account,id,kind) {
    this.store.account(account); identifier(id);
    const row = this.assets.byId(account,id);
    if (!row || !(kind === 'file' ? fileFamily(row) : row.kind === (kind === 'image' ? 'image_upload' : kind)))
      throw failure('NOT_FOUND','资产不存在、已过期或不属于所选账号');
    const asset = this.assets.read(row);
    if (!asset) throw failure('ASSET_CORRUPTED','资产无法解密或校验');
    return {row,asset};
  }
  async upload(kind,{accountId,bytes,fileName:name}) {
    this.store.account(accountId);
    if (!this.assets.available()) throw failure('PROTECTION_UNAVAILABLE','系统钥匙串保护尚不可用');
    if (this.uploads.size >= 2) throw failure('BUSY','请等待当前媒体导入');
    const controller = new AbortController(); this.uploads.add(controller);
    const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(60000)]);
    try {
      const input = bytesValue(bytes,kind);
      let asset = {bytes:input,mime:'application/octet-stream',name:kind === 'audio' ? 'audio.wav' : kind === 'image' ? 'image.png' : fileName(name)};
      if (kind === 'audio') { asset.audio = audioInfo(input); asset.mime = 'audio/wav'; }
      else if (kind === 'video') {
        if (!asset.name.toLowerCase().endsWith('.mp4')) throw failure('UNSUPPORTED_VIDEO','视频文件须为 MP4');
        videoInfo(input,{send:true}); asset.mime = 'video/mp4';
      } else if (kind === 'image' || kind === 'emoticon') {
        if (kind === 'emoticon' && !asset.name.toLowerCase().endsWith('.gif')) throw failure('UNSUPPORTED_EMOTICON','表情文件须为 GIF');
        asset = {name:asset.name,...await this.backend.incomingMedia.decodeImage(input,kind,signal)};
      }
      signal.throwIfAborted(); this.store.account(accountId);
      const storedKind = kind === 'audio' ? 'audio' : kind === 'image' ? 'image_upload' : kind === 'emoticon' ? 'emoticon' : 'file';
      const row = this.assets.save(accountId,'desktop-upload/'+accountId+'/'+randomUUID(),storedKind,asset);
      this.onChange(); return this.assets.metadata(row,asset);
    } catch (error) { if (signal.aborted) throw failure('QUERY_CANCELED','媒体导入已取消'); throw errorFor(error); }
    finally { this.uploads.delete(controller); }
  }
  async preview(kind,{accountId,id},content=false) {
    const {row,asset} = this.record(accountId,id,['video','emoticon'].includes(kind) ? 'file' : kind);
    if (kind === 'audio') { audioInfo(asset.bytes); return Array.from(asset.bytes); }
    if (kind === 'image') return Array.from(asset.bytes);
    if (kind === 'file') return {asset:this.assets.metadata(row),file_name:asset.name};
    let info;
    if (kind === 'video') {
      if (!asset.name.toLowerCase().endsWith('.mp4')) throw failure('UNSUPPORTED_VIDEO','此文件不是 MP4 视频');
      info = videoInfo(asset.bytes,{send:true});
    } else {
      if (!asset.name.toLowerCase().endsWith('.gif')) throw failure('UNSUPPORTED_EMOTICON','此文件不是 GIF 表情');
      info = asset.emoticon ?? (await this.backend.incomingMedia.decodeImage(asset.bytes,'emoticon',AbortSignal.timeout(10000))).emoticon;
      this.store.account(accountId);
      if (!this.assets.byId(accountId,id)) throw failure('NOT_FOUND','资产已删除或过期');
    }
    return content ? {__wealBinary:'base64',data:asset.bytes.toString('base64')} : {file:fileDescriptor(row,asset),info};
  }
  remove(kind,{accountId,id}) {
    this.store.account(accountId); identifier(id);
    const row = this.assets.byId(accountId,id);
    if (!row || !(kind === 'file' ? fileFamily(row) : row.kind === (kind === 'image' ? 'image_upload' : kind)))
      throw failure('NOT_FOUND','资产不存在、已过期或不属于所选账号');
    for (const job of this.jobs.values()) if (job.account === accountId && job.asset === id) job.abort.abort();
    this.assets.remove(row); this.onChange(); return null;
  }
  operation(row) {
    return {id:row.id,account_id:row.account,creator_id:'desktop',kind:'audio.inspect',asset_id:row.asset_id,
      request_digest:row.request_digest,state:row.state,created_at:row.created_at,updated_at:row.updated_at,
      result:row.result ? JSON.parse(row.result) : null,error_code:row.error_code};
  }
  inspect({accountId,assetId,key}) {
    this.store.account(accountId); requestId(assetId);
    if (typeof key !== 'string' || !/^[!-~]{16,128}$/.test(key)) throw failure('INVALID_ARGUMENT','需要有效资产和16至128字符幂等键');
    const hash = digest('audio.inspect\n'+accountId+'\n'+assetId);
    const old = this.db.prepare('SELECT * FROM mac_management_operations WHERE account=? AND request_key=?').get(accountId,key);
    if (old) {
      if (old.request_digest !== hash) throw failure('IDEMPOTENCY_CONFLICT','此幂等键已用于另一项操作');
      return this.operation(old);
    }
    const id = randomUUID(),now = new Date().toISOString();
    this.db.prepare('INSERT INTO mac_management_operations VALUES(?,?,?,?,?,?,?,?,NULL,NULL)').run(id,accountId,key,assetId,hash,'queued',now,now);
    this.kickDrain(); this.onChange(); return this.operation(this.db.prepare('SELECT * FROM mac_management_operations WHERE id=?').get(id));
  }
  kickDrain() {if(!this.draining&&!this.closed)this.drainPromise=this.drain();}
  async drain() {
    if (this.draining || this.closed) return;
    this.draining = true;
    try {
      await yieldToIO();
      while (!this.closed) {
        const row = this.db.prepare("SELECT * FROM mac_management_operations WHERE state='queued' ORDER BY created_at,id LIMIT 1").get();
        if (!row) break;
        this.db.prepare("UPDATE mac_management_operations SET state='preparing',updated_at=? WHERE id=?").run(new Date().toISOString(),row.id);
        let result = null,errorCode = null;
        try { const {asset} = this.record(row.account,row.asset_id,'audio'); result = {audio:audioInfo(asset.bytes),sent:false,execution:'local_only'}; }
        catch (error) { errorCode = errorFor(error).code; }
        this.db.prepare('UPDATE mac_management_operations SET state=?,result=?,error_code=?,updated_at=? WHERE id=?')
          .run(errorCode ? 'failed' : 'succeeded',result ? JSON.stringify(result) : null,errorCode,new Date().toISOString(),row.id);
        this.onChange(); await yieldToIO();
      }
    } finally { this.draining = false; }
  }
  cancelOperation({accountId,id}) {
    this.store.account(accountId); identifier(id);
    const row = this.db.prepare('SELECT * FROM mac_management_operations WHERE account=? AND id=?').get(accountId,id);
    if (!row) throw failure('NOT_FOUND','任务不存在');
    if (!['queued','preparing'].includes(row.state)) throw failure('INVALID_TRANSITION','此任务已经结束');
    this.db.prepare("UPDATE mac_management_operations SET state='canceled',updated_at=? WHERE id=?").run(new Date().toISOString(),id);
    this.onChange(); return null;
  }
  voiceSource(account,source) {
    if (!source || typeof source !== 'object') throw failure('INVALID_ARGUMENT','需要音频来源');
    if (source.kind === 'uploaded' || source.kind === 'saved_voice') {
      const id = source.kind === 'uploaded' ? source.asset_id : source.file_id;
      const {row,asset} = this.record(account,id,source.kind === 'uploaded' ? 'audio' : 'file');
      return {bytes:asset.bytes,mime:source.kind === 'uploaded' ? 'audio/wav' : voiceMime(asset.bytes),asset:id,
        check:()=>{this.store.account(account);if (!this.assets.byId(account,id)) throw failure('NOT_FOUND','音频已删除或过期');},
        source:source.kind === 'uploaded' ? {kind:'uploaded',asset_id:row.id} : {kind:'saved_voice',file_id:row.id}};
    }
    if (source.kind === 'received') {
      if (!Number.isSafeInteger(source.position) || source.position < 1) throw failure('INVALID_ARGUMENT','语音位置无效');
      const receive = this.backend.receive,session = receive.session;
      if (session?.account !== account) throw failure('READ_SCOPE_REQUIRED','需要当前账号的有效语音读取授权');
      const payload = receive.mediaPayload(session,source.position);
      const permitted = ()=>payload?.message?.message_type === 34 && receive.session === session && !session.abort.signal.aborted &&
        session.readMedia?.permitsSaved?.(payload,'voice') === true;
      if (!permitted()) throw failure('READ_SCOPE_REQUIRED','此聊天的语音读取授权不可用');
      const media = receive.voiceCache?.get(receive.voiceCache.identity(payload,session));
      if (!media) throw failure('VOICE_CACHE_MISSING','此语音未保存在 WeAL 缓存中');
      return {...media,signal:session.abort.signal,source:{kind:'received',position:source.position},
        check:()=>{this.store.account(account);if (!permitted()) throw failure('READ_SCOPE_REQUIRED','语音读取授权已变化');}};
    }
    throw failure('UNSUPPORTED_PLATFORM','此 Mac 版本暂不支持从该归档来源转写');
  }
  async transcribe({accountId,source,model,language,requestId:id}) {
    this.store.account(accountId); requestId(id);
    if (!this.speech.modelRegistry.models.some(spec=>spec.id===model) || !['auto','zh','en','ja'].includes(language)) throw failure('INVALID_ARGUMENT','请选择已支持的 Whisper 模型和语言');
    if (this.jobs.size) throw failure('ASR_BUSY','正在执行另一项本机转写');
    const input = this.voiceSource(accountId,source),abort = new AbortController();
    const signal = AbortSignal.any([abort.signal,AbortSignal.timeout(300000),...(input.signal ? [input.signal] : [])]);
    const job = {account:accountId,asset:input.asset,abort}; this.jobs.set(id,job);
    const execution=this.speech.execution();
    try {
      const decoded = await this.decodeVoice(input,signal),wav = await this.speech.normalizeReceivedWav(decoded,signal);
      input.check(); signal.throwIfAborted();
      const engine = await this.speech.cacheIdentity(signal,{model,execution}),sourceJSON = JSON.stringify(input.source);
      const key = digest(JSON.stringify([digest(wav),model,language,sourceJSON,engine]));
      const previous = this.db.prepare('SELECT document_id FROM mac_management_asr_cache WHERE account=? AND cache_key=?').get(accountId,key);
      if (previous) {
        try { const item = this.store.item(accountId,previous.document_id,'transcript'); if (item.entry.transcript) return item.entry.transcript; }
        catch (error) { if (error.code !== 'NOT_FOUND') throw error; }
      }
      const transcript = await this.speech.transcribeDetailedBytes(wav,signal,{model,language,execution});
      signal.throwIfAborted(); input.check();
      if (await this.speech.cacheIdentity(signal,{model,execution}) !== engine) throw failure('ASR_MODEL_CHANGED','模型或组件已变化，请重新转写');
      input.check(); signal.throwIfAborted();
      this.db.exec('SAVEPOINT management_transcript');
      try {
        const item = this.store.save({accountId,category:'transcript',revision:0,entry:{title:'语音转写 · '+new Date().toLocaleString(),
          text:transcript.text,transcript,tags:['离线转写',model],source:sourceJSON}});
        this.db.prepare('INSERT OR REPLACE INTO mac_management_asr_cache VALUES(?,?,?)').run(accountId,key,item.header.id);
        this.db.exec('RELEASE management_transcript');
      } catch (error) { this.db.exec('ROLLBACK TO management_transcript; RELEASE management_transcript'); throw error; }
      this.onChange(); return transcript;
    } catch (error) { if (signal.aborted) throw failure('QUERY_CANCELED','转写已取消'); throw errorFor(error); }
    finally { this.jobs.delete(id); }
  }
  cancel(id) { this.jobs.get(id)?.abort.abort(); return null; }
  async dispose() {
    this.closed = true;
    for (const job of this.jobs.values()) job.abort.abort();
    for (const upload of this.uploads) upload.abort();
    await Promise.allSettled([...this.pending,this.drainPromise]);
  }
  call(command,args={}) {
    const work=this.dispatch(command,args);this.pending.add(work);
    work.then(()=>this.pending.delete(work),()=>this.pending.delete(work));return work;
  }
  async dispatch(command,args={}) {
    if (this.closed) throw failure('UNAVAILABLE','本机媒体服务已关闭');
    try {
      if (command.startsWith('upload_') && commands.has(command)) return await this.upload(command.slice(7),args);
      if (command.startsWith('read_') && command.endsWith('_preview') && commands.has(command)) return await this.preview(command.slice(5,-8),args);
      if (command.startsWith('delete_') && commands.has(command)) return this.remove(command.slice(7),args);
      switch (command) {
        case 'preview_video_content': return await this.preview('video',args,true);
        case 'preview_emoticon_content': return await this.preview('emoticon',args,true);
        case 'inspect_audio_task': return this.inspect(args);
        case 'cancel_operation': return this.cancelOperation(args);
        case 'transcribe_audio': return await this.transcribe(args);
        case 'asr_status': return this.speech.status();
        case 'cancel_browse': return this.cancel(args.requestId);
        default: throw failure('UNSUPPORTED_PLATFORM','此本机媒体管理命令尚不可用');
      }
    } catch (error) { throw errorFor(error); }
  }
}
module.exports = {MacManagementMedia,commands};

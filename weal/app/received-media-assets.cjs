'use strict';
const {createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID} = require('node:crypto');

const lifetime = 24 * 60 * 60 * 1000;
const digest = value => createHash('sha256').update(value).digest('hex');

function mp4Boxes(bytes) {
  const boxes = [];
  for (let offset = 0; offset < bytes.length;) {
    if (offset + 8 > bytes.length || boxes.length >= 4096) throw Error('unsupported_video');
    const kind = bytes.toString('ascii',offset + 4,offset + 8);
    let size = bytes.readUInt32BE(offset), header = 8;
    if (size === 1) {
      if (offset + 16 > bytes.length) throw Error('unsupported_video');
      size = Number(bytes.readBigUInt64BE(offset + 8)); header = 16;
    } else if (size === 0 && kind === 'mdat') size = bytes.length - offset;
    if (size < header || size > bytes.length - offset) throw Error('unsupported_video');
    boxes.push({kind,start:offset+header,end:offset+size,bytes:bytes.subarray(offset + header,offset + size)});
    offset += size;
  }
  return boxes;
}
function mp4Box(boxes, kind) {
  const matching = boxes.filter(box=>box.kind===kind);
  if (matching.length !== 1) throw Error('unsupported_video');
  return matching[0].bytes;
}

// Report metadata from the same MP4 already validated by the receive adapter.
function videoInfo(bytes, {send=false} = {}) {
  const top = mp4Boxes(bytes);
  if (top[0]?.kind !== 'ftyp' || !top.some(box=>box.kind==='mdat')) throw Error('unsupported_video');
  const tracks = mp4Boxes(mp4Box(top,'moov')).filter(box=>box.kind==='trak');
  if (tracks.length > 2) throw Error('unsupported_video');
  let video, audio = false;
  try {
    for (const {bytes:track} of tracks) {
      const media = mp4Boxes(mp4Box(mp4Boxes(track),'mdia'));
      const handler = mp4Box(media,'hdlr').toString('ascii',8,12);
      const mediaInfo = mp4Boxes(mp4Box(media,'minf'));
      const samplesTable = mp4Boxes(mp4Box(mediaInfo,'stbl'));
      const table = mp4Box(samplesTable,'stsd');
      const entries = mp4Boxes(table.subarray(8));
      if (table.readUInt32BE(4) !== 1 || entries.length !== 1) throw Error('unsupported_video');
      const [entry] = entries;
      if(send)videoSamples(samplesTable,top.filter(box=>box.kind==='mdat'));
      if (handler === 'soun' && !audio && entry.kind === 'mp4a') {
        if(send){
          const channels=entry.bytes.readUInt16BE(16),rate=entry.bytes.readUInt32BE(24)/65536;
          if(![1,2].includes(channels)||!rate||rate>96000)throw Error('unsupported_video');
          aacDescriptor(mp4Box(mp4Boxes(entry.bytes.subarray(28)),'esds'));
        }
        audio = true; continue;
      }
      if (handler !== 'vide' || video || !(send?['avc1','avc3']:['avc1','avc3','hvc1','hev1']).includes(entry.kind))
        throw Error('unsupported_video');
      if(send){
        const configuration=mp4Box(mp4Boxes(entry.bytes.subarray(78)),'avcC');
        if(configuration.length<7||configuration[0]!==1)throw Error('unsupported_video');
      }
      const width = entry.bytes.readUInt16BE(24), height = entry.bytes.readUInt16BE(26);
      const timing = mp4Box(media,'mdhd'), version = timing[0];
      if (version !== 0 && version !== 1) throw Error('unsupported_video');
      const scale = timing.readUInt32BE(version ? 20 : 12);
      const samples = version ? timing.readBigUInt64BE(24) : BigInt(timing.readUInt32BE(16));
      const duration_ms = scale ? Number(samples * 1000n / BigInt(scale)) : 0;
      if (!width || !height || width > 4096 || height > 4096 || width * height > 8388608 ||
          !duration_ms || duration_ms > 600000 || (send&&(duration_ms<1000||duration_ms>60000))) throw Error('unsupported_video');
      video = {width,height,duration_ms};
    }
  } catch { throw Error('unsupported_video'); }
  if (!video) throw Error('unsupported_video');
  return {...video,audio};
}

// An upload must contain the samples its tables reference. Received media has
// already passed native validation; only new uploads need this local check.
function videoSamples(table,media){
  const sizes=mp4Box(table,'stsz'),runs=mp4Box(table,'stsc'),timing=mp4Box(table,'stts');
  const wide=table.some(box=>box.kind==='co64'),offsets=mp4Box(table,wide?'co64':'stco');
  if(wide&&table.some(box=>box.kind==='stco'))throw Error('unsupported_video');
  const size=sizes.readUInt32BE(4),count=sizes.readUInt32BE(8),runCount=runs.readUInt32BE(4),
    chunkCount=offsets.readUInt32BE(4),timingCount=timing.readUInt32BE(4),stride=wide?8:4;
  if(!count||count>65536||!runCount||runCount>chunkCount||!chunkCount||chunkCount>65536||
      timingCount>65536||sizes.length!==12+(size?0:count*4)||runs.length!==8+runCount*12||
      offsets.length!==8+chunkCount*stride||timing.length!==8+timingCount*8)throw Error('unsupported_video');
  let timed=0;
  for(let i=0;i<timingCount;i++){
    if(!timing.readUInt32BE(12+i*8))throw Error('unsupported_video');
    timed+=timing.readUInt32BE(8+i*8);
  }
  if(timed!==count)throw Error('unsupported_video');
  const mapping=[];
  for(let i=0;i<runCount;i++){
    const first=runs.readUInt32BE(8+i*12),samples=runs.readUInt32BE(12+i*12);
    if(!first||first>chunkCount||!samples||samples>65536||runs.readUInt32BE(16+i*12)!==1||
       (i===0?first!==1:first<=mapping[i-1].first))throw Error('unsupported_video');
    mapping.push({first,samples});
  }
  let run=0,sample=0;
  for(let i=0;i<chunkCount;i++){
    while(run+1<runCount&&mapping[run+1].first<=i+1)run++;
    let length=0;
    for(let j=0;j<mapping[run].samples;j++){
      if(sample>=count)throw Error('unsupported_video');
      length+=size||sizes.readUInt32BE(12+sample*4);sample++;
    }
    const offset=wide?Number(offsets.readBigUInt64BE(8+i*stride)):offsets.readUInt32BE(8+i*stride);
    if(!length||!media.some(box=>offset>=box.start&&offset+length<=box.end))throw Error('unsupported_video');
  }
  if(sample!==count)throw Error('unsupported_video');
}
function aacDescriptor(bytes){
  const descriptor=(start,tag)=>{
    if(bytes[start++]!==tag)throw Error('unsupported_video');
    let size=0,count=0,next;
    do{if(start>=bytes.length||++count>4)throw Error('unsupported_video');next=bytes[start++];size=size*128+(next&127);}while(next&128);
    if(size>bytes.length-start)throw Error('unsupported_video');
    return {start,end:start+size};
  };
  const es=descriptor(4,3);let start=es.start+3,flags=bytes[es.start+2];
  if(flags&128)start+=2;
  if(flags&64)start+=1+bytes[start];
  if(flags&32)start+=2;
  const config=descriptor(start,4);
  if(config.end>es.end||config.end-config.start<13||![0x40,0x66,0x67,0x68].includes(bytes[config.start]))throw Error('unsupported_video');
  const specific=descriptor(config.start+13,5);
  if(specific.end>config.end||specific.end-specific.start<2)throw Error('unsupported_video');
}

class ReceivedMediaAssets {
  constructor(db, storage, {now = Date.now} = {}) {
    this.db = db; this.storage = storage; this.now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS received_media_assets(
      id TEXT PRIMARY KEY, binding TEXT NOT NULL UNIQUE, account TEXT NOT NULL, kind TEXT NOT NULL,
      created INTEGER NOT NULL, expires INTEGER NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL,
      wrapped_key BLOB NOT NULL, nonce BLOB NOT NULL, tag BLOB NOT NULL, ciphertext BLOB NOT NULL);
      CREATE INDEX IF NOT EXISTS received_media_assets_owner ON received_media_assets(account,created);
      CREATE INDEX IF NOT EXISTS received_media_assets_expiry ON received_media_assets(expires)`);
    this.purgeExpired();
  }
  available() {
    try { return this.storage?.isEncryptionAvailable() === true; } catch { return false; }
  }
  binding(session, payload, position, kind) {
    return digest(JSON.stringify([session.account,session.self,session.loginHash,position,
      payload.route.conversation,payload.message.native_message_id,kind]));
  }
  purgeExpired() {
    this.db.prepare('DELETE FROM received_media_assets WHERE expires<=?').run(this.now());
  }
  at(binding) {
    return this.db.prepare('SELECT * FROM received_media_assets WHERE binding=? AND expires>?').get(binding,this.now());
  }
  byId(account, id) {
    return this.db.prepare('SELECT * FROM received_media_assets WHERE id=? AND account=? AND expires>?').get(id,account,this.now());
  }
  files(account) {
    return this.db.prepare(`SELECT id,account,created,expires,size,sha256 FROM received_media_assets
      WHERE account=? AND kind NOT IN ('video','audio','image_upload') AND expires>? ORDER BY created DESC,id`).all(account,this.now())
      .map(row=>this.metadata(row));
  }
  audio(account) { return this.detailed(account,'audio'); }
  images(account) { return this.detailed(account,'image_upload'); }
  detailed(account,kind) {
    return this.db.prepare(`SELECT * FROM received_media_assets
      WHERE account=? AND kind=? AND expires>? ORDER BY created DESC,id`).all(account,kind,this.now()).map(row=>{
        const details=this.read(row);
        if(!details)throw Error('media_storage_unavailable');
        return this.metadata(row,details);
      });
  }
  metadata(row, details) {
    return {id:row.id,account_id:row.account,sha256:row.sha256,size:row.size,
      ...(details?.video ? {video:details.video} : {}),...(details?.audio ? {audio:details.audio} : {}),created_at:new Date(row.created).toISOString(),
      ...(details?.image?{image:details.image,source_sha256:details.source_sha256}:{}),
      expires_at:new Date(row.expires).toISOString()};
  }
  authenticatedFields(row) {
    return Buffer.from(JSON.stringify([row.binding,row.kind,this.metadata(row)]));
  }
  save(account, binding, kind, {bytes,mime,name,video,audio,image,source_sha256,emoticon}) {
    if (!this.available()) throw Error('media_storage_unavailable');
    this.purgeExpired();
    const existing = this.at(binding);
    if (existing) {
      if (!this.read(existing)) throw Error('media_storage_corrupted');
      return existing;
    }
    const family=kind==='video'?'video':kind==='audio'?'audio':kind==='image_upload'?'image':'file';
    const {total,count} = this.db.prepare(`SELECT COALESCE(SUM(size),0) AS total,COUNT(*) AS count FROM received_media_assets
      WHERE account=? AND CASE kind WHEN 'video' THEN 'video' WHEN 'audio' THEN 'audio' WHEN 'image_upload' THEN 'image' ELSE 'file' END=?`).get(account,family);
    if (count >= (family==='video' ? 32 : 128) || total + bytes.length > 64 * 1024 * 1024) throw Error('media_storage_full');
    const created = this.now(), row = {id:randomUUID(),binding,account,kind,created,expires:created + lifetime,
      size:bytes.length,sha256:digest(bytes)};
    const key = randomBytes(32), nonce = randomBytes(12);
    try {
      const wrappedKey = this.storage.encryptString(key.toString('base64'));
      const cipher = createCipheriv('aes-256-gcm',key,nonce);
      cipher.setAAD(this.authenticatedFields(row));
      const header = Buffer.from(JSON.stringify({mime,name,video,audio,image,source_sha256,emoticon})+'\n');
      const ciphertext = Buffer.concat([cipher.update(header),cipher.update(bytes),cipher.final()]);
      this.db.prepare('INSERT INTO received_media_assets VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(row.id,binding,account,kind,
        row.created,row.expires,row.size,row.sha256,wrappedKey,nonce,cipher.getAuthTag(),ciphertext);
      return row;
    } finally { key.fill(0); }
  }
  read(row) {
    if (!row || !this.available()) return null;
    let key;
    try {
      key = Buffer.from(this.storage.decryptString(Buffer.from(row.wrapped_key)),'base64');
      const cipher = createDecipheriv('aes-256-gcm',key,row.nonce);
      cipher.setAAD(this.authenticatedFields(row));
      cipher.setAuthTag(row.tag);
      const plain = Buffer.concat([cipher.update(row.ciphertext),cipher.final()]);
      const separator = plain.length - row.size - 1;
      if (separator < 1 || separator > 2048 || plain[separator] !== 10) throw Error('asset_corrupted');
      const details = JSON.parse(plain.subarray(0,separator));
      const bytes = plain.subarray(separator + 1);
      if (digest(bytes) !== row.sha256) throw Error('asset_corrupted');
      return {...details,bytes};
    } catch { return null; }
    finally { key?.fill(0); }
  }
  remove(row) {
    return !!row && this.db.prepare('DELETE FROM received_media_assets WHERE id=? AND account=?').run(row.id,row.account).changes === 1;
  }
}
module.exports = {ReceivedMediaAssets, videoInfo};

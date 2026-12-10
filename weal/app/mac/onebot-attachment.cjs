'use strict';
const http = require('node:http');
const {createHash} = require('node:crypto');
const {mediaTypes} = require('../incoming-media.cjs');
const {wxgfMime, maxWxgfInput} = require('./wxgf-codec.cjs');
const types = {...mediaTypes, emoticon: {...mediaTypes.emoticon, mime:[...mediaTypes.emoticon.mime, wxgfMime]},
  voice: {type: 34, max: 20 * 1024 ** 2, mime: ['audio/wav', 'audio/silk', 'audio/amr']}};
const legacyKinds = Object.freeze(['image', 'file']);
function nativeMediaSpec(kind) {
  return typeof kind === 'string' && Object.hasOwn(types, kind) ? types[kind] : null;
}
// Native file metadata must already be canonical. The name is display and
// format-selection metadata, never a local path or a network download URL.
// Keep aligned with native/macos/file-name.h and the existing document reader.
function nativeFileSpec(name) {
  if (typeof name !== 'string' || !name.length || name.length > 150 || name !== name.trim() ||
      !name.isWellFormed() || /[/\\:\p{C}]/u.test(name)) return null;
  const ext = /\.([^.]+)$/u.exec(name)?.[1].toLowerCase();
  if (!['pdf', 'docx', 'xlsx', 'pptx', 'gif', 'mp4'].includes(ext)) return null;
  const contentKind = ext === 'gif' ? 'emoticon' : ext === 'mp4' ? 'video' : undefined;
  return {name, contentKind, max:contentKind === 'emoticon' ? types.emoticon.max : types.file.max};
}
function attachmentKinds(weal) {
  if (weal.read_attachments !== true) return [];
  if (!Object.hasOwn(weal, 'attachment_kinds')) return [...legacyKinds];
  if (!Array.isArray(weal.attachment_kinds)) return [];
  return Object.keys(types).filter(kind => weal.attachment_kinds.includes(kind));
}
function mediaQuoteKinds(weal, media) {
  if (weal.native_quote !== true || !Array.isArray(weal.quote_media_kinds)) return [];
  return media.filter(kind => weal.quote_media_kinds.includes(kind));
}
function attachmentFormat(data) {
  if (!data || typeof data.kind !== 'string' || !Object.hasOwn(types, data.kind)) return null;
  const spec = types[data.kind];
  if (!Number.isSafeInteger(data.size) || data.size < 1 || data.size > spec.max ||
      typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.sha256)) return null;
  // Legacy voice descriptors omitted MIME when PCM WAV was the only format.
  const mime = data.mime === undefined && (spec.mime.length === 1 || data.kind === 'voice') ? spec.mime[0] : data.mime;
  if (mime === wxgfMime && data.size > maxWxgfInput) return null;
  return spec.mime.includes(mime) ? {type: spec.type, mime} : null;
}
function permittedAttachment(kinds, descriptor) {
  if (descriptor?.kind === 'file' && descriptor.native_lookup === true) {
    const file = nativeFileSpec(descriptor.name);
    // Derive the extra permission from the bound name on every read; merely
    // omitting/changing content_kind must not turn an MP4/GIF into a document.
    if (!file || descriptor.content_kind !== file.contentKind) return false;
  }
  return !!descriptor && kinds.includes(descriptor.kind) && (descriptor.content_kind === undefined ||
    (descriptor.kind === 'file' && ['video','emoticon'].includes(descriptor.content_kind) &&
      kinds.includes(descriptor.content_kind)));
}

// The service resolves this tuple against its logged-in account and chat.
// Only a fixed loopback endpoint and the descriptor already in the inbox are used.
function readAttachment(config, keys, descriptor, signal) {
  const format = attachmentFormat(descriptor);
  if (!format || descriptor.kind !== keys.kind) throw Error('bridgeAttachment');
  const {mime} = format;
  const body = Buffer.from(JSON.stringify(keys));
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const req = http.request(config.url + '/weal/v1/attachments/read', {
      method: 'POST', signal, agent: false, headers: {Authorization: 'Bearer ' + config.token,
        'Content-Type': 'application/json', 'Content-Length': body.length, Accept: mime}
    }, async res => {
      try {
        if (res.statusCode !== 200 || res.headers['content-type'] !== mime ||
            res.headers['content-length'] !== String(descriptor.size) ||
            ![undefined, 'identity'].includes(res.headers['content-encoding'])) throw Error('bridgeAttachment');
        const chunks = [];
        let size = 0;
        const hash = createHash('sha256');
        for await (const chunk of res) {
          size += chunk.length;
          if (size > descriptor.size) throw Error('bridgeAttachment');
          chunks.push(chunk);
          hash.update(chunk);
        }
        signal.throwIfAborted();
        if (!res.complete || size !== descriptor.size || hash.digest('hex') !== descriptor.sha256) throw Error('bridgeAttachment');
        resolve({bytes: Buffer.concat(chunks, size), mime});
      } catch (e) { res.destroy(); reject(e); }
    });
    req.once('error', reject);
    req.end(body);
  });
}
module.exports = {readAttachment, attachmentFormat, attachmentKinds, mediaQuoteKinds, permittedAttachment, legacyKinds, nativeMediaSpec, nativeFileSpec};

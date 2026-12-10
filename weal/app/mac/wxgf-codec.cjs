'use strict';

const path = require('node:path');
const {spawn} = require('node:child_process');
const {createHash} = require('node:crypto');
const {crc32, deflate} = require('node:zlib');
const compress = require('node:util').promisify(deflate);

const wxgfMime = 'image/x-wxgf';
const maxWxgfInput = 1024 * 1024;
const footer = Buffer.from('92e5bdbd00000000', 'hex');
const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const magic = 0x45525657;
const helper = path.resolve(__dirname, '../../bin/werc-emoticon-codec');
const invalid = () => Error('unsupportedWxgf');

// The bounded version 0 profile matches weal-core/crates/domain/src/wxgf.rs.
function parseWxgf(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 42 || bytes.length > maxWxgfInput ||
      bytes.toString('ascii', 0, 4) !== 'wxgf') throw invalid();
  const end = bytes.length - 24, header = bytes[4];
  if (header < 16 || header > 32 || header > end ||
      !bytes.subarray(end, end + 8).equals(footer) ||
      !createHash('md5').update(bytes.subarray(0, end)).digest().equals(bytes.subarray(end + 8)))
    throw invalid();
  const width = bytes.readUInt16BE(7), height = bytes.readUInt16BE(9), count = bytes.readUInt16BE(11) + 1;
  if (bytes.readUInt16BE(5) !== 0 || bytes.readUInt16BE(13) !== 0 ||
      !width || !height || width > 1024 || height > 1024 || width % 2 || height % 2 ||
      count > 120 || width * height * count > 48_000_000) throw invalid();

  let bit = 120;
  function bits(length) {
    if (bit + length > header * 8) throw invalid();
    let value = 0;
    for (let i = 0; i < length; i++, bit++) {
      value = (value << 1) | ((bytes[Math.floor(bit / 8)] >> (7 - bit % 8)) & 1);
    }
    return value;
  }
  if (bits(1) !== 1 || bits(7) !== 1) throw invalid();
  const fixedDelay = bits(1) ? bits(16) : null;
  const fixedCodec = bits(1) ? bits(2) : null;
  const palette = bits(1) ? bits(4) : null;
  if ((palette !== null && palette > 8) || Math.ceil(bit / 8) !== header) throw invalid();

  let offset = header, duration = 0, pictures = 0;
  function read(length) {
    if (offset + length > end) throw invalid();
    const part = bytes.subarray(offset, offset + length);
    offset += length;
    return part;
  }
  const readBlock = () => read(read(4).readUInt32BE());
  if (palette !== null) read(3 << palette);
  const frames = [];
  for (let i = 0; i < count; i++) {
    const delay = fixedDelay ?? read(2).readUInt16BE();
    duration += delay;
    if (!delay || duration > 60_000 || (fixedCodec ?? read(1)[0]) !== 1) throw invalid();
    const alpha = readBlock(), picture = readBlock();
    if (alpha.length < 20 || alpha.readUInt32BE() !== 256 ||
        alpha.readUInt32BE(4) !== width || alpha.readUInt32BE(8) !== height) throw invalid();
    pictures += picture.length;
    frames.push({delay, alpha, picture});
  }
  if (offset !== end || !pictures) throw invalid();
  return {width, height, frames};
}

function words(...values) {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => bytes.writeUInt32LE(value, index * 4));
  return bytes;
}

function readDecoder(stream) {
  const chunks = stream[Symbol.asyncIterator]();
  let left = Buffer.alloc(0);
  return {
    async read(size) {
      const bytes = Buffer.alloc(size);
      let at = 0;
      while (at < size) {
        if (!left.length) {
          const part = await chunks.next();
          if (part.done) throw invalid();
          left = part.value;
        }
        const copied = left.copy(bytes, at, 0, Math.min(size - at, left.length));
        left = left.subarray(copied);
        at += copied;
      }
      return bytes;
    },
    async finish() {
      if (left.length || !(await chunks.next()).done) throw invalid();
    }
  };
}

async function encodePng(stream, animation, expected, limit, signal) {
  const {width, height, frames} = animation, output = readDecoder(stream);
  if (!(await output.read(20)).equals(expected)) throw invalid();
  const chunks = [signature];
  let size = signature.length;
  function append(type, data) {
    size += 12 + data.length;
    if (size > limit) throw Error('wxgfPreviewTooLarge');
    const chunk = Buffer.alloc(12 + data.length);
    chunk.writeUInt32BE(data.length);
    chunk.write(type, 4, 'ascii');
    data.copy(chunk, 8);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
    chunks.push(chunk);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  append('IHDR', header);
  const control = Buffer.alloc(8);
  control.writeUInt32BE(frames.length);
  append('acTL', control);
  let sequence = 0;
  const stride = width * 4, scanlines = Buffer.alloc((stride + 1) * height);
  for (const [i, frame] of frames.entries()) {
    signal.throwIfAborted();
    const rgba = await output.read(stride * height);
    const frameControl = Buffer.alloc(26);
    frameControl.writeUInt32BE(sequence++);
    frameControl.writeUInt32BE(width, 4);
    frameControl.writeUInt32BE(height, 8);
    frameControl.writeUInt16BE(frame.delay, 20);
    frameControl.writeUInt16BE(1000, 22);
    append('fcTL', frameControl);
    for (let y = 0; y < height; y++) rgba.copy(scanlines, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
    const encoded = await compress(scanlines);
    if (i === 0) append('IDAT', encoded);
    else {
      const frameData = Buffer.alloc(4 + encoded.length);
      frameData.writeUInt32BE(sequence++);
      encoded.copy(frameData, 4);
      append('fdAT', frameData);
    }
  }
  if (!(await output.read(8)).equals(words(magic, frames.length))) throw invalid();
  await output.finish();
  append('IEND', Buffer.alloc(0));
  return Buffer.concat(chunks, size);
}

async function renderWxgf(bytes, limit, signal, executable = helper) {
  signal.throwIfAborted();
  const animation = parseWxgf(bytes);
  const {width, height, frames} = animation;
  const expected = words(magic, 1, width, height, frames.length);
  const pieces = [expected];
  for (const {alpha, picture} of frames) pieces.push(words(alpha.length), alpha, words(picture.length), picture);
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  const decoder = spawn(executable, [], {stdio:['pipe', 'pipe', 'ignore'], signal:bounded});
  const exited = new Promise((resolve, reject) => {
    decoder.once('error', reject);
    decoder.once('close', code => code === 0 ? resolve() : reject(invalid()));
  });
  decoder.stdin.on('error', () => decoder.kill());
  try {
    decoder.stdin.end(Buffer.concat(pieces));
    const [png] = await Promise.all([encodePng(decoder.stdout, animation, expected, limit, bounded), exited]);
    bounded.throwIfAborted();
    return png;
  } finally {
    decoder.kill();
  }
}

module.exports = {wxgfMime, maxWxgfInput, renderWxgf};

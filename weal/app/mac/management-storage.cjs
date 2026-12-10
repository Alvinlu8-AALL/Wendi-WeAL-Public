'use strict';

const assert = require('node:assert/strict');
const {constants} = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash,randomUUID} = require('node:crypto');

const locatorName = 'weal-workspace-location.json';
const ownerName = '.weal-workspace-owner';
const maxEntries = 100000;
const chunkBytes = 1024 * 1024;
const storageCommands = new Set([
  'storage_location','choose_storage_directory','plan_storage_migration','cancel_storage_migration'
]);
const messages = {
  STORAGE_CANCELLED:'已取消资料迁移，继续使用原资料目录。',
  STORAGE_CHANGED:'复制期间原资料发生变化，继续使用原资料目录。',
  STORAGE_VERIFY:'副本校验未通过，继续使用原资料目录。',
  STORAGE_LINK:'资料目录含有链接或非常规文件，无法安全复制。',
  STORAGE_SPACE:'目标位置可用空间不足，继续使用原资料目录。',
  STORAGE_LIMIT:'资料目录的项目或文件太多，无法完成迁移。',
  STORAGE_LOCATION_INVALID:'资料保存位置无法读取，未创建空资料库。',
  STORAGE_ACTIVE_UNAVAILABLE:'当前资料目录不可用。请接回原磁盘或检查访问权限后重新打开 WeAL。',
  STORAGE_DIRECTORY_REQUIRED:'请用系统目录对话框重新选择目标位置。',
  STORAGE_NESTED:'请选择 WeAL 正在使用的资料目录及之前备份之外的位置。',
  STORAGE_PENDING:'已有迁移安排，请先取消原安排。',
  STORAGE_BUSY:'目录对话框已经打开。',
  STORAGE_IO:'无法复制资料，请检查目标位置、可用空间和访问权限。'
};

function failure(code) { return Object.assign(Error(messages[code]),{code}); }
function fileExists(error) { return error.code !== 'ENOENT'; }
function isPath(value) {
  return typeof value === 'string' && path.isAbsolute(value) && path.normalize(value) === value &&
    !value.includes('\0') && Buffer.byteLength(value) <= 4096;
}
function inside(parent, candidate) {
  const relative = path.relative(parent,candidate);
  return !relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..'+path.sep));
}
function digest(value) { return createHash('sha256').update(value).digest('hex'); }
function identity(stats) { return {device:String(stats.dev),inode:String(stats.ino)}; }
function hasIdentity(stats, saved) {
  return String(stats.dev) === saved.device && String(stats.ino) === saved.inode;
}
function checkCancelled(signal) {
  if (signal?.aborted) throw failure('STORAGE_CANCELLED');
}

async function directory(location) {
  const stats = await fs.lstat(location,{bigint:true});
  if (!stats.isDirectory() || await fs.realpath(location) !== location) throw failure('STORAGE_LINK');
  return stats;
}

async function readSmall(file, maxBytes) {
  const handle = await fs.open(file,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || stats.size > maxBytes) throw failure('STORAGE_LOCATION_INVALID');
    const data = Buffer.alloc(maxBytes+1);
    const {bytesRead} = await handle.read(data);
    if (bytesRead !== stats.size) throw failure('STORAGE_LOCATION_INVALID');
    return data.subarray(0,bytesRead).toString('utf8');
  } finally { await handle.close(); }
}

function validId(value) {
  return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u.test(value);
}
function validIdentity(value) {
  return value && ['device','inode'].every(key=>typeof value[key] === 'string' && /^\d{1,32}$/u.test(value[key]));
}
function containerFor(parent,id) { return path.join(parent,'WeAL 数据-'+id); }
function locationFor(parent,id) { return path.join(containerFor(parent,id),'workspace'); }
function validActive(value) {
  return value === null || (value && validId(value.id) && isPath(value.directory) &&
    value.directory === locationFor(path.dirname(path.dirname(value.directory)),value.id));
}
function validPending(value) {
  return value === null || (value && validId(value.id) && isPath(value.parent) && validIdentity(value));
}
async function readLocator(file) {
  try {
    const locator = JSON.parse(await readSmall(file,32*1024));
    if (locator?.version !== 1 || !validActive(locator.active) || !validPending(locator.pending) ||
        (locator.previous !== null && !isPath(locator.previous)) ||
        (locator.lastError !== null && !Object.hasOwn(messages,locator.lastError)))
      throw failure('STORAGE_LOCATION_INVALID');
    return locator;
  } catch (error) {
    if (fileExists(error)) throw failure('STORAGE_LOCATION_INVALID');
    return {version:1,active:null,pending:null,previous:null,lastError:null};
  }
}

async function saveLocator(file,next) {
  const temporary = path.join(path.dirname(file),'.weal-locator-'+randomUUID()+'.tmp');
  const handle = await fs.open(temporary,'wx',0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify(next)+'\n');
      await handle.sync();
    } finally { await handle.close(); }
    await fs.rename(temporary,file);
    // Rename commits the pointer. Directory fsync may be unsupported for a volume.
    const parent = await fs.open(path.dirname(file),'r').catch(()=>null);
    if (parent) await parent.sync().catch(()=>{}).finally(()=>parent.close().catch(()=>{}));
  } finally { await fs.unlink(temporary).catch(()=>{}); }
}

async function ownedLocation(entry, owner) {
  const outer = path.dirname(entry.directory);
  await directory(outer);
  if (await readSmall(path.join(outer,ownerName),256) !== owner+':'+entry.id) throw failure('STORAGE_LOCATION_INVALID');
  await directory(entry.directory);
}

function sameFile(a,b) {
  return a.dev===b.dev && a.ino===b.ino && a.mode===b.mode && a.size===b.size &&
    a.mtimeNs===b.mtimeNs && a.ctimeNs===b.ctimeNs && a.nlink===b.nlink;
}

async function inventory(root,signal) {
  const rows = new Map();
  const pending = [''];
  let files = 0, bytes = 0;
  while (pending.length) {
    checkCancelled(signal);
    const relative = pending.pop(), filename = path.join(root,relative);
    const stats = await fs.lstat(filename,{bigint:true});
    if (stats.isDirectory()) {
      if (await fs.realpath(filename) !== filename) throw failure('STORAGE_LINK');
      const children = await fs.readdir(filename);
      for (const child of children) pending.push(path.join(relative,child));
    } else if (stats.isFile() && stats.nlink === 1n) {
      files++;
      bytes += Number(stats.size);
    } else {
      throw failure('STORAGE_LINK');
    }
    if (rows.size + pending.length >= maxEntries || !Number.isSafeInteger(bytes)) throw failure('STORAGE_LIMIT');
    rows.set(relative,stats);
  }
  return {rows,files,bytes};
}

function sameInventory(before,after) {
  if (before.rows.size !== after.rows.size) return false;
  for (const [name,stats] of before.rows) {
    const current = after.rows.get(name);
    if (!current || !sameFile(stats,current)) return false;
  }
  return true;
}

async function syncDirectory(location) {
  const handle = await fs.open(location,constants.O_RDONLY | constants.O_DIRECTORY);
  try { await handle.sync(); } finally { await handle.close(); }
}

async function readFileDigest(filename,expected,buffer,signal,report,destination) {
  checkCancelled(signal);
  if (await fs.realpath(path.dirname(filename)) !== path.dirname(filename)) throw failure('STORAGE_LINK');
  const input = await fs.open(filename,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const hash = createHash('sha256');
  try {
    if (!sameFile(expected,await input.stat({bigint:true}))) throw failure('STORAGE_CHANGED');
    const output = destination ? await fs.open(destination,'wx',0o600) : null;
    try {
      while (true) {
        checkCancelled(signal);
        const {bytesRead} = await input.read(buffer);
        if (!bytesRead) break;
        const chunk = buffer.subarray(0,bytesRead);
        hash.update(chunk);
        if (output) await output.writeFile(chunk);
        report(bytesRead);
      }
      if (!sameFile(expected,await input.stat({bigint:true}))) throw failure('STORAGE_CHANGED');
      if (output) {
        await output.chmod(Number(expected.mode & 0o700n));
        await output.utimes(new Date(Number(expected.atimeMs)),new Date(Number(expected.mtimeMs)));
        await output.sync();
      }
    } finally { await output?.close(); }
  } finally { await input.close(); }
  return hash.digest('hex');
}

const knownErrors = new Set(Object.keys(messages));
function ioCode(error,fallback) { return knownErrors.has(error.code) ? error.code : fallback; }

async function migrate(source,pending,owner,{signal,notify,publish}) {
  const target = locationFor(pending.parent,pending.id), outer = path.dirname(target);
  let outerIdentity, published = false;
  try {
    // Scan and close every file before Electron starts any database or scheduled work.
    notify({phase:'inventory',bytes:0,total_bytes:null,files:0,total_files:null});
    const initial = await inventory(source,signal);
    if (!hasIdentity(await directory(pending.parent),pending)) throw failure('STORAGE_DIRECTORY_REQUIRED');
    const volume = await fs.statfs(pending.parent,{bigint:true});
    if (volume.bsize * volume.bavail < BigInt(initial.bytes) + 16n * 1024n * 1024n) throw failure('STORAGE_SPACE');
    checkCancelled(signal);
    await fs.mkdir(outer,{mode:0o700});
    outerIdentity = identity(await directory(outer));
    const marker = await fs.open(path.join(outer,ownerName),'wx',0o600);
    try { await marker.writeFile(owner+':'+pending.id); await marker.sync(); }
    finally { await marker.close(); }
    const total = {total_bytes:initial.bytes,total_files:initial.files};
    let bytes = 0, files = 0;
    function show(phase) { notify({phase,...total,bytes,files}); }
    const hashes = new Map(), buffer = Buffer.allocUnsafe(chunkBytes);
    const directories = [];
    show('copying');
    for (const [relative,stats] of initial.rows) {
      checkCancelled(signal);
      const to = path.join(target,relative);
      if (stats.isDirectory()) {
        await fs.mkdir(to,{mode:0o700});
        directories.push([to,stats]);
        continue;
      }
      const from = path.join(source,relative);
      hashes.set(relative,await readFileDigest(from,stats,buffer,signal,count=>{bytes+=count;show('copying');},to));
      files++;
      show('copying');
    }

    bytes = 0;
    files = 0;
    show('verifying');
    // WAL, SHM and main database travel together in the same inventory.
    const copied = await inventory(target,signal);
    if (copied.rows.size !== initial.rows.size || copied.bytes !== initial.bytes) throw failure('STORAGE_VERIFY');
    for (const [relative,stats] of initial.rows) {
      const current = copied.rows.get(relative);
      if (!current || stats.isDirectory() !== current.isDirectory()) throw failure('STORAGE_VERIFY');
      if (stats.isDirectory()) continue;
      const expected = hashes.get(relative);
      const sourceHash = await readFileDigest(path.join(source,relative),stats,buffer,signal,()=>{});
      if (sourceHash !== expected) throw failure('STORAGE_CHANGED');
      const targetHash = await readFileDigest(path.join(target,relative),current,buffer,signal,count=>{bytes+=count;show('verifying');});
      if (targetHash !== expected) throw failure('STORAGE_VERIFY');
      files++;
      show('verifying');
    }

    // Persist the target tree before publishing the stable locator. Preserve only
    // owner permissions so the new store cannot expose more than the original.
    for (const [name,stats] of directories.reverse()) {
      checkCancelled(signal);
      await fs.utimes(name,new Date(Number(stats.atimeMs)),new Date(Number(stats.mtimeMs)));
      await fs.chmod(name,Number(stats.mode & 0o700n));
      await syncDirectory(name);
    }
    await syncDirectory(outer);
    await syncDirectory(pending.parent);
    await ownedLocation({directory:target,id:pending.id},owner);
    const finalCopy = await inventory(target,signal);
    if (finalCopy.rows.size !== copied.rows.size) throw failure('STORAGE_VERIFY');
    for (const [relative,stats] of copied.rows) {
      const current = finalCopy.rows.get(relative);
      if (!current || (stats.isFile() ? !sameFile(stats,current) :
        !current.isDirectory() || current.dev!==stats.dev || current.ino!==stats.ino)) throw failure('STORAGE_VERIFY');
    }
    try {
      if (!sameInventory(initial,await inventory(source,signal))) throw failure('STORAGE_CHANGED');
    } catch (error) { throw failure(ioCode(error,'STORAGE_CHANGED')); }
    checkCancelled(signal);
    await publish(target);
    published = true;
  } finally {
    // Never remove either an existing destination or the previous workspace.
    if (outerIdentity && !published) {
      const current = await directory(outer).catch(()=>null);
      if (current && hasIdentity(current,outerIdentity)) await fs.rm(outer,{recursive:true,force:true}).catch(()=>{});
    }
  }
}

class StorageControl {
  constructor(file,legacy,location,chooseDirectory) {
    this.file = file;
    this.legacy = legacy;
    this.location = location;
    this.chooseDirectory = chooseDirectory;
    this.choice = null;
    this.choosing = false;
    this.mutation = Promise.resolve();
  }
  supports(command) { return storageCommands.has(command); }
  status() {
    const location = this.location;
    return {directory:location.active?.directory ?? this.legacy,
      pending_directory:location.pending ? locationFor(location.pending.parent,location.pending.id) : null,
      previous_directory:location.previous,last_error:location.lastError ? messages[location.lastError] : null};
  }
  async choose() {
    if (this.choosing) throw failure('STORAGE_BUSY');
    this.choosing = true;
    this.choice = null;
    try {
      const selected = await this.chooseDirectory?.();
      if (!selected) return null;
      if (!isPath(selected)) throw failure('STORAGE_DIRECTORY_REQUIRED');
      const resolved = await fs.realpath(selected);
      const stat = await directory(resolved);
      this.choice = {parent:resolved,...identity(stat),expires:Date.now()+300000};
      return resolved;
    } finally { this.choosing = false; }
  }
  change(run) {
    const work = this.mutation.then(async()=>{
      const next = await run();
      await saveLocator(this.file,next);
      this.location = next;
      return this.status();
    });
    this.mutation = work.catch(()=>{});
    return work;
  }
  async plan(parent) {
    return this.change(async()=>{
      const selected = this.choice;
      if (!selected || selected.parent !== parent || selected.expires < Date.now()) throw failure('STORAGE_DIRECTORY_REQUIRED');
      this.choice = null;
      if (this.location.pending) throw failure('STORAGE_PENDING');
      const active = this.location.active;
      const forbidden = [this.legacy,active && path.dirname(active.directory),this.location.previous].filter(Boolean);
      if (forbidden.some(item=>inside(item,parent))) throw failure('STORAGE_NESTED');
      if (!hasIdentity(await directory(parent),selected)) throw failure('STORAGE_DIRECTORY_REQUIRED');
      return {...this.location,pending:{parent,device:selected.device,inode:selected.inode,id:randomUUID()},lastError:null};
    });
  }
  async call(command,args={}) {
    assert(this.supports(command),'Unknown storage command');
    switch (command) {
      case 'storage_location': return this.status();
      case 'choose_storage_directory': return this.choose();
      case 'plan_storage_migration': return this.plan(args.parent);
      case 'cancel_storage_migration': return this.change(()=>({...this.location,pending:null,lastError:null}));
    }
  }
}

async function prepareWorkspace(legacyWorkspace,{chooseDirectory,progress,signal}={}) {
  const profile = await fs.realpath(path.dirname(legacyWorkspace));
  const legacy = path.join(profile,path.basename(legacyWorkspace));
  const file = path.join(profile,locatorName), owner = digest(legacy);
  let locator = await readLocator(file);
  let current = locator.active?.directory ?? legacy;
  if (locator.active || locator.pending) {
    try {
      if (locator.active) await ownedLocation(locator.active,owner);
      else await directory(legacy);
    }
    catch { throw failure('STORAGE_ACTIVE_UNAVAILABLE'); }
  } else {
    await fs.mkdir(legacy,{recursive:true,mode:0o700});
    await directory(legacy);
  }

  const pending = locator.pending;
  if (pending) {
    try {
      if (inside(current,pending.parent)) throw failure('STORAGE_NESTED');
      await migrate(current,pending,owner,{signal,notify:value=>{try{progress?.(value);}catch{}},
        publish:async target=>{
          const next = {...locator,active:{directory:target,id:pending.id},previous:current,pending:null,lastError:null};
          await saveLocator(file,next);
          locator = next;
          current = target;
        }});
    } catch (error) {
      locator = {...locator,pending:null,lastError:ioCode(error,'STORAGE_IO')};
      await saveLocator(file,locator).catch(()=>{});
    }
  }
  return {directory:current,control:new StorageControl(file,legacy,locator,chooseDirectory)};
}

module.exports = {prepareWorkspace};

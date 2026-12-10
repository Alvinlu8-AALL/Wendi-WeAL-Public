'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash, createHmac, randomUUID} = require('node:crypto');
const {crc32, deflateRawSync} = require('node:zlib');
const {setImmediate: yieldControl} = require('node:timers/promises');

const importAccount = 'weal-local-imports';
const localMode = 'weal_local_archive';
const importMode = 'weal_local_import';
const snapshotMode = 'imported_snapshot';
const commands = new Set(['native_messages', 'history_sessions', 'history_contacts', 'history_messages',
  'browse_conversations', 'browse_messages', 'save_history_export', 'save_live_message_export',
  'clear_browse_cache', 'cancel_browse']);
const historyFormats = new Set(['json', 'csv', 'txt', 'html', 'md', 'jsonl', 'sql']);
const conversationFormats = new Set(['json', 'csv', 'txt', 'html', 'md', 'xlsx']);
const planFormats = new Set([...historyFormats,...conversationFormats]);
const planKinds = new Set(['text','image','voice','video','emoticon','file','link','forward','quote','transfer',
  'red_packet','call','location','contact','share','system','other']);
const exportColumns = ['id', 'conversation_id', 'sender_id', 'server_id', 'local_id', 'timestamp',
  'message_type', 'app_subtype', 'direction', 'source_kind', 'content_status', 'text'];
const maxExportRows = 50000;
const maxExportBytes = 32 * 1024 * 1024;
const timeoutMs = 10 * 60 * 1000;
const functionsInstalled = new WeakSet();
const messageId = /^(?:0|[1-9]\d{0,19}|-[1-9]\d{0,18})$/;
const error = code => Object.assign(new Error(code), {code});
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stamp = value => new Date(Math.max(0, value) * 1000).toISOString();

function cleanText(value, length = 16384) {
  return typeof value === 'string' ? value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').slice(0, length) : null;
}
function visibleText(value, type, length) {
  const text = cleanText(value, length);
  if (type !== 1 && /^(?:<\?xml\b|<\/?(?:msg|appmsg|sysmsg|refermsg|img|videomsg|voicemsg|emoji)(?:\s|[/>]))/i.test(text?.trimStart() || '')) return null;
  return text || null;
}
function serverId(value) {
  if (typeof value !== 'string' || !messageId.test(value)) return '';
  const numeric = BigInt(value);
  return numeric > 0xffffffffffffffffn || numeric < -0x8000000000000000n || numeric === 0n ? '' : value;
}
function timestamp(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.floor(time / 1000) : 0;
}
function nativeTypePart(value, offset) {
  if (typeof value !== 'string' || !/^[0-9]{1,20}$/.test(value)) return 0;
  return Number((BigInt(value) >> BigInt(offset)) & 0xffffffffn);
}
function projectIncoming(payload, account, chat) {
  let p;
  try { p = JSON.parse(payload); } catch { return null; }
  const message = p?.message;
  if (p?.account_id !== account || p?.route?.conversation !== chat || !Number.isInteger(message?.message_type)) return null;
  let body = typeof message.text === 'string' ? message.text : '';
  let sender = p.route.sender;
  if (chat.endsWith('@chatroom')) {
    const envelope = /^([A-Za-z0-9_.-]{1,128}):\r?\n/.exec(body);
    sender = envelope?.[1] ?? null;
    if (envelope) body = body.slice(envelope[0].length);
  }
  const metadata = typeof message.metadata === 'string' ? message.metadata : '';
  const subtype = message.message_type === 49
    ? Number(/<appmsg(?:\s[^<>]*)?>[\s\S]*?<type>\s*([0-9]{1,5})\s*<\/type>/i.exec(metadata.slice(0, 65536))?.[1] || 0) : 0;
  return JSON.stringify({sender:cleanText(sender, 256), body:visibleText(body, message.message_type),
    timestamp:timestamp(p.observed_at), observed_at:p.observed_at, type:message.message_type, subtype,
    self:cleanText(p.sender_id, 256), direction:sender ? (sender === p.sender_id ? 'self' : 'peer') : 'unknown',
    source:cleanText(p.source, 80)});
}

// These rows are already authored by WeAL. Current backfill entries provide the
// exact server ID, local ID, author and latest body for a previously saved row.
function sourceRows(unassigned) {
  if (unassigned) return `WITH rows AS (
    SELECT 'import:'||rowid AS id,chat AS conversation_id,NULL AS sender_id,'' AS server_id,0 AS local_id,
      rowid AS sequence,weal_history_timestamp(at) AS timestamp,kind AS message_type,0 AS app_subtype,
      weal_history_visible(body,kind,100000) AS text,'unknown' AS direction,'weal_local_import' AS source_kind
    FROM archive)`;
  return `WITH scope(account) AS (VALUES (?)),
    inbox AS MATERIALIZED (
      SELECT m.position,m.conversation,m.message_id,weal_history_incoming(m.payload,m.account,m.conversation) AS item
      FROM receive_messages m JOIN scope s ON m.account=s.account
    ),
    candidate AS (
      SELECT b.position,b.chat,r.record_key,details.value AS item,
        ROW_NUMBER() OVER (PARTITION BY b.chat,r.record_key ORDER BY b.position DESC) AS latest
      FROM scope s JOIN mac_backfill_batches b ON b.account=s.account
      CROSS JOIN json_each(b.batch, '$.rows') details
      JOIN mac_backfill_rows r ON r.account=b.account AND r.chat=b.chat
        AND r.record_key=CASE WHEN json_extract(details.value,'$.message.server_id') IS NOT NULL
          THEN 'server:'||json_extract(details.value,'$.message.server_id')
          ELSE 'local:'||json_extract(details.value,'$.message.timestamp')||':'||json_extract(details.value,'$.message.local_id') END
      WHERE json_extract(details.value,'$.content_digest')=r.digest AND json_extract(details.value,'$.username')=b.chat
    ),
    recovered AS (
      SELECT b.position,b.chat,b.record_key,b.item,
        weal_history_native_type(json_extract(b.item,'$.message.message_type'),0) AS type,
        weal_history_native_type(json_extract(b.item,'$.message.message_type'),32) AS subtype,
        json_extract(b.item,'$.message.sender_username') AS sender,identities.self
      FROM candidate b JOIN scope s LEFT JOIN receive_identities identities ON identities.account=s.account
      WHERE latest=1
    ),
    rows AS (
      SELECT 'live:'||position AS id,conversation AS conversation_id,json_extract(item,'$.sender') AS sender_id,
        message_id AS server_id,0 AS local_id,position AS sequence,json_extract(item,'$.timestamp') AS timestamp,
        json_extract(item,'$.type') AS message_type,json_extract(item,'$.subtype') AS app_subtype,
        json_extract(item,'$.body') AS text,json_extract(item,'$.direction') AS direction,'weal_live_observation' AS source_kind
      FROM inbox WHERE item IS NOT NULL
      UNION ALL
      SELECT 'backfill:'||json_extract(item,'$.id'),chat,sender,
        COALESCE(json_extract(item,'$.message.server_id'),''),CAST(json_extract(item,'$.message.local_id') AS INTEGER),
        r.position,json_extract(item,'$.message.timestamp'),r.type,r.subtype,
        weal_history_visible(json_extract(item,'$.message.text'),r.type,16384),
        CASE WHEN sender IS NULL OR self IS NULL THEN 'unknown' WHEN sender=self THEN 'self' ELSE 'peer' END,
        'weal_backfill_observation'
      FROM recovered r WHERE NOT EXISTS (
        SELECT 1 FROM inbox i WHERE i.item IS NOT NULL AND i.conversation=r.chat AND 'server:'||i.message_id=r.record_key
      )
      UNION ALL
      SELECT 'recovered:'||r.conversation||':'||r.message_id,r.conversation,
        CASE WHEN r.direction='outgoing' THEN id.self WHEN r.conversation NOT LIKE '%@chatroom' THEN r.conversation END,
        weal_history_server_id(r.message_id),0,0,weal_history_timestamp(r.at),r.kind,0,
        weal_history_visible(r.body,r.kind,16384),CASE WHEN r.direction='outgoing' THEN 'self' ELSE 'peer' END,
        'weal_recovered_observation'
      FROM receive_recovered_text r JOIN scope s ON r.account=s.account
      LEFT JOIN receive_identities id ON id.account=s.account
      WHERE NOT EXISTS (SELECT 1 FROM inbox i WHERE i.item IS NOT NULL AND i.conversation=r.conversation AND i.message_id=r.message_id)
        AND NOT EXISTS (SELECT 1 FROM recovered b WHERE b.chat=r.conversation AND b.record_key IN ('server:'||r.message_id,r.message_id))
    )`;
}

function number(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw error('INVALID_ARGUMENT');
  return value;
}
function optionalText(value, size) {
  if (value == null) return null;
  if (typeof value !== 'string' || value.includes('\0') || value.length > size) throw error('INVALID_ARGUMENT');
  return value.trim() || null;
}
function optionalTimestamp(value) { return value == null ? null : number(value, 0, 253402300800); }
function historyQuery(query = {}) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) throw error('INVALID_ARGUMENT');
  const from = optionalTimestamp(query.from), until = optionalTimestamp(query.until);
  if (from != null && until != null && from >= until) throw error('INVALID_ARGUMENT');
  return {chat:optionalText(query.conversation_id, 512), sender:optionalText(query.sender_id, 512),
    search:optionalText(query.search, 256), from, until,
    types:query.message_type == null ? [] : [number(query.message_type, 0, 0xffffffff)],
    appTypes:[], exactServer:null, cursor:optionalText(query.cursor, 1024), limit:number(query.limit ?? 60, 1, 100)};
}
function exportQuery(selection) {
  const query = selection?.query || {};
  const resolved = historyQuery({conversation_id:selection?.username, sender_id:query.sender_username,
    search:query.text, from:query.from_timestamp, until:query.until_timestamp});
  if (!resolved.chat) throw error('INVALID_ARGUMENT');
  for (const [key, value] of [['types',query.message_types],['appTypes',query.app_types]]) {
    if (value == null) continue;
    if (!Array.isArray(value) || value.length > 32) throw error('INVALID_ARGUMENT');
    resolved[key] = value.map(type => number(type, 0, 0xffffffff));
  }
  if (query.server_id != null) {
    resolved.exactServer = serverId(query.server_id);
    if (!resolved.exactServer) throw error('INVALID_ARGUMENT');
  }
  return resolved;
}
function filter(query, conversationSearch = false) {
  const rules = [], values = [];
  function add(clause, ...bind) { rules.push(clause); values.push(...bind); }
  if (query.chat) add('conversation_id=?', query.chat);
  if (query.chats?.length) add(`conversation_id IN (${query.chats.map(()=>'?').join(',')})`,...query.chats);
  if (query.sender) add('sender_id=?', query.sender);
  if (query.from != null) add('timestamp>=?', query.from);
  if (query.until != null) add('timestamp<?', query.until);
  if (query.exactServer) add('server_id=?', query.exactServer);
  if (query.search) {
    if (conversationSearch) add("instr(lower(conversation_id),lower(?)) OR instr(lower(COALESCE(text,'')),lower(?))", query.search, query.search);
    else add("instr(lower(COALESCE(text,'')),lower(?))", query.search);
  }
  for (const [column, list] of [['message_type',query.types],['app_subtype',query.appTypes]]) {
    if (list.length) add(`${column} IN (${list.map(() => '?').join(',')})`, ...list);
  }
  return {where:rules.length ? `WHERE ${rules.map(rule => '('+rule+')').join(' AND ')}` : '', values};
}
function scopeDigest(account, source, query, kind) {
  const {cursor,limit,...filters} = query;
  return hash([account, source, filters, kind]).slice(0, 24);
}
function seek(value, scope) {
  if (!value) return null;
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(value)) throw Error();
    const [key, time, id] = JSON.parse(Buffer.from(value, 'base64url').toString());
    if (key !== scope || typeof id !== 'string' || !id || id.length > 550) throw Error();
    return [number(time, -253402300800, 253402300800), id];
  } catch { throw error('INVALID_CURSOR'); }
}
function rowCursor(scope, row) { return Buffer.from(JSON.stringify([scope,row.timestamp,row.id])).toString('base64url'); }
function historyRow(row) {
  return {...row, content_status:row.content_status ?? (row.text == null ? 'metadata_only' : 'text')};
}
function richRow(row, mode) {
  return {...historyRow(row), schema_version:1, sender_name:null, identity_status:mode,
    local_id:String(row.local_id), sequence:String(row.sequence), message_type:String(row.message_type)};
}
function planKind(row) {
  if (row.message_type===49) return ({8:'emoticon',6:'file',5:'link',19:'forward',57:'quote',2000:'transfer',
    2001:'red_packet',3:'share',4:'share',33:'share',36:'share'})[row.app_subtype]??'other';
  return ({1:'text',3:'image',34:'voice',43:'video',62:'video',47:'emoticon',50:'call',48:'location',42:'contact',
    10000:'system',10002:'system'})[row.message_type]??'other';
}

class MacManagementHistory {
  constructor({backend, accountExists, consumeSaveTarget, snapshots}) {
    Object.assign(this, {backend, accountExists, consumeSaveTarget, snapshots});
    this.views = new Map();
    this.active = new Map();
  }
  supports(command) { return commands.has(command); }
  close() {
    for (const job of this.active.values()) job.canceled = true;
    this.views.clear();
  }
  db() {
    const {db} = this.backend();
    if (!functionsInstalled.has(db)) {
      db.function('weal_history_incoming', {deterministic:true}, projectIncoming);
      db.function('weal_history_timestamp', {deterministic:true}, timestamp);
      db.function('weal_history_visible', {deterministic:true}, visibleText);
      db.function('weal_history_server_id', {deterministic:true}, serverId);
      db.function('weal_history_native_type', {deterministic:true}, nativeTypePart);
      functionsInstalled.add(db);
    }
    return db;
  }
  archiveAccount() {
    const first = this.db().prepare('SELECT at FROM archive ORDER BY rowid LIMIT 1').get();
    return first ? {id:importAccount,label:'旧版 WeAL 手工导入',state:'registered',created_at:stamp(timestamp(first.at))} : null;
  }
  scope(accountId, sourceId = null, localOnly = false) {
    if (typeof accountId !== 'string' || !accountId) throw error('ACCOUNT_NOT_FOUND');
    const unassigned = accountId === importAccount;
    if (!(unassigned ? this.archiveAccount() : this.accountExists(accountId))) throw error('ACCOUNT_NOT_FOUND');
    const mode = unassigned ? importMode : localMode;
    const source = `${mode}-${hash(accountId).slice(0, 24)}`;
    const local = {accountId, unassigned, mode, source, sql:sourceRows(unassigned), bind:unassigned ? [] : [accountId]};
    if ((sourceId === source || localOnly || unassigned) && (sourceId == null || sourceId === source)) return local;
    const snapshots = this.snapshots?.(), headers = snapshots?.sources(accountId) ?? [];
    if (!headers.length && sourceId == null) return local;
    const aggregate=`snapshots-${hash([accountId,headers.map(header=>header.id)]).slice(0,24)}`;
    const selected=sourceId==null||sourceId===aggregate?null:headers.find(header=>header.id===sourceId);
    if (selected===undefined || localOnly || unassigned) throw error('SOURCE_NOT_FOUND');
    const sql=`WITH records AS MATERIALIZED (${snapshots.rowsSql('message',!!selected)}), rows AS (
      SELECT source_id||':'||json_extract(item,'$.id') AS id,json_extract(item,'$.conversation_id') AS conversation_id,
        json_extract(item,'$.sender_id') AS sender_id,json_extract(item,'$.server_id') AS server_id,
        json_extract(item,'$.local_id') AS local_id,json_extract(item,'$.sequence') AS sequence,
        json_extract(item,'$.timestamp') AS timestamp,json_extract(item,'$.message_type') AS message_type,
        json_extract(item,'$.app_subtype') AS app_subtype,json_extract(item,'$.text') AS text,
        'unknown' AS direction,'imported_snapshot' AS source_kind,json_extract(item,'$.content_status') AS content_status
      FROM records
    )`;
    return {accountId,unassigned:false,mode:snapshotMode,source:selected?.id??aggregate,sql,
      bind:selected?[accountId,selected.id]:[accountId],headers:selected?[selected]:headers,
      snapshots,snapshotId:selected?.id??null};
  }
  describe(scope) {
    if (scope.mode===snapshotMode) return scope.headers;
    const summary = this.db().prepare(`${scope.sql}
      SELECT count(*) AS messages,count(DISTINCT conversation_id) AS sessions,
        count(DISTINCT CASE WHEN direction='peer' THEN sender_id END) AS contacts,max(timestamp) AS observed
      FROM rows`).get(...scope.bind);
    if (!summary.messages) return [];
    return [{id:scope.source,account_id:scope.accountId,source_sha256:'',schema:scope.mode,
      label:scope.unassigned ? '旧版 WeAL 手工导入' : 'WeAL 本机保存记录',
      encryption:'本机 WeAL 数据库',message_count:summary.messages,session_count:summary.sessions,
      contact_count:summary.contacts,imported_at:stamp(summary.observed || 0),observed_at:stamp(summary.observed || 0),
      real_wechat_verified:false,historical_complete:false,data_mode:scope.mode}];
  }
  sources(accountId) {
    const local=this.scope(accountId,null,true);
    return [...this.describe(local),...(local.unassigned?[]:this.snapshots?.().sources(accountId)??[])];
  }
  openView(accountId, sourceId = null) {
    const {source, mode} = this.scope(accountId, sourceId);
    const id = randomUUID();
    this.views.set(id, {accountId, source, expires:Date.now()+timeoutMs});
    if (this.views.size > 64) this.views.delete(this.views.keys().next().value);
    return {id, source, mode};
  }
  context(scope, desktopView = true) {
    return {mode:scope.mode,account_id:scope.accountId,connection_revision:'0',
      generation:desktopView ? this.openView(scope.accountId,scope.source).id : hash([scope.accountId,scope.source]).slice(0,32),
      observed_at:new Date().toISOString(),
      sources:this.describe(scope),identity_status:scope.mode,
      query_strategy:scope.mode===snapshotMode ? 'encrypted_imported_snapshot' : 'local_weal_records',
      query_metrics:null,historical_complete:false};
  }
  async task(id, work) {
    if (id != null && (typeof id !== 'string' || !/^[a-z0-9-]{1,64}$/i.test(id))) throw error('INVALID_ARGUMENT');
    if (id && this.active.has(id)) throw error('BUSY');
    const job = {canceled:false};
    if (id) this.active.set(id,job);
    const check = () => {if (job.canceled) throw error('QUERY_CANCELED');};
    try { await yieldControl(); check(); return await work(check); }
    finally {if (id) this.active.delete(id);}
  }
  async call(command, args = {}) {
    if (command === 'cancel_browse') {
      const job = this.active.get(args.requestId);
      if (job) job.canceled = true;
      return null;
    }
    const view=command==='save_live_message_export'?this.views.get(args.viewId):null;
    const scope = this.scope(args.accountId,args.request?.source_id??args.sourceId??view?.source,
      ['native_messages','clear_browse_cache'].includes(command)||args.request?.mode===localMode);
    switch (command) {
      case 'native_messages': return this.nativeMessages(scope, args);
      case 'history_sessions': return this.sessions(scope);
      case 'history_contacts': return this.contacts(scope);
      case 'history_messages': return this.historyMessages(scope, historyQuery(args.query));
      case 'browse_conversations': case 'browse_messages': {
        const request = args.request;
        if (!request || !['imported_snapshot',localMode,importMode].includes(request.mode) ||
            (request.mode !== 'imported_snapshot' && request.mode !== scope.mode)) throw error('SOURCE_NOT_FOUND');
        const query = historyQuery(request.query);
        return this.task(request.request_id, () => command === 'browse_conversations'
          ? this.conversationPage(scope, query) : this.timeline(scope, query, request));
      }
      case 'save_history_export': return this.task(args.requestId, async check => {
        const summary = await this.export(scope, {...historyQuery(args.query),cursor:null}, args, historyFormats,check);
        return summary.bytes;
      });
      case 'save_live_message_export': {
        if (!view || view.accountId !== scope.accountId || view.source !== scope.source || view.expires < Date.now())
          throw error('SOURCE_NOT_FOUND');
        return this.task(args.requestId, check => this.export(scope,exportQuery(args.selection),args,conversationFormats,check));
      }
      case 'clear_browse_cache': {
        let removed = 0;
        for (const [id,view] of this.views) if (view.accountId === scope.accountId) {
          this.views.delete(id); removed++;
        }
        return removed;
      }
      default: throw error('FORBIDDEN');
    }
  }
  nativeMessages(scope, args) {
    const after = number(args.after ?? -1, -1, Number.MAX_SAFE_INTEGER);
    const limit = number(args.limit ?? 100, 1, 100);
    const info = {data:[],cursor:null,data_mode:'native_observations',historical_complete:false};
    if (scope.unassigned) return info;
    const db = this.db();
    const raw = db.prepare(`SELECT position,conversation,message_id,weal_history_incoming(payload,account,conversation) AS item
      FROM receive_messages WHERE account=? AND position>? ORDER BY position ${after === -1 ? 'DESC' : 'ASC'} LIMIT ?`)
      .all(scope.accountId, Math.max(0,after),limit);
    if (after === -1) raw.reverse();
    info.data = raw.filter(row=>row.item).map(row=>{
      const item = JSON.parse(row.item);
      const message = {native_message_id:row.message_id,message_type:item.type,text:item.body ?? ''};
      // Only the fixed local subtype marker is required for the existing preview selector.
      if (item.type === 49 && item.subtype === 8) message.metadata = '<msg><appmsg><type>8</type></appmsg></msg>';
      return {position:row.position,message_type:item.type,app_subtype:item.subtype || null,
        payload:{id:`live:${row.position}`,schema_version:3,account_id:scope.accountId,target_id:row.conversation,
          sender_id:item.self,observed_at:item.observed_at,source:item.source,
          route:{conversation:row.conversation,sender:item.sender,receiver:item.self},message}};
    });
    info.cursor = db.prepare('SELECT gaps,dropped FROM receive_intervals WHERE account=? ORDER BY start_after DESC LIMIT 1').get(scope.accountId) ?? null;
    return info;
  }
  contacts(scope) {
    if (scope.mode===snapshotMode) return this.snapshotDirectory(scope,'contact');
    return this.db().prepare(`${scope.sql}
      SELECT DISTINCT sender_id AS username,NULL AS nickname,NULL AS remark,NULL AS alias
      FROM rows WHERE direction='peer' AND sender_id IS NOT NULL ORDER BY username LIMIT 10000`).all(...scope.bind);
  }
  queryConversations(scope, query, cursor = null) {
    const {where,values} = filter(query,true);
    return this.db().prepare(`${scope.sql}, summaries AS (
      SELECT conversation_id AS id,text AS summary,timestamp,
        ROW_NUMBER() OVER (PARTITION BY conversation_id ORDER BY timestamp DESC,id DESC) AS last
      FROM rows ${where}
    ) SELECT id,id AS display_name,summary,timestamp,NULL AS historical_unread_count FROM summaries WHERE last=1
      ${cursor ? 'AND (timestamp,id)<(?,?)' : ''} ORDER BY timestamp DESC,id DESC LIMIT ?`)
      .all(...scope.bind,...values,...(cursor || []),query.limit+1);
  }
  sessions(scope) {
    if (scope.mode===snapshotMode) return this.snapshotDirectory(scope,'session');
    const query = {...historyQuery(),limit:9999};
    return this.queryConversations(scope,query).map(({id,summary,timestamp})=>({username:id,summary,timestamp,unread_count:null}));
  }
  snapshotDirectory(scope,kind) {
    const records = scope.snapshots.rowsSql(kind,!!scope.snapshotId);
    const columns = kind==='session'?['username','timestamp','summary','unread_count']:['username','nickname','remark','alias'];
    const order=kind==='session'?"json_extract(item,'$.timestamp') DESC,source_id":"source_id";
    return this.db().prepare(`WITH records AS MATERIALIZED (${records}), ranked AS (
      SELECT item,ROW_NUMBER() OVER(PARTITION BY json_extract(item,'$.username') ORDER BY ${order}) AS rank FROM records
    ) SELECT ${columns.map(column=>`json_extract(item,'$.${column}') AS ${column}`).join(',')}
      FROM ranked WHERE rank=1 ORDER BY ${kind==='session'?'timestamp DESC,username':'username'} LIMIT 10000`).all(...scope.bind);
  }
  directorySelection(scope, kind) {
    let sql, bind = [...scope.bind];
    if (kind === 'contact' && scope.mode === snapshotMode) {
      const records = scope.snapshots.rowsSql('contact',!!scope.snapshotId);
      sql = `WITH records AS MATERIALIZED (${records}), ranked AS (
        SELECT item,ROW_NUMBER() OVER(PARTITION BY json_extract(item,'$.username') ORDER BY source_id) AS rank
        FROM records
      ), directory AS (
        SELECT json_extract(item,'$.username') AS username,json_extract(item,'$.nickname') AS nickname,
          json_extract(item,'$.remark') AS remark,json_extract(item,'$.alias') AS alias FROM ranked WHERE rank=1
      )`;
    } else if (kind === 'contact') {
      sql = `${scope.sql}, directory AS (
        SELECT DISTINCT sender_id AS username,NULL AS nickname,NULL AS remark,NULL AS alias
        FROM rows WHERE direction='peer' AND sender_id IS NOT NULL
      )`;
    } else {
      sql = `${scope.sql}, latest AS (
        SELECT conversation_id AS username,text AS summary,timestamp,ROW_NUMBER() OVER (
          PARTITION BY conversation_id ORDER BY timestamp DESC,id DESC) AS rank FROM rows
      )`;
      if (scope.mode === snapshotMode) {
        const sessions = scope.snapshots.rowsSql('session',!!scope.snapshotId);
        sql += `, imported AS MATERIALIZED (${sessions}), metadata AS (
          SELECT json_extract(item,'$.username') AS username,json_extract(item,'$.summary') AS summary,
            json_extract(item,'$.timestamp') AS timestamp,json_extract(item,'$.unread_count') AS unread_count,
            ROW_NUMBER() OVER (PARTITION BY json_extract(item,'$.username')
              ORDER BY json_extract(item,'$.timestamp') DESC,source_id) AS rank FROM imported
        ), directory AS (
          SELECT m.username,CASE WHEN r.timestamp > m.timestamp THEN r.summary ELSE m.summary END AS summary,
            max(m.timestamp,coalesce(r.timestamp,m.timestamp)) AS timestamp,m.unread_count
          FROM metadata m LEFT JOIN latest r ON r.username=m.username AND r.rank=1 WHERE m.rank=1
          UNION ALL
          SELECT r.username,r.summary,r.timestamp,NULL AS unread_count FROM latest r WHERE r.rank=1
            AND NOT EXISTS (SELECT 1 FROM metadata m WHERE m.username=r.username AND m.rank=1)
        )`;
        bind = bind.concat(scope.bind);
      } else {
        sql += `, directory AS (
          SELECT username,summary,timestamp,NULL AS unread_count FROM latest WHERE rank=1
        )`;
      }
    }
    return {sql,bind};
  }
  directoryPage(scope, kind, args) {
    const search = optionalText(args.search_query,256), limit = number(args.limit ?? 100,1,100);
    const order = kind === 'session' ? 'timestamp DESC, username' : 'username';
    const key = scopeDigest(scope.accountId,scope.source,{search},'http-'+kind);
    const cursor = seek(optionalText(args.cursor,1024),key);
    const values = [], rules = [];
    const {sql,bind} = this.directorySelection(scope,kind);
    if (search) {
      const columns = kind === 'session' ? ['username','summary'] : ['username','nickname','remark','alias'];
      rules.push('('+columns.map(column=>`instr(lower(coalesce(${column},'')),lower(?))`).join(' OR ')+')');
      values.push(...columns.map(()=>search));
    }
    if (cursor) {
      if (kind === 'session') {
        rules.push('(timestamp<? OR (timestamp=? AND username>?))');
        values.push(cursor[0],cursor[0],cursor[1]);
      } else {
        rules.push('username>?');
        values.push(cursor[1]);
      }
    }
    const rows = this.db().prepare(`${sql} SELECT * FROM directory ${rules.length ? 'WHERE '+rules.join(' AND ') : ''}
      ORDER BY ${order} LIMIT ?`).all(...bind,...values,limit+1);
    const data = rows.slice(0,limit), edge = data.at(-1);
    return {data,next_cursor:rows.length>limit ? rowCursor(key,{id:edge.username,timestamp:edge.timestamp??0}) : null};
  }
  httpConversationPage(scope, query) {
    const key = scopeDigest(scope.accountId,scope.source,query,'http-conversations');
    const cursor = seek(query.cursor,key);
    const source = this.directorySelection(scope,'session');
    if (scope.mode===snapshotMode) {
      const contacts = this.directorySelection(scope,'contact');
      source.sql += `, contact_rows AS (${contacts.sql} SELECT username,nickname,remark FROM directory)`;
      source.bind.push(...contacts.bind);
    } else source.sql += `, contact_rows AS (SELECT NULL AS username,NULL AS nickname,NULL AS remark WHERE 0)`;
    const {where,values} = filter({...query,chat:null,search:null});
    const matching = where
      ? `AND EXISTS (SELECT 1 FROM rows ${where} AND conversation_id=s.username)`
      : '';
    const data = this.db().prepare(`${source.sql}, summaries AS (
      SELECT s.username AS id,coalesce(nullif(c.remark,''),nullif(c.nickname,''),s.username) AS display_name,
        s.summary,s.timestamp,CAST(s.unread_count AS TEXT) AS historical_unread_count
      FROM directory s LEFT JOIN contact_rows c ON c.username=s.username
      WHERE (? IS NULL OR s.username=?) ${matching}
    ) SELECT * FROM summaries
      WHERE (? IS NULL OR instr(lower(id),lower(?)) OR instr(lower(display_name),lower(?)))
        ${cursor ? 'AND (timestamp<? OR (timestamp=? AND id>?))' : ''}
      ORDER BY timestamp DESC,id LIMIT ?`)
      .all(...source.bind,query.chat,query.chat,...values,query.search,query.search,query.search,
        ...(cursor ? [cursor[0],cursor[0],cursor[1]] : []),query.limit+1);
    const items = data.slice(0,query.limit).map(row=>({...row,
      identity_status:row.id.startsWith('table:')?'unresolved':'local_identifier'}));
    return {data:items,next_cursor:data.length>query.limit ? rowCursor(key,items.at(-1)) : null,
      context:this.context(scope,false)};
  }
  readHttpBrowse(account, kind, request) {
    const scope = this.scope(account,request.source_id??null,request.mode===localMode);
    if (scope.mode !== request.mode) throw error('SOURCE_NOT_FOUND');
    const query = historyQuery(request.query);
    if (kind==='conversations') return this.httpConversationPage(scope,query);
    const page=this.timeline(scope,query,request,false);
    if (scope.mode===snapshotMode) {
      const senders = [...new Set(page.data.map(row=>row.sender_id).filter(Boolean))];
      if (senders.length) {
        const {sql,bind}=this.directorySelection(scope,'contact');
        const names = new Map(this.db().prepare(`${sql} SELECT username,coalesce(nullif(remark,''),nullif(nickname,'')) AS name
          FROM directory WHERE username IN (${senders.map(()=>'?').join(',')})`).all(...bind,...senders)
          .map(row=>[row.username,row.name]));
        for (const row of page.data) row.sender_name=names.get(row.sender_id)??null;
      }
    }
    for (const row of page.data) {
      row.identity_status=row.conversation_id.startsWith('table:')?'unresolved':'local_identifier';
    }
    return page;
  }
  conversationPage(scope, query) {
    const key = scopeDigest(scope.accountId,scope.source,query,'conversations');
    const rows = this.queryConversations(scope,query,seek(query.cursor,key));
    const next = rows.length > query.limit;
    const data = rows.slice(0,query.limit).map(row=>({...row,identity_status:scope.mode}));
    return {data,next_cursor:next ? rowCursor(key,data.at(-1)) : null,context:this.context(scope)};
  }
  select(scope, query) {
    const {where,values} = filter(query);
    return {sql:`${scope.sql}, selected AS (SELECT * FROM rows ${where})`, args:[...scope.bind,...values]};
  }
  historyMessages(scope, query) {
    const key = scopeDigest(scope.accountId,scope.source,query,'history');
    const after = seek(query.cursor,key);
    const selected = this.select(scope,query);
    const rows = this.db().prepare(`${selected.sql} SELECT * FROM selected ${after ? 'WHERE (timestamp,id)<(?,?)' : ''}
      ORDER BY timestamp DESC,id DESC LIMIT ?`).all(...selected.args,...(after || []),query.limit+1);
    const data = rows.slice(0,query.limit).map(historyRow);
    return {data,next_cursor:rows.length>query.limit ? rowCursor(key,data.at(-1)) : null,
      source_ids:scope.headers?.map(header=>header.id)??[scope.source],data_mode:scope.mode,historical_complete:false};
  }
  timeline(scope, query, request, desktopView = true) {
    if (!query.chat || !['latest','older','newer','around'].includes(request.direction)) throw error('INVALID_ARGUMENT');
    const key = scopeDigest(scope.accountId,scope.source,query,'timeline');
    const selected = this.select(scope,query), db = this.db();
    const find = (predicate, order, fields, limit) => db.prepare(`${selected.sql} SELECT * FROM selected ${predicate}
      ORDER BY timestamp ${order},id ${order} LIMIT ?`).all(...selected.args,...fields,limit);
    const cursor = seek(query.cursor,key);
    let rows;
    if (request.direction === 'around') {
      const anchorId = optionalText(request.anchor_id,550), time = optionalTimestamp(request.anchor_timestamp);
      if (cursor || (!anchorId && time == null)) throw error('INVALID_ARGUMENT');
      const anchor = anchorId ? db.prepare(`${selected.sql} SELECT id,timestamp FROM selected WHERE id=?`).get(...selected.args,anchorId) : null;
      if (anchorId && !anchor) throw error('MESSAGE_NOT_FOUND');
      const anchorKey = anchor ? [anchor.timestamp,anchor.id] : [time,''];
      const before = find('WHERE (timestamp,id)<(?,?)','DESC',anchorKey,Math.floor(query.limit/2)).reverse();
      const after = find('WHERE (timestamp,id)>=(?,?)','ASC',anchorKey,query.limit-before.length);
      rows = before.concat(after);
    } else if (request.direction === 'latest' && !cursor) rows = find('','DESC',[],query.limit).reverse();
    else if (request.direction === 'older' && cursor) rows = find('WHERE (timestamp,id)<(?,?)','DESC',cursor,query.limit).reverse();
    else if (request.direction === 'newer' && cursor) rows = find('WHERE (timestamp,id)>(?,?)','ASC',cursor,query.limit);
    else throw error('INVALID_CURSOR');
    const edge = (op, row) => row && db.prepare(`${selected.sql} SELECT 1 FROM selected WHERE (timestamp,id)${op}(?,?) LIMIT 1`)
      .get(...selected.args,row.timestamp,row.id) ? rowCursor(key,row) : null;
    return {data:rows.map(row=>richRow(row,scope.mode)),older_cursor:edge('<',rows[0]),newer_cursor:edge('>',rows.at(-1)),context:this.context(scope,desktopView)};
  }
  async export(scope, query, args, allowed, check) {
    if (!allowed.has(args.format)) throw error('INVALID_ARGUMENT');
    if (!this.consumeSaveTarget) throw error('SAVE_PATH_REQUIRED');
    const target = await this.consumeSaveTarget({path:args.path,format:args.format});
    if (!target || !path.isAbsolute(target) || path.extname(target)!=='.'+args.format) throw error('SAVE_PATH_REQUIRED');
    check();
    const selected = this.select(scope,query);
    const rows = this.db().prepare(`${selected.sql} SELECT * FROM selected ORDER BY timestamp,id LIMIT ?`).iterate(...selected.args,maxExportRows+1);
    const output = await renderExport(rows,args.format,scope,check);
    check();
    await publish(target,output.bytes,check);
    return {rows:output.rows,pages:output.rows ? Math.ceil(output.rows/100) : 0,bytes:output.bytes.length,
      source_count:output.rows ? scope.headers?.length??1 : 0,media_written:0,complete_selected_range:true,complete_local_selection:true,
      complete_server_directory:false,cross_page_snapshot:false,historical_complete:false};
  }
  preparePlanExport(accountId,sourceId,{from,until,options,privacyKey},check) {
    const scope=this.scope(accountId,sourceId);
    const {conversations,keyword,deduplicate,message_kinds}=options.filter;
    const selected=this.select(scope,{...historyQuery({from,until,search:keyword}),chats:conversations});
    const matches=this.db().prepare(`${selected.sql} SELECT * FROM selected ORDER BY timestamp,id LIMIT 500001`).iterate(...selected.args);
    const kinds=new Set(message_kinds),seen=new Set(),rows=[];
    const alias=value=>value?`匿名-${createHmac('sha256',privacyKey).update(String(value)).digest('hex').slice(0,16)}`:value;
    const digest=createHash('sha256').update(JSON.stringify([scope.source,scope.mode,scope.headers??null]));
    let total=0,scanned=0;
    for(const row of matches) {
      if (++scanned>500000) throw error('EXPORT_LIMIT');
      if (kinds.size&&!kinds.has(planKind(row))) continue;
      if (deduplicate&&row.server_id&&row.server_id!=='0') {
        const key=hash([row.conversation_id,row.sender_id,row.server_id,row.timestamp,row.message_type,row.app_subtype,row.text]);
        if (seen.has(key)) continue;
        seen.add(key);
      }
      if (options.redact_identifiers) {
        for (const field of ['id','conversation_id','sender_id','server_id']) row[field]=alias(row[field]);
        row.local_id=0;row.sequence=0;
      }
      if (options.omit_text&&row.text!=null) {row.text=null;row.content_status='text_omitted';}
      else if (row.text!=null) for(const [original,replacement] of options.replacements) {
        if (Buffer.byteLength(row.text)>maxExportBytes) throw error('EXPORT_LIMIT');
        const count=row.text.split(original).length-1;
        if (Buffer.byteLength(row.text)+count*Math.max(0,Buffer.byteLength(replacement)-Buffer.byteLength(original))>maxExportBytes)
          throw error('EXPORT_LIMIT');
        row.text=row.text.replaceAll(original,()=>replacement);
      }
      const encoded=JSON.stringify(row);
      total+=Buffer.byteLength(encoded);
      if (total>maxExportBytes||rows.length>=maxExportRows) throw error('EXPORT_LIMIT');
      digest.update(encoded).update('\n');rows.push(row);
    }
    check();
    const metadata=options.redact_identifiers?{...scope,accountId:alias(scope.accountId)}:scope;
    return {digest:digest.digest('hex'),count:rows.length,mode:scope.mode,
      render:format=>{
        if (!planFormats.has(format)) throw error('INVALID_ARGUMENT');
        return renderExport(rows,format,metadata,check);
      }};
  }
  freezeCaptureSource(accountId,{sourceId,viewId,from,until},check) {
    if (sourceId!=null&&viewId!=null) throw error('INVALID_ARGUMENT');
    if (viewId!=null) {
      const view=this.views.get(viewId);
      if (!view||view.accountId!==accountId||view.expires<Date.now()) throw error('SOURCE_NOT_FOUND');
      sourceId=view.source;
    }
    if (typeof sourceId!=='string'||!sourceId) throw error('SOURCE_NOT_FOUND');
    const scope=this.scope(accountId,sourceId);
    const sources=this.describe(scope);
    if (sources.length!==1||sources[0].id!==sourceId) throw error('SOURCE_NOT_FOUND');
    const query=this.select(scope,historyQuery({from,until}));
    const reader=this.db().prepare(`${query.sql} SELECT * FROM selected ORDER BY timestamp,id LIMIT ?`);
    const rows=[];
    let bytes=0;
    for (const row of reader.iterate(...query.args,maxExportRows+1)) {
      const record=historyRow(row);
      bytes+=Buffer.byteLength(JSON.stringify(record))+1;
      if (bytes>maxExportBytes||rows.length>=maxExportRows) throw error('EXPORT_LIMIT');
      rows.push(record);
    }
    check();
    return {source:sources[0],rows};
  }
}

const xml = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'')
  .replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const csv = (value, identifier) => {
  const original = String(value ?? '');
  const textCell = (identifier && /^\d+$/.test(original)) || /^[ \t\r\n\uFEFF]*[=+@-]|^[\t\r]/.test(original);
  const safe = textCell ? "'"+original : original;
  return '"'+safe.replace(/"/g,'""')+'"';
};
function sqlValue(value) {
  if (value == null) return 'NULL';
  if (typeof value === 'number') return String(value);
  const text = String(value);
  return text.includes('\0') ? `CAST(X'${Buffer.from(text).toString('hex')}' AS TEXT)` : "'"+text.replace(/'/g,"''")+"'";
}
const md = value => xml(value).replace(/[\\`*_{}\[\]()#+|!-]/g,'\\$&').replace(/\r?\n/g,' ');

async function renderExport(rows, format, scope, check) {
  const fragments = [];
  let count = 0, size = 0;
  function add(text) {
    size += Buffer.byteLength(text);
    if (size > maxExportBytes) throw error('EXPORT_LIMIT');
    fragments.push(text);
  }
  const meta = {product:'WeAL',account_id:scope.accountId,data_mode:scope.mode,historical_complete:false,
    ...(scope.archive?{archive:scope.archive}:{})};
  const table = {
    csv:()=>'\uFEFF'+exportColumns.join(',')+'\r\n',
    txt:()=>exportColumns.join('\t')+'\n',
    html:()=>`<!doctype html><html><meta charset="utf-8"><title>WeAL 本机记录</title><h1>WeAL 本机记录</h1><p>${scope.mode}</p><table><thead><tr>${exportColumns.map(c=>'<th>'+c+'</th>').join('')}</tr></thead><tbody>`,
    md:()=>`# WeAL 本机记录\n\n${scope.mode}\n\n|${exportColumns.join('|')}|\n|${exportColumns.map(()=>'---').join('|')}|\n`,
    json:()=>JSON.stringify(meta).slice(0,-1)+',"messages":[',
    sql:()=>`BEGIN TRANSACTION;\nCREATE TABLE weal_export_source(data_mode TEXT NOT NULL,historical_complete INTEGER NOT NULL);\nINSERT INTO weal_export_source VALUES(${sqlValue(scope.mode)},0);\nCREATE TABLE weal_local_messages(${exportColumns.map(column=>column+(['timestamp','message_type','app_subtype','local_id'].includes(column)?' INTEGER':' TEXT')).join(',')});\n`,
    xlsx:()=>`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>${sheetRow(exportColumns,1)}`
  };
  if (table[format]) add(table[format]());
  for (const raw of rows) {
    if (++count > maxExportRows) throw error('EXPORT_LIMIT');
    const row = historyRow(raw), values = exportColumns.map(column => row[column]);
    switch (format) {
      case 'json': add((count===1?'':',')+JSON.stringify(row)); break;
      case 'jsonl': add(JSON.stringify({...meta,message:row})+'\n'); break;
      case 'csv': add(values.map((value,index)=>csv(value,['server_id','local_id'].includes(exportColumns[index]))).join(',')+'\r\n'); break;
      case 'txt': add(values.map(value=>String(value??'').replace(/[\t\r\n]+/g,' ')).join('\t')+'\n'); break;
      case 'html': add('<tr>'+values.map(value=>'<td>'+xml(value)+'</td>').join('')+'</tr>'); break;
      case 'md': add('|'+values.map(md).join('|')+'|\n'); break;
      case 'sql': add('INSERT INTO weal_local_messages VALUES('+values.map(sqlValue).join(',')+');\n'); break;
      case 'xlsx': add(sheetRow(values,count+1)); break;
    }
    if (count % 100 === 0) {await yieldControl();check();}
  }
  const suffix = {json:']}\n',html:'</tbody></table></html>',sql:'COMMIT;\n',
    xlsx:`</sheetData><autoFilter ref="A1:${String.fromCharCode(64+exportColumns.length)}${count+1}"/></worksheet>`};
  if (suffix[format]) add(suffix[format]);
  const bytes = format === 'xlsx' ? workbook(fragments.join('')) : Buffer.from(fragments.join(''));
  if (bytes.length > maxExportBytes) throw error('EXPORT_LIMIT');
  return {bytes,rows:count};
}

function sheetRow(values,index) {
  const cells = values.map((value, column)=>`<c r="${String.fromCharCode(65+column)}${index}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`);
  return `<row r="${index}">${cells.join('')}</row>`;
}
function workbook(sheet) {
  const ns = 'http://schemas.openxmlformats.org';
  const files = {
    '[Content_Types].xml':`<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    '_rels/.rels':`<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml':`<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets><sheet name="WeAL" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':`<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml':sheet
  };
  return zipEntries(files);
}
function zipEntries(files) {
  const content = [], directory = [];
  let offset = 0;
  for (const [key,value] of Object.entries(files)) {
    const name = Buffer.from(key), plain = Buffer.from(value), packed = deflateRawSync(plain);
    const local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);local.writeUInt16LE(33,12);
    local.writeUInt32LE(crc32(plain),14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(plain.length,22);local.writeUInt16LE(name.length,26);
    entry.writeUInt32LE(0x02014b50);entry.writeUInt16LE(20,4);local.copy(entry,6,4,28);entry.writeUInt32LE(offset,42);
    content.push(local,name,packed);directory.push(entry,name);offset+=local.length+name.length+packed.length;
  }
  const archiveDirectory = Buffer.concat(directory), end = Buffer.alloc(22), count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(count,8);end.writeUInt16LE(count,10);
  end.writeUInt32LE(archiveDirectory.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...content,archiveDirectory,end]);
}
async function publish(destination, bytes, check) {
  const temp = `${destination}.${randomUUID()}.weal-partial`;
  let handle;
  try {
    handle = await fs.open(temp,'wx',0o600);
    await handle.writeFile(bytes);await handle.sync();await handle.close();handle=null;
    check();
    try {await fs.link(temp,destination);} catch {throw error('EXPORT_DESTINATION_EXISTS_OR_DENIED');}
  } catch (cause) {
    if (cause.code && !/^E[A-Z]+$/.test(cause.code)) throw cause;
    throw error('EXPORT_WRITE_FAILED');
  } finally {
    if (handle) await handle.close().catch(()=>{});
    await fs.rm(temp,{force:true}).catch(()=>{});
  }
}

module.exports = {MacManagementHistory, importAccount, planFormats, planKinds, planKind, publish, renderExport, zipEntries};

"""Scoped memory storage. Never opens native WeChat or credential files."""
import hashlib,json,re,sqlite3,time,uuid,os,tempfile
from pathlib import Path
from retrieval import terms,search_plan,rank_matches,excerpt,model_observation


# Model context and automatic summaries skip both sides of a forgotten source
# turn. The original rows stay available in the operator's local history search.
_CONTEXT_VISIBLE = """NOT EXISTS (
    SELECT 1 FROM messages AS u
    JOIN suppressed_sources AS s
      ON s.conversation_id=u.conversation_id AND s.message_id=u.id
    WHERE u.conversation_id=m.conversation_id AND u.external_id=m.external_id
      AND u.role='user' AND u.sender=m.sender
)"""
_AFTER_RESET = """m.rowid>max(
    (SELECT recent_after FROM conversations WHERE id=?),
    coalesce((SELECT after_row FROM sender_cutoffs WHERE conversation_id=? AND sender=?),0))"""

def text(value,limit=16000):
    if not isinstance(value,str) or not value.strip() or len(value)>limit or "\0" in value: raise ValueError('invalid_text')
    return value

def cutoff_clause(column,as_of):
    if as_of is None:return '',()
    if type(as_of) is not int or not 0<=as_of<=2**53-1:raise ValueError('invalid_time')
    return ' AND '+column+'<=?',(as_of,)

class Store:
    def __init__(self,file):
        file=Path(file);file.parent.mkdir(parents=True,exist_ok=True)
        self.db=sqlite3.connect(file,timeout=5);self.db.row_factory=sqlite3.Row
        self.db.execute('PRAGMA foreign_keys=ON');self.db.execute('PRAGMA journal_mode=WAL');self.db.execute('PRAGMA busy_timeout=5000')
        version=self.db.execute('PRAGMA user_version').fetchone()[0]
        if version>7: self.db.close();raise ValueError('newer_schema')
        if version==0:
            tables=self.db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            if tables: self.db.close();raise ValueError('unknown_schema')
            try:self.db.executescript('BEGIN;'+Path(__file__).with_name('schema.sql').read_text(encoding='utf-8')+'COMMIT;')
            except Exception:self.db.rollback();self.db.close();raise
        if version<=1:
            if version==1:self.backup(str(file)+'.before-v2-'+uuid.uuid4().hex+'.bak')
            with self.db:
                self.db.execute('CREATE TABLE IF NOT EXISTS sender_cutoffs(conversation_id TEXT NOT NULL REFERENCES conversations(id),sender TEXT NOT NULL,after_row INTEGER NOT NULL,PRIMARY KEY(conversation_id,sender))')
                self.db.execute('PRAGMA user_version=2')
        if version<=2:
            if version in (1,2):self.backup(str(file)+'.before-v3-'+uuid.uuid4().hex+'.bak')
            with self.db:
                self.db.execute("ALTER TABLE summaries ADD COLUMN sender TEXT NOT NULL DEFAULT ''")
                self.db.execute("ALTER TABLE summaries ADD COLUMN source_json TEXT NOT NULL DEFAULT '[]'")
                self.db.execute('PRAGMA user_version=3')
        if version<=3:
            if version in (1,2,3):self.backup(str(file)+'.before-v4-'+uuid.uuid4().hex+'.bak')
            with self.db:
                self.db.execute("CREATE TABLE IF NOT EXISTS participants(conversation_id TEXT NOT NULL REFERENCES conversations(id),sender TEXT NOT NULL,name TEXT NOT NULL,PRIMARY KEY(conversation_id,sender))")
                self.db.execute('PRAGMA user_version=4')
        if version<=4:
            if version in (1,2,3,4):self.backup(str(file)+'.before-v5-'+uuid.uuid4().hex+'.bak')
            with self.db:
                self.db.execute("CREATE TABLE IF NOT EXISTS memory_links(conversation_id TEXT NOT NULL,memory_id TEXT NOT NULL,target_id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind='possible_update'),PRIMARY KEY(memory_id,target_id),FOREIGN KEY(conversation_id,memory_id) REFERENCES memories(conversation_id,id) ON DELETE CASCADE,FOREIGN KEY(conversation_id,target_id) REFERENCES memories(conversation_id,id) ON DELETE CASCADE)")
                self.db.execute('PRAGMA user_version=5')
        if version<=5:
            if version in (1,2,3,4,5):self.backup(str(file)+'.before-v6-'+uuid.uuid4().hex+'.bak')
            with self.db:
                self.db.execute("CREATE TABLE IF NOT EXISTS reply_languages(conversation_id TEXT NOT NULL,sender TEXT NOT NULL,mid TEXT NOT NULL,locale TEXT NOT NULL CHECK(locale IN ('zh-Hans','zh-Hant','en','ja')),PRIMARY KEY(conversation_id,sender),FOREIGN KEY(conversation_id,mid) REFERENCES messages(conversation_id,id) ON DELETE CASCADE)")
                self.db.execute('PRAGMA user_version=6')
        if version<=6:
            if version==6:self.backup(str(file)+'.before-v7-'+uuid.uuid4().hex+'.bak')
            with self.db:
                self.db.execute('BEGIN IMMEDIATE')
                self.db.execute('ALTER TABLE reply_languages RENAME TO reply_languages_v6')
                self.db.execute("CREATE TABLE IF NOT EXISTS reply_languages(conversation_id TEXT NOT NULL,sender TEXT NOT NULL,mid TEXT NOT NULL,locale TEXT NOT NULL CHECK(locale IN ('zh-Hans','zh-Hant','en','ja','en-GB','en-US','ko')),PRIMARY KEY(conversation_id,sender),FOREIGN KEY(conversation_id,mid) REFERENCES messages(conversation_id,id) ON DELETE CASCADE)")
                self.db.execute('INSERT INTO reply_languages SELECT * FROM reply_languages_v6')
                self.db.execute('DROP TABLE reply_languages_v6')
                self.db.execute('PRAGMA user_version=7')
    def reply_language(self,cid,sender,since=None):
        self._space(cid);text(sender,128)
        row=self.db.execute('SELECT r.locale FROM reply_languages r JOIN messages m ON m.conversation_id=r.conversation_id AND m.id=r.mid WHERE r.conversation_id=? AND r.sender=? AND m.at>=?',(cid,sender,since or 0)).fetchone()
        return row['locale'] if row else ('zh-Hans' if since is None else None)
    def set_reply_language(self,cid,sender,mid,locale,revision):
        if locale not in ('zh-Hans','zh-Hant','en','ja','en-GB','en-US','ko'):raise ValueError('invalid_locale')
        with self.db:
            if self.revision(cid)!=revision:raise ValueError('stale_revision')
            if not self.db.execute("""SELECT 1 FROM messages AS m WHERE m.conversation_id=? AND m.id=? AND m.sender=? AND m.role='user' AND m.status='received' AND m.rowid>max((SELECT recent_after FROM conversations WHERE id=?),coalesce((SELECT after_row FROM sender_cutoffs WHERE conversation_id=? AND sender=?),0)) AND """+_CONTEXT_VISIBLE,(cid,mid,sender,cid,cid,sender)).fetchone():raise ValueError('invalid_source')
            self.db.execute('INSERT OR REPLACE INTO reply_languages VALUES(?,?,?,?)',(cid,sender,mid,locale))
    def close(self):self.db.close()
    def probe_write(self):
        # Verify the live write lock without inserting or changing any record.
        self.db.execute('BEGIN IMMEDIATE')
        try:return {'writable':True}
        finally:self.db.rollback()
    def _space(self,cid):
        row=self.db.execute('SELECT * FROM conversations WHERE id=?',(text(cid,64),)).fetchone()
        if row is None:raise ValueError('missing_space')
        return row
    def open_space(self,account,kind,chat):
        if kind not in ('private','group'):raise ValueError('invalid_kind')
        cid=hashlib.sha256(json.dumps([text(account,127),kind,text(chat,127)],ensure_ascii=True).encode()).hexdigest()
        with self.db:self.db.execute('INSERT OR IGNORE INTO conversations(id,kind,created_at) VALUES(?,?,?)',(cid,kind,int(time.time()*1000)))
        return cid
    def append(self,cid,external_id,role,sender,content,at,status,image_description='',expected_revision=None):
        self._space(cid)
        if role not in ('user','assistant') or (role=='user' and status!='received') or (role=='assistant' and status!='draft'):raise ValueError('invalid_state')
        if type(at) is not int or at<0:raise ValueError('invalid_time')
        if not isinstance(image_description,str) or len(image_description)>4000:raise ValueError('invalid_image')
        args=(text(external_id,128),role,text(sender,128),text(content),image_description,at,status)
        with self.db:
            if expected_revision is not None and self.revision(cid)!=expected_revision:raise ValueError('stale_revision')
            old=self.db.execute('SELECT * FROM messages WHERE conversation_id=? AND external_id=? AND role=?',(cid,args[0],role)).fetchone()
            if old:
                if (old['sender'],old['content'],old['image_description'],old['at'])!=(sender,content,image_description,at):raise ValueError('duplicate_conflict')
                return old['id']
            mid=uuid.uuid4().hex
            self.db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?)',(mid,cid,*args))
            self.db.execute('INSERT INTO message_index VALUES(?,?,?)',(cid,mid,terms(content+' '+image_description)))
        return mid
    def receipt(self,cid,mid,status):
        self._space(cid)
        if status not in ('sent','failed','unknown'):raise ValueError('invalid_state')
        with self.db:
            row=self.db.execute('SELECT status,role FROM messages WHERE conversation_id=? AND id=?',(cid,mid)).fetchone()
            if not row or row['role']!='assistant':raise ValueError('missing_message')
            if row['status'] not in ('draft',status):raise ValueError('terminal_state')
            self.db.execute('UPDATE messages SET status=? WHERE conversation_id=? AND id=?',(status,cid,mid))
    def recent(self,cid,sender,limit=16,for_context=False,delivery_candidates=False,as_of=None):
        self._space(cid);text(sender,128)
        if type(limit) is not int or not 1<=limit<=100:raise ValueError('invalid_limit')
        if type(for_context) is not bool or type(delivery_candidates) is not bool or (delivery_candidates and not for_context):raise ValueError('invalid_query')
        visible=' AND '+_CONTEXT_VISIBLE if for_context else ''
        states="('draft','unknown')" if delivery_candidates else "('received','sent')"
        sql=f"""SELECT m.*,m.rowid AS sequence FROM messages AS m WHERE m.conversation_id=? AND m.sender=?
               AND m.status IN {states} AND {_AFTER_RESET}"""
        bound,params=cutoff_clause('m.at',as_of)
        rows=self.db.execute(sql+visible+bound+' ORDER BY m.at DESC,m.rowid DESC LIMIT ?',(cid,sender,cid,cid,sender,*params,limit)).fetchall()
        result=[dict(row) for row in reversed(rows)]
        if for_context:
            for row in result:row['image_description']=model_observation(row['image_description'])
        return result
    def previous_session_end(self,cid,sender,as_of,idle_ms):
        self._space(cid);text(sender,128)
        if as_of is None or type(idle_ms) is not int or idle_ms<=0:raise ValueError('invalid_time')
        bound,params=cutoff_clause('m.at',as_of)
        # Only received turns establish activity. A failed draft or a suppressed
        # message must not bridge the gap between two conversations.
        sql=f"""SELECT m.at FROM messages AS m WHERE m.conversation_id=? AND m.sender=?
                AND m.role='user' AND m.status='received' AND {_AFTER_RESET}
                AND {_CONTEXT_VISIBLE}{bound} ORDER BY m.at DESC"""
        newer=as_of
        for row in self.db.execute(sql,(cid,sender,cid,cid,sender,*params)):
            if newer-row['at']>=idle_ms:return row['at']
            newer=row['at']
        return None

    def search(self,cid,sender,query,limit=8,exclude_ids=None,recall=False,as_of=None):
        self._space(cid);text(sender,128);text(query,500)
        if type(limit) is not int or not 1<=limit<=100:raise ValueError('invalid_limit')
        if type(recall) is not bool:raise ValueError('invalid_query')
        if exclude_ids is None:exclude_ids=[]
        if not isinstance(exclude_ids,list) or len(exclude_ids)>101 or any(not isinstance(v,str) or not 1<=len(v)<=64 for v in exclude_ids):raise ValueError('invalid_exclusion')
        exclude_ids=list(dict.fromkeys(exclude_ids));plan=search_plan(query,recall);tokens=plan['tokens']
        if not tokens:return []
        # An alias uses an FTS phrase of adjacent indexed tokens. Searching
        # separately for every bigram would pull in unrelated Chinese words.
        phrases=list(tokens)
        for names,_,_ in plan['topics']:
            phrases.extend(terms(alias) for alias in names)
        match=' OR '.join('"'+t.replace('"','""')+'"' for t in dict.fromkeys(phrases))
        omit=(' AND m.id NOT IN ('+','.join('?' for _ in exclude_ids)+')') if exclude_ids else ''
        # Old rows remain searchable from the management page after a context
        # reset. Automatic context and model tools respect the same boundary
        # as recent(), including group members' separate reset positions.
        scope=''
        scope_args=()
        if recall:
            scope=(" AND m.rowid>max((SELECT recent_after FROM conversations WHERE id=?),"
                   "coalesce((SELECT after_row FROM sender_cutoffs WHERE conversation_id=? AND sender=?),0))")
            scope+=' AND '+_CONTEXT_VISIBLE
            scope_args=(cid,cid,sender)
        bound,params=cutoff_clause('m.at',as_of)
        role=" AND m.role='user'" if plan['personal'] else ''
        sql="SELECT m.*,rank AS match_rank FROM message_index JOIN messages m ON m.id=message_index.message_id AND m.conversation_id=message_index.conversation_id WHERE message_index MATCH ? AND m.conversation_id=? AND m.sender=? AND m.status IN ('received','sent')"+omit+scope+role+bound+" ORDER BY rank,m.at DESC LIMIT ?"
        rows=[dict(r) for r in self.db.execute(sql,(match,cid,sender,*exclude_ids,*scope_args,*params,min(200,max(40,limit*4)) if recall else limit))]
        if recall:rows=rank_matches(rows,plan)[:limit]
        for row in rows:
            row.pop('match_rank',None)
            if recall:
                row['image_description']=model_observation(row['image_description'])
                row['excerpt']=excerpt(row,plan)
        return rows
    def revision(self,cid):return self._space(cid)['revision']
    def song_choices(self,cid,sender):
        rows=self.db.execute("""SELECT DISTINCT m.content FROM memories m JOIN memory_sources s
            ON s.conversation_id=m.conversation_id AND s.memory_id=m.id JOIN messages u
            ON u.conversation_id=s.conversation_id AND u.id=s.message_id
            WHERE m.conversation_id=? AND m.category='主动选歌' AND m.status='active'
            AND u.sender=? AND u.role='user' ORDER BY m.updated_at DESC LIMIT 60""",(cid,sender))
        return [r[0] for r in rows]

    def remember_song(self,cid,sender,mid,title,artist,revision):
        content='《'+text(title,100)+'》'+(' · '+text(artist,120) if artist else '')
        with self.db:
            if self.revision(cid)!=revision:raise ValueError('stale_revision')
            if not self.db.execute("SELECT 1 FROM messages WHERE conversation_id=? AND id=? AND sender=? AND role='user' AND status='received'",(cid,mid,sender)).fetchone():raise ValueError('invalid_source')
            if self.db.execute("SELECT 1 FROM suppressed_sources WHERE conversation_id=? AND message_id=?",(cid,mid)).fetchone():return False
            if content in self.song_choices(cid,sender):return False
            now=int(time.time()*1000);key=uuid.uuid4().hex
            self.db.execute('INSERT INTO memories VALUES(?,?,?,?,?,?,?,?)',(key,cid,content,'主动选歌',1,now,now,'active'))
            self.db.execute('INSERT INTO memory_sources VALUES(?,?,?)',(cid,key,mid))
        return True
    def save_memory(self,cid,content,category,sources,confidence,revision,memory_id=None,updates_memory_id=None):
        self._space(cid);text(content,4000);text(category,64)
        if not isinstance(sources,list) or not 1<=len(sources)<=64 or any(not isinstance(s,str) for s in sources):raise ValueError('invalid_sources')
        if type(confidence) not in (int,float) or not 0<=confidence<=1:raise ValueError('invalid_confidence')
        with self.db:
            if self.revision(cid)!=revision:raise ValueError('stale_revision')
            for source in sources:
                if not self.db.execute("SELECT 1 FROM messages WHERE conversation_id=? AND id=? AND role='user' AND status='received'",(cid,source)).fetchone():raise ValueError('invalid_source')
                if self.db.execute('SELECT 1 FROM suppressed_sources WHERE conversation_id=? AND message_id=?',(cid,source)).fetchone():raise ValueError('suppressed_source')
            if updates_memory_id is not None:
                text(updates_memory_id,64)
                target=self.db.execute("SELECT category,status FROM memories WHERE conversation_id=? AND id=?",(cid,updates_memory_id)).fetchone()
                if not target or target['status']!='active' or target['category']!=category or updates_memory_id==memory_id:raise ValueError('invalid_memory_update')
                authors={self.db.execute('SELECT sender FROM messages WHERE conversation_id=? AND id=?',(cid,source)).fetchone()[0] for source in sources}
                old_authors={r[0] for r in self.db.execute('SELECT m.sender FROM memory_sources s JOIN messages m ON m.conversation_id=s.conversation_id AND m.id=s.message_id WHERE s.conversation_id=? AND s.memory_id=?',(cid,updates_memory_id))}
                if len(authors)!=1 or authors!=old_authors:raise ValueError('invalid_memory_update')
            now=int(time.time()*1000)
            if memory_id:
                row=self.db.execute('SELECT status FROM memories WHERE conversation_id=? AND id=?',(cid,memory_id)).fetchone()
                if not row or row['status']=='deleted':raise ValueError('missing_memory')
                self.db.execute("UPDATE memories SET content=?,category=?,confidence=?,updated_at=?,status='candidate' WHERE conversation_id=? AND id=?",(content,category,confidence,now,cid,memory_id))
                self.db.execute('DELETE FROM memory_sources WHERE conversation_id=? AND memory_id=?',(cid,memory_id))
                self.db.execute('DELETE FROM memory_links WHERE conversation_id=? AND memory_id=?',(cid,memory_id))
            else:
                memory_id=uuid.uuid4().hex
                self.db.execute('INSERT INTO memories VALUES(?,?,?,?,?,?,?,?)',(memory_id,cid,content,category,confidence,now,now,'candidate'))
            for source in set(sources):self.db.execute('INSERT INTO memory_sources VALUES(?,?,?)',(cid,memory_id,source))
            if updates_memory_id is not None:self.db.execute("INSERT INTO memory_links VALUES(?,?,?,'possible_update')",(cid,memory_id,updates_memory_id))
        return memory_id
    def delete_memory(self,cid,mid):
        self._space(cid)
        with self.db:
            if not self.db.execute('SELECT 1 FROM memories WHERE conversation_id=? AND id=?',(cid,mid)).fetchone():raise ValueError('missing_memory')
            self.db.execute('INSERT OR IGNORE INTO suppressed_sources SELECT conversation_id,message_id FROM memory_sources WHERE conversation_id=? AND memory_id=?',(cid,mid))
            self.db.execute("UPDATE memories SET status='deleted',content='' WHERE conversation_id=? AND id=?",(cid,mid))
            self.db.execute('UPDATE conversations SET revision=revision+1 WHERE id=?',(cid,))
    def list_memories(self,cid):
        self._space(cid)
        rows=[dict(r) for r in self.db.execute("SELECT * FROM memories WHERE conversation_id=? AND status!='deleted' ORDER BY updated_at,id",(cid,))]
        for r in rows:
            r['source_message_ids']=[s[0] for s in self.db.execute('SELECT message_id FROM memory_sources WHERE conversation_id=? AND memory_id=?',(cid,r['id']))]
            r['speaker_ids']=[s[0] for s in self.db.execute('SELECT DISTINCT m.sender FROM memory_sources s JOIN messages m ON m.id=s.message_id AND m.conversation_id=s.conversation_id WHERE s.conversation_id=? AND s.memory_id=? ORDER BY m.sender',(cid,r['id']))]
        by_id={r['id']:r for r in rows}
        for r in rows:
            r['suggested_replacements']=[]
            for link in self.db.execute('SELECT target_id FROM memory_links WHERE conversation_id=? AND memory_id=?',(cid,r['id'])):
                target=by_id.get(link[0])
                if target and target['status']=='active' and target['category']==r['category'] and len(r['speaker_ids'])==1 and target['speaker_ids']==r['speaker_ids']:r['suggested_replacements'].append({'id':target['id'],'content':target['content']})
        return rows
    def attach_image(self,cid,mid,description,expected_revision=None):
        self._space(cid)
        if not isinstance(description,str) or len(description)>4000:raise ValueError('invalid_image')
        with self.db:
            if expected_revision is not None and self.revision(cid)!=expected_revision:raise ValueError('stale_revision')
            row=self.db.execute("SELECT content FROM messages WHERE conversation_id=? AND id=? AND role='user'",(cid,mid)).fetchone()
            if not row:raise ValueError('missing_message')
            self.db.execute('UPDATE messages SET image_description=? WHERE conversation_id=? AND id=?',(description,cid,mid))
            self.db.execute('UPDATE message_index SET terms=? WHERE conversation_id=? AND message_id=?',(terms(row['content']+' '+description),cid,mid))
    def reset_sender(self,cid,sender):
        self._space(cid);text(sender,128)
        with self.db:
            self.db.execute('DELETE FROM reply_languages WHERE conversation_id=? AND sender=?',(cid,sender))
            self.db.execute('INSERT OR REPLACE INTO sender_cutoffs VALUES(?,?,(SELECT coalesce(max(rowid),0) FROM messages))',(cid,sender))
    def set_sender_name(self,cid,sender,name):
        self._space(cid);text(sender,128);text(name,100)
        if not self.db.execute('SELECT 1 FROM messages WHERE conversation_id=? AND sender=?',(cid,sender)).fetchone():raise ValueError('unknown_sender')
        with self.db:self.db.execute('INSERT OR REPLACE INTO participants VALUES(?,?,?)',(cid,sender,name))
    def senders(self,cid):
        self._space(cid)
        return [dict(row) for row in self.db.execute("SELECT m.sender,count(*) AS count,coalesce(p.name,'') AS name FROM messages m LEFT JOIN participants p ON p.conversation_id=m.conversation_id AND p.sender=m.sender WHERE m.conversation_id=? GROUP BY m.sender ORDER BY count(*) DESC,m.sender",(cid,))]
    def stats(self,cid):
        row=self._space(cid)
        return {'revision':row['revision'],'messages':self.db.execute('SELECT count(*) FROM messages WHERE conversation_id=?',(cid,)).fetchone()[0],'memories':self.db.execute("SELECT count(*) FROM memories WHERE conversation_id=? AND status!='deleted'",(cid,)).fetchone()[0]}
    def clear_space(self,cid,scope):
        self._space(cid)
        if scope not in ('recent','memories','all'):raise ValueError('invalid_scope')
        with self.db:
            self.db.execute('UPDATE conversations SET revision=revision+1 WHERE id=?',(cid,))
            self.db.execute('UPDATE conversations SET recent_after=(SELECT coalesce(max(rowid),0) FROM messages) WHERE id=?',(cid,))
            self.db.execute('DELETE FROM reply_languages WHERE conversation_id=?',(cid,))
            self.db.execute('DELETE FROM summaries WHERE conversation_id=?',(cid,))
            self.db.execute('DELETE FROM jobs WHERE conversation_id=?',(cid,))
            if scope in ('memories','all'):
                self.db.execute('INSERT OR IGNORE INTO suppressed_sources SELECT conversation_id,message_id FROM memory_sources WHERE conversation_id=?',(cid,))
                self.db.execute("UPDATE memories SET status='deleted',content='' WHERE conversation_id=?",(cid,))
            if scope=='all':
                self.db.execute('DELETE FROM participants WHERE conversation_id=?',(cid,))
                self.db.execute('DELETE FROM sender_cutoffs WHERE conversation_id=?',(cid,))
                self.db.execute('UPDATE conversations SET recent_after=0 WHERE id=?',(cid,))
                self.db.execute('DELETE FROM memory_sources WHERE conversation_id=?',(cid,))
                self.db.execute('DELETE FROM suppressed_sources WHERE conversation_id=?',(cid,))
                self.db.execute('DELETE FROM message_index WHERE conversation_id=?',(cid,))
                self.db.execute('DELETE FROM messages WHERE conversation_id=?',(cid,))
                self.db.execute('DELETE FROM imports WHERE conversation_id=?',(cid,))
        return self.stats(cid)
    def save_summary(self,cid,sender,content,sources,revision):
        self._space(cid);text(sender,128);text(content,4000)
        if not isinstance(sources,list) or not 1<=len(sources)<=100:raise ValueError('invalid_sources')
        with self.db:
            if self.revision(cid)!=revision:raise ValueError('stale_revision')
            for mid in sources:
                row=self.db.execute("SELECT "+_CONTEXT_VISIBLE+" FROM messages AS m WHERE m.conversation_id=? AND m.id=? AND m.sender=? AND m.status IN ('received','sent')",(cid,mid,sender)).fetchone()
                if not row:raise ValueError('invalid_source')
                if not row[0]:raise ValueError('suppressed_source')
            self.db.execute('DELETE FROM summaries WHERE conversation_id=? AND sender=?',(cid,sender))
            self.db.execute('INSERT INTO summaries(id,conversation_id,content,revision,created_at,sender,source_json) VALUES(?,?,?,?,?,?,?)',(uuid.uuid4().hex,cid,content,revision,int(time.time()*1000),sender,json.dumps(sources)))
    def update_memory(self,cid,mid,content,status,keep_both=False,supersede=None):
        self._space(cid);text(content,4000)
        if status not in ('candidate','active','outdated'):raise ValueError('invalid_status')
        with self.db:
            if not self.db.execute("SELECT 1 FROM memories WHERE conversation_id=? AND id=? AND status!='deleted'",(cid,mid)).fetchone():raise ValueError('missing_memory')
            current=next(r for r in self.list_memories(cid) if r['id']==mid)
            if content!=current['content']:self.db.execute('DELETE FROM memory_links WHERE conversation_id=? AND memory_id=?',(cid,mid))
            if status=='active':
                peers=[r for r in self.list_memories(cid) if r['id']!=mid and r['status']=='active' and r['category']==current['category'] and r['speaker_ids']==current['speaker_ids']]
                if peers and not keep_both and supersede is None:raise ValueError('conflict_confirmation_required')
                if supersede is not None:
                    if supersede not in [r['id'] for r in peers]:raise ValueError('merge_scope')
                    self.db.execute("UPDATE memories SET status='outdated',updated_at=? WHERE conversation_id=? AND id=?",(int(time.time()*1000),cid,supersede))
            self.db.execute('UPDATE memories SET content=?,status=?,updated_at=? WHERE conversation_id=? AND id=?',(content,status,int(time.time()*1000),cid,mid))
            self.db.execute('UPDATE conversations SET revision=revision+1 WHERE id=?',(cid,))
    def reference(self,cid,sender,as_of=None):
        space=self._space(cid);text(sender,128)
        cutoff=max(self._space(cid)['recent_after'],self.db.execute('SELECT coalesce(max(after_row),0) FROM sender_cutoffs WHERE conversation_id=? AND sender=?',(cid,sender)).fetchone()[0])
        memories=[]
        memory_bound,params=cutoff_clause('updated_at',as_of)
        for row in self.db.execute("SELECT * FROM memories WHERE conversation_id=? AND status='active'"+memory_bound+" ORDER BY updated_at DESC LIMIT 100",(cid,*params)):
            sources=self.db.execute('SELECT m.sender,m.rowid,m.at FROM memory_sources s JOIN messages m ON m.id=s.message_id AND m.conversation_id=s.conversation_id WHERE s.conversation_id=? AND s.memory_id=?',(cid,row['id'])).fetchall()
            manual_private=not sources and space['kind']=='private' and row['category']=='本人确认'
            if manual_private or (sources and all(v['sender']==sender and (as_of is None or v['at']<=as_of) for v in sources)):memories.append(row['content'])
            if len(memories)>=8:break
        summary=''
        summary_bound,params=cutoff_clause('created_at',as_of)
        row=self.db.execute('SELECT * FROM summaries WHERE conversation_id=? AND sender=? AND revision=?'+summary_bound+' ORDER BY created_at DESC LIMIT 1',(cid,sender,self.revision(cid),*params)).fetchone()
        if row:
            ids=json.loads(row['source_json'])
            source_bound,params=cutoff_clause('m.at',as_of)
            if ids and all(self.db.execute('SELECT 1 FROM messages AS m WHERE m.conversation_id=? AND m.sender=? AND m.id=? AND m.rowid>? AND '+_CONTEXT_VISIBLE+source_bound,(cid,sender,mid,cutoff,*params)).fetchone() for mid in ids):summary=row['content']
        return {'memories':memories,'summary':summary}
    def sources(self,cid,mid):
        self._space(cid)
        return [dict(r) for r in self.db.execute('SELECT m.* FROM memory_sources s JOIN messages m ON m.id=s.message_id AND m.conversation_id=s.conversation_id WHERE s.conversation_id=? AND s.memory_id=? ORDER BY m.at',(cid,mid))]
    def import_records(self,cid,sender,records,digest,revision):
        self._space(cid);text(sender,128);text(digest,64)
        digest=hashlib.sha256(json.dumps([digest,sender]).encode()).hexdigest()
        if not isinstance(records,list) or not 1<=len(records)<=200:raise ValueError('record_limit')
        with self.db:
            if self.revision(cid)!=revision:raise ValueError('stale_revision')
            if self.db.execute('SELECT 1 FROM imports WHERE conversation_id=? AND digest=?',(cid,digest)).fetchone():return {'added':0,'duplicate':True}
            count=0
            for row in records:
                role=row['role'];body=text(row['content']);at=row['at']
                if role not in ('user','assistant') or type(at) is not int or at<0:raise ValueError('invalid_record')
                external='import-'+hashlib.sha256(json.dumps([sender,role,body,at],ensure_ascii=True).encode()).hexdigest()
                if self.db.execute('SELECT 1 FROM messages WHERE conversation_id=? AND external_id=? AND role=?',(cid,external,role)).fetchone():continue
                mid=uuid.uuid4().hex
                self.db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?)',(mid,cid,external,role,sender,body,'',at,'received' if role=='user' else 'sent'))
                self.db.execute('INSERT INTO message_index VALUES(?,?,?)',(cid,mid,terms(body)))
                count+=1
            self.db.execute('INSERT INTO imports VALUES(?,?,?,?)',(uuid.uuid4().hex,cid,digest,int(time.time()*1000)))
        return {'added':count,'duplicate':False}
    def import_group_records(self,cid,records,digest,revision):
        if self._space(cid)['kind']!='group':raise ValueError('group_import_mapping')
        text(digest,64)
        if not isinstance(records,list) or not 1<=len(records)<=200:raise ValueError('record_limit')
        # Author IDs arrive only from explicit preview mappings, never from file fields.
        known={r['sender'] for r in self.senders(cid)}
        with self.db:
            if self.revision(cid)!=revision:raise ValueError('stale_revision')
            checked=[]
            for row in records:
                if not isinstance(row,dict) or set(row)!={'sender','role','content','at'}:raise ValueError('invalid_record')
                sender=text(row['sender'],128);role=row['role'];body=text(row['content']);at=row['at']
                if sender not in known:raise ValueError('group_import_mapping')
                if role not in ('user','assistant') or type(at) is not int or at<0:raise ValueError('invalid_record')
                checked.append((sender,role,body,at))
            digest=hashlib.sha256(json.dumps(['group-multi',digest,checked],ensure_ascii=True).encode()).hexdigest()
            if self.db.execute('SELECT 1 FROM imports WHERE conversation_id=? AND digest=?',(cid,digest)).fetchone():return {'added':0,'duplicate':True}
            count=0
            for sender,role,body,at in checked:
                # Same message fingerprint as existing single-author imports for overlap detection.
                external='import-'+hashlib.sha256(json.dumps([sender,role,body,at],ensure_ascii=True).encode()).hexdigest()
                if self.db.execute('SELECT 1 FROM messages WHERE conversation_id=? AND external_id=? AND role=?',(cid,external,role)).fetchone():continue
                mid=uuid.uuid4().hex
                self.db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?)',(mid,cid,external,role,sender,body,'',at,'received' if role=='user' else 'sent'))
                self.db.execute('INSERT INTO message_index VALUES(?,?,?)',(cid,mid,terms(body)));count+=1
            self.db.execute('INSERT INTO imports VALUES(?,?,?,?)',(uuid.uuid4().hex,cid,digest,int(time.time()*1000)))
        return {'added':count,'duplicate':False}
    def merge_memories(self,cid,keep,other,content,revision):
        self._space(cid);text(content,4000)
        if keep==other:raise ValueError('same_memory')
        with self.db:
            if self.revision(cid)!=revision:raise ValueError('stale_revision')
            rows={r['id']:r for r in self.list_memories(cid)}
            if keep not in rows or other not in rows:raise ValueError('missing_memory')
            a,b=rows[keep],rows[other]
            if len(a['speaker_ids'])!=1 or a['speaker_ids']!=b['speaker_ids'] or a['category']!=b['category']:raise ValueError('merge_scope')
            ids=set(a['source_message_ids']+b['source_message_ids'])
            self.db.execute("UPDATE memories SET content=?,status='candidate',updated_at=? WHERE conversation_id=? AND id=?",(content,int(time.time()*1000),cid,keep))
            self.db.execute("UPDATE memories SET status='outdated',updated_at=? WHERE conversation_id=? AND id=?",(int(time.time()*1000),cid,other))
            for mid in ids:self.db.execute('INSERT OR IGNORE INTO memory_sources VALUES(?,?,?)',(cid,keep,mid))
            self.db.execute('INSERT OR IGNORE INTO memory_links SELECT conversation_id,?,target_id,kind FROM memory_links WHERE conversation_id=? AND memory_id=? AND target_id!=?',(keep,cid,other,keep))
            self.db.execute('UPDATE conversations SET revision=revision+1 WHERE id=?',(cid,))
        return {'merged':True,'status':'candidate'}
    def snapshot(self):
        root=Path(self.db.execute('PRAGMA database_list').fetchone()[2]).parent
        out=root/'backups'/('memory-'+uuid.uuid4().hex+'.sqlite3')
        self.backup(out)
        return str(out)
    def restore_staged(self,filename):
        if not isinstance(filename,str) or not re.fullmatch(r'restore-[a-f0-9]{32}\.sqlite3',filename):raise ValueError('invalid_backup')
        live=Path(self.db.execute('PRAGMA database_list').fetchone()[2]);root=live.parent;candidate=root/filename
        if not candidate.is_file() or candidate.stat().st_size>50*1024*1024:raise ValueError('invalid_backup')
        source=sqlite3.connect(candidate.as_uri()+'?mode=ro',uri=True)
        try:
            source.execute('PRAGMA trusted_schema=OFF')
            source_version=source.execute('PRAGMA user_version').fetchone()[0]
            if source_version not in (3,4,5,6,7) or source.execute('PRAGMA integrity_check').fetchone()[0]!='ok' or source.execute('PRAGMA foreign_key_check').fetchone():raise ValueError('invalid_backup')
            def schema(db):return sorted(tuple(row) for row in db.execute("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'"))
            # Only our exact schema is restorable; reject arbitrary views/triggers/SQL.
            with tempfile.TemporaryDirectory(dir=root) as tmp:
                golden=Store(Path(tmp)/'golden.sqlite3')
                try:
                    if source_version<=6:
                        golden.db.execute('DROP TABLE reply_languages')
                        if source_version==6:golden.db.execute("CREATE TABLE IF NOT EXISTS reply_languages(conversation_id TEXT NOT NULL,sender TEXT NOT NULL,mid TEXT NOT NULL,locale TEXT NOT NULL CHECK(locale IN ('zh-Hans','zh-Hant','en','ja')),PRIMARY KEY(conversation_id,sender),FOREIGN KEY(conversation_id,mid) REFERENCES messages(conversation_id,id) ON DELETE CASCADE)")
                    if source_version in (3,4):golden.db.execute('DROP TABLE memory_links')
                    if source_version==3:golden.db.execute('DROP TABLE participants')
                    if schema(source)!=schema(golden.db):raise ValueError('invalid_backup_schema')
                finally:golden.close()
            previous=self.snapshot();replacement=root/('replace-'+uuid.uuid4().hex+'.sqlite3');dest=sqlite3.connect(replacement)
            try:source.backup(dest)
            finally:dest.close()
            self.db.close()
            try:os.replace(replacement,live)
            finally:self.__init__(live)
            return {'restored':True,'previous_backup':previous}
        finally:source.close()
    def backup(self,destination):
        p=Path(destination)
        if p.exists():raise ValueError('backup_exists')
        p.parent.mkdir(parents=True,exist_ok=True)
        out=sqlite3.connect(p)
        try:self.db.backup(out)
        finally:out.close()

"""Bounded lexical recall; no embeddings, network, or cross-chat fallback."""
import json,re

# Keep aliases on the query side so existing FTS5 indexes remain usable.
_TOPIC_ALIASES = (
    ('复习计划', '复习安排', '备考安排', '备考计划'),
    ('微信接入', '接入微信', '微信对接', '对接微信', '连接微信', '微信连接'),
    ('误差传播', '不确定度传播', '误差传递', 'error propagation', 'propagation of uncertainty'),
    ('平抛运动', '水平抛射', 'horizontal projectile motion'),
    ('运动图像', '运动图象', 'motion graph', 'motion graphs'),
)

def _alias_pattern(aliases):
    # English terms must match whole words, including when next to Chinese text.
    options = [r'(?<![a-z0-9_])' + re.escape(a) + r'(?![a-z0-9_])'
               if a.isascii() else re.escape(a) for a in sorted(aliases,key=len,reverse=True)]
    return re.compile('|'.join(options))

_TOPICS = [(names, _alias_pattern(names)) for names in _TOPIC_ALIASES]

# These words can point at a message already in the conversation, but carry
# no searchable subject by themselves. A substantive word keeps retrieval on.
_POINTER = re.compile(r'刚刚|刚才|上一句|上句话|前一句|上一条|上条|前一条|这|那|\b(?:that|this|previous)\b')
_POINTER_WORD = re.compile(
    r'刚刚|刚才|上一句话|上句话|上一句|前一句|上一条|上条|前一条|'
    r'什么意思|是什么意思|怎么理解|解释一下|解释|指的是|指的|指|说的是|说的|说|提到的|'
    r'怎么说|什么|哪句|哪个|哪条|就是|是|的|你|我|那|这|一|个|句|条|话|意思|'
    r'吗|呢|呀|啊|了|嘛|么|对|没错|[，。！？、：,.:!?\s]+|'
    r'\b(?:what|did|you|i|mean|meant|by|that|this|the|previous|one|message|say|said|exactly|yes)\b'
)

def _without_pointer_prefix(text):
    at = 0
    while at < len(text):
        match = _POINTER_WORD.match(text,at)
        if not match:
            break
        at = match.end()
    # Leave ordinary first-person statements alone. Only discard a prefix
    # if it actually contains a demonstrative or recent-message marker.
    return text[at:].strip() if _POINTER.search(text[:at]) else text

def terms(value):
    # Keep the existing index representation: no rebuild or migration required.
    chunks=re.findall(r"[a-zA-Z0-9_]+|[\u3400-\u9fff]+",value.lower())
    return ' '.join(t for c in chunks for t in ([c] if not re.fullmatch(r'[\u3400-\u9fff]+',c) else ([c] if len(c)==1 else [c[i:i+2] for i in range(len(c)-1)])))

def search_plan(query,recall=False):
    core=query.lower().strip()
    personal=recall and bool(re.search(r'我(?:的)?(?:名字|昵称)|我叫(?:什么|啥)|怎么称呼我|\b(?:my name|call me)\b',core))
    if personal:
        core='名字 姓名 昵称 称呼 我叫 叫我 name named nickname called'
    elif recall:
        for wrapper in ('你还记不记得','你还记得','你记不记得','记不记得','你记得','还记得','帮我找一下','帮我查一下','查找一下','回忆一下','搜索一下','我们之前','我们上次','我们以前','之前我们','上次我们','咱们之前','之前聊过的','以前聊过的','上次聊过的','之前说过的','之前说的','讨论过的','聊过的','提到过的','说过的'):
            core=core.replace(wrapper,' ')
        core=re.sub(r'^(?:温迪[，,：:\s]*|请问[，,\s]*|请[，,\s]*)','',core)
        core=re.sub(r'\b(?:do you remember|can you recall|what did we discuss|we talked about|please find)\b',' ',core)
        core=re.sub(r'(?:是什么|什么来着|来着|什么|[吗呢呀啊喵？?])+\s*$','',core)
    core=re.sub(r'\s+',' ',core).strip()
    if recall and not personal:
        core=_without_pointer_prefix(core)
        core=re.sub(r'^(?:我的|我们的|咱们的)\s*','',core)
    topics=[]
    if recall and not personal:
        for names,pattern in _TOPICS:
            matches=pattern.findall(core)
            if matches:
                topics.append((names,pattern,set(terms(' '.join(matches)).split())))
    tokens=list(dict.fromkeys(terms(core).split()))[:32]
    phrases=re.findall(r'[a-zA-Z0-9_]+|[\u3400-\u9fff]+',core)
    return {'core':core,'tokens':tokens,'phrases':phrases,'personal':personal,'recall':recall,'topics':topics}

def rank_matches(rows,plan):
    query=set(plan['tokens']);ranked=[]
    for row in rows:
        body=(row['content']+' '+row.get('image_description','')).lower()
        # A spelled-out equivalent can supply the same topic, even with no
        # shared FTS tokens. Keep verbatim matches ahead of equally good aliases.
        direct=query.intersection(terms(body).split())
        overlap=set(direct)
        for _,pattern,source_tokens in plan['topics']:
            if pattern.search(body):
                overlap.update(query.intersection(source_tokens))
        if not overlap:continue
        phrase_hits=[p for p in plan['phrases'] if len(p)>=2 and p in body]
        if len(query)>=4 and len(overlap)<2 and not any(len(p)>=4 for p in phrase_hits) and not plan['personal']:continue
        alias_only=overlap-direct
        if plan['topics']:
            # A more specific question needs evidence for its qualifier too.
            topic_tokens=set().union(*(part for _,_,part in plan['topics']))
            remainder=query-topic_tokens
            if len(remainder)>=2 and not direct.intersection(remainder):
                continue
        coverage=(len(direct)+0.85*len(alias_only))/max(1,len(query))
        phrase_ratio=sum(len(p) for p in phrase_hits)/max(1,sum(len(p) for p in plan['phrases']))
        exact=bool(plan['core'] and plan['core'] in body)
        score=coverage*4+phrase_ratio*3+(3 if exact else 0)
        ranked.append((score,row))
    ranked.sort(key=lambda pair:(-pair[0],pair[1].get('match_rank',0),-pair[1]['at'],pair[1]['id']))
    return [row for _,row in ranked]

def model_observation(value):
    prefix='[微信引用] '
    if not value.startswith(prefix) or '本聊天相同原文' not in value:return value
    try:data=json.loads(value[len(prefix):])
    except (TypeError,ValueError):return value
    if not isinstance(data,dict) or data.get('本聊天相同原文') not in ('温迪此前的发言','当前对话者此前的发言'):return value
    # A legacy lexical match establishes only matching wording, never authorship.
    if data.get('原作者') or data.get('引用来源'):data.pop('本聊天相同原文')
    else:data['本聊天相同原文']='有相同文字，引用作者未核实'
    return prefix+json.dumps(data,ensure_ascii=False,separators=(',',':'))

def excerpt(row,plan,limit=900):
    observation=row.get('image_description') or ''
    if observation.startswith('[微信引用] '):label=''
    elif observation.startswith('[文档接收'):label='文档接收：'
    elif observation.startswith('[文档'):label='文档提取：'
    elif observation.startswith('[视频'):label='视频资料：'
    else:label='图片描述：'
    body=row['content']+('\n'+label+observation if observation else '')
    if len(body)<=limit:return body
    low=body.lower();needles=sorted(plan['phrases']+plan['tokens'],key=len,reverse=True)
    positions=[low.find(n) for n in plan['phrases'] if len(n)>=2 and low.find(n)>=0]
    for _,pattern,_ in plan['topics']:
        match=pattern.search(low)
        if match:positions.append(match.start())
    if not positions:
        positions=[low.find(n) for n in needles if len(n)>=2 and low.find(n)>=0]
    center=positions[0] if positions else 0
    start=max(0,min(center-180,len(body)-limit));end=start+limit
    return body[start:end]

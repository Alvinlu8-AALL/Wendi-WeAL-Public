"""Bounded lookup of a known room in verified contact caches; no process scan."""
import struct
from policy import group

def _lookup_primary(reader,cache,room):
    layout=reader.read(cache+0xC8,0x40)
    head,count,buckets,end,capacity,mask,bucket_count=struct.unpack_from('<QQQQQQQ',layout,8)
    if not head or not buckets or not 1<=count<=10000 or not 1<=mask<=65535 or (mask+1)&mask or bucket_count!=mask+1 or end-buckets!=bucket_count*16 or capacity<end:raise ValueError('layout')
    hashed=0xCBF29CE484222325
    for byte in room.encode('ascii'):hashed=((hashed^byte)*0x100000001B3)&0xFFFFFFFFFFFFFFFF
    first,node=struct.unpack('<QQ',reader.read(buckets+(hashed&mask)*16,16));visited=set()
    for _ in range(min(count,256)):
        if node==head or node in visited:return ''
        visited.add(node)
        key=reader.string(node+0x10,127,encoding='ascii')
        if key==room:
            record=reader.ptr(node+0x30)
            if reader.string(record+8,127,encoding='ascii')!=room:raise ValueError('identity')
            return reader.string(record+0xD8,256).strip()
        if node==first:return ''
        node=reader.ptr(node+8)
    return ''

def _primary_name(channel,room,account):
    from wxbot_framework.account import read_current_account
    from wxbot_framework.native_profiles import select_memory_profile
    from wxbot_framework.contacts import _DirectoryReader,_directory_cache
    if read_current_account(channel.read_memory,channel.core_base)!=account:raise ValueError('account')
    profile=select_memory_profile(channel.read_memory,channel.core_base)
    if profile is None or profile.version not in ('4.2.0.11','4.2.0.12','4.2.0.13'):raise ValueError('profile')
    reader=_DirectoryReader(channel.read_memory)
    _,cache=_directory_cache(reader,channel.core_base,profile.rva)
    name=_lookup_primary(reader,cache,room)
    reader.verify()
    if read_current_account(channel.read_memory,channel.core_base)!=account:raise ValueError('account')
    return name

def group_name(service,gate,room,diagnostic=None):
    def mark(stage):
        if diagnostic is not None:diagnostic['stage']=stage
    mark('invalid')
    if not gate or not gate.active or not group(room) or service.self_wxid!=gate.account:return ''
    channel=getattr(service,'_channel',None)
    if channel is None:return ''
    name='';stage='missing'
    try:
        name=_primary_name(channel,room,gate.account)
        stage='primary' if name else 'primary_missing'
    except Exception:stage='primary_unavailable'
    if not name:
        try:
            from wxbot_framework.contacts import _read_group_contact_cache_name
            name=_read_group_contact_cache_name(channel.read_memory,channel.core_base,room,expected_account=gate.account)
            if name:stage='lru'
        except Exception:pass
    if service.self_wxid!=gate.account or not gate.active:return ''
    if not isinstance(name,str) or name==room:mark(stage+'_empty');return ''
    name=''.join(c for c in name if ord(c)>=32 and ord(c)!=127)[:100].strip()
    mark(stage if name else stage+'_empty')
    return name

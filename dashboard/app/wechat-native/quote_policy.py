"""Decode a quote envelope without treating its contents as a new chat message."""
import re
import xml.etree.ElementTree as ET

from policy import group, person


def one_text(parent, name):
    nodes = parent.findall(name)
    if len(nodes) != 1 or len(nodes[0]):
        return ''
    return (nodes[0].text or '').strip()


def offer_quote(gate, sender, receiver, message_id, raw, members):
    if not raw or len(raw) > 65536 or 'refermsg' not in raw:
        return None
    author = None
    if group(sender):
        author, sep, raw = raw.partition(':\n')
        if not sep or not person(author):
            return None
    if re.search(r'<!\s*(?:DOCTYPE|ENTITY)', raw, re.I):
        return None
    try:
        root = ET.fromstring(raw.strip())
    except (ET.ParseError, ValueError):
        return None
    apps = [root] if root.tag == 'appmsg' else root.findall('appmsg') if root.tag == 'msg' else []
    if len(apps) != 1 or one_text(apps[0], 'type') != '57':
        return None
    refs = apps[0].findall('refermsg')
    body = one_text(apps[0], 'title')
    if len(refs) != 1 or not body or len(body) > 2000:
        return None
    ref = refs[0]
    # Only the outer title and actual at-list may trigger a group reply.
    event = gate.accept(sender, receiver, message_id, author + ':\n' + body if author else body, members)
    if not event:
        return None
    kind = one_text(ref, 'type')
    name = one_text(ref, 'displayname')[:80]
    if name.startswith('wxid_') or '@chatroom' in name:
        name = ''
    text = one_text(ref, 'content')[:1600] if kind == '1' else ''
    event['quote'] = {'name': name, 'text': text, 'kind': kind if kind.isdecimal() and len(kind) <= 4 else '',
                      'own': (one_text(ref, 'chatusr') or one_text(ref, 'fromusr')) == gate.account}
    return event

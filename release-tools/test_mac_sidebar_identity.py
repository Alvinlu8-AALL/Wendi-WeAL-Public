"""Compare a pinned Mac UI adapter's routing and history logic against known fixture identities."""
import argparse
import ast
from dataclasses import asdict, dataclass
from hashlib import sha256
import json
import logging
from pathlib import Path
import re
import subprocess
from typing import Any


REVISION = 'c6c600ae068c113224f984656db40f8cec4d0164'
SOURCE = 'https://raw.githubusercontent.com/dustin573/wechat-mcp/' + REVISION + '/src/wechat_mcp/'
HASHES = {
    'wechat_accessibility.py': '226c092a07d97d7288f6bd5e4ad7977e62e70d2fb79c96225df32245773a4a4a',
    'fetch_messages_by_chat_utils.py': 'fbdc36d8bc565b080ffdda383a83ad0341cff947ff8bacc1478056d0fc6732ba',
}


def load_functions(directory, filename, names, namespace):
    if directory:
        body = (directory / filename).read_bytes()
    else:
        body = subprocess.check_output(['curl', '-fsSL', '--compressed', '--retry', '1', '--max-time', '30', SOURCE + filename])
    if sha256(body).hexdigest() != HASHES[filename]:
        raise ValueError('Unexpected contents of ' + filename)
    selected = [node for node in ast.parse(body).body
                if isinstance(node, (ast.FunctionDef, ast.ClassDef)) and node.name in names]
    if {node.name for node in selected} != set(names):
        raise ValueError('Missing fixture definitions in ' + filename)
    # Never import the adapter or any of its OS modules. Only the named source
    # definitions below are loaded, after checking the exact source file digest.
    exec(compile(ast.Module(body=selected, type_ignores=[]), filename, 'exec'), namespace)


def check_sidebar(directory):
    rows = []
    ns = dict(dataclass=dataclass, Any=Any, re=re, logger=logging.getLogger('sidebar fixture'),
              get_sidebar_list=lambda _: None, get_sidebar_scroll_point=lambda *_: None,
              stable_session_items=lambda _: rows)
    load_functions(directory, 'wechat_accessibility.py',
                   ['SessionItem', '_normalize_chat_title', '_match_session_item',
                    '_flag_duplicate_names', 'list_sidebar_chats'], ns)
    match = ns['_match_session_item']
    list_chats = ns['list_sidebar_chats']

    def row(token, name, y):
        return ns['SessionItem'](token, name, 0, y, 100, 30, '相同的预览', '10:30')

    rows.extend([row('room-A', '甲组', 0), row('room-B', '乙组', 30)])
    assert match(rows, '乙组').element == 'room-B'
    assert len(list_chats(ax_app=object())) == 2
    for item in rows:
        item.name = '同名群'
    first = match(rows, '同名群').element
    rows[0].y, rows[1].y = rows[1].y, rows[0].y
    second = match(rows, '同名群').element
    collapsed = list_chats(ax_app=object())
    assert [first, second] == ['room-A', 'room-B']
    assert len(collapsed) == 1 and not collapsed[0].get('duplicate_name')
    rows[0].preview = '不同的预览'
    marked = list_chats(ax_app=object())
    assert len(marked) == 2 and all(entry['duplicate_name'] for entry in marked)
    return {'distinct_names_resolve_correctly': True, 'reordered_same_name_selections': [first, second],
            'independent_rooms': 2, 'identical_preview_rows_returned': len(collapsed),
            'different_previews_rows_returned': len(marked)}


def check_history(directory):
    ns = dict(dataclass=dataclass, asdict=asdict, Any=Any, SenderLabel=str, MessageKind=str)
    load_functions(directory, 'fetch_messages_by_chat_utils.py', ['ChatMessage', '_merge_older'], ns)
    message = ns['ChatMessage']
    merge = ns['_merge_older']
    # Two genuine viewports overlap by two messages. The separate fixture
    # positions distinguish four originals, even when the displayed text repeats.
    def merged(texts):
        messages = [message('THEM', text) for text in texts]
        originals = {id(m): position for position, m in enumerate(messages, start=1)}
        return [originals[id(m)] for m in merge(messages[1:], messages[:3])]
    distinct = merged(['一', '二', '三', '四'])
    repeated = merged(['收到'] * 4)
    same_page = [message('THEM', '收到') for _ in range(3)]
    assert merge(same_page, same_page) == same_page
    assert distinct == [1, 2, 3, 4] and repeated == [2, 3, 4]
    return {'independent_originals': 4, 'true_overlap': 2, 'distinct_text_recovered': distinct,
            'same_text_recovered': repeated, 'reread_same_three_preserved': True}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-dir', type=Path, help='Optional local copy of the two pinned Python files')
    parser.add_argument('--report', type=Path)
    args = parser.parse_args()
    if not __debug__:
        parser.error('Assertions must be enabled')
    report = {'candidate': 'dustin573/wechat-mcp', 'revision': REVISION, 'file_sha256': HASHES,
              'sidebar': check_sidebar(args.source_dir), 'history': check_history(args.source_dir),
              'live_desktop_access': False, 'real_messages_sent': 0, 'real_messages_read': 0}
    output = json.dumps(report, ensure_ascii=False, indent=2) + '\n'
    if args.report:
        args.report.write_text(output)
    print(output, end='')

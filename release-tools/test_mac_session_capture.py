"""Exercise the production host's subscription handshake with a synthetic source and desktop."""
import argparse
import json
import os
from pathlib import Path
import selectors
import shutil
import struct
import subprocess
import tempfile
import time
import uuid

from build_native_macos import ROOT, RECEIVE_LIBRARY, build_receive_library


def build_fixture(directory, arch):
    build_receive_library(directory / RECEIVE_LIBRARY, arch)
    sources = ROOT / 'weal/native/macos/session'
    host = directory / 'fixture-host'
    cpu = {'arm64': 'arm64', 'x64': 'x86_64'}[arch]
    subprocess.run(['xcrun', 'clang++', '-std=c++17', '-arch', cpu, '-mmacosx-version-min=13.0',
                    '-O2', '-fobjc-arc', '-Wall', '-Wextra', '-Werror', '-I', sources,
                    sources/'host.mm', sources/'media.mm', ROOT/'release-tools/mac-session-capture-fixture.mm',
                    '-framework', 'AppKit', '-L', directory, '-lWeALReceive',
                    '-Wl,-rpath,@executable_path', '-o', host], check=True)
    return host


def frames(output):
    result = []
    while output:
        length, = struct.unpack('>I', output[:4])
        assert 0 < length <= len(output) - 4
        frame, output = output[4:4+length], output[4+length:]
        event = frame[0] == 1
        result.append(('event' if event else 'control', json.loads(frame[1:] if event else frame)))
    return result


def wait_for_async_reply(host, wire, scenario, frames_expected):
    # Hold the owned input pipe open while the fixture source completes on the
    # host run loop. EOF is a shutdown signal and would cancel the request.
    env = {**os.environ, 'WEAL_CAPTURE_FIXTURE': scenario}
    child = subprocess.Popen([host], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env)
    try:
        child.stdin.write(wire)
        child.stdin.flush()
        buffer = bytearray()
        consumed = 0
        count = 0
        deadline = time.monotonic() + 8
        with selectors.DefaultSelector() as selector:
            selector.register(child.stdout, selectors.EVENT_READ)
            while count < frames_expected:
                remaining = deadline - time.monotonic()
                if remaining <= 0 or not selector.select(remaining):
                    raise TimeoutError('owned host did not reply to the asynchronous request')
                chunk = os.read(child.stdout.fileno(), 65536)
                if not chunk:
                    raise RuntimeError('owned host exited before replying to the asynchronous request')
                buffer.extend(chunk)
                while len(buffer) - consumed >= 4:
                    length, = struct.unpack_from('>I', buffer, consumed)
                    assert 0 < length <= 262144
                    if len(buffer) - consumed < 4 + length:
                        break
                    consumed += 4 + length
                    count += 1
        child.stdin.close()
        child.stdin = None
        tail, _ = child.communicate(timeout=4)
        if child.returncode:
            raise subprocess.CalledProcessError(child.returncode, child.args)
        return bytes(buffer) + tail
    finally:
        if child.poll() is None:
            child.kill()
            child.wait(timeout=4)
        if child.stdin is not None:
            child.stdin.close()
        child.stdout.close()


def check(host, scenario):
    scope = {'self_id':'fixture_self', 'desktop_instance':{'pid':787, 'started_us':1000},
             'login_session_id':'00000000-0000-4000-8000-000000000001'}
    def command(op, fields):
        return {'id': str(uuid.uuid4()), 'op': op, 'args': {**scope, **fields}}
    subscribe = command('subscribe', {'permissions':{'text':True, 'quote':True, 'attachment_kinds':['image']}})
    requests = [subscribe]
    if scenario.startswith('contacts-'):
        requests = [command('get_contacts', {})]
    if scenario.startswith('history-'):
        subscribe['args']['permissions']['recover_history'] = scenario == 'history-allowed'
        requests.append(command('history_text', {'from_ms':1700000000000, 'to_ms':1700000002000,
            'conversation_ids':['fixture_peer'], 'anchors':{'fixture_peer':str(2**64 - 1)}, 'limit':64}))
    if scenario.startswith('interval-'):
        subscribe['args']['permissions'].update(recover_messages=scenario != 'interval-denied', recover_history=True)
        requests.append(command('history_interval_page', {'conversation_id':'fixture_peer',
            'from_s':1700000000, 'to_s':1700000009, 'limit':2}))
        if scenario == 'interval-cancelled':
            requests.append(command('history_interval_cancel', {'request_id':str(uuid.uuid4())}))
            requests.append(command('history_interval_cancel', {'request_id':requests[1]['id']}))
    if scenario.startswith('sent-'):
        subscribe['args']['permissions']['sync_sent_text'] = scenario == 'sent-allowed'
        requests.append(command('reply_text', {'conversation_id':'fixture_peer', 'origin_server_id':str(2**64 - 1),
            'text':'owned sent event cannot grant a reply'}))
    if scenario == 'private-card-quote':
        outer, inner = str(2**64 - 1), str(2**64 - 2)
        quote = {'conversation_id':'fixture_peer', 'origin_sender_id':'fixture_peer', 'text':'owned reply'}
        requests.extend(command('reply_quote', fields) for fields in [
            {**quote, 'origin_server_id':outer, 'server_id':outer},
            {**quote, 'origin_server_id':inner, 'server_id':inner, 'quoted_card_subtype':57},
            {**quote, 'origin_server_id':outer, 'server_id':outer, 'quoted_card_subtype':6},
            {**quote, 'origin_server_id':outer, 'server_id':outer, 'quoted_card_subtype':57}])
    if scenario == 'media-quotes':
        media = ['image', 'voice', 'video', 'emoticon', 'file']
        subscribe['args']['permissions'].update(attachment_kinds=media, quote_media_kinds=media)
        for index, kind in enumerate(media):
            requests.append(command('reply_quote', {'conversation_id':'fixture_peer', 'origin_sender_id':'fixture_peer',
                'origin_server_id':str(101+index), 'server_id':str(101+index), 'text':'owned media quote',
                'quoted_media_kind':kind}))
    if scenario == 'accepted':
        for origin in ('1', '2', '4', '5', '6', '7', '8'):
            requests.append(command('reply_text', {'conversation_id':'fixture_peer', 'origin_server_id':origin,
                                                    'text':'synthetic reply'}))
        requests.append(command('reply_quote', {'conversation_id':'fixture_room@chatroom', 'origin_server_id':'8',
                                                'server_id':'8', 'text':'synthetic quote'}))
    if scenario.startswith('raw-original'):
        original = str(2**64 - 1)
        for op, chat, msg_id, author in (('reply_text', 'room@chatroom', str(2**64-2), 'member'),
                                         ('reply_text', 'other@chatroom', original, 'member'),
                                         ('reply_quote', 'room@chatroom', original, 'wrong_member'),
                                         ('reply_quote', 'room@chatroom', original, 'member'),
                                         ('reply_text', 'room@chatroom', original, 'member')):
            args = {'conversation_id':chat, 'origin_server_id':msg_id, 'origin_sender_id':author, 'text':'synthetic delayed reply'}
            if op == 'reply_quote':
                args['server_id'] = msg_id
            requests.append(command(op, args))
    chunks = [json.dumps(req).encode() for req in requests]
    wire = b''.join(struct.pack('>I', len(chunk)) + chunk for chunk in chunks)
    if scenario == 'interval-cancelled':
        output = wait_for_async_reply(host, wire, scenario, 5)
    elif scenario.startswith(('history-', 'interval-')):
        output = wait_for_async_reply(host, wire, scenario, 3)
    elif scenario.startswith('contacts-'):
        output = wait_for_async_reply(host, wire, scenario, 2)
    else:
        output = subprocess.run([host], input=wire, stdout=subprocess.PIPE, check=True, timeout=12,
                                env={**os.environ, 'WEAL_CAPTURE_FIXTURE':scenario}).stdout
    ready, *responses = frames(output)
    assert ready == ('control', {'state':'ready', 'desktop_instance':scope['desktop_instance']})
    if scenario.startswith('contacts-'):
        qid = requests[0]['id']
        expected = {'id':qid, 'error':True}
        if scenario == 'contacts-allowed':
            expected = {'id':qid, 'data':{'scope':scope, 'source':'native_local_database', 'complete':True,
                'entries':[{'id':'fixture_peer', 'kind':'private', 'nickname':'自有联系人'}]}}
        assert responses.pop(0) == ('control', expected)
    elif scenario.startswith('sent-'):
        assert responses.pop(0) == ('control', {'id':subscribe['id'], 'data':scope})
        if scenario == 'sent-allowed':
            assert responses.pop(0) == ('event', {**scope, 'post_type':'weal_sent_text', 'sender_id':scope['self_id'],
                'conversation_id':'fixture_peer', 'server_id':str(2**64 - 1), 'time_ms':1700000001000,
                'text':'owned outgoing text'})
        assert responses.pop(0) == ('control', {'id':requests[-1]['id'], 'error':True})
    elif scenario.startswith('history-'):
        assert responses.pop(0) == ('control', {'id':subscribe['id'], 'data':scope})
        query = requests[-1]
        expected = {'id':query['id'], 'error':True}
        if scenario == 'history-allowed':
            expected = {'id':query['id'], 'data':{**scope, 'complete':False,
                'from_ms':1700000000000, 'to_ms':1700000002000, 'rows':[
                    {'conversation_id':'fixture_peer', 'sender_id':'fixture_peer', 'server_id':str(2**64 - 1),
                     'time_ms':1700000001000, 'text':'owned offline history'}]}}
        assert responses.pop(0) == ('control', expected)
    elif scenario.startswith('interval-'):
        assert responses.pop(0) == ('control', {'id':subscribe['id'], 'data':scope})
        query = requests[1]
        if scenario == 'interval-allowed':
            item = {'conversation':'fixture_peer', 'created_at':1700000008, 'local_id':17,
                'server_id':str(2**64-1), 'native_type':43, 'direction':'outgoing', 'content_omitted':True}
            assert responses.pop(0) == ('control', {'id':query['id'], 'data':{**query['args'],
                'items':[item], 'native_count':1, 'complete':False,
                'next':{'created_at':1700000008, 'sort_id':str(2**64-1), 'local_id':17}}})
        elif scenario == 'interval-stale':
            assert responses.pop(0) == ('control', {'state':'login_ended', 'scope':scope})
        else:
            if scenario == 'interval-cancelled':
                assert responses.pop(0) == ('control', {'id':requests[2]['id'], 'error':True})
            assert responses.pop(0) == ('control', {'id':query['id'], 'error':True})
            if scenario == 'interval-cancelled':
                assert responses.pop(0) == ('control', {'id':requests[3]['id'], 'data':{'cancelled':True}})
    elif scenario == 'private-card-quote':
        assert responses.pop(0) == ('control', {'id':subscribe['id'], 'data':scope})
        kind, event = responses.pop(0)
        assert kind == 'event' and event['native_type'] == 49 and event['native_subtype'] == 57 and event['message_id'] == outer
        for request in requests[1:4]:
            assert responses.pop(0) == ('control', {'id':request['id'], 'error':True})
        assert responses.pop(0) == ('control', {'id':requests[4]['id'], 'data':{
            'origin':outer, 'destination':'fixture_peer', 'quoted':outer, 'quoted_card_subtype':57}})
    elif scenario == 'media-quotes':
        assert responses.pop(0) == ('control', {'id':subscribe['id'], 'data':scope})
        for index, native_type in enumerate([3,34,43,47,49]):
            kind, event = responses.pop(0)
            assert kind == 'event' and event['native_type'] == native_type and event['message_id'] == str(101+index)
        for index, req in enumerate(requests[1:]):
            expected = {'origin':str(101+index), 'destination':'fixture_peer', 'quoted':str(101+index), 'media_kind':media[index]}
            assert responses.pop(0) == ('control', {'id':req['id'], 'data':expected})
    elif scenario.startswith('raw-original'):
        assert responses.pop(0) == ('control', {'id':subscribe['id'], 'data':scope})
        kind, event = responses.pop(0)
        assert kind == 'event' and event['message_id'] == '1'
        for req in requests[1:4]:
            assert responses.pop(0) == ('control', {'id':req['id'], 'error':True})
        for req in requests[4:]:
            if scenario != 'raw-original':
                assert responses.pop(0) == ('control', {'id':req['id'], 'error':True})
                continue
            answer = {'origin':original, 'destination':'room@chatroom'}
            if req['op'] == 'reply_quote':
                answer['quoted'] = original
            assert responses.pop(0) == ('control', {'id':req['id'], 'data':answer})
    elif scenario in ('accepted', 'count-limit'):
        # Nothing was sent before the subscription and second login check succeeded.
        assert responses.pop(0) == ('control', {'id':subscribe['id'], 'data':scope})
        expected = ['1', '3', '6', '8'] if scenario == 'accepted' else [str(n) for n in range(1, 129)]
        for origin in expected:
            kind, event = responses.pop(0)
            assert kind == 'event' and event['message_id'] == origin
            assert all(event[key] == value for key, value in scope.items())
        for req in requests[1:]:
            origin = req['args']['origin_server_id']
            if req['op'] == 'reply_quote':
                outcome = {'data':{'origin':'8', 'destination':'fixture_room@chatroom', 'quoted':'8'}}
            elif origin in ('1', '6'):
                outcome = {'data':{'origin':origin, 'destination':'fixture_peer'}}
            else:
                outcome = {'error':True}
            assert responses.pop(0) == ('control', {'id':req['id'], **outcome})
    else:
        if scenario == 'relogin':
            assert responses.pop(0) == ('control', {'state':'login_ended', 'scope':scope})
        assert responses.pop(0) == ('control', {'id':subscribe['id'], 'error':True})
    assert not responses


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--arch', choices=('arm64', 'x64'), required=True)
    parser.add_argument('--compile-only', action='store_true')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='weal-capture-fixture-') as tmp:
        host = build_fixture(Path(tmp), args.arch)
        if args.compile_only:
            print('compiled only:', args.arch)
        else:
            for scenario in ('accepted', 'rejected', 'relogin', 'count-limit', 'count-overflow', 'byte-overflow', 'media-quotes', 'private-card-quote',
                             'raw-original', 'raw-original-old-login', 'raw-original-ambiguous', 'history-allowed', 'history-denied',
                             'interval-allowed', 'interval-denied', 'interval-stale', 'interval-cancelled',
                             'sent-allowed', 'sent-denied', 'contacts-allowed', 'contacts-stale'):
                check(host, scenario)
                print('passed:', scenario)
            # Keep the product JS driver and its normal relative executable path.
            # Only the desktop and source inside this test executable are synthetic.
            stage = Path(tmp)
            (stage/'bin').mkdir()
            os.link(host, stage/'bin/weal-session-host')
            os.link(stage/RECEIVE_LIBRARY, stage/'bin'/RECEIVE_LIBRARY)
            shutil.copytree(ROOT/'weal/app', stage/'app', ignore=shutil.ignore_patterns('__pycache__', 'assets'))
            subprocess.run(['node', ROOT/'release-tools/test_mac_session_feed.cjs', stage], check=True, timeout=25,
                           env={**os.environ, 'WEAL_CAPTURE_FIXTURE':'raw-feed', 'WEAL_CAPTURE_SINK':str(stage/'received.json')})
            print('passed: raw-feed through WeAL and Wendi')

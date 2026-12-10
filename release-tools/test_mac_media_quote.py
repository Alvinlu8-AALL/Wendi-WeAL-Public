"""Owned Message bytes -> real reference decoder -> send gate -> native quote XML.

No WeChat process, functions, database, network or real messages are accessed.
"""
import argparse
import ctypes as c
import hashlib
import json
from pathlib import Path
import struct
import subprocess

from build_native_macos import ROOT, RECEIVE_LIBRARY, build_receive_library
from test_mac_receive import ACCEPT_CHAT, Request
from test_mac_media_original import SyntheticMessage, MESSAGE_ADDRESS, PEER, ROOM, SAMPLES, NOW, SERVER_ID, source_hashes
from test_mac_voice_original import message as voice_message


def run(out):
    out.mkdir(parents=True, exist_ok=False)
    record = {'source_commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
              'success': False, 'wechat_executed': False, 'real_messages_read': False, 'native_send_executed': False}
    sources = source_hashes()
    for name in ['release-tools/test_mac_media_quote.py', 'release-tools/mac-native-send-fixture.mm',
                 'weal/native/macos/capture/send_gate.mm', 'weal/native/macos/capture/native_sender.mm',
                 'weal/native/macos/capture/task_ledger.mm']:
        sources[name] = hashlib.sha256((ROOT / name).read_bytes()).hexdigest()
    record['source_sha256'] = sources
    try:
        library_path = out / RECEIVE_LIBRARY
        build_receive_library(library_path, 'arm64')
        library = c.CDLL(str(library_path))
        decode = library.weal_mac_receive_quote_reference_matching
        decode.argtypes = [c.POINTER(Request), ACCEPT_CHAT, c.c_void_p, c.c_uint32,
                           c.c_void_p, c.c_size_t, c.POINTER(c.c_size_t)]
        decode.restype = c.c_int
        references = []
        source = b'<msgsource><atuserlist>wxid_fixture_self</atuserlist><owned>literal &amp; value</owned></msgsource>'
        source_address = 0x500000000
        checks = 0
        for kind in ['image', 'voice', 'video', 'emoticon', 'file']:
            for chat in [PEER, ROOM]:
                item = voice_message(chat=chat)[0] if kind == 'voice' else SyntheticMessage('270645', kind, chat)
                type_ = 34 if kind == 'voice' else SAMPLES[kind][0]
                raw = item.memory.parts[MESSAGE_ADDRESS]
                raw[0x48:0x48 + len(PEER)] = PEER
                raw[0x5f] = len(PEER)
                struct.pack_into('<QQQ', raw, 0x148, source_address, len(source), (1 << 63) | (len(source) + 1))
                item.memory.parts[source_address] = source + b'\0'
                @ACCEPT_CHAT
                def accept(_context, conversation):
                    return int(conversation == chat)
                output, length = c.create_string_buffer(262144), c.c_size_t()
                status = decode(c.byref(item.request), accept, None, type_, output, len(output), c.byref(length))
                assert status == 0, (kind, chat, status)
                ref = json.loads(output.value)
                assert ref['type'] == str(type_) and ref['media_kind'] == kind
                assert ref['server_id'] == str(SERVER_ID) and ref['created_at'] == NOW
                assert ref['conversation'] == chat.decode() and ref['author'] == PEER.decode()
                assert ref['from_user'] == chat.decode() and ref['chat_user'] == PEER.decode()
                assert ref['source_xml'] == source.decode()
                assert ref['text'].startswith('<msg>') and not ref['text'].startswith(PEER.decode())
                assert all(start != 0x400000000 for start, _ in item.memory.read_ranges), 'reference must not read audio bytes'
                if kind == 'file':
                    ref['file_name'] = 'fixture.pdf'
                references.append(ref)
                checks += 8
                # Same object, but a different requested native type, cannot
                # substitute its XML for a reference to another media kind.
                assert decode(c.byref(item.request), accept, None, 3 if type_ != 3 else 34,
                              output, len(output), c.byref(length)) == 1
                checks += 1
        denied = SyntheticMessage('270645', 'image', ROOM)
        @ACCEPT_CHAT
        def reject(_context, _conversation):
            return 0
        assert decode(c.byref(denied.request), reject, None, 3, output, len(output), c.byref(length)) == 1
        assert all(end <= MESSAGE_ADDRESS + 0x48 for _, end in denied.memory.read_ranges)
        checks += 2
        reference_path = out / 'decoded-references.json'
        reference_path.write_text(json.dumps(references, ensure_ascii=False, indent=2) + '\n')
        binary = out / 'reference-send-fixture'
        command = ['xcrun', 'clang++', '-std=c++17', '-fobjc-arc', '-fblocks', '-arch', 'arm64',
                   '-mmacosx-version-min=13.0', '-O2', '-Wall', '-Wextra', '-Werror',
                   str(ROOT / 'release-tools/mac-native-send-fixture.mm'),
                   str(ROOT / 'weal/native/macos/capture/send_gate.mm'),
                   str(ROOT / 'weal/native/macos/capture/task_ledger.mm'),
                   '-lsqlite3', '-framework', 'Foundation', '-o', str(binary)]
        build = subprocess.run(command, text=True, capture_output=True)
        (out / 'compiler.log').write_text(build.stdout + build.stderr)
        build.check_returncode()
        result = subprocess.run([str(binary), str(reference_path)], text=True, capture_output=True, timeout=30)
        (out / 'run.log').write_text(result.stdout + result.stderr)
        result.check_returncode()
        record.update(decoder_checks=checks, references=len(references), native=json.loads(result.stdout))
        record['sources_stable'] = all(hashlib.sha256((ROOT / name).read_bytes()).hexdigest() == digest for name, digest in sources.items())
        record['success'] = record['sources_stable']
    finally:
        (out / 'result.json').write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(record, ensure_ascii=False))
    return record['success']


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path)
    args = parser.parse_args()
    raise SystemExit(0 if run(args.out.resolve()) else 1)

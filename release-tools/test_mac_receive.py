"""Build the native receive decoder and exercise only synthetic message objects."""
import argparse
import ctypes as c
import importlib.util
import json
import os
from pathlib import Path
import platform
import plistlib
import random
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from xml.sax.saxutils import escape

from build_native_macos import build_receive_library, build_weal_access, install_receive_component, RECEIVE_LIBRARY
from build_macos import app_sources

ROOT = Path(__file__).resolve().parents[1]
READ = c.CFUNCTYPE(c.c_int, c.c_void_p, c.c_uint64, c.c_void_p, c.c_size_t)
ACCEPT_CHAT = c.CFUNCTYPE(c.c_int, c.c_void_p, c.c_char_p)
QUOTE = ('<msg><appmsg><type>57</type><title>温迪，a &amp; b</title><refermsg>'
         '<type>1</type><svrid>18446744073709551614</svrid><chatusr>wxid_fixture_self</chatusr>'
         '<displayname>原作者</displayname><content><![CDATA[旧句 <tag> & 引用]]></content>'
         '</refermsg><appattach><aeskey>fixture-omitted-field</aeskey></appattach></appmsg></msg>')


class Request(c.Structure):
    _fields_ = [('abi_version', c.c_uint32), ('struct_size', c.c_uint32),
                ('architecture', c.c_char_p), ('slice_sha256', c.c_char_p),
                ('build', c.c_char_p), ('cpu_subtype', c.c_uint32),
                ('image_base', c.c_uint64), ('message_address', c.c_uint64),
                ('receive_mode', c.c_uint32), ('now_seconds', c.c_uint64),
                ('account', c.c_char_p), ('read_bytes', READ), ('read_context', c.c_void_p)]


class Memory:
    def __init__(self):
        self.parts = {}
        self.calls = 0
        self.read_ranges = []
        self.callback = READ(self.read)

    def read(self, _context, address, output, length):
        self.calls += 1
        self.read_ranges.append((address, address + length))
        for start, data in self.parts.items():
            offset = address - start
            if 0 <= offset <= len(data) and length <= len(data) - offset:
                c.memmove(output, bytes(data[offset:offset + length]), length)
                return 1
        return 0


class DecoderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix='weal-native-receive-')
        cls.contents = Path(cls.temp.name) / 'WeAL.app/Contents'
        cls.library_path = cls.contents / 'Frameworks' / RECEIVE_LIBRARY
        cls.library_path.parent.mkdir(parents=True)
        cls.inspector = cls.contents / 'Resources/app/mac/native_image.py'
        cls.inspector.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / 'weal/app/mac/native_image.py', cls.inspector)
        (cls.contents / 'Info.plist').write_bytes(plistlib.dumps({'CFBundleIdentifier': 'org.wendi.public.weal'}))
        native_arch = 'arm64' if platform.machine() == 'arm64' else 'x64'
        build_receive_library(cls.library_path, native_arch)
        cls.library = c.CDLL(str(cls.library_path))
        cls.library.weal_mac_receive_profile.restype = c.c_char_p
        cls.profile = json.loads(cls.library.weal_mac_receive_profile())
        cls.decode = cls.library.weal_mac_receive_decode
        cls.decode.argtypes = [c.POINTER(Request), c.c_void_p, c.c_size_t, c.POINTER(c.c_size_t)]
        cls.decode.restype = c.c_int
        cls.decode_chat = cls.library.weal_mac_receive_decode_chat
        cls.decode_chat.argtypes = [c.POINTER(Request), c.c_char_p, c.c_void_p, c.c_size_t, c.POINTER(c.c_size_t)]
        cls.decode_chat.restype = c.c_int
        cls.decode_matching = cls.library.weal_mac_receive_decode_matching
        cls.decode_matching.argtypes = [c.POINTER(Request), ACCEPT_CHAT, c.c_void_p, c.c_void_p, c.c_size_t, c.POINTER(c.c_size_t)]
        cls.decode_matching.restype = c.c_int
        cls.original_header = cls.library.weal_mac_receive_original_header
        cls.original_header.argtypes = [c.POINTER(Request), c.c_char_p, c.c_uint64, c.c_void_p, c.c_size_t, c.POINTER(c.c_size_t)]
        cls.original_header.restype = c.c_int
        other_arch = 'x64' if native_arch == 'arm64' else 'arm64'
        build_receive_library(Path(cls.temp.name) / 'cross-compiled.dylib', other_arch)

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def setUp(self):
        self.memory = Memory()
        self.object = bytearray(632)
        self.message_address = 0x200000000
        self.memory.parts[self.message_address] = self.object
        self.request = Request(abi_version=1, struct_size=c.sizeof(Request), architecture=b'arm64',
                               slice_sha256=self.profile['slice_sha256'].encode(), build=b'270390',
                               cpu_subtype=0, image_base=0x100000000, message_address=self.message_address,
                               receive_mode=1, now_seconds=int(time.time()), account=b'wxid_fixture_self',
                               read_bytes=self.memory.callback, read_context=None)
        struct.pack_into('<Q', self.object, 0, self.request.image_base + 0x9799028)
        struct.pack_into('<I', self.object, 0x0c, 1)
        struct.pack_into('<Q', self.object, 0xf8, 18446744073709551615)
        struct.pack_into('<I', self.object, 0x114, self.request.now_seconds)
        self.put_string(0x18, b'wxid_fixture_peer')
        self.put_string(0x30, self.request.account)
        self.put_string(0x130, '合成消息'.encode())

    def put_string(self, offset, value, force_long=False):
        self.object[offset:offset + 24] = b'\0' * 24
        if len(value) <= 22 and not force_long:
            self.object[offset:offset + len(value)] = value
            self.object[offset + 23] = len(value)
        else:
            address = 0x300000000 + offset * 0x100000
            self.memory.parts[address] = value + b'\0'
            struct.pack_into('<QQQ', self.object, offset, address, len(value), (1 << 63) | (len(value) + 1))

    def run_decoder(self, capacity=100000, *, scope=..., original=None, accept=...):
        output = c.create_string_buffer(b'stale output', capacity)
        size = c.c_size_t(123)
        args = (output, capacity, c.byref(size))
        if original is not None:
            status = self.original_header(c.byref(self.request), scope, original, *args)
        elif accept is not ...:
            status = self.decode_matching(c.byref(self.request), accept, None, *args)
        elif scope is ...:
            status = self.decode(c.byref(self.request), *args)
        else:
            status = self.decode_chat(c.byref(self.request), scope, *args)
        if status != 0:
            self.assertEqual(output.value, b'')
            if status != 5:
                self.assertEqual(size.value, 0)
            return status, None
        self.assertEqual(len(output.value), size.value)
        return status, json.loads(output.value)

    def test_private_short_string_and_exact_uint64(self):
        status, event = self.run_decoder()
        self.assertEqual(status, 0)
        self.assertEqual(event['message_id'], '18446744073709551615')
        self.assertEqual(event['message'][0]['data']['text'], '合成消息')
        self.assertEqual(event['user_id'], 'wxid_fixture_peer')
        self.assertEqual(event['to_wxid'], self.request.account.decode())

    def test_historical_lookup_verifies_original_before_reading_a_sender(self):
        server_id = 2**64 - 1
        peer = b'wxid_fixture_peer'
        group = b'fixture@chatroom'
        self.request.now_seconds += 620
        self.assertEqual(self.run_decoder(scope=peer), (1, None))
        self.memory.read_ranges.clear()
        ok, header = self.run_decoder(scope=peer, original=server_id)
        self.assertEqual(ok, 0)
        self.assertEqual((header['message_id'], header['target_id'], header['sender_wxid']),
                         (str(server_id), peer.decode(), peer.decode()))
        self.assertNotIn('message', header)
        content = self.message_address + 0x130
        self.assertTrue(all(end <= content for _, end in self.memory.read_ranges))
        self.put_string(0x18, group)
        for chat, original in ((peer, server_id), (group, server_id-1), (group, 0)):
            self.memory.read_ranges.clear()
            self.assertNotEqual(self.run_decoder(scope=chat, original=original)[0], 0)
            self.assertTrue(all(end <= content for _, end in self.memory.read_ranges))

    def test_historical_group_lookup_stops_at_the_sender_prefix(self):
        server_id = 2**64 - 1
        group = b'fixture@chatroom'
        self.put_string(0x18, group)
        self.request.now_seconds += 120
        for member, ending, body, long_string in (
                (b'x', b'\n', b'private', False), (b'a'*127, b'\r\n', b'private'*800, True)):
            prefix = member + b':' + ending
            self.put_string(0x130, prefix + body, force_long=long_string)
            self.memory.read_ranges.clear()
            status, header = self.run_decoder(scope=group, original=server_id)
            self.assertEqual(status, 0)
            self.assertEqual((header['sender_wxid'], header['group_id']), (member.decode(), group.decode()))
            self.assertNotIn('message', header)
            address = (struct.unpack_from('<Q', self.object, 0x130)[0] if long_string
                       else self.message_address + 0x130)
            first, last = address + len(prefix), address + len(prefix) + len(body)
            self.assertFalse(any(low < last and high > first for low, high in self.memory.read_ranges))
        for prefix in (b'bad sender:', b'member:x', self.request.account+b':\n', b'a'*128+b':\n'):
            self.put_string(0x130, prefix + b'body')
            self.assertNotEqual(self.run_decoder(scope=group, original=server_id)[0], 0)

    def test_weal_loads_its_bundled_decoder_and_compares_the_image(self):
        spec = importlib.util.spec_from_file_location('bundled_native_image', self.inspector)
        inspector = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(inspector)
        p = self.profile
        image = {'architecture': p['architecture'], 'cpu_subtype': p['cpu_subtype'], 'sha256': p['slice_sha256']}
        report = {'build': p['build'], 'image': image, 'messaging_verified': False}
        self.assertEqual(inspector.bundled_receive_decoder(report), {'loaded': True, 'layout_matches': True})
        self.assertEqual(inspector.bundled_receive_decoder(dict(report, build='unknown')),
                         {'loaded': True, 'layout_matches': False})
        image['sha256'] = '0' * 64
        self.assertEqual(inspector.bundled_receive_decoder(report), {'loaded': True, 'layout_matches': False})
        self.assertFalse(report['messaging_verified'])
        # An identical file outside the fixed bundle path must not be loaded.
        moved = Path(self.temp.name) / 'elsewhere.dylib'
        self.library_path.rename(moved)
        try:
            self.assertEqual(inspector.bundled_receive_decoder(report), {'loaded': False, 'layout_matches': False})
            self.library_path.symlink_to(moved)
            self.assertEqual(inspector.bundled_receive_decoder(report), {'loaded': False, 'layout_matches': False})
        finally:
            self.library_path.unlink(missing_ok=True)
            moved.rename(self.library_path)

    def test_long_strings_and_aslr(self):
        text = '你好，风会将这段合成消息送到本机解码器。' * 100
        self.put_string(0x130, text.encode())
        self.put_string(0x18, b'wxid_fixture_peer', force_long=True)
        self.request.image_base += 0x400000
        struct.pack_into('<Q', self.object, 0, self.request.image_base + 0x9799028)
        self.assertEqual(self.run_decoder()[1]['message'][0]['data']['text'], text)

    def test_group_member_and_typed_at(self):
        self.put_string(0x18, b'fixture@chatroom')
        self.put_string(0x130, 'wxid_fixture_peer:\n@温迪 你好'.encode())
        status, event = self.run_decoder()
        self.assertEqual(status, 0)
        self.assertEqual(event['group_id'], 'fixture@chatroom')
        self.assertEqual(event['user_id'], 'wxid_fixture_peer')
        self.assertEqual(event['message'], [{'type': 'text', 'data': {'text': 'wxid_fixture_peer:\n@温迪 你好'}}])

    def test_direction_and_own_echo(self):
        self.put_string(0x30, b'wxid_other_account')
        self.assertEqual(self.run_decoder()[0], 1)
        self.put_string(0x30, self.request.account)
        self.put_string(0x18, self.request.account)
        self.assertEqual(self.run_decoder()[0], 1)
        self.put_string(0x18, b'fixture@chatroom')
        self.put_string(0x130, self.request.account + b':\nOwn device echo')
        self.assertEqual(self.run_decoder()[0], 1)

    def test_unknown_version_rejected_before_memory_read(self):
        for name, value in [('build', b'270391'), ('architecture', b'x64'),
                            ('slice_sha256', b'0' * 64), ('cpu_subtype', 2)]:
            with self.subTest(name=name):
                previous = getattr(self.request, name)
                setattr(self.request, name, value)
                self.assertEqual(self.run_decoder()[0], 2)
                self.assertEqual(self.memory.calls, 0)
                setattr(self.request, name, previous)

    def test_old_mode_and_media_ignored(self):
        self.request.receive_mode = 0
        self.assertEqual(self.run_decoder()[0], 1)
        self.assertEqual(self.memory.calls, 0)
        self.request.receive_mode = 1
        struct.pack_into('<I', self.object, 0x0c, 49)
        self.assertEqual(self.run_decoder()[0], 1)

    def test_object_bounds_and_unmapped_long_pointer(self):
        self.memory.parts[self.message_address] = self.object[:0x130 + 23]
        self.assertEqual(self.run_decoder()[0], 4)
        self.memory.parts[self.message_address] = self.object
        self.put_string(0x130, b'A' * 64)
        struct.pack_into('<Q', self.object, 0x130, 0xfffffffffffffff0)
        self.assertEqual(self.run_decoder()[0], 4)

    def test_scope_filters_before_inline_or_indirect_body_read(self):
        selected = b'fixture@chatroom'
        for from_id, to_id, body in [
            (b'wxid_fixture_peer', self.request.account, b'short'),
            (b'elsewhere@chatroom', self.request.account, b'other:\n' + b'x' * 64),
            (selected, b'different_login', b'other:\n' + b'y' * 64),
        ]:
            with self.subTest(sender=from_id, recipient=to_id):
                self.put_string(0x18, from_id)
                self.put_string(0x30, to_id)
                self.put_string(0x130, body)
                self.memory.read_ranges.clear()
                self.assertEqual(self.run_decoder(scope=selected), (1, None))
                # The negative test checks every byte requested, including a
                # bulk object read that would already contain inline content.
                ranges = self.memory.read_ranges
                self.assertTrue(ranges)
                self.assertTrue(all(self.message_address <= a < b <= self.message_address + 0x48
                                    for a, b in ranges), ranges)
                if to_id != self.request.account:
                    peer = self.message_address + 0x18
                    self.assertFalse(any(a < peer + 24 and b > peer for a, b in ranges))

    def test_scope_requires_selection_and_preserves_allowed_private_and_room(self):
        for selection in [None, b'', b'bad room', b'filehelper', b'x' * 128]:
            with self.subTest(selection=selection):
                self.assertEqual(self.run_decoder(scope=selection), (3, None))
                self.assertFalse(self.memory.read_ranges)
        self.assertEqual(self.run_decoder(scope=b'wxid_fixture_peer')[1]['message_type'], 'private')
        self.put_string(0x18, b'fixture@chatroom')
        self.put_string(0x130, b'member:\nhello')
        self.assertEqual(self.run_decoder(scope=b'fixture@chatroom')[1]['user_id'], 'member')

    def test_multi_chat_filter_sees_only_verified_conversations_and_requires_an_explicit_yes(self):
        self.assertEqual(self.run_decoder(accept=ACCEPT_CHAT()), (3, None))
        self.assertFalse(self.memory.read_ranges)
        seen = []
        def decide(_, chat):
            seen.append(chat)
            return -1
        reject = ACCEPT_CHAT(decide)
        self.put_string(0x130, b'content ' * 32)
        self.assertEqual(self.run_decoder(accept=reject), (1, None))
        self.assertEqual(seen, [b'wxid_fixture_peer'])
        self.assertTrue(all(self.message_address <= a < b <= self.message_address + 0x48 for a, b in self.memory.read_ranges))
        for chat, recipient in [(b'wxid_fixture_peer', b'wrong_account'), (b'filehelper', self.request.account),
                                (self.request.account, self.request.account)]:
            self.put_string(0x18, chat)
            self.put_string(0x30, recipient)
            self.assertNotEqual(self.run_decoder(accept=reject)[0], 0)
        self.assertEqual(seen, [b'wxid_fixture_peer'])

    def test_vtable_timestamp_and_zero_id(self):
        self.object[0] ^= 1
        self.assertEqual(self.run_decoder()[0], 3)
        self.object[0] ^= 1
        for shift in [-11, 11]:
            struct.pack_into('<I', self.object, 0x114, self.request.now_seconds + shift)
            self.assertEqual(self.run_decoder()[0], 1)
        struct.pack_into('<I', self.object, 0x114, self.request.now_seconds)
        struct.pack_into('<Q', self.object, 0xf8, 0)
        self.assertEqual(self.run_decoder()[0], 3)

    def test_invalid_string_encodings_and_lengths(self):
        for value in [b'invalid\0text', b'\xc0\xaf', b'\xed\xa0\x80', b' ', b'x' * 16001]:
            with self.subTest(length=len(value)):
                self.put_string(0x130, value)
                self.assertEqual(self.run_decoder()[0], 3)
        self.put_string(0x130, b'A')
        self.object[0x130 + 23] = 23
        self.assertEqual(self.run_decoder()[0], 3)
        self.put_string(0x130, b'A' * 64)
        struct.pack_into('<Q', self.object, 0x140, (1 << 63) | 10)
        self.assertEqual(self.run_decoder()[0], 3)

    def test_output_bounds_and_request_abi(self):
        self.assertEqual(self.run_decoder(capacity=20)[0], 5)
        self.request.abi_version = 2
        self.assertEqual(self.run_decoder()[0], 3)

    def test_random_object_bytes_do_not_escape_reader(self):
        rng = random.Random(270390)
        for _ in range(500):
            self.object[:] = rng.randbytes(len(self.object))
            struct.pack_into('<Q', self.object, 0, self.request.image_base + 0x9799028)
            struct.pack_into('<I', self.object, 0x0c, 1)
            struct.pack_into('<I', self.object, 0x114, self.request.now_seconds)
            self.assertIn(self.run_decoder()[0], (3, 4))

    def assert_wendi_receives(self, expected_text):
        node = shutil.which('node')
        self.assertIsNotNone(node)
        status, event = self.run_decoder()
        self.assertEqual(status, 0)
        script = """
const assert = require('node:assert/strict');
const {normalize} = require('./weal/app/mac/onebot-message.cjs');
const {incomingRow} = require('./dashboard/app/wechat-native/werc-transport.cjs');
const event = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const row = normalize(event, {self:event.self_id, account:'synthetic-mac-slot'});
assert.ok(row);
const incoming = incomingRow({position:1,payload:row}, 'synthetic-mac-slot',
    {account:event.self_id,scope:'all',private:true,groups:true}, Date.now(), ()=>100);
assert.ok(incoming);
assert.equal(row.message.native_message_id, event.message_id);
assert.equal(incoming.text, process.argv[1]);
"""
        subprocess.run([node, '-e', script, expected_text], input=json.dumps(event).encode(), cwd=ROOT, check=True)

    def test_decoder_output_enters_existing_wendi_receiver(self):
        self.assert_wendi_receives('合成消息')

    def test_decoder_feeds_simulated_background_round_trip(self):
        self.request.account = b'wxid_example_self'
        self.put_string(0x30, self.request.account)
        self.put_string(0x18, b'wxid_example_peer')
        self.put_string(0x130, '测试消息'.encode())
        source, listener = socket.socketpair()
        with source, listener:
            fd = listener.fileno()
            child = subprocess.Popen(['node', '--test', '--test-isolation=none',
                                      '--test-name-pattern=simulated desktop delivers', 'weal/tests/macos-onebot.test.cjs'],
                                     cwd=ROOT, pass_fds=(fd,), env={**os.environ, 'WEAL_SYNTHETIC_DECODER_FD': str(fd)})
            listener.close()
            try:
                source.settimeout(480)
                self.assertEqual(source.recv(1), b'?')
                # The desktop has connected. Create a genuinely fresh event on the real clock.
                self.request.now_seconds = int(time.time())
                struct.pack_into('<I', self.object, 0x114, self.request.now_seconds)
                status, event = self.run_decoder(scope=b'wxid_example_peer')
                self.assertEqual(status, 0)
                source.sendall(json.dumps(event).encode())
                source.shutdown(socket.SHUT_WR)
                self.assertEqual(child.wait(timeout=90), 0)
            finally:
                if child.poll() is None:
                    child.kill()
                    child.wait()

    def test_group_envelope_is_removed_once(self):
        self.put_string(0x18, b'fixture@chatroom')
        text = 'wxid_other_person:\nA body that looks like an envelope'
        self.put_string(0x130, ('wxid_fixture_peer:\n' + text).encode())
        self.assert_wendi_receives(text)

    def test_group_line_endings_match_released_wendi(self):
        chat = 'fixture@chatroom'
        body = 'another_member:\r\n温迪，保留这一行\r\n以及下一行'
        cases = []
        for ending in ('\n', '\r\n'):
            for sender in ('a', 'm' * 127):
                prefix = sender + ':' + ending
                cases.extend([(chat, sender, prefix + body, 1, body),
                              (chat, sender, prefix + QUOTE, 49, '温迪，a & b')])
        cases.append(('wxid_fixture_peer', 'wxid_fixture_peer', body, 1, body))
        samples = []
        for target, sender, wire, kind, text in cases:
            with self.subTest(target=target, sender_length=len(sender), kind=kind, crlf=wire.startswith(sender + ':\r\n')):
                struct.pack_into('<I', self.object, 0x0c, kind)
                self.put_string(0x18, target.encode())
                self.put_string(0x130, wire.encode())
                status, event = self.run_decoder(scope=target.encode())
                self.assertEqual(status, 0)
                self.assertEqual(event['user_id'], sender)
                if kind == 1:
                    self.assertEqual(event['message'][0]['data']['text'], wire)
                else:
                    self.assertEqual(event['message'][0]['data']['server_id'], '18446744073709551614')
                samples.append(dict(chat=target, sender=sender, wire=wire, kind=kind, text=text, event=event))
        self.assertEqual(len(samples), len(cases))
        subprocess.run(['node', 'release-tools/test_mac_windows_parity.cjs', '--native-line-endings'],
                       cwd=ROOT, input=json.dumps(samples), text=True, check=True)

    def test_group_header_must_be_complete_and_at_the_start(self):
        self.put_string(0x18, b'fixture@chatroom')
        for header in ('member:', 'member:\r', 'member:\r\r\n', ':\r\n', 'bad:member:\n',
                       'a' * 128 + ':\r\n', 'member\u2028id:\r\n'):
            with self.subTest(header=header):
                self.put_string(0x130, (header + 'text\nother:\n温迪').encode())
                self.assertEqual(self.run_decoder(scope=b'fixture@chatroom'), (3, None))
        for ending in (b'\n', b'\r\n'):
            self.put_string(0x130, self.request.account + b':' + ending + b'own message')
            self.assertEqual(self.run_decoder(scope=b'fixture@chatroom'), (1, None))

    def test_private_capture_classifies_outer_card_and_keeps_raw_original_only_when_requested(self):
        capture = self.library.weal_mac_receive_capture_matching
        capture.argtypes = [c.POINTER(Request), ACCEPT_CHAT, c.c_void_p, c.c_int,
                            c.c_void_p, c.c_size_t, c.POINTER(c.c_size_t)]
        capture.restype = c.c_int
        struct.pack_into('<I', self.object, 0x0c, 49)
        self.put_string(0x130, QUOTE.encode())

        @ACCEPT_CHAT
        def accept(_context, peer):
            return int(peer == b'wxid_fixture_peer')

        for retain in [0, 1]:
            output = c.create_string_buffer(100000)
            size = c.c_size_t()
            self.assertEqual(capture(c.byref(self.request), accept, None, retain, output, len(output), c.byref(size)), 0)
            event = json.loads(output.value)
            self.assertEqual((event['native_type'], event['native_subtype']), (49, 57))
            self.assertEqual(event['message_id'], '18446744073709551615')
            self.assertEqual(event['message'][0]['data']['server_id'], '18446744073709551614')
            self.assertNotIn('fixture-omitted-field', json.dumps(event['message']))
            if retain:
                self.assertEqual(event['weal_native_original'], {'type': '49', 'app_subtype': 57, 'text': QUOTE})
            else:
                self.assertNotIn('weal_native_original', event)

    def test_native_quote_reaches_wendi_through_the_persistent_inbox(self):
        struct.pack_into('<I', self.object, 0x0c, 49)
        cases = [('wxid_fixture_peer', '', QUOTE),
                 ('room@chatroom', 'member:\n', QUOTE),
                 ('room@chatroom', 'member:\n', QUOTE.replace('温迪，a &amp; b', '收到').replace('旧句', '温迪'))]
        events = []
        for chat, prefix, xml in cases:
            self.put_string(0x18, chat.encode())
            self.put_string(0x130, (prefix + xml).encode())
            status, event = self.run_decoder(scope=chat.encode())
            self.assertEqual(status, 0)
            self.assertEqual(event['message'][0]['type'], 'weal_text_quote')
            self.assertEqual(event['message'][0]['data']['server_id'], '18446744073709551614')
            self.assertNotIn('fixture-omitted-field', json.dumps(event))
            events.append(event)
        script = """
const assert = require('node:assert/strict');
const {DatabaseSync} = require('node:sqlite');
const {ReceiveChannel} = require('./weal/app/receive-channel.cjs');
const {normalize} = require('./weal/app/mac/onebot-message.cjs');
const {incomingRow} = require('./dashboard/app/wechat-native/werc-transport.cjs');
const events = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
for (const [i,event] of events.entries()) {
    const db = new DatabaseSync(':memory:');
    const account = 'fixture-slot', self = event.self_id;
    const channel = new ReceiveChannel(db).bind(account, self, 'fixture');
    const payload = normalize(event, {self,account});
    assert.equal(channel.accept(payload), true);
    assert.equal(channel.accept(payload), false);
    const record = db.prepare('SELECT * FROM receive_messages').get();
    assert.equal(record.message_id, '18446744073709551615');
    assert.equal(record.conversation, event.target_id);
    const row = {position:record.position, payload:JSON.parse(record.payload)};
    const msg = incomingRow(row, account, {account:self,scope:'all',private:true,groups:true}, Date.now(), ()=>100);
    if (i === 2) {
        assert.equal(msg, null);  // Bot name occurs only in old quoted speech.
    } else {
        assert.equal(msg.text, '温迪，a & b');
        assert.equal(msg.quote.text, '旧句 <tag> & 引用');
        assert.equal(msg.quote.authorRole, 'assistant');
        assert.equal(msg.quote.name, '原作者');
        assert.equal(msg.senderId, i ? 'member' : 'wxid_fixture_peer');
        assert.equal(msg.chatId, event.target_id);
    }
    db.close();
}
"""
        subprocess.run(['node', '-e', script], input=json.dumps(events).encode(), cwd=ROOT, check=True)

    def test_native_media_and_card_quotes_keep_only_visible_fields(self):
        outer_text = '温迪，a & b'
        quoted_id = '18446744073709551614'
        original_id = '18446744073709551615'
        def ref(kind, content):
            xml = QUOTE.replace('<type>1</type>', '<type>'+kind+'</type>')
            return xml.replace('<![CDATA[旧句 <tag> & 引用]]>', escape(content))
        def card(kind, title, more=''):
            return '<msg><appmsg><type>'+kind+'</type><title>'+escape(title)+'</title>'+more+'</appmsg></msg>'
        opaque = '<media><url>fixture-private-locator</url></media>'
        cases = [(kind, opaque, None) for kind in
                 ('3', '34', '43', '47', '42', '48', '50', '62', '10002', '0', '4294967295')]
        for subtype in ('3', '4', '19', '33', '36', '2000', '2001'):
            cases.append(('49', card(subtype, 'fixture-private-locator', opaque), {'type':subtype}))
        for kind in ('5','6','57'):
            cases.append(('49',card(kind,'封面 & 标题',opaque),{'type':kind,'title':'封面 & 标题'}))
        for kind, content in [('1','更早的发言'),('49',card('6','更早的发言',opaque))]:
            inner = '<refermsg><type>'+kind+'</type><displayname>乙</displayname><content>'+escape(content)+'</content></refermsg>'
            prior = {'type':kind,'author':'乙', **({'text':'更早的发言'} if kind=='1' else {'card_type':'6','title':'更早的发言'})}
            cases.append(('49',card('57','引用回复',inner),{'type':'57','title':'引用回复','reference':prior}))
        struct.pack_into('<I', self.object, 0x0c, 49)
        comparisons = []
        for chat, prefix in [('wxid_fixture_peer',''),('room@chatroom','member:\n')]:
            self.put_string(0x18, chat.encode())
            for kind, content, preview in cases:
                with self.subTest(chat=chat, kind=kind, preview=preview):
                    self.put_string(0x130, (prefix+ref(kind,content)).encode())
                    status, event = self.run_decoder(scope=chat.encode())
                    self.assertEqual(status, 0)
                    self.assertEqual(event['message_id'], original_id)
                    data = {'quoted_type':kind,'text':outer_text,'server_id':quoted_id,
                            'author':'原作者','author_id':'wxid_fixture_self'}
                    if preview:
                        data['quoted_card'] = preview
                    self.assertEqual(event['message'], [{'type':'weal_card_quote','data':data}])
                    self.assertNotIn('fixture-private-locator', json.dumps(event))
                    comparisons.append({'chat':chat, 'sender':'member' if prefix else chat,
                                        'xml':ref(kind,content), 'event':event})
        subprocess.run(['node','release-tools/test_mac_windows_parity.cjs','--native-quotes'],
                       cwd=ROOT, input=json.dumps(comparisons), text=True, check=True)
        for inner in (card('1','未知'), card('5',''),
                      card('6','多个标题','<title>重复</title>'),
                      card('57','二义引用','<refermsg/><refermsg/>'),
                      '<!DOCTYPE msg SYSTEM "file:///absent-fixture">'+card('6','文件')):
            self.put_string(0x130, ('member:\n'+ref('49',inner)).encode())
            self.assertEqual(self.run_decoder(scope=b'room@chatroom'), (1,None))

    def test_shared_link_context_matches_windows(self):
        self.assertTrue(self.profile['link_card_decoder'])
        struct.pack_into('<I', self.object, 0x0c, 49)
        samples = []
        title = ' 标题 & <正文> '
        for chat, description in [('fixture@chatroom','简介 & 内容'), ('fixture@chatroom',None),
                                  ('fixture@chatroom','长' * 599 + '🌊结尾'), ('wxid_fixture_peer','私聊简介')]:
            group = chat.endswith('@chatroom')
            # Keep the original card and route for Windows; Mac sees only the decoder's product.
            des = '' if description is None else '<des><![CDATA[' + description + ']]></des>'
            xml = ('<msg><appmsg><type>5</type><title><![CDATA[' + title + ']]></title>' + des +
                   '<url>https://omitted-link-target.invalid/secret</url><thumburl>omitted-link-target</thumburl></appmsg></msg>')
            self.put_string(0x18, chat.encode())
            self.put_string(0x130, (('wxid_fixture_peer:\n' if group else '') + xml).encode())
            status,event = self.run_decoder(scope=chat.encode())
            self.assertEqual(status, 0)
            part, = event['message']
            self.assertEqual(part['type'], 'weal_link_card')
            self.assertEqual(set(part['data']), {'title','description'})
            self.assertNotIn('omitted-link-target', json.dumps(event))
            self.assertEqual(event['message_id'], '18446744073709551615')
            summary = (description or '').encode('utf-16-le')[:1200].decode('utf-16-le','surrogatepass')
            samples.append({'name':'compiled_link_' + str(len(samples)), 'chat':chat, 'xml':xml, 'event':event,
                            'expectedPreview':{'标题':title.strip(),'简介':summary} if group else None})
        subprocess.run(['node','release-tools/test_mac_windows_parity.cjs','--native-links'],
                       cwd=ROOT, input=json.dumps(samples), text=True, check=True)

    def test_file_card_names_match_windows_without_attachment_bytes(self):
        self.assertTrue(self.profile['file_card_decoder'])
        struct.pack_into('<I', self.object, 0x0c, 49)
        samples = []
        for chat, title in [('fixture@chatroom','周报 & <修改>.pdf'), ('fixture@chatroom','👩‍🔬 工作记录.txt'),
                            ('fixture@chatroom','README'), ('wxid_fixture_peer','私聊资料.zip')]:
            group = chat.endswith('@chatroom')
            xml = ('<msg><appmsg><type>6</type><title><![CDATA[' + title + ']]></title>'
                   '<appattach><attachid>fixture-private-locator</attachid><totallen>81</totallen></appattach>'
                   '<url>fixture-private-locator</url></appmsg></msg>')
            self.put_string(0x18, chat.encode())
            self.put_string(0x130, (('wxid_fixture_peer:\n' if group else '') + xml).encode())
            status, event = self.run_decoder(scope=chat.encode())
            self.assertEqual(status, 0)
            self.assertEqual(event['message'], [{'type':'weal_file_card', 'data':{'title':title}}])
            self.assertNotIn('fixture-private-locator', json.dumps(event))
            samples.append({'name':'compiled_file_'+str(len(samples)), 'chat':chat, 'xml':xml, 'event':event,
                            'expectedName':title if group else None})
        subprocess.run(['node','release-tools/test_mac_windows_parity.cjs','--native-files'],
                       cwd=ROOT, input=json.dumps(samples), text=True, check=True)

    def test_file_card_rejects_paths_and_ambiguous_titles(self):
        struct.pack_into('<I', self.object, 0x0c, 49)
        for fields in ['<title/>','<title>a.pdf</title><title>b.pdf</title>','<title><x>a</x>.pdf</title>',
                       '<title>../test.pdf</title>','<title>folder\\test.pdf</title>','<title>file:secret</title>',
                       '<title>a&#10;b.pdf</title>','<title>'+'a'*2001+'</title>',
                       '<title>报告.pdf</title><refermsg/>']:
            self.put_string(0x130, ('<appmsg><type>6</type>'+fields+'</appmsg>').encode())
            with self.subTest(fields=fields[:60]):
                self.assertEqual(self.run_decoder(),(1,None))

    def test_malformed_shared_link_is_ignored(self):
        struct.pack_into('<I', self.object, 0x0c, 49)
        for fields in ['<type>5</type><title/>', '<type>5</type><title>a</title><title>b</title>',
                       '<type>5</type><title>a</title><des>a</des><des>b</des>',
                       '<type>6</type><type>5</type><title>a</title>',
                       '<type>5</type><title>a</title><des><child/></des>',
                       '<type>5</type><title>' + 'x' * 2001 + '</title>']:
            self.put_string(0x130, ('<appmsg>' + fields + '</appmsg>').encode())
            self.assertEqual(self.run_decoder()[0], 1)

    def test_quote_refuses_ambiguous_cards_and_unsafe_xml(self):
        struct.pack_into('<I', self.object, 0x0c, 49)
        reference = '<svrid>18446744073709551614</svrid>'
        for xml in [QUOTE.replace('<type>57', '<type>6'), QUOTE.replace('<type>1', '<type>49'),
                    *(QUOTE.replace('<type>1</type>', '<type>'+kind+'</type>')
                      for kind in ('-3', '+48', '048', '4294967296', '48.0')),
                    QUOTE.replace(reference, reference * 2), QUOTE.replace(reference, '<svrid>-5</svrid>'),
                    QUOTE.replace(reference, '<svrid>18446744073709551615</svrid>'),
                    QUOTE.replace(reference, '<svrid>18446744073709551616</svrid>'),
                    QUOTE.replace('<title>', '<title><b>nested</b>'), QUOTE.replace('</msg>', ''),
                    '<!DOCTYPE msg SYSTEM "file:///nonexistent-fixture">' + QUOTE,
                    QUOTE.replace('</appmsg>', '<refermsg/></appmsg>')]:
            with self.subTest(xml=xml):
                self.put_string(0x130, xml.encode())
                self.assertEqual(self.run_decoder()[0], 1)
        # Pasting valid quote XML into a normal chat is still ordinary text.
        struct.pack_into('<I', self.object, 0x0c, 1)
        self.put_string(0x130, QUOTE.encode())
        self.assertEqual(self.run_decoder()[1]['message'][0]['type'], 'text')

    def test_quote_preserves_visible_text_and_avoids_ambiguous_attribution(self):
        struct.pack_into('<I', self.object, 0x0c, 49)
        base = QUOTE.replace('温迪，a &amp; b', '  温迪，a &amp; b\n').replace('旧句 <tag> & 引用', '  原文\n')
        author = '<chatusr>wxid_fixture_self</chatusr>'
        fallback = '<fromusr>wxid_fixture_peer</fromusr>'
        for xml, expected in [
                (base, 'wxid_fixture_self'), (base.replace(author, fallback), 'wxid_fixture_peer'),
                (base.replace(author, '<chatusr/>' + fallback), 'wxid_fixture_peer'),
                (base.replace(author, author + author + fallback), None),
                (base.replace(author, '<chatusr><x/></chatusr>' + fallback), None)]:
            with self.subTest(author=expected):
                self.put_string(0x130, xml.encode())
                status, event = self.run_decoder(scope=b'wxid_fixture_peer')
                self.assertEqual(status, 0)
                data = event['message'][0]['data']
                self.assertEqual(data.get('author_id'), expected)
                self.assertEqual(data['text'], '  温迪，a & b\n')
                self.assertEqual(data['quoted_text'], '  原文\n')
                self.assertIs(data['quoted_text_complete'], True)
        long_excerpt = ' ' * 1601 + '原文'
        self.put_string(0x130, QUOTE.replace('旧句 <tag> & 引用', long_excerpt).encode())
        data = self.run_decoder(scope=b'wxid_fixture_peer')[1]['message'][0]['data']
        self.assertEqual(data['quoted_text'], '原文')
        self.assertIs(data['quoted_text_complete'], False)
        for body in ('温迪，a &amp; b', '旧句 <tag> & 引用'):
            self.put_string(0x130, QUOTE.replace(body, ' \n').encode())
            self.assertEqual(self.run_decoder(scope=b'wxid_fixture_peer'), (1, None))

    def test_appkit_background_submit_and_switch_between_login_check_and_press(self):
        helper = Path(self.temp.name) / 'own-background-submit'
        subprocess.run(['xcrun', 'clang', '-fobjc-arc', '-mmacosx-version-min=13.0',
                        ROOT / 'release-tools/mac-background-send-fixture.m',
                        '-framework', 'AppKit', '-framework', 'ApplicationServices', '-o', helper], check=True)
        run = subprocess.run([helper], check=True, text=True, capture_output=True, timeout=40)
        results = json.loads(run.stdout)
        cases = [('pressed', 'fixture-first-login', 'fixture-B'),
                 ('pressed', 'fixture-first-login', 'fixture-group'),
                 ('different_login', None, None),
                 ('pressed', 'fixture-second-login', 'fixture-group')]
        self.assertEqual(len(results), len(cases))
        for actual, (outcome, account, target) in zip(results,cases):
            delivered = [{'account':account, 'chat':target, 'text':'fixture reply'}] if account else []
            self.assertEqual(actual, {'outcome':outcome, 'deliveries':delivered, 'draft_and_focus_preserved':True})
        type(self).send_controls = {
            'self_pid_only': True, 'cases': len(cases), 'private_and_group_targeted': True,
            'initial_wrong_login_blocked': True, 'draft_and_focus_preserved': True,
            'switch_after_last_check_can_submit_as_other_fixture_login': True,
        }

    def test_appkit_selected_identifiers_against_independent_native_quote(self):
        # The candidate is taken from one of two separately decoded original messages.
        # The reference comes only from a third object's type-57 refermsg/svrid.
        folder = Path(self.temp.name)
        flags = ['xcrun', 'clang', '-fobjc-arc', '-Wall', '-Wextra', '-Werror', '-mmacosx-version-min=13.0',
                 '-framework', 'AppKit', '-framework', 'ApplicationServices', '-framework', 'Security']
        for arch in ('arm64', 'x86_64'):
            subprocess.run(flags + ['-arch', arch, 'release-tools/mac-selected-message.m',
                                    '-o', folder / ('selected-' + arch)], check=True, cwd=ROOT)
        harness = folder / 'selected-fixture'
        subprocess.run(flags + ['release-tools/mac-selected-message-fixture.m', '-o', harness], check=True, cwd=ROOT)
        marker = 'WEAL-CHECK-123456ABCDEF'
        account = self.request.account.decode()
        first, second, outer = (str(2**64 - i) for i in (3, 2, 1))
        cases = []

        def add(label, original, ref, scope, expected, **options):
            cases.append((label, {'marker': marker, 'original': original, 'quote_event': ref, 'scope': scope,
                                  **options}, expected))

        for chat, sender in [('wxid_fixture_peer', 'wxid_fixture_peer'), ('fixture@chatroom', 'room_member')]:
            prefix = sender + ':\n' if chat.endswith('@chatroom') else ''
            self.put_string(0x18, chat.encode())

            def decode_as(message_id, kind, body):
                struct.pack_into('<I', self.object, 0x0c, kind)
                struct.pack_into('<Q', self.object, 0xf8, int(message_id))
                self.put_string(0x130, (prefix + body).encode())
                result, event = self.run_decoder(scope=chat.encode())
                self.assertEqual(result, 0)
                return event

            original_a = decode_as(first, 1, marker)
            original_b = decode_as(second, 1, marker)
            other_text = decode_as(first, 1, 'WEAL-CHECK-000000000000')
            card = (QUOTE.replace('18446744073709551614', second)
                    .replace('wxid_fixture_self', sender).replace('旧句 <tag> & 引用', marker))
            quote = decode_as(outer, 49, card)
            scope = {'account': account, 'chat': chat, 'author': sender}
            checked = {'state': 'selected_marker_checked', 'text_reads': 2, 'id_reads': 4}
            add('second identical text is original', original_b, quote, scope,
                {**checked, 'containing_row': 'matches_reference', 'text_element': 'unavailable'})
            add('first identical text is different', original_a, quote, scope,
                {**checked, 'containing_row': 'differs_from_reference'})
            add('outer reply and list index are different', original_b, quote, scope,
                {**checked, 'text_element': 'differs_from_reference', 'containing_row': 'differs_from_reference'},
                text_identifier=outer, row_identifier='2')
            add('leaf can hold the identifier', original_b, quote, scope,
                {**checked, 'text_element': 'matches_reference', 'containing_row': 'non_decimal'},
                text_identifier=second, row_identifier='ChatRow')
            add('without external reference', original_b, None, scope,
                {**checked, 'containing_row': 'decimal_unverified'}, shape_only=True)
            short_text = '周末吃面'
            ordinary = decode_as(second, 1, short_text)
            add('existing ordinary message', ordinary, None, scope,
                {**checked, 'containing_row': 'decimal_unverified'}, marker=short_text, shape_only=True)
            add('out of range numeric label', original_b, quote, scope,
                {**checked, 'containing_row': 'non_decimal'}, row_identifier=str(2**64))
            add('different selected marker', other_text, quote, scope,
                {'state': 'marker_not_isolated_in_read_only_row', 'text_reads': 1, 'id_reads': 0})
            for different_excerpt in (marker + ' ', ' ' * 1601 + marker):
                different = decode_as(outer, 49, card.replace(marker, different_excerpt))
                add('padded or truncated reference', original_b, different, scope, {'state': 'invalid_reference'})
            for change in ('partial', 'list', 'editor', 'unconfirmed_readonly', 'foreign_parent'):
                add(change, original_b, quote, scope,
                    {'state': 'no_owned_message_row' if change == 'foreign_parent' else
                              'marker_not_isolated_in_read_only_row', 'text_reads': 0, 'id_reads': 0}, change=change)
            for change, texts, identifiers in [('parent', 1, 0), ('focus', 1, 0),
                                                ('recycled_text', 2, 2), ('recycled_id', 2, 4)]:
                add(change, original_b, quote, scope,
                    {'state': 'selection_changed', 'text_reads': texts, 'id_reads': identifiers}, change=change)
            for field in ('account', 'chat', 'author'):
                add('different ' + field, original_b, quote, {**scope, field: 'other'},
                    {'state': 'invalid_reference'})
            for key in ('message_id', 'sender_wxid', 'to_wxid', 'from_wxid', 'target_id'):
                add('inconsistent ' + key, original_b, {**quote, key: second if key == 'message_id' else 'other'},
                    scope, {'state': 'invalid_reference'})
            for field, value in [('author_id', ''), ('quoted_text', marker + 'x'), ('quoted_text_complete', 1),
                                 ('server_id', int(second)), ('server_id', str(2**64))]:
                segment = quote['message'][0]
                mutated = {**quote, 'message': [{**segment, 'data': {**segment['data'], field: value}}]}
                add('incorrect reference ' + field, original_b, mutated, scope, {'state': 'invalid_reference'})
            add('original is not a quote', original_b, original_b, scope, {'state': 'invalid_reference'})

        run = subprocess.run([harness], input=json.dumps([case for _, case, _ in cases]), text=True,
                             capture_output=True, check=True, timeout=10)
        results = json.loads(run.stdout)
        self.assertEqual(len(results), len(cases))
        for (label, _, expected), result in zip(cases, results):
            with self.subTest(label=label):
                self.assertEqual({key: result.get(key) for key in expected}, expected)
                self.assertLessEqual(result.keys(), {'state', 'text_element', 'containing_row', 'id_reads', 'text_reads'})
        for private_value in (marker, account, first, second, outer, 'room_member', 'fixture@chatroom'):
            self.assertNotIn(private_value, run.stdout)
        system_cases = [(case, expected) for label, case, expected in cases if label in
                        ('second identical text is original', 'first identical text is different',
                         'outer reply and list index are different', 'leaf can hold the identifier', 'existing ordinary message')]
        system_run = subprocess.run([harness, '--system'], input=json.dumps([case for case, _ in system_cases]),
                                    text=True, capture_output=True, check=True, timeout=30)
        observed = json.loads(system_run.stdout)
        self.assertEqual(len(observed), len(system_cases))
        for result, (_, expected) in zip(observed, system_cases):
            for key, value in expected.items():
                if key not in ('id_reads', 'text_reads'):
                    self.assertEqual(result.get(key), value, result)
        notifications = []
        for label, fixture, _ in cases:
            if label == 'second identical text is original':
                notifications.append((fixture, 'original_received', 1))
                notifications.append(({**fixture, 'posted_chat': 'fixture_elsewhere'}, 'outside_requested_chat', 0))
            elif label == 'first identical text is different':
                notifications.append((fixture, 'different_original', 0))
        delivery = subprocess.run([harness, '--background'], input=json.dumps([item[0] for item in notifications]),
                                  text=True, capture_output=True, check=True, timeout=30)
        delivered = json.loads(delivery.stdout)
        self.assertEqual(len(delivered), len(notifications))
        for report, (_, state, reads) in zip(delivered, notifications):
            self.assertEqual(report, {'state': state, 'body_reads': reads, 'draft_and_focus_preserved': True})
        # Send the bytes actually observed through the public AX callback into the real
        # WeAL/Wendi transport. This fixture's login is an explicit app property.
        actor, peer, body = 'wxid_example_self', 'wxid_example_peer', '测试消息'
        self.request.account = actor.encode()
        self.put_string(0x30, actor.encode())
        self.put_string(0x18, peer.encode())
        struct.pack_into('<I', self.object, 0x0c, 1)
        struct.pack_into('<Q', self.object, 0xf8, int(second))
        self.put_string(0x130, body.encode())
        decoded = self.run_decoder(scope=peer.encode())[1]
        model = {'marker': body, 'shape_only': True, 'scope': {'account': actor, 'chat': peer, 'author': peer},
                 'model_account': actor, 'original': decoded}
        result = subprocess.run([harness, '--background'], text=True, capture_output=True, check=True, timeout=15,
                                input=json.dumps([{**model, 'model_account': 'wxid_other'}, model]))
        wrong, right = json.loads(result.stdout)
        self.assertEqual(wrong, {'state': 'different_active_account', 'body_reads': 0, 'draft_and_focus_preserved': True})
        wire = right.pop('wire')
        self.assertEqual(right, {'state': 'original_received', 'body_reads': 1, 'draft_and_focus_preserved': True})
        self.assertEqual({k:v for k,v in wire.items() if k != 'time'}, {k:v for k,v in decoded.items() if k != 'time'})
        subprocess.run(['node', '--test', '--test-name-pattern=simulated desktop delivers', 'weal/tests/macos-onebot.test.cjs'],
                       cwd=ROOT, check=True, env={**os.environ, 'WEAL_SYNTHETIC_DECODER_EVENT': json.dumps(wire)})
        type(self).selected_checks = {'appkit_controls': len(cases), 'own_process_system_ax': len(system_cases),
                                      'own_process_background_notifications': len(notifications) + 2,
                                      'system_callback_to_wendi_round_trip': True}

    def test_out_of_scope_quote_never_reads_card_bytes(self):
        struct.pack_into('<I', self.object, 0x0c, 49)
        self.put_string(0x130, QUOTE.encode())
        self.assertEqual(self.run_decoder(scope=b'elsewhere@chatroom'), (1, None))
        self.assertTrue(all(self.message_address <= start < end <= self.message_address + 0x48
                            for start, end in self.memory.read_ranges))


def verify_app(app):
    spec = importlib.util.spec_from_file_location('weal_native_image', ROOT / 'weal/app/mac/native_image.py')
    native = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(native)
    result = native.inspect_app(app, 'arm64')
    profile = DecoderTests.profile
    if result['build'] != profile['build'] or any(result['image'][key] != profile[key]
                                               for key in ('architecture', 'cpu_subtype')):
        raise ValueError('unsupported application build')
    if result['image']['sha256'] != profile['slice_sha256']:
        raise ValueError('unsupported application fingerprint')
    return {'version': result['release'], 'build': result['build'], 'slice_sha256': profile['slice_sha256'],
            'architecture': 'arm64', 'program_fingerprint_matches': True, 'live_receive_verified': False}


def verify_weal_runtime(source, application):
    """Exercise the product worker in a temporary copy of an existing WeAL runtime."""
    source = source.resolve(strict=True)
    info = plistlib.loads((source / 'Contents/Info.plist').read_bytes())
    if info.get('CFBundleIdentifier') != 'org.wendi.public.weal':
        raise ValueError('expected a WeAL development bundle')
    arch = 'arm64' if platform.machine() == 'arm64' else 'x64'
    with tempfile.TemporaryDirectory(prefix='weal-receive-runtime-') as stage:
        bundle = Path(stage) / 'WeAL.app'
        contents = bundle / 'Contents'
        resources = contents / 'Resources'
        subprocess.run(['/usr/bin/ditto', '--norsrc', '--noextattr', source, bundle], check=True)
        if any(not link.resolve(strict=True).is_relative_to(bundle.resolve())
               for link in bundle.rglob('*') if link.is_symlink()):
            raise ValueError('development bundle contains external links')
        shutil.rmtree(resources / 'app')
        for name, data in app_sources('weal'):
            target = resources / 'app' / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        install_receive_component(contents, arch)
        build_weal_access(resources / 'bin/weal-access.node', arch)
        subprocess.run(['/usr/bin/codesign', '--force', '--deep', '--sign', '-', '--timestamp=none', bundle], check=True)
        subprocess.run(['/usr/bin/codesign', '--verify', '--deep', '--strict', bundle], check=True)
        # Node mode runs only the real version worker. It does not start the
        # application UI, accessibility observer, account service or backend.
        script = """
const {createAccess} = require(process.argv[1]);
createAccess().inspectNative().then(report => {
  console.log(JSON.stringify({electron:process.versions.electron, node:process.versions.node, report}));
}).catch(() => { process.exitCode = 1; });
"""
        process = subprocess.run([contents / 'MacOS' / info['CFBundleExecutable'], '-e', script,
                                  resources / 'app/mac/access.cjs'], env=dict(os.environ, ELECTRON_RUN_AS_NODE='1'),
                                 capture_output=True, text=True, check=True, timeout=30)
        result = json.loads(process.stdout)
        report = result['report']
        if (not report.get('ok') or report['image']['sha256'] != application['slice_sha256']
                or report['messaging_verified'] is not False
                or report.get('receive_decoder') != {'loaded': True, 'layout_matches': True}):
            raise ValueError(f'packaged version worker mismatch: error={report.get("error")!r}, '
                             f'build={report.get("build")!r}, decoder={report.get("receive_decoder")!r}')
        return {'bundle': 'temporary WeAL development copy', 'signature': 'ad-hoc verified deep strict',
                'entry': 'createAccess().inspectNative()', 'arch': arch, 'electron': result['electron'],
                'node': result['node'], 'receive_decoder': report['receive_decoder'],
                'messaging_verified': report['messaging_verified']}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verify-app', type=Path)
    parser.add_argument('--verify-weal-runtime', type=Path,
                        help='Also test the version worker in a temporary WeAL bundle using its own runtime.')
    parser.add_argument('--report', type=Path)
    args = parser.parse_args()
    if sys.platform != 'darwin':
        parser.error('Native compilation requires a macOS developer machine.')
    if args.verify_weal_runtime and (not args.verify_app or platform.machine() != 'arm64'):
        parser.error('--verify-weal-runtime requires --verify-app and the supported arm64 host')
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(DecoderTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    report = {'tests': result.testsRun, 'failures': len(result.failures), 'errors': len(result.errors),
              'wechat_process_memory_read': False, 'real_messages_read': 0, 'real_messages_sent': 0,
              'native_send_implemented': False, 'live_receive_verified': False}
    if hasattr(DecoderTests, 'selected_checks'):
        report['selected_identifier_comparisons'] = DecoderTests.selected_checks
    if hasattr(DecoderTests, 'send_controls'):
        report['background_submit_fixture'] = DecoderTests.send_controls
    if result.wasSuccessful() and args.verify_app:
        report['application'] = verify_app(args.verify_app)
        if args.verify_weal_runtime:
            report['weal_runtime'] = verify_weal_runtime(args.verify_weal_runtime, report['application'])
    if args.report:
        args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
    sys.exit(0 if result.wasSuccessful() else 1)

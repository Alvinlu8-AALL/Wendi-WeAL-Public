"""Exercise the exact-build own-sent decoder using only constructed objects."""
import argparse
import ctypes as c
import json
from pathlib import Path
import platform
import struct
import sys
import unittest

from build_native_macos import RECEIVE_LIBRARY, build_receive_library
from test_mac_media_original import BUILDS
from test_mac_receive import ACCEPT_CHAT, Memory, Request


SELF = b'wxid_fixture_self'
PEER = b'wxid_fixture_peer'
ROOM = b'fixture@chatroom'
NOW = 1700000000
SERVER = 2**64 - 1
IMAGE = 0x100000000
MESSAGE = 0x200000000
BODY = 0x300000000
OK, IGNORED, UNSUPPORTED = 0, 1, 2


class OwnSentMessage:
    def __init__(self, from_=SELF, to=PEER, author=SELF, body=b'owned text', *, mode=1, build='270645',
                 native_type=1, state=2):
        digest, vtable = BUILDS[build]
        snapshot = bytearray(632)
        struct.pack_into('<Q', snapshot, 0, IMAGE + vtable)
        struct.pack_into('<I', snapshot, 0x0c, native_type)
        for offset, value in ((0x18, from_), (0x30, to), (0x48, author)):
            assert len(value) <= 22
            snapshot[offset:offset + len(value)] = value
            snapshot[offset + 23] = len(value)
        struct.pack_into('<Q', snapshot, 0xe0, SERVER)
        struct.pack_into('<I', snapshot, 0xfc, NOW)
        struct.pack_into('<I', snapshot, 0x100, state)
        struct.pack_into('<QQQ', snapshot, 0x118, BODY, len(body), (1 << 63) | (len(body) + 1))
        self.memory = Memory()
        self.memory.parts[MESSAGE] = snapshot
        self.memory.parts[BODY] = body + b'\0'
        self.request = Request(abi_version=1, struct_size=c.sizeof(Request), architecture=b'arm64',
                               slice_sha256=digest, build=build.encode(), cpu_subtype=0, image_base=IMAGE,
                               message_address=MESSAGE, receive_mode=mode, now_seconds=NOW, account=SELF,
                               read_bytes=self.memory.callback, read_context=None)


class OwnSentTests(unittest.TestCase):
    def decode(self, message, allowed, all_types=False):
        entry = (self.library.weal_mac_receive_sent_message_matching if all_types
                 else self.library.weal_mac_receive_sent_text_matching)
        entry.argtypes = [c.POINTER(Request), ACCEPT_CHAT, c.c_void_p, c.c_void_p, c.c_size_t, c.POINTER(c.c_size_t)]
        entry.restype = c.c_int
        self.scopes = []

        @ACCEPT_CHAT
        def accept(_context, chat):
            self.scopes.append(chat)
            return int(allowed == chat)

        output = c.create_string_buffer(b'previous value', 100000)
        size = c.c_size_t(500)
        status = entry(c.byref(message.request), accept, None, output, len(output), c.byref(size))
        if status != OK:
            self.assertEqual((output.value, size.value), (b'', 0))
            return status, None
        self.assertEqual(len(output.value), size.value)
        return status, json.loads(output.value)

    def assert_event(self, message, chat, text):
        self.assertEqual(self.decode(message, chat), (OK, {'post_type':'weal_sent_text', 'self_id':SELF.decode(),
            'sender_id':SELF.decode(), 'conversation_id':chat.decode(), 'server_id':str(SERVER),
            'time_ms':NOW * 1000, 'text':text}))
        self.assertEqual(self.scopes, [chat])

    def assert_header_only(self, message):
        self.assertTrue(all(end <= MESSAGE + 0x60 for _, end in message.memory.read_ranges))

    def test_private_exact_unsigned_id_and_storage_event(self):
        text = '自有合成文字 🌿'
        self.assert_event(OwnSentMessage(body=text.encode()), PEER, text)

    def test_direct_group_does_not_reinterpret_literal_sender_prefix(self):
        text = SELF + b':\r\nliteral original text'
        self.assert_event(OwnSentMessage(to=ROOM, body=text, mode=2), ROOM, text.decode())

    def test_local_callback_waits_for_confirmed_sent_state(self):
        for value in (0, 1, 3):
            with self.subTest(state=value):
                self.assertEqual(self.decode(OwnSentMessage(mode=2, state=value), PEER), (IGNORED, None))
        self.assert_event(OwnSentMessage(mode=1, state=0), PEER, 'owned text')

    def test_group_echo_strips_one_author_prefix_for_lf_and_crlf(self):
        body = SELF + b':\nkeep second line'
        for eol, mode in ((b'\n',1), (b'\r\n',2)):
            with self.subTest(eol=eol, mode=mode):
                original = SELF + b':' + eol + body
                self.assert_event(OwnSentMessage(from_=ROOM, to=SELF, body=original, mode=mode), ROOM, body.decode())

    def test_unselected_conversation_never_reads_id_time_or_body(self):
        for parties in ((SELF, PEER), (ROOM, SELF)):
            with self.subTest(parties=parties):
                message = OwnSentMessage(*parties)
                self.assertEqual(self.decode(message, b'not_selected'), (IGNORED, None))
                self.assertEqual(self.scopes, [PEER if parties[0] == SELF else ROOM])
                self.assert_header_only(message)

    def test_wrong_author_rejected_before_scope_and_content(self):
        for parties in ((SELF, PEER), (ROOM, SELF), (PEER, SELF)):
            with self.subTest(parties=parties):
                message = OwnSentMessage(*parties, author=PEER)
                self.assertEqual(self.decode(message, PEER), (IGNORED, None))
                self.assertEqual(self.scopes, [])
                self.assert_header_only(message)

    def test_inbound_private_envelope_cannot_become_own_sent(self):
        message = OwnSentMessage(from_=PEER, to=SELF, author=SELF)
        self.assertEqual(self.decode(message, PEER), (IGNORED, None))
        self.assertEqual(self.scopes, [])
        self.assert_header_only(message)

    def test_build_and_type_remain_fail_closed(self):
        old = OwnSentMessage(build='270604')
        self.assertEqual(self.decode(old, PEER), (UNSUPPORTED, None))
        self.assertEqual(self.scopes, [])
        self.assertEqual(old.memory.calls, 0)
        media = OwnSentMessage(native_type=3)
        self.assertEqual(self.decode(media, PEER), (IGNORED, None))
        self.assertEqual(self.scopes, [])
        self.assert_header_only(media)

    def test_live_time_window(self):
        message = OwnSentMessage()
        message.request.now_seconds = NOW + 10
        self.assert_event(message, PEER, 'owned text')
        message.memory.read_ranges.clear()
        message.request.now_seconds = NOW + 11
        self.assertEqual(self.decode(message, PEER), (IGNORED, None))
        self.assertTrue(all(end <= MESSAGE + 0x118 for _, end in message.memory.read_ranges))

    def test_text_budget_is_utf8_bytes(self):
        exact = ('界' * 5461 + 'a').encode()
        self.assertEqual(len(exact), 16384)
        self.assert_event(OwnSentMessage(body=exact), PEER, exact.decode())
        self.assertNotEqual(self.decode(OwnSentMessage(body=exact + b'b'), PEER)[0], OK)

    def test_typed_media_records_never_read_body_audio_or_attachment_fields(self):
        types = (3,34,37,42,43,47,48,50,62,10002)
        for native_type in types:
            for chat, parties in ((PEER, (SELF,PEER)), (ROOM, (ROOM,SELF))):
                with self.subTest(native_type=native_type, chat=chat):
                    message = OwnSentMessage(*parties, native_type=native_type)
                    del message.memory.parts[BODY]
                    status, result = self.decode(message, chat, all_types=True)
                    self.assertEqual(status, OK)
                    self.assertEqual(result, {'post_type':'weal_sent_message','self_id':SELF.decode(),
                        'sender_id':SELF.decode(),'conversation_id':chat.decode(),'server_id':str(SERVER),
                        'time_ms':NOW*1000,'native_type':native_type,'text':''})
                    self.assertTrue(all(start < BODY and end <= MESSAGE + 0x100
                                        for start,end in message.memory.read_ranges))
                    self.assertFalse(any(start < MESSAGE+0x88 and end > MESSAGE+0x78
                                         for start,end in message.memory.read_ranges))

    def test_new_records_support_text_and_only_visible_card_projection(self):
        for body, expected in ((b'<msg><appmsg><type>6</type><title>owned.pdf</title>'
                                 b'<appattach><aeskey>PRIVATE</aeskey></appattach></appmsg></msg>', 'owned.pdf'),
                               (b'<msg><appmsg><type>5</type><title>owned link</title>'
                                 b'<url>https://private.example</url></appmsg></msg>', 'owned link'),
                               (b'<msg><appmsg><type>8</type><title>not a supported title projection</title>'
                                 b'<emoji aeskey="PRIVATE"/></appmsg></msg>', '')):
            with self.subTest(expected=expected):
                message = OwnSentMessage(from_=ROOM,to=SELF,native_type=49,body=SELF+b':\n'+body)
                status,result = self.decode(message,ROOM,all_types=True)
                self.assertEqual(status,OK)
                self.assertEqual((result['native_type'],result['text']),(49,expected))
                self.assertNotIn('PRIVATE',json.dumps(result))
                self.assertNotIn('https://',json.dumps(result))
        status,result = self.decode(OwnSentMessage(body=b'owned plain text'),PEER,all_types=True)
        self.assertEqual((status,result['native_type'],result['text']),(OK,1,'owned plain text'))
        for body,expected in ((b'owned notice','owned notice'),(b'<sysmsg>opaque</sysmsg>','')):
            status,result = self.decode(OwnSentMessage(native_type=10000,body=body),PEER,all_types=True)
            self.assertEqual((status,result['native_type'],result['text']),(OK,10000,expected))

    def test_new_records_do_not_expand_local_sender_hook_or_other_builds(self):
        for native_type in (1,3,34,49):
            message=OwnSentMessage(native_type=native_type,mode=2)
            self.assertEqual(self.decode(message,PEER,all_types=True),(IGNORED,None))
            self.assertEqual(message.memory.calls,0)
        message=OwnSentMessage(native_type=47,build='270604')
        self.assertEqual(self.decode(message,PEER,all_types=True),(UNSUPPORTED,None))
        self.assertEqual(message.memory.calls,0)

    def test_new_records_check_scope_before_payload_and_do_not_accept_incoming_or_unknown_types(self):
        for native_type in (3,34,49):
            for overrides,allowed in (({},b'not_selected'),({'author':PEER},PEER),
                                      ({'from_':PEER,'to':SELF},PEER)):
                message=OwnSentMessage(native_type=native_type,**overrides)
                self.assertEqual(self.decode(message,allowed,all_types=True),(IGNORED,None))
                self.assert_header_only(message)
        message=OwnSentMessage(native_type=999)
        self.assertEqual(self.decode(message,PEER,all_types=True),(IGNORED,None))
        self.assert_header_only(message)


def run(output):
    output.mkdir(parents=True, exist_ok=False)
    library = output / RECEIVE_LIBRARY
    build_receive_library(library, 'arm64' if platform.machine() == 'arm64' else 'x64')
    OwnSentTests.library = c.CDLL(str(library))
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(OwnSentTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    return result.wasSuccessful()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out',type=Path,required=True)
    options = parser.parse_args()
    if sys.platform != 'darwin':
        parser.error('Native compilation requires macOS and Xcode command line tools.')
    sys.exit(0 if run(options.out.resolve()) else 1)

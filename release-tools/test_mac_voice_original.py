"""Decode owned type-34 objects only; never load or read WeChat."""
import argparse
import ctypes as c
import hashlib
import io
import json
from pathlib import Path
import struct
import subprocess
import unittest

from build_native_macos import ROOT, RECEIVE_LIBRARY, build_receive_library
from test_mac_receive import ACCEPT_CHAT, Request
from test_mac_media_original import (SyntheticMessage, MESSAGE_ADDRESS, BODY_ADDRESS, PEER,
                                    ROOM, SERVER_ID, source_hashes)

AUDIO_ADDRESS = 0x400000000


def silk(payload=b'\0\x01\0\x03\x04\0', standard=False):
    return (b'' if standard else b'\x02') + b'#!SILK_V3' + struct.pack('<H', len(payload)) + payload + (b'\xff\xff' if standard else b'')


def message(build='270645', audio=None, chat=PEER, attrs='', present=1):
    audio = silk() if audio is None else audio
    # 270688 independently retains the same header/body layout. Keep its
    # identity local to this voice fixture: other media stay unreviewed.
    item = SyntheticMessage('270645' if build == '270688' else build, 'image', chat)
    if build == '270688':
        item.request.build = b'270688'
        item.request.slice_sha256 = b'4093bbaef71ac8ca13842e4477ef947e08c6525a0406ba961cbbba747d06992e'
    raw = item.memory.parts[MESSAGE_ADDRESS]
    xml = f'<msg><voicemsg voicelength="20" length="{len(audio)}" {attrs}/></msg>'.encode()
    if chat == ROOM:
        xml = PEER + b':\r\n' + xml
    struct.pack_into('<I', raw, 0x0c, 34)
    struct.pack_into('<I', raw, 0x108, present)
    struct.pack_into('<QQQ', raw, 0x118, BODY_ADDRESS, len(xml), (1 << 63) | (len(xml) + 1))
    item.memory.parts[BODY_ADDRESS] = xml + b'\0'
    if len(audio) <= 22:
        raw[0x78:0x90] = bytes(24)
        raw[0x78:0x78 + len(audio)] = audio
        raw[0x8f] = len(audio)
    else:
        struct.pack_into('<QQQ', raw, 0x78, AUDIO_ADDRESS, len(audio), (1 << 63) | (len(audio) + 1))
        item.memory.parts[AUDIO_ADDRESS] = audio + b'\0'
    return item, audio


class VoiceTests(unittest.TestCase):
    def decode(self, item, allowed=PEER, audio_cap=262144, header_cap=4096):
        entry = self.library.weal_mac_receive_voice_original_matching
        entry.argtypes = [c.POINTER(Request), ACCEPT_CHAT, c.c_void_p, c.c_void_p, c.c_size_t,
                          c.POINTER(c.c_size_t), c.c_void_p, c.c_size_t, c.POINTER(c.c_size_t)]
        entry.restype = c.c_int
        @ACCEPT_CHAT
        def accept(_context, chat):
            return int(chat == allowed)
        output, audio = c.create_string_buffer(header_cap), c.create_string_buffer(b'X' * audio_cap, audio_cap)
        header_len, audio_len = c.c_size_t(123), c.c_size_t(123)
        status = entry(c.byref(item.request), accept, None, output, header_cap, c.byref(header_len), audio, audio_cap, c.byref(audio_len))
        if status == 0:
            return status, json.loads(output.value), bytes(audio[:audio_len.value])
        self.assertEqual(output.value, b'')
        self.assertEqual(bytes(audio), b'X' * audio_cap)
        if status != 5:
            self.assertEqual((header_len.value, audio_len.value), (0, 0))
        return status, header_len.value, audio_len.value

    def check_voice(self, build, payload=None, chat=PEER, mime='audio/silk'):
        item, audio = message(build, payload, chat)
        status, header, received = self.decode(item, chat)
        self.assertEqual(status, 0)
        self.assertEqual(received, audio)
        self.assertEqual(header['native_type'], 34)
        self.assertEqual(header['message_id'], str(SERVER_ID))
        self.assertEqual(header['sender_wxid'], PEER.decode())
        self.assertEqual(header['target_id'], chat.decode())
        self.assertEqual(header['weal_native_voice'], {'mime': mime, 'duration_ms': 20, 'size': len(audio)})
        self.assertNotIn('message', header)
        return item

    def test_270604_binary_nul_inline_string(self):
        self.check_voice('270604')

    def test_270645_group_heap_string(self):
        self.check_voice('270645', silk(bytes(range(128))), ROOM)

    def test_270688_private_inline_string(self):
        self.check_voice('270688')

    def test_270688_group_heap_string(self):
        self.check_voice('270688', silk(bytes(range(128))), ROOM)

    def test_270688_standard_silk_and_amr(self):
        self.check_voice('270688', silk(standard=True))
        self.check_voice('270688', b'#!AMR\n' + b'\x3c' + bytes(31), mime='audio/amr')

    def test_270688_complete_multichunk_payload(self):
        audio = b'\x02#!SILK_V3' + (struct.pack('<H', 30000) + bytes(30000)) * 3
        item = self.check_voice('270688', audio)
        self.assertTrue(any(start >= AUDIO_ADDRESS + 65536 for start, _end in item.memory.read_ranges))

    def test_270688_scope_and_incomplete_payload(self):
        item, _ = message('270688', chat=ROOM)
        self.assertEqual(self.decode(item)[0], 1)
        self.assertTrue(all(end <= MESSAGE_ADDRESS + 0x78 for start, end in item.memory.read_ranges))
        item, _ = message('270688', audio=silk(bytes(40)), present=0)
        self.assertEqual(self.decode(item)[0], 1)
        self.assertTrue(all(start < AUDIO_ADDRESS for start, end in item.memory.read_ranges))
        item, _ = message('270688', attrs='endflag="0"')
        self.assertEqual(self.decode(item)[0], 1)

    def test_270688_wrong_exact_image(self):
        item, _ = message('270688'); item.request.slice_sha256 = b'0' * 64
        self.assertEqual(self.decode(item)[0], 2)
        self.assertEqual(item.memory.calls, 0)

    def test_standard_silk(self):
        self.check_voice('270645', silk(standard=True))

    def test_amr(self):
        self.check_voice('270645', b'#!AMR\n' + b'\x3c' + bytes(31), mime='audio/amr')

    def test_multiple_reader_chunks(self):
        audio = b'\x02#!SILK_V3' + (struct.pack('<H', 30000) + bytes(30000)) * 3
        item = self.check_voice('270645', audio)
        self.assertTrue(any(start >= AUDIO_ADDRESS + 65536 for start, _end in item.memory.read_ranges))
        self.assertTrue(all(end - start <= 65536 for start, end in item.memory.read_ranges))

    def test_unselected_chat_does_not_read_body_or_audio(self):
        item, _ = message(chat=ROOM)
        self.assertEqual(self.decode(item)[0], 1)
        self.assertTrue(all(end <= MESSAGE_ADDRESS + 0x78 for start, end in item.memory.read_ranges))

    def test_missing_inline_payload_does_not_read_audio(self):
        item, _ = message(audio=silk(bytes(40)), present=0)
        self.assertEqual(self.decode(item)[0], 1)
        self.assertTrue(all(start < AUDIO_ADDRESS for start, end in item.memory.read_ranges))

    def test_incomplete_metadata(self):
        for attrs in ['endflag="0"', 'cancelflag="1"']:
            with self.subTest(attrs=attrs):
                item, _ = message(attrs=attrs)
                self.assertEqual(self.decode(item)[0], 1)

    def test_length_mismatch(self):
        item, _ = message()
        body = item.memory.parts[BODY_ADDRESS]
        item.memory.parts[BODY_ADDRESS] = body.replace(b'length="18"', b'length="19"')
        self.assertNotEqual(item.memory.parts[BODY_ADDRESS], body)
        self.assertEqual(self.decode(item)[0], 1)

    def test_truncated_audio_packet(self):
        item, _ = message(audio=silk()[:-1])
        self.assertEqual(self.decode(item)[0], 1)

    def test_small_audio_output(self):
        item, audio = message()
        status, size, length = self.decode(item, audio_cap=1)
        self.assertEqual(status, 5)
        self.assertGreater(size, 0)
        self.assertEqual(length, len(audio))

    def test_small_header_output(self):
        item, audio = message()
        status, size, length = self.decode(item, header_cap=1)
        self.assertEqual(status, 5)
        self.assertGreater(size, 1)
        self.assertEqual(length, len(audio))

    def test_oversized_payload(self):
        item, _ = message(audio=silk(bytes(40)))
        struct.pack_into('<QQ', item.memory.parts[MESSAGE_ADDRESS], 0x80, 262145, (1 << 63) | 262146)
        self.assertEqual(self.decode(item)[0], 3)
        self.assertTrue(all(start < AUDIO_ADDRESS for start, end in item.memory.read_ranges))

    def test_unreviewed_build(self):
        item, _ = message(); item.request.build = b'270390'
        self.assertEqual(self.decode(item)[0], 2)
        self.assertEqual(item.memory.calls, 0)

    def test_wrong_exact_image(self):
        item, _ = message(); item.request.slice_sha256 = b'0' * 64
        self.assertEqual(self.decode(item)[0], 2)
        self.assertEqual(item.memory.calls, 0)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, required=True)
    out = parser.parse_args().out.resolve(); out.mkdir(parents=True, exist_ok=False)
    inputs = source_hashes()
    inputs[str(Path(__file__).resolve().relative_to(ROOT))] = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    record = {'source_commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
              'source_sha256': inputs, 'wechat_loaded': False, 'real_messages_read': 0, 'success': False,
              'scope': 'owned binary copy/metadata, not actual audio decoding'}
    try:
        library = out / RECEIVE_LIBRARY
        build_receive_library(library, 'arm64')
        VoiceTests.library = c.CDLL(str(library))
        log = io.StringIO()
        result = unittest.TextTestRunner(stream=log, verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(VoiceTests))
        (out / 'run.log').write_text(log.getvalue()); print(log.getvalue())
        record.update(tests=result.testsRun, failures=len(result.failures), errors=len(result.errors))
        record['sources_stable'] = all(hashlib.sha256((ROOT / p).read_bytes()).hexdigest() == h for p, h in inputs.items())
        record['success'] = result.wasSuccessful() and record['sources_stable']
        record['library_sha256'] = hashlib.sha256(library.read_bytes()).hexdigest()
    finally:
        (out / 'result.json').write_text(json.dumps(record, indent=2) + '\n')
    raise SystemExit(0 if record['success'] else 1)

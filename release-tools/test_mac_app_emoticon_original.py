"""Verify AppMsg 49/8 routing and selector extraction on constructed messages."""
import argparse
import ctypes as c
import hashlib
import io
import json
from pathlib import Path
import platform
import struct
import subprocess
import unittest

from build_native_macos import RECEIVE_LIBRARY, ROOT, build_receive_library
from test_mac_media_original import (ACCOUNT, BODY_ADDRESS, BODY_OFFSET, IGNORED, MESSAGE_ADDRESS, OK, PEER,
                                     ROOM, SERVER_ID, UNSUPPORTED, MediaOriginalTests, SyntheticMessage)


MD5 = b'ABCDEF0123456789ABCDEF0123456789'
XML = (b'<msg><appmsg appid=""><title>owned message</title><type><![CDATA[ 8 ]]></type><appattach>'
       b'<totallen>2641358</totallen><fileext>hevc</fileext><url>ignored</url><emoticonmd5>' + MD5 +
       b'</emoticonmd5></appattach></appmsg></msg>')


def app_message(body=XML, conversation=PEER, build='270645', *, author=PEER, newline=b'\n'):
    message = SyntheticMessage(build, 'file', conversation)
    if conversation == ROOM:
        body = author + b':' + newline + body
    snapshot = message.memory.parts[MESSAGE_ADDRESS]
    struct.pack_into('<QQQ', snapshot, BODY_OFFSET, BODY_ADDRESS, len(body), (1 << 63) | (len(body) + 1))
    message.memory.parts[BODY_ADDRESS] = body + b'\0'
    return message


class AppEmoticonTests(unittest.TestCase):
    decode = MediaOriginalTests.decode

    def assert_app(self, message, conversation):
        status, event = self.decode(message, 'app_emoticon', conversation)
        self.assertEqual(status, OK)
        self.assertEqual(self.scopes, [conversation])
        self.assertEqual((event['native_type'], event['native_subtype']), (49, 8))
        self.assertEqual(event['weal_native_attachment'], {'transport':'native_emoticon_cache',
            'md5':MD5.decode().lower(), 'converted_cache':True})
        self.assertEqual((event['target_id'], event['sender_wxid'], event['to_wxid'], event['message_id']),
                         (conversation.decode(), PEER.decode(), ACCOUNT.decode(), str(SERVER_ID)))
        self.assertNotIn('file_name', event)
        self.assertNotIn('message', event)
        self.assertNotIn('weal_native_original', event)
        self.assertNotIn('2641358', json.dumps(event))

    def test_private_subtype8_is_a_selector_only(self):
        self.assert_app(app_message(), PEER)

    def test_group_preserves_observed_author_with_lf_and_crlf(self):
        for newline in (b'\n', b'\r\n'):
            with self.subTest(newline=newline):
                self.assert_app(app_message(conversation=ROOM, newline=newline), ROOM)

    def test_unapproved_chat_and_wrong_account_do_not_read_body(self):
        blocked = app_message(conversation=ROOM)
        self.assertEqual(self.decode(blocked, 'app_emoticon', PEER), (IGNORED, None))
        self.assertEqual(self.scopes, [ROOM])
        self.assertTrue(all(end <= MESSAGE_ADDRESS + 0x48 for _, end in blocked.memory.read_ranges))
        foreign = app_message()
        foreign.request.account = b'wxid_other_login'
        self.assertEqual(self.decode(foreign, 'app_emoticon', PEER), (IGNORED, None))
        self.assertEqual(self.scopes, [])
        self.assertTrue(all(end <= MESSAGE_ADDRESS + 0x48 for _, end in foreign.memory.read_ranges))

    def test_wrong_group_author_discarded(self):
        own = app_message(conversation=ROOM, author=ACCOUNT)
        self.assertEqual(self.decode(own, 'app_emoticon', ROOM), (IGNORED, None))

    def test_old_or_wrong_fingerprint_is_unsupported_before_memory(self):
        old, wrong = app_message(build='270604'), app_message()
        wrong.request.slice_sha256 = old.request.slice_sha256
        for message in (old, wrong):
            with self.subTest(build=message.request.build, digest=message.request.slice_sha256):
                self.assertEqual(self.decode(message, 'app_emoticon', PEER), (UNSUPPORTED, None))
                self.assertEqual(self.scopes, [])
                self.assertEqual(message.memory.calls, 0)

    def test_bad_nested_duplicate_and_declaration_fields_rejected(self):
        for body in (
                XML.replace(b'<![CDATA[ 8 ]]>', b'08'),
                XML.replace(b'</type>', b'</type><type>8</type>'),
                XML.replace(b'<appattach>', b'<x><appattach>').replace(b'</appattach>', b'</appattach></x>'),
                XML.replace(b'</appattach>', b'</appattach><appattach/>'),
                XML.replace(b'</emoticonmd5>', b'</emoticonmd5><emoticonmd5>' + MD5 + b'</emoticonmd5>'),
                XML.replace(b'<emoticonmd5>', b'<x xmlns="owned:test"><emoticonmd5>').replace(b'</emoticonmd5>', b'</emoticonmd5></x>'),
                XML.replace(MD5, b'<nested>' + MD5 + b'</nested>'),
                XML.replace(MD5, b'\n' + MD5), XML.replace(MD5, b'g' * 32),
                XML.replace(b'<msg>', b'').replace(b'</msg>', b''),
                b'<!DOCTYPE msg>' + XML, XML + XML,
        ):
            with self.subTest(body=body):
                self.assertEqual(self.decode(app_message(body), 'app_emoticon', PEER), (IGNORED, None))

    def test_separate_from_subtype6_file_and_type47_public_emoticon(self):
        files = SyntheticMessage('270645','file',PEER)
        emoticon = SyntheticMessage('270645','emoticon',PEER)
        self.assertEqual(self.decode(files, 'app_emoticon', PEER), (IGNORED, None))
        self.assertEqual(self.decode(app_message(), 'file', PEER), (IGNORED, None))
        self.assertEqual(self.decode(emoticon, 'app_emoticon', PEER), (IGNORED, None))
        self.assertEqual(self.decode(emoticon, 'emoticon', PEER)[1]['weal_native_attachment']['transport'], 'public_emoticon')
        self.assertEqual(self.decode(files, 'file', PEER)[1]['native_subtype'], 6)

    def test_stale_timestamp_prevents_body_read(self):
        stale = app_message()
        stale.request.now_seconds += 11
        self.assertEqual(self.decode(stale, 'app_emoticon', PEER), (IGNORED, None))
        self.assertTrue(all(end <= MESSAGE_ADDRESS + BODY_OFFSET for _, end in stale.memory.read_ranges))


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(output):
    output.mkdir(parents=True, exist_ok=False)
    library = output / RECEIVE_LIBRARY
    sources = [Path(__file__).resolve()]
    sources += [ROOT / 'release-tools' / name for name in ('build_native_macos.py','test_mac_media_original.py','test_mac_receive.py')]
    native = ROOT / 'weal/native/macos'
    sources += [path for path in (native / 'receive').iterdir() if path.suffix in ('.h','.mm')]
    sources += list(native.glob('*.h'))
    hashes = {str(path.relative_to(ROOT)):sha256(path) for path in sorted(sources)}
    report = {'source_commit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
              'architecture':platform.machine(), 'macos':platform.mac_ver()[0], 'source_sha256':hashes,
              'synthetic_only':True, 'wechat_loaded':False, 'real_messages_read':0, 'real_cache_reads':0, 'success':False}
    try:
        build_receive_library(library, 'arm64' if platform.machine() == 'arm64' else 'x64')
        report['library_sha256'] = sha256(library)
        AppEmoticonTests.library = c.CDLL(str(library))
        log = io.StringIO()
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(AppEmoticonTests)
        result = unittest.TextTestRunner(stream=log,verbosity=2).run(suite)
        (output / 'run.log').write_text(log.getvalue())
        print(log.getvalue(),end='')
        report.update(tests=result.testsRun, failures=len(result.failures), errors=len(result.errors))
        report['sources_stable'] = all(sha256(ROOT / path)==value for path,value in hashes.items())
        report['success'] = result.wasSuccessful() and report['sources_stable']
        return report['success']
    finally:
        (output / 'result.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out',type=Path,required=True)
    raise SystemExit(0 if run(parser.parse_args().out.resolve()) else 1)

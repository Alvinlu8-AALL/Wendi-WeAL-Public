"""Test the documented macOS AX announcement API between two controlled, windowless processes."""
import argparse
import json
from pathlib import Path
import platform
import plistlib
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
FIXTURE_LOGIN = 'fixture-login-one'
ANNOUNCEMENT = 'AXAnnouncementRequested'
PUBLIC_SYMBOLS = {
    '_NSAccessibilityPostNotificationWithUserInfo', '_NSAccessibilityAnnouncementKey',
    '_NSAccessibilityAnnouncementRequestedNotification', '_NSAccessibilityPriorityKey',
    '_NSAccessibilityPostNotification', '_NSAccessibilityTitleChangedNotification',
    '_NSAccessibilityValueChangedNotification',
}


def fixture_event(note, body_key):
    fields = note['fields']
    required = ('account', 'chat', 'member', 'message', 'time', 'direction')
    if any('Fixture_' + key not in fields for key in required):
        return None
    if fields['Fixture_account'] != FIXTURE_LOGIN or fields['Fixture_direction'] != 'incoming':
        return None
    chat, member = fields['Fixture_chat'], fields['Fixture_member']
    group = chat.endswith('@chatroom')
    parts = [{'type': 'text', 'data': {'text': fields[body_key]}}]
    if 'Fixture_mention' in fields:
        parts.append({'type': 'at', 'data': {'qq': fields['Fixture_mention']}})
    return {'post_type': 'message', 'message_type': 'group' if group else 'private',
            'self_id': fields['Fixture_account'], 'user_id': member, 'sender': {'user_id': member},
            'target_id': chat, 'from_wxid': chat, 'to_wxid': fields['Fixture_account'], 'sender_wxid': member,
            **({'group_id': chat} if group else {}), 'time': fields['Fixture_time'],
            'message_id': fields['Fixture_message'], 'message': parts}


def check_delivery(raw):
    phases = raw['phases']
    assert raw['visible_windows'] == 0 and not raw['activated']
    assert raw['registration'] == {ANNOUNCEMENT: 0, 'AXTitleChanged': 0}, raw['registration']
    assert not phases['silent'], phases['silent']
    assert [event['name'] for event in phases['ping']] == ['AXTitleChanged']
    notices = {}
    for phase in ('plain-private', 'plain-group', 'row-private', 'row-group', 'extra-private', 'extra-group',
                  'reuse-private', 'reuse-group', 'reuse-contrast'):
        matches = [e for e in phases[phase] if e['name'] == ANNOUNCEMENT]
        assert len(matches) == 1, (phase, matches)
        notices[phase] = matches[0]

    body, priority = raw['announcement_field'], raw['priority_field']
    plain = notices['plain-private']
    assert plain == notices['plain-group']
    assert plain['fields'] == {body: 'Fixture message', priority: 90}
    assert fixture_event(plain, body) is None
    assert plain['source_chain'] == [{'role': 'AXApplication', 'identifier': ''}]
    observed_rows = []
    for kind, original in zip(('row-private', 'row-group'), raw['originals'], strict=True):
        row = notices[kind]
        assert row['fields'] == plain['fields'] and row['keys'] == plain['keys']
        chain = row['source_chain']
        assert [node['role'] for node in chain] == ['AXStaticText', 'AXGroup', 'AXGroup', 'AXGroup', 'AXApplication']
        ids = [node['identifier'] for node in chain[:4]]
        assert ids == [original[key] for key in ('message', 'member', 'chat', 'account')]
        observed_rows.append(dict(zip(('message', 'member', 'chat', 'account'), ids)))
        # The source tree identifies the original, but supplies no direction, event time or group mention.
        assert fixture_event(row, body) is None
    assert len({notices[k]['source_token'] for k in ('plain-private', 'row-private', 'row-group')}) == 3
    reused = notices['reuse-private']
    assert reused == notices['reuse-group']
    group_chain = notices['row-group']['source_chain']
    assert reused['source_chain'] == group_chain != notices['row-private']['source_chain']
    assert reused['fields'] == plain['fields'] and fixture_event(reused, body) is None
    contrast = notices['reuse-contrast']
    assert contrast['source_token'] == reused['source_token'] and contrast['source_chain'] == group_chain
    assert contrast['fields'] == {body: 'Private label at publication', priority: 90}
    assert fixture_event(contrast, body) is None
    events = [fixture_event(notices[k], body) for k in ('extra-private', 'extra-group')]
    # The sender discloses its model over a separate pipe after observation ends.
    # Only the fields received via AX enter the transport.
    for event, original in zip(events, raw['originals'], strict=True):
        assert event is not None
        assert event['message_id'] == original['message'] and 2**63 <= int(event['message_id']) < 2**64
        assert event['time'] == original['time'] and event['self_id'] == original['account']
        assert event['target_id'] == original['chat'] and event['user_id'] == original['member']
        assert event['message'][0]['data']['text'] == original['text']
        assert [p['data']['qq'] for p in event['message'] if p['type'] == 'at'] == (
            [original['mention']] if 'mention' in original else [])
    assert len({e['message_id'] for e in events}) == 2
    payload = json.dumps({'login': FIXTURE_LOGIN, 'events': events})
    harness = ROOT / 'release-tools/mac-qt-fixture/qt-wendi.cjs'
    run = subprocess.run(['node', harness, ROOT], input=payload, text=True, capture_output=True, timeout=30)
    if run.returncode:
        raise RuntimeError(run.stderr)
    result = json.loads(run.stdout)
    assert result['submissions'][1]['original'] == events[1]['message_id']
    return {'plain_announcements_indistinguishable': True, 'plain_routable_events': 0,
            'standard_dictionary_on_explicit_rows': observed_rows, 'priority': plain['fields'][priority],
            'reused_element': {'same_notifications_for_private_and_group': True,
                               'callback_chain_for_original_private': 'group',
                               'distinct_publication_text_preserved': contrast['fields'][body]},
            'structured_events': len(events), 'from_native_observer': events, 'loopback_wendi': result}


def qt_accessibility_methods(library, arch):
    """List the public element methods declared in this Mach-O, without loading it."""
    methods = {'elementWithId:', 'accessibilityIdentifier', 'accessibilityParent',
               'accessibilityRole', 'accessibilityTitle', 'accessibilityLabel', 'accessibilityValue'}
    found = set()
    with subprocess.Popen(['xcrun', 'dyld_info', '-arch', arch, '-objc', library],
                          stdout=subprocess.PIPE, text=True) as proc:
        for line in proc.stdout:
            _, marker, suffix = line.rstrip().partition('[QMacAccessibilityElement ')
            if marker and suffix.endswith(']') and suffix[:-1] in methods:
                found.add(suffix[:-1])
        if proc.wait():
            raise RuntimeError('Could not inspect the accessibility method declarations')
    return sorted(found)


def public_imports(bundle, arch):
    # Inspect only the program file; never load it or query a running app.
    bundle = bundle.resolve(strict=True)
    info = plistlib.loads((bundle / 'Contents/Info.plist').read_bytes())
    if info.get('CFBundleIdentifier') != 'com.tencent.xinWeChat':
        raise ValueError('Expected the official WeChat bundle identifier')
    library = bundle / 'Contents/Resources/wechat.dylib'
    output = subprocess.check_output(['xcrun', 'nm', '-u', '-arch', arch, library], text=True)
    imports = {line.split()[-1] for line in output.splitlines() if line.strip()}
    return {'version': info.get('WeChatBundleVersion'), 'build': info.get('CFBundleVersion'),
            'file': str(library.relative_to(bundle)), 'matched_public_imports': sorted(imports & PUBLIC_SYMBOLS),
            'qt_accessibility_element_methods': qt_accessibility_methods(library, arch)}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--arch', choices=['arm64', 'x86_64'], default=platform.machine())
    parser.add_argument('--wechat-bundle', type=Path, help='Optional static public-import inventory')
    parser.add_argument('--raw', type=Path)
    parser.add_argument('--report', type=Path)
    args = parser.parse_args()
    if not __debug__:
        parser.error('Run with assertions enabled')
    with TemporaryDirectory(prefix='weal-ax-announcement-') as tmp:
        executable = Path(tmp) / 'fixture'
        subprocess.run(['xcrun', 'clang', '-arch', args.arch, '-mmacosx-version-min=13.0', '-fobjc-arc',
                        '-Wall', '-Wextra', '-Werror', ROOT / 'release-tools/mac-announcement-fixture.m',
                        '-framework', 'AppKit', '-framework', 'ApplicationServices', '-o', executable], check=True)
        raw = json.loads(subprocess.check_output(['/usr/bin/arch', '-' + args.arch, executable], timeout=35))
        if args.raw:
            args.raw.write_text(json.dumps(raw, ensure_ascii=False, indent=2) + '\n')
        result = check_delivery(raw)
    report = {'fixture_arch': args.arch, 'host_arch': platform.machine(),
              'macos': subprocess.check_output(['sw_vers', '-productVersion'], text=True).strip(),
              'build': subprocess.check_output(['sw_vers', '-buildVersion'], text=True).strip(),
              'real_messages_read': 0, 'real_messages_sent': 0, 'official_client_observed': False, **result}
    if args.wechat_bundle:
        report['official_file_only'] = public_imports(args.wechat_bundle, args.arch)
    output = json.dumps(report, ensure_ascii=False, indent=2) + '\n'
    if args.report:
        args.report.write_text(output)
    print(output, end='')

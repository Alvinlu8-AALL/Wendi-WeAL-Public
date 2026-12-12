"""Load capture into an owned process; exercise the real native driver handshake offline."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import select
import socket
import struct
import subprocess
import sys
import tempfile
import time
import uuid

from build_native_macos import ROOT, RECEIVE_LIBRARY, build_receive_library, build_capture_library


def build(directory, arch):
    directory.mkdir(parents=True, exist_ok=True)
    cpu = {"arm64": "arm64", "x64": "x86_64"}[arch]
    build_receive_library(directory / RECEIVE_LIBRARY, arch)
    native = ROOT / "weal/native/macos"
    capture = native / "capture"
    session = native / "session"
    flags = ["xcrun", "clang++", "-std=c++17", "-fobjc-arc", "-fblocks", "-arch", cpu,
             "-mmacosx-version-min=13.0", "-O2", "-Wall", "-Wextra", "-Werror"]
    link = ["-framework", "Foundation", "-framework", "ImageIO", "-framework", "CoreGraphics", "-lsqlite3", "-lcurl", "-L", directory, "-lWeALReceive", "-Wl,-rpath,@executable_path",
            "-framework", "AVFoundation", "-framework", "CoreMedia", "-framework", "CoreVideo", "-Wl,-adhoc_codesign"]
    core = [capture / name for name in ("callsite.mm", "network_capture.mm", "native_sent_text.mm", "history.mm", "event_stream.mm", "send_gate.mm", "task_ledger.mm", "native_image.mm", "native_video.mm", "native_file.mm", "native_emoticon.mm", "public_emoticon.mm", "video_asset.mm", "media_transfer.mm", "session.mm", "bootstrap.mm")]
    core.append(session / "media.mm")
    production = directory / "libWeALCapture.dylib"
    build_capture_library(production, arch)
    host = directory / "fixture-host"
    subprocess.run(flags + [session/"host.mm", session/"media.mm", session/"captured-source.mm", capture/"event_stream.mm",
                           ROOT/"release-tools/mac-capture-session-host-fixture.mm", "-framework", "AppKit", *link, "-o", host], check=True)
    subprocess.run(flags + [capture/"send_gate.mm", capture/"task_ledger.mm", ROOT/"release-tools/mac-send-gate-fixture.mm",
                           "-lsqlite3", "-framework", "Foundation", "-o", directory/"fixture-send-gate"], check=True)
    if arch == "arm64":
        subprocess.run(flags + ["-dynamiclib", ROOT/"release-tools/mac-network-target-fixture.mm",
                               ROOT/"release-tools/mac-network-capture-fixture.S", "-install_name", "@rpath/libFixtureNetwork.dylib",
                               "-Wl,-adhoc_codesign", "-o", directory/"libFixtureNetwork.dylib"], check=True)
        subprocess.run(flags + ["-dynamiclib", *core, ROOT/"release-tools/mac-capture-session-image-fixture.mm",
                               *link, "-o", directory/"libOwnedCapture.dylib"], check=True)
        subprocess.run(flags + [ROOT/"release-tools/mac-capture-session-target-fixture.mm", "-L", directory, "-lFixtureNetwork",
                               "-Wl,-rpath,@executable_path", "-framework", "Foundation", "-o", directory/"fixture-capture"], check=True)
    return {"architecture": cpu, "production_component_sha256": hashlib.sha256(production.read_bytes()).hexdigest(),
            "minimum_deployment_target": "13.0", "official_wechat_accessed": False}


def exact(stream, size, timeout=5):
    deadline = time.monotonic() + timeout
    data = b""
    while len(data) < size:
        assert select.select([stream], [], [], max(0, deadline - time.monotonic()))[0], "timed out reading native IPC"
        chunk = os.read(stream.fileno(), size - len(data))
        assert chunk, "native IPC closed before its complete frame"
        data += chunk
    return data


def frame(stream):
    size, = struct.unpack(">I", exact(stream, 4))
    assert 0 < size <= 262144
    payload = exact(stream, size)
    return ("event", json.loads(payload[1:])) if payload[0] == 1 else ("control", json.loads(payload))


def send(stream, value):
    body = json.dumps(value).encode()
    stream.write(struct.pack(">I", len(body)) + body)
    stream.flush()


class Fixture:
    def __init__(self, directory, mode="accepted"):
        self.temp = tempfile.TemporaryDirectory(prefix="weal-handshake-", dir="/tmp")
        self.path = Path(self.temp.name)/"peer"
        env = {**os.environ, "WEAL_SESSION_FIXTURE_SOCKET": str(self.path), "WEAL_SESSION_FIXTURE_KEY": secrets.token_hex(32),
               "WEAL_SESSION_FIXTURE_EXECUTABLE": str(directory/"fixture-capture"), "WEAL_SESSION_FIXTURE_MODE": mode}
        self.host = subprocess.Popen([directory/"fixture-host"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                     bufsize=0, env=env)
        deadline = time.monotonic() + 5
        while not self.path.exists():
            assert self.host.poll() is None and time.monotonic() < deadline
            time.sleep(0.01)
        self.capture = subprocess.Popen([directory/"fixture-capture", directory/"libOwnedCapture.dylib"], stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0, env=env)
        assert select.select([self.capture.stdout], [], [], 5)[0]
        loaded = json.loads(self.capture.stdout.readline())
        assert loaded["dlopen_in_owned_process"] and loaded["state"] == "loaded"
        self.scope = loaded["scope"]
        self.calls = 0

    def command(self, op, **args):
        qid = str(uuid.uuid4())
        send(self.host.stdin, {"id":qid, "op":op, "args":args})
        kind, response = frame(self.host.stdout)
        assert kind == "control" and response["id"] == qid, response
        return response

    def operation(self, op):
        self.capture.stdin.write(op.encode())
        self.capture.stdin.flush()
        assert select.select([self.capture.stdout], [], [], 5)[0]
        report = json.loads(self.capture.stdout.readline())
        assert report["operation"] == op
        self.calls += int(op in "PGF")
        assert report["original_calls"] == self.calls
        return report

    def quiet(self):
        assert not select.select([self.host.stdout], [], [], 0.15)[0], "unexpected event/control frame"

    def bind(self, sending=False):
        assert frame(self.host.stdout) == ("control", {"state":"ready", "desktop_instance":self.scope["desktop_instance"]})
        info = self.command("get_login_info")["data"]
        assert info["user_id"] == self.scope["self_id"] and info["weal"]["login_session_id"] == self.scope["login_session_id"]
        assert info["weal"]["scoped_text"] is sending and info["weal"]["native_quote"] is sending
        answer = self.command("subscribe", **self.scope, permissions={"text":sending, "quote":sending, "attachment_kinds":[]})
        assert answer["data"] == self.scope

    def close(self):
        for process in (self.host, self.capture):
            if process.poll() is None:
                process.kill()
            _, stderr = process.communicate(timeout=5)
            if stderr:
                print(stderr.decode(errors="replace"), end="", file=sys.stderr)
            assert process.returncode in (0, -9), stderr.decode(errors="replace")
        self.temp.cleanup()


def exercise(directory):
    events = []
    fixture = Fixture(directory)
    try:
        fixture.operation("P")  # original client call still runs before user subscription
        fixture.bind()
        fixture.quiet()
        fixture.operation("F")
        fixture.quiet()
        for op, chat, sender, original in (("P", "fixture_peer", "fixture_peer", str(2**64-2)),
                                            ("G", "fixture@chatroom", "member", str(2**64-1))):
            fixture.operation(op)
            kind, event = frame(fixture.host.stdout)
            assert kind == "event" and all(event[k] == v for k, v in fixture.scope.items())
            assert event["message_id"] == original and event["user_id"] == sender
            assert event["target_id"] == chat
            events.append(event)
        assert fixture.command("text", **fixture.scope, conversation_id="fixture_peer", text="must never send")["error"]
        fixture.operation("N")  # Unknown status pauses; it is not a proven logout.
        fixture.operation("P")
        fixture.quiet()
        assert fixture.command("get_status")["data"]["online"] is False
        fixture.operation("R")
        fixture.operation("P")
        assert frame(fixture.host.stdout)[0] == "event"
        fixture.operation("S")  # same account and process, independently changed login generation
        fixture.operation("P")
        assert frame(fixture.host.stdout) == ("control", {"state":"login_ended", "scope":fixture.scope})
        fixture.quiet()
        original_calls = fixture.calls
    finally:
        fixture.close()
    fixture = Fixture(directory)
    try:
        fixture.bind()
        fixture.operation("E")
        assert frame(fixture.host.stdout) == ("control", {"state":"login_ended", "scope":fixture.scope})
        fixture.operation("P")
        fixture.quiet()
    finally:
        fixture.close()
    fixture = Fixture(directory, "bad-key")
    try:
        assert frame(fixture.host.stdout) == ("control", {"state":"unavailable", "reason":"unsupported"})
        fixture.operation("P")  # Failed authorization cannot consume the original client operation.
    finally:
        fixture.close()
    return {"dynamic_load_in_owned_process":True, "peer_pid_uid_authenticated":True,
            "one_use_key_rejection":True, "pre_subscription_event_rows":0, "unselected_chat_rows":0,
            "scoped_events":len(events), "same_account_relogin_revoked":True, "unknown_snapshot_pauses":True,
            "confirmed_logout_revoked":True, "unimplemented_sends_rejected":True, "original_calls_first_scenario":original_calls,
            "captured_events":events, "official_wechat_or_model_used":False}


def raw_protocol(directory, sending=False):
    # Here Python is the approved companion itself, so its accepted Unix
    # connection supplies the kernel peer PID expected by the loaded component.
    with tempfile.TemporaryDirectory(prefix="weal-wire-", dir="/tmp") as temporary:
        path = str(Path(temporary)/"peer")
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
            listener.bind(path)
            os.chmod(path, 0o600)
            listener.listen(1)
            listener.settimeout(5)
            key, next_key = secrets.token_hex(32), secrets.token_hex(32)
            env = {**os.environ, "WEAL_SESSION_FIXTURE_SOCKET":path, "WEAL_SESSION_FIXTURE_KEY":key,
                   "WEAL_SESSION_FIXTURE_NEXT_KEY":next_key, "WEAL_SESSION_FIXTURE_MODE":"sending" if sending else "accepted"}
            process = subprocess.Popen([directory/"fixture-capture", directory/"libOwnedCapture.dylib"],
                                       stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0, env=env)
            peer, _ = listener.accept()
            stream = peer.makefile("rwb", buffering=0)
            assert select.select([process.stdout], [], [], 5)[0]
            loaded = json.loads(process.stdout.readline())
            scope = loaded["scope"]
            def operation(op):
                process.stdin.write(op.encode()); process.stdin.flush()
                assert select.select([process.stdout], [], [], 5)[0]
                return json.loads(process.stdout.readline())
            def request(op, fragmented=False, **args):
                value = {"id":str(uuid.uuid4()), "op":op, "args":args}
                if fragmented:
                    body = json.dumps(value).encode()
                    packet = struct.pack(">I", len(body)) + body
                    for part in (packet[:1], packet[1:3], packet[3:12], packet[12:]):
                        stream.write(part); stream.flush(); time.sleep(0.02)
                else:
                    send(stream, value)
                kind, response = frame(stream)
                assert kind == "control" and response["id"] == value["id"]
                return response
            def quiet():
                assert not select.select([stream], [], [], 0.15)[0]
            try:
                operation("P"); quiet()
                assert request("hello", fragmented=True, protocol=1, bootstrap_key=key)["data"]["desktop_instance"] == scope["desktop_instance"]
                assert request("hello", protocol=1, bootstrap_key=key)["error"]
                for chats, bad_scope in (([], scope), (["filehelper"], scope), (["fixture_peer"], {**scope, "login_session_id":str(uuid.uuid4())})):
                    assert request("subscribe", scope=bad_scope, conversations=chats)["error"]
                operation("P"); quiet()
                subscription = request("subscribe", scope=scope, conversations=["fixture_peer"])["data"]["subscription_id"]
                operation("P")
                assert frame(stream)[1]["subscription_id"] == subscription
                task = {**scope, "task_id":str(uuid.uuid4()), "conversation_id":"fixture_peer", "text":"lose-ack",
                        "origin_server_id":str(2**64-2), "origin_sender_id":"fixture_peer"}
                if sending:
                    assert request("text", scope=scope, subscription_id=subscription, command=task)["error"]
                    assert operation("D")["native_submissions"] == []
                assert request("unsubscribe", scope=scope, subscription_id=str(uuid.uuid4()))["error"]
                assert request("unsubscribe", scope=scope, subscription_id=subscription)["data"]["unsubscribed"]
                operation("P"); quiet()
                permissions = {"text":sending, "quote":sending}
                subscription2 = request("subscribe", scope=scope, conversations=["fixture_peer", "fixture@chatroom"],
                                        permissions=permissions)["data"]["subscription_id"]
                assert subscription != subscription2
                operation("P")
                assert frame(stream)[1]["subscription_id"] == subscription2
                if sending:
                    args = {"scope":scope, "subscription_id":subscription2}
                    assert request("text", **{**args, "subscription_id":subscription}, command=task)["error"]
                    assert request("text", **args, command={**task, "conversation_id":"not_selected"})["error"]
                    assert request("text", **args, command={**task, "origin_sender_id":"wrong_author"})["error"]
                    assert operation("D")["native_submissions"] == []
                    assert request("text", **args, command=task)["data"] == {"receipt":None}
                    # Repeat the same task with a fresh IPC id; it must not call
                    # the native backend again even though its first ack was lost.
                    assert request("text", **args, command=task)["data"] == {"receipt":None}
                    assert request("text", **args, command={**task, "text":"changed"})["error"]
                    operation("G")
                    assert frame(stream)[1]["target_id"] == "fixture@chatroom"
                    quote = {**scope, "task_id":str(uuid.uuid4()), "conversation_id":"fixture@chatroom",
                             "server_id":str(2**64-1), "origin_server_id":str(2**64-1),
                             "origin_sender_id":"member", "text":"synthetic group quote"}
                    receipt = request("quote", **args, command=quote)["data"]["receipt"]
                    assert receipt["native_id"] == "1002" and receipt["quoted_server_id"] == str(2**64-1)
                    assert request("quote", **args, command=quote)["data"]["receipt"] == receipt
                    assert len(operation("D")["native_submissions"]) == 2
                # Reconnect to the same owned process without executing another
                # instruction patch, even after dlclose of the loader handle.
                operation("C")
                stream.close(); peer.close()
                peer, _ = listener.accept()
                stream = peer.makefile("rwb", buffering=0)
                assert request("hello", protocol=1, bootstrap_key=next_key)["data"]["desktop_instance"] == scope["desktop_instance"]
                operation("P"); quiet()
                assert request("get_login_info")["data"]["weal"]["login_session_id"] == scope["login_session_id"]
                subscription3 = request("subscribe", scope=scope, conversations=["fixture_peer"],
                                        permissions=permissions)["data"]["subscription_id"]
                assert subscription3 not in (subscription, subscription2)
                operation("P")
                assert frame(stream)[1]["subscription_id"] == subscription3
                if sending:
                    args = {"scope":scope, "subscription_id":subscription3}
                    assert request("text", **args, command=task)["data"] == {"receipt":None}
                    operation("A")
                    receipt = request("receipt", **args, command={**scope, "task_id":task["task_id"]})["data"]["receipt"]
                    assert receipt["state"] == "server_accepted" and receipt["server_id"] == "11001"
                    assert request("text", **args, command=task)["data"]["receipt"] == receipt
                    # A task in a chat removed from this subscription cannot
                    # even invoke a native receipt lookup.
                    lookups = operation("D")["receipt_lookups"]
                    assert request("receipt", **args, command={**scope, "task_id":quote["task_id"]})["error"]
                    final = operation("D")
                    assert final["receipt_lookups"] == lookups and len(final["native_submissions"]) == 2
                # An explicit account transport scope accepts a newly observed
                # chat without a manually enumerated directory. Numeric truthy
                # values must never silently widen an old finite subscription.
                assert request("unsubscribe", scope=scope, subscription_id=subscription3)["data"]["unsubscribed"]
                assert request("subscribe", scope=scope, conversations=[],
                               permissions={"text":False,"quote":False,"account_scope":1})["error"]
                account_subscription = request("subscribe", scope=scope, conversations=[],
                    permissions={"text":False,"quote":False,"account_scope":True})["data"]["subscription_id"]
                operation("G")
                account_event=frame(stream)[1]
                assert account_event["subscription_id"]==account_subscription
                assert account_event["group_id"]=="fixture@chatroom"
                assert request("unsubscribe", scope=scope, subscription_id=account_subscription)["data"]["unsubscribed"]
                operation("P"); quiet()
                # A declared oversized frame is rejected at its 4-byte header.
                stream.write(struct.pack(">I", 262145)); stream.flush()
                assert select.select([stream], [], [], 5)[0] and os.read(stream.fileno(), 1) == b""
                assert operation("P")["original_calls"] == 10 + int(sending)
            finally:
                stream.close(); peer.close()
                if process.poll() is None:
                    process.stdin.write(b"Q"); process.stdin.flush()
                _, stderr = process.communicate(timeout=5)
                assert process.returncode == 0, stderr.decode(errors="replace")
    if sending:
        return {"native_send_simulation":{"compiled_target_private_and_group":True, "calls":2,
                "permission_and_old_subscription_rejected":True, "origin_author_checked":True,
                "unknown_result_not_retried":True, "deduplication_survives_dlopen_close_and_ipc_reconnect":True,
                "receipt_query_recovers_unknown":True, "revoked_chat_receipt_not_read":True,
                "official_wechat_backend":False}}
    return {"fragmented_handshake":True, "replayed_hello_rejected":True, "empty_system_and_stale_chat_grants_rejected":True,
            "unsubscribe_stops_capture":True, "resubscribe_changes_id":True, "reconnect_without_repatch":True,
            "reconnect_does_not_mint_login_epoch":True, "oversized_input_rejected":True, "account_transport_without_chat_list":True, "account_scope_requires_boolean":True, "original_calls_after_transport_failure":10}


def sending_through_host(directory):
    fixture = Fixture(directory, "sending")
    try:
        fixture.bind(sending=True)
        scope = fixture.scope
        events = []
        for op in ("P", "G"):
            fixture.operation(op)
            kind, event = frame(fixture.host.stdout)
            assert kind == "event"
            events.append(event)
        base = {**scope, "task_id":str(uuid.uuid4()), "conversation_id":"fixture_peer", "text":"你好，模拟回复 🌱",
                "origin_server_id":events[0]["message_id"], "origin_sender_id":"fixture_peer"}
        receipt = fixture.command("reply_text", **base)["data"]["receipt"]
        assert receipt["text_sha256"] == hashlib.sha256(base["text"].encode()).hexdigest()
        assert receipt["state"] == "native_queued" and "server_id" not in receipt
        assert fixture.command("reply_text", **base)["data"]["receipt"] == receipt
        assert fixture.command("reply_text", **{**base, "origin_sender_id":"wrong"})["error"]
        quote = {**scope, "task_id":str(uuid.uuid4()), "conversation_id":"fixture@chatroom", "text":"模拟引用",
                 "origin_server_id":events[1]["message_id"], "origin_sender_id":"member", "server_id":events[1]["message_id"]}
        quoted = fixture.command("reply_quote", **quote)["data"]["receipt"]
        assert quoted["quoted_server_id"] == str(2**64-1)
        direct_quote = {k:v for k,v in quote.items() if not k.startswith("origin_")}
        direct_quote["task_id"] = str(uuid.uuid4())
        assert fixture.command("quote", **direct_quote)["data"]["receipt"]["state"] == "native_queued"
        assert fixture.command("quote", **direct_quote)["data"]["receipt"]["state"] == "native_queued"
        assert len(fixture.operation("D")["native_submissions"]) == 3
        for text in ("lose-ack", "native-exception", "native-cpp-exception", "conflicting-native-id"):
            command = {**base, "task_id":str(uuid.uuid4()), "text":text}
            assert fixture.command("reply_text", **command)["data"] == {"receipt":None}
            assert fixture.command("reply_text", **command)["data"] == {"receipt":None}
        recorded = fixture.operation("D")["native_submissions"]
        assert len(recorded) == 7
        assert [(x["conversation_id"], x.get("server_id")) for x in recorded[:3]] == [
            ("fixture_peer", None), ("fixture@chatroom", str(2**64-1)), ("fixture@chatroom", str(2**64-1))]
        fixture.operation("N")
        assert fixture.command("reply_text", **{**base, "task_id":str(uuid.uuid4())})["error"]
        assert len(fixture.operation("D")["native_submissions"]) == 7
        fixture.operation("R")
        assert fixture.command("reply_text", **base)["data"]["receipt"] == receipt
        fixture.operation("A")
        recovered = fixture.command("receipt", **scope, task_id=base["task_id"])["data"]["receipt"]
        assert recovered["state"] == "server_accepted" and recovered["native_id"] == receipt["native_id"]
        return {"host_send_simulation":{"native_invocations":7, "utf8_digest_matched":True,
                "exact_group_quote_id":True, "direct_quote_deduplicated":True,
                "objc_and_cpp_exceptions_not_retried":True, "duplicate_native_receipt_rejected":True,
                "unknown_login_no_send":True, "queued_and_server_ack_separated":True,
                "official_wechat_backend":False}}
    finally:
        fixture.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arch", choices=("arm64", "x64"), default="arm64")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--build-only", action="store_true",
                        help="Compile all fixture targets without starting hosts, capture processes or IPC handshakes")
    args = parser.parse_args()
    directory = args.out.resolve()
    report = build(directory, args.arch)
    if args.build_only:
        report.update(runtime_tested=False, capture_handshake_executed=False, fixture_processes_started=False)
    elif args.arch == "arm64":
        report.update(exercise(directory))
        report.update(raw_protocol(directory))
        report.update(raw_protocol(directory, sending=True))
        report.update(sending_through_host(directory))
        report["native_send_gate_scenarios"] = json.loads(subprocess.check_output([directory/"fixture-send-gate"]))
    else:
        report["native_capture_supported"] = False
        report["runtime_tested"] = False
    (directory/"verification.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(report, ensure_ascii=False))

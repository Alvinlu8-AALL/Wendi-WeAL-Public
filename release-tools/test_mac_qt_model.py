"""Check what stock Qt 5.15.14 exposes in a synthetic background chat scenario on Mac."""

import argparse
import json
import platform
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "release-tools/mac-qt-fixture"


def check(raw):
    if "error" in raw:
        raise RuntimeError(raw["error"])

    def fields(snapshot):
        return [v for element in raw[snapshot] for v in element.values() if isinstance(v, str)]

    before = fields("before")
    assert raw["offscreen"] and raw["inactive_at_end"]
    assert before.count("Identical visible message") == 2
    assert "Chat B" in before and "Group C" in before
    private = "Only in the unopened private model"
    group = "Only in the unopened group model"
    ids = {str(740010000000000000 + i) for i in range(1, 5)}
    snapshots = (
        "before",
        "after_unopened",
        "after_preview",
        "after_projection",
        "after_select_B",
        "after_select_group",
    )
    for name in snapshots:
        assert not any(identifier in value for value in fields(name) for identifier in ids), name
    assert not any(body in value for value in fields("after_unopened") for body in (private, group))
    assert "Chat B (1 unread)" in fields("after_preview")
    assert private in fields("after_select_B") and group not in fields("after_select_B")
    assert group in fields("after_select_group") and private not in fields("after_select_group")
    projected = fields("after_projection")
    assert (
        "fixture-AX-name-positive-control" in projected
        and "fixture-AX-description-positive-control" in projected
    )
    names = ("unopened_notifications", "preview_notifications", "projection_notifications")
    for n in names:
        assert len(raw[n]["registration"]) == 6 and all(r == 0 for r in raw[n]["registration"].values())
    unopened = raw["unopened_notifications"]["events"]
    for ev in unopened:
        assert not {group, private, *ids}.intersection(ev["attributes"].values())
    preview = raw["preview_notifications"]["events"]
    assert {"AXValueChanged", "AXTitleChanged"}.issubset({e["notice"] for e in preview})
    assert raw["widget_positive_control"]["deliveries"] == [
        ["fixture-login-one", "fixture-chat-A-id", "fixture unsent draft"]
    ]
    sends = raw["sends"]
    expected = {
        "same_chat": ["fixture-login-one", "fixture-chat-A-id", "fixture background reply"],
        "switch_before_write": ["fixture-login-one", "fixture-chat-B-id", "fixture background reply"],
        "switch_after_press": ["fixture-login-one", "fixture-chat-B-id", "draft for B"],
        "login_after_press": ["fixture-login-two", "fixture-chat-A-id", "fixture background reply"],
    }
    assert set(sends) == set(expected)
    for case, delivery in expected.items():
        observed = sends[case]
        assert observed["handles"] == 3 and observed["write_status"] == observed["press_status"] == 0, case
        assert observed["inactive"] and observed["deliveries_when_press_returned"] == [], case
        assert observed["deliveries"] == [delivery], case
    model = raw["cooperating_model"]
    assert model["connector_counts"]["received"] == model["connector_counts"]["duplicates"] == 2
    assert model["login_queries"] > 0
    assert model["selected_chat"] == "fixture-chat-A-id" and model["editor"] == "fixture unsent draft"
    assert model["applied"] == [
        {"result": "fixture_delivery", "chat": "fixture-chat-B-id", "original": None},
        {"result": "fixture_delivery", "chat": "fixture-group@chatroom", "original": "740010000000000012"},
    ]
    assert model["deliveries"] == [
        ["fixture-login-one", "fixture-chat-B-id", "Qt private answer"],
        ["fixture-login-one", "fixture-group@chatroom", "Qt group answer"],
    ]
    assert model["account_switched_before_commit"] == [{"result": "different_login"}]
    assert [row["message_id"] for row in model["original_events"]] == [
        "740010000000000011",
        "740010000000000012",
    ]
    cross = raw["separate_process_read"]
    separate_press = None
    if cross["windows_status"] == 0:
        assert cross["matched_fixture"]
        assert cross["labels"].get("Identical visible message") == 2
        stages = raw["separate_snapshots"]
        for snapshot in stages.values():
            assert snapshot["matched_fixture"] and snapshot["windows_status"] == 0
            assert ids.isdisjoint(snapshot["labels"])
        assert not {private, group}.intersection(stages["after_unopened"]["labels"])
        assert "Chat B (1 unread)" in stages["after_preview"]["labels"]
        assert (
            private in stages["after_select_B"]["labels"] and group not in stages["after_select_B"]["labels"]
        )
        assert (
            group in stages["after_select_group"]["labels"]
            and private not in stages["after_select_group"]["labels"]
        )
        assert {"fixture-AX-name-positive-control", "fixture-AX-description-positive-control"}.issubset(
            stages["after_projection"]["labels"]
        )
        action = raw["separate_press"]
        assert action["action"]["write_status"] == action["action"]["press_status"] == 0
        already_sent = action["delivered_before_switch"]
        delivery = action["after_switch"]["deliveries"]
        assert action["after_switch"]["inactive"]
        if already_sent:
            assert already_sent == delivery == [expected["same_chat"]]
        else:
            assert delivery == [expected["switch_after_press"]]
        separate_press = {"delivered_before_switch": already_sent, "final_delivery": delivery}
    else:
        assert cross["windows_status"] == -25211 and not cross["matched_fixture"]
    return {
        "qt": raw["qt"],
        "qt_arch": raw["arch"],
        "wendi_arch": model["wendi_runtime_arch"],
        "macos": raw["platform"],
        "macos_build": subprocess.check_output(["/usr/bin/sw_vers", "-buildVersion"], text=True).strip(),
        "separate_process_read": cross,
        "separate_process_snapshots_verified": bool(raw["separate_snapshots"]),
        "separate_process_press": separate_press,
        "notification_registrations": raw[names[0]]["registration"],
        "unopened_notification_count": len(unopened),
        "positive_control_notices": [e["notice"] for e in preview],
        "duplicate_visible_titles": 2,
        "original_ids_exposed": False,
        "unopened_bodies_exposed": False,
        "opened_private_and_group_bodies_exposed": True,
        "explicit_accessible_roles_exposed": True,
        "qt_control_deliveries": expected,
        "qt_button_returned_before_clicked": True,
        "cooperating_models": {
            "route": model["applied"],
            "connector_counts": model["connector_counts"],
            "login_queries": model["login_queries"],
            "late_account_switch": model["account_switched_before_commit"],
            "open_chat": model["selected_chat"],
            "draft_preserved": True,
        },
        "used_official_wechat_process": False,
        "real_chat_reads": 0,
        "real_chat_sends": 0,
    }


def check_detached(raw):
    bound = raw["bind"]
    if bound["windows_status"] == -25211:
        raise RuntimeError("macOS denied access to the synthetic parent. The detached checks did not run.")
    assert bound["windows_status"] == 0 and bound["bound"] == 2 and len(bound["windows"]) == 3
    registration = raw["observe"]["registration"]
    assert raw["observe"]["create"] == 0 and len(registration) == 6 and set(registration.values()) == {0}
    notices = raw["title_notices"]["events"]
    assert {e["window"] for e in notices if e["notification"] == "AXTitleChanged"} == {"private", "group"}

    body = "Same incoming bubble"
    incoming = raw["after_incoming"]
    assert incoming["same_title_windows"] == 2 and len(incoming["windows"]) == 3
    assert incoming["retained"] == {"private": {body: 2}, "group": {body: 2}}
    assert all(set(window) <= {body} for window in incoming["windows"])
    assert raw["closed_model_rows"] == 1
    projected = raw["after_explicit_ids"]["retained"]
    for room, last_digits in (("private", (1, 2)), ("group", (3, 4))):
        expected_ids = {str(740020000000000000 + n): 1 for n in last_digits}
        peer = "fixture-private-id" if room == "private" else "fixture-room@chatroom"
        author = peer if room == "private" else "fixture-group-member"
        mentions = [] if room == "private" else ["fixture-logged-account"]
        assert raw["model_rows"][room] == [
            {"body": body, "message_id": message_id, "chat": peer, "author": author, "mentions": mentions}
            for message_id in expected_ids
        ]
        assert projected[room] == {body: 2, **expected_ids}

    for room in ("private", "group"):
        assert raw[room + "_submit"] == {"write": 0, "press": 0}
    assert raw["deliveries"] == [
        {"account": "fixture-logged-account", "target": "fixture-private-id",
         "text": "Fixed detached reply", "main_selection": "main E"},
        {"account": "fixture-second-account", "target": "fixture-room@chatroom",
         "text": "Fixed detached reply", "main_selection": "main E"},
    ]
    assert raw["old_target_draft"] == "shared detached draft" and raw["draft_after_private_submit"] == ""
    assert raw["intact_main"] == "draft main + typed in main" and raw["main_selection"] == "main E"
    assert raw["after_reopen"]["same_title_windows"] == 2
    assert raw["after_reopen"]["retained"] == {"private": {}, "group": projected["group"]}
    assert raw["stale_submit"].get("write", 0) != 0 and "press" not in raw["stale_submit"]
    assert raw["pressed"] == ["private", "group"] and raw["replacement_draft"] == "draft replacement"
    assert raw["transparent_windows_at_end"] >= 3 and not raw["activations"] and not raw["active_at_end"]
    return {
        "qt": raw["qt"], "arch": raw["arch"], "macos": raw["os"],
        "macos_build": subprocess.check_output(["/usr/bin/sw_vers", "-buildVersion"], text=True).strip(),
        "bound_detached_windows_before_rename": bound["bound"],
        "same_title_windows_after_rename": incoming["same_title_windows"],
        "known_labels_read_by_handle": incoming["retained"],
        "original_ids_after_deliberate_accessible_projection": projected,
        "incoming_observation_window_seconds": 0.6, "incoming_notices": raw["incoming_notices"]["events"],
        "title_control_notices": notices, "closed_model_body_seen": False,
        "synthetic_deliveries": raw["deliveries"], "main_draft_preserved": True, "target_draft_overwritten": True,
        "write_after_target_window_closed": raw["stale_submit"], "replacement_draft_preserved": True,
        "fixture_activations": raw["activations"], "used_official_wechat_process": False,
        "real_chat_reads": 0, "real_chat_sends": 0,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--qt-path",
        required=True,
        type=Path,
        help="Isolated directory containing PyQt5 for the test interpreter",
    )
    parser.add_argument("--report", type=Path, help="Save the verified findings as JSON")
    parser.add_argument("--raw", type=Path, help="Also retain the synthetic AX snapshots and Qt model output")
    parser.add_argument("--detached", action="store_true", help="Test two separate inactive chat windows")
    args = parser.parse_args()
    if not __debug__:
        parser.error("Run without Python optimization so the fixture checks are active")
    arch = platform.machine()
    if sys.platform != "darwin" or arch not in ("arm64", "x86_64"):
        parser.error("This fixture requires macOS with an arm64 or x86_64 Python runtime")
    with TemporaryDirectory(prefix="weal-qt-model-") as tmp:
        tmp = Path(tmp)
        flags = [
            "/usr/bin/xcrun",
            "clang",
            "-fobjc-arc",
            "-arch",
            arch,
            "-mmacosx-version-min=13.0",
            "-framework",
            "AppKit",
            "-framework",
            "ApplicationServices",
        ]
        library = tmp / "qt-self.dylib"
        subprocess.run([*flags, "-dynamiclib", FIXTURE / "qt-self.m", "-o", library], check=True)
        probe = "qt-detached-probe" if args.detached else "qt-parent-check"
        script = "qt-detached.py" if args.detached else "qt-fixture.py"
        subprocess.run([*flags, FIXTURE / (probe + ".m"), "-o", tmp / probe], check=True)
        raw = tmp / "raw.json"
        run = subprocess.run(
            [
                "/usr/bin/arch",
                "-" + arch,
                sys.executable,
                "-IB",
                FIXTURE / script,
                args.qt_path.resolve(),
                library,
                raw,
                *([] if args.detached else [ROOT]),
            ],
            timeout=90,
        )
        if not raw.is_file():
            raise RuntimeError(f"Qt fixture produced no evidence (exit {run.returncode})")
        if args.raw:
            args.raw.write_bytes(raw.read_bytes())
        verify = check_detached if args.detached else check
        result = verify(json.loads(raw.read_text()))
        run.check_returncode()
    record = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    if args.report:
        args.report.write_text(record)
    print(record, end="")


if __name__ == "__main__":
    main()

"""Observe a stock Qt 5.15.14 model/view through macOS AX, targeting only this process."""

import ctypes as C
import json
import os
from pathlib import Path
import platform
import queue
import secrets
import subprocess
import sys
import threading
import traceback
from concurrent.futures import Future

wheel_dir, bridge, output, repo = map(Path, sys.argv[1:5])
sys.path.insert(0, str(wheel_dir))
os.environ["QT_MAC_DISABLE_FOREGROUND_APPLICATION_TRANSFORM"] = "1"
from PyQt5.QtCore import Qt, QTimer, qVersion
from PyQt5.QtGui import QStandardItemModel, QStandardItem
from PyQt5.QtWidgets import QApplication, QWidget, QVBoxLayout, QListView, QLineEdit, QPushButton

assert qVersion() == "5.15.14"
lib = C.CDLL(str(bridge.resolve()))
lib.fixture_snapshot.restype = C.c_void_p
mutate_type = C.CFUNCTYPE(None)
lib.fixture_observe.argtypes = [mutate_type]
lib.fixture_observe.restype = C.c_void_p
lib.fixture_free.argtypes = [C.c_void_p]


def json_call(fn, *args):
    pointer = fn(*args)
    try:
        return json.loads(C.string_at(pointer))
    finally:
        lib.fixture_free(pointer)


QApplication.setAttribute(Qt.AA_PluginApplication)
app = QApplication(["WeAL Qt fixture", "-platform", "cocoa"])
app.setQuitOnLastWindowClosed(False)
assert lib.fixture_prohibit_activation()
window = QWidget()
nonce = secrets.token_hex(16)
window.setWindowTitle("WeAL Qt fixture " + nonce)
window.setAttribute(Qt.WA_ShowWithoutActivating)
window.setWindowOpacity(0)
window.move(-10000, 10)
window.resize(430, 400)
layout = QVBoxLayout(window)
sidebar, history = QListView(), QListView()
composer = QLineEdit("fixture unsent draft")
button = QPushButton("Fixture send")
for widget in [sidebar, history, composer, button]:
    layout.addWidget(widget)
sidebar.setObjectName("fixtureSidebar")
history.setObjectName("fixtureHistory")
composer.setAccessibleName("Fixture composer")
sidebar.setAccessibleName("Fixture chats")
history.setAccessibleName("Fixture messages")
chat_ids = ["fixture-chat-A-id", "fixture-chat-B-id", "fixture-group@chatroom"]
chat_names = ["Chat A", "Chat B", "Group C"]
ids = ["740010000000000001", "740010000000000002", "740010000000000003", "740010000000000004"]
visible = "Identical visible message"
b_text = "Only in the unopened private model"
c_text = "Only in the unopened group model"
models = [QStandardItemModel(window) for _ in chat_ids]
side = QStandardItemModel(window)


def item(label, identity):
    row = QStandardItem(label)
    row.setEditable(False)
    row.setData(identity, Qt.UserRole)
    return row


for name, chat_id in zip(chat_names, chat_ids):
    side.appendRow(item(name, chat_id))
for ref in ids[:2]:
    models[0].appendRow(item(visible, ref))
sidebar.setModel(side)
state = {
    "index": 0,
    "login": "fixture-login-one",
    "sent": [],
    "drafts": ["fixture unsent draft", "draft for B", "draft for room"],
    "signals": [],
}
composer.textChanged.connect(lambda value: state["drafts"].__setitem__(state["index"], value))
button.pressed.connect(lambda: state["signals"].append("pressed"))
button.released.connect(lambda: state["signals"].append("released"))


def select(index):
    state["index"] = index
    sidebar.setCurrentIndex(side.index(index, 0))
    history.setModel(models[index])
    composer.setText(state["drafts"][index])


def submit():
    i = state["index"]
    state["sent"].append([state["login"], side.item(i).data(Qt.UserRole), composer.text()])
    composer.clear()


button.clicked.connect(submit)
select(0)
window.show()
app.processEvents()
placement = lib.fixture_place_offscreen()
if placement != 1 or lib.fixture_is_active():
    raise RuntimeError("Fixture window could not be placed offscreen without activation")

pending = queue.Queue()


def pump():
    while not pending.empty():
        f, fn = pending.get()
        try:
            f.set_result(fn())
        except BaseException as e:
            f.set_exception(e)


timer = QTimer()
timer.timeout.connect(pump)
timer.start(8)


def gui(fn):
    f = Future()
    pending.put((f, fn))
    return f.result(8)


def observe(fn):
    failures = []

    def mutate():
        try:
            gui(fn)
        except BaseException as e:
            failures.append(e)

    result = json_call(lib.fixture_observe, mutate_type(mutate))
    if failures:
        raise failures[0]
    return result


def snap():
    return json_call(lib.fixture_snapshot)


def record():
    import time

    out = {
        "qt": qVersion(),
        "arch": platform.machine(),
        "platform": platform.mac_ver()[0],
        "application": "owned offscreen Qt widget tree",
        "offscreen": placement == 1,
        "window_opacity": 1 if placement == 1 else 0,
        "targets": "synthetic fixture process only",
    }
    try:

        def probe_parent(*options):
            cross = subprocess.run(
                [bridge.resolve().with_name("qt-parent-check"), *options],
                input=f"{os.getpid()} {nonce}",
                text=True,
                capture_output=True,
                check=True,
                timeout=8,
            )
            return json.loads(cross.stdout)

        out["separate_process_read"] = probe_parent()
        external = out["separate_process_read"]["matched_fixture"]
        out["separate_snapshots"] = {}

        def snapshot(stage, visible_text=None):
            view = gui(snap)
            if visible_text is not None:
                # Qt can finish laying out freshly selected rows on a later event-loop turn.
                deadline = time.monotonic() + 2
                while (
                    not any(visible_text in element.values() for element in view)
                    and time.monotonic() < deadline
                ):
                    time.sleep(0.02)
                    view = gui(snap)
            out[stage] = view
            if external:
                out["separate_snapshots"][stage] = probe_parent()

        out["before"] = gui(snap)

        def append_unopened():
            models[1].appendRow(item(b_text, ids[2]))
            models[2].appendRow(item(c_text, ids[3]))

        out["unopened_notifications"] = observe(append_unopened)
        snapshot("after_unopened")

        def preview():
            side.item(1).setText("Chat B (1 unread)")
            window.setWindowTitle("WeAL Qt fixture " + nonce + " control")

        out["preview_notifications"] = observe(preview)
        snapshot("after_preview")

        def publish():
            models[0].item(0).setData("fixture-AX-name-positive-control", Qt.AccessibleTextRole)
            models[0].item(0).setData("fixture-AX-description-positive-control", Qt.AccessibleDescriptionRole)

        out["projection_notifications"] = observe(publish)
        snapshot("after_projection")
        gui(lambda: select(1))
        snapshot("after_select_B", b_text)
        gui(lambda: select(2))
        snapshot("after_select_group", c_text)
        gui(lambda: select(0))

        def reset():
            state["login"] = "fixture-login-one"
            models[0].item(0).setData(None, Qt.AccessibleTextRole)
            models[0].item(0).setData(None, Qt.AccessibleDescriptionRole)
            select(0)
            state["drafts"][:] = ["fixture unsent draft", "draft for B", "draft for room"]
            composer.setText("fixture unsent draft")
            state["signals"].clear()
            state["sent"].clear()

        def await_click():
            deadline = time.monotonic() + 2.5
            while time.monotonic() < deadline:
                if gui(lambda: bool(state["sent"])):
                    break
                time.sleep(0.04)
            return gui(
                lambda: {
                    "deliveries": list(state["sent"]),
                    "signals": list(state["signals"]),
                    "drafts": list(state["drafts"]),
                    "inactive": not lib.fixture_is_active(),
                }
            )

        gui(reset)
        gui(button.click)
        out["widget_positive_control"] = await_click()
        out["sends"] = {}
        for mode in ["same_chat", "switch_before_write", "switch_after_press", "login_after_press"]:
            gui(reset)
            handles = gui(lib.fixture_remember_controls)
            if mode == "switch_before_write":
                gui(lambda: select(1))

            def trigger():
                # For self AX, route the request through the Qt GUI thread.
                # Stock Qt's accessible button starts a timer before clicked().
                write_status = lib.fixture_write_saved()
                drafts = list(state["drafts"])
                press_status = lib.fixture_press_saved()
                immediate = list(state["sent"])
                if mode == "switch_after_press":
                    select(1)
                if mode == "login_after_press":
                    state["login"] = "fixture-login-two"
                return {
                    "write_status": write_status,
                    "drafts_after_write": drafts,
                    "press_status": press_status,
                    "deliveries_when_press_returned": immediate,
                    "handles": handles,
                }

            result = gui(trigger)
            result.update(await_click())
            out["sends"][mode] = result

        if external:
            # An independent client returns only after its AXPress call completes.
            # Observe whether clicked() has committed before switching to chat B.
            gui(reset)
            action = probe_parent("--fixture-press")

            def switch_to_b():
                already_sent = list(state["sent"])
                select(1)
                return already_sent

            out["separate_press"] = {
                "action": action,
                "delivered_before_switch": gui(switch_to_b),
                "after_switch": await_click(),
            }
        gui(reset)

        def source_model_events():
            from time import time as clock

            events = []

            def capture(chat, model, parent, first, last):
                for n in range(first, last + 1):
                    row = model.item(n)
                    author = row.data(Qt.UserRole + 1)
                    group = chat.endswith("@chatroom")
                    message = [{"type": "text", "data": {"text": row.text()}}]
                    for who in row.data(Qt.UserRole + 2) or []:
                        message.append({"type": "at", "data": {"qq": who}})
                    events.append(
                        {
                            "self_id": state["login"],
                            "target_id": chat,
                            "from_wxid": chat,
                            "to_wxid": state["login"],
                            "sender_wxid": author,
                            "user_id": author,
                            "sender": {"user_id": author},
                            "message_type": "group" if group else "private",
                            **({"group_id": chat} if group else {}),
                            "time": int(clock() * 1000),
                            "message_id": row.data(Qt.UserRole),
                            "message": message,
                        }
                    )

            from functools import partial

            connections = []
            for index, author, mid in [
                (1, chat_ids[1], "740010000000000011"),
                (2, "fixture-member", "740010000000000012"),
            ]:
                model = models[index]
                slot = partial(capture, chat_ids[index], model)
                model.rowsInserted.connect(slot)
                connections.append((model, slot))
                row = item("Message from detached Qt model " + str(index), mid)
                row.setData(author, Qt.UserRole + 1)
                row.setData([state["login"]] if index == 2 else [], Qt.UserRole + 2)
                model.appendRow(row)
            for model, slot in connections:
                model.rowsInserted.disconnect(slot)
            return events

        source = gui(source_model_events)
        assert len(source) == 2 and gui(lambda: history.model() is models[0])
        js = subprocess.run(
            ["node", str(Path(__file__).with_name("qt-wendi.cjs")), str(repo.resolve())],
            input=json.dumps({"login": gui(lambda: state["login"]), "events": source}),
            text=True,
            capture_output=True,
            timeout=20,
        )
        if js.returncode:
            raise RuntimeError(js.stderr)
        reply = json.loads(js.stdout)

        def enqueue(commands, switch_login=False):
            done = Future()

            def commit():
                records = []
                for command in commands:
                    if state["login"] != command["self"]:
                        records.append({"result": "different_login"})
                        continue
                    model = models[chat_ids.index(command["chat"])]
                    known = {model.item(n).data(Qt.UserRole) for n in range(model.rowCount())}
                    if command["kind"] == "quote" and command["original"] not in known:
                        records.append({"result": "original_missing"})
                        continue
                    state["sent"].append([state["login"], command["chat"], command["text"]])
                    records.append(
                        {
                            "result": "fixture_delivery",
                            "chat": command["chat"],
                            "original": command["original"],
                        }
                    )
                done.set_result(records)

            QTimer.singleShot(0, commit)
            if switch_login:
                state["login"] = "fixture-login-two"
            return done

        committed = gui(lambda: enqueue(reply["submissions"])).result(5)
        rejected = gui(
            lambda: enqueue([dict(reply["submissions"][0], text="cancelled fixture operation")], True)
        ).result(5)
        out["cooperating_model"] = {
            "original_events": source,
            "wendi_runtime_arch": reply["node_arch"],
            "connector_counts": reply["counts"],
            "login_queries": reply["identities"],
            "wendi_read": reply["read"],
            "operations": reply["submissions"],
            "applied": committed,
            "account_switched_before_commit": rejected,
            "deliveries": gui(lambda: list(state["sent"])),
            "selected_chat": gui(lambda: chat_ids[state["index"]]),
            "editor": gui(composer.text),
        }
        out["inactive_at_end"] = gui(lambda: not lib.fixture_is_active())
    except BaseException:
        out["error"] = traceback.format_exc()
    finally:
        output.write_text(json.dumps(out, indent=2) + "\n")
        pending.put((Future(), app.quit))


thread = threading.Thread(target=record, daemon=True)
QTimer.singleShot(500, thread.start)
QTimer.singleShot(60000, app.quit)
app.exec()
thread.join(timeout=1)
if thread.is_alive() or not output.exists() or "error" in json.loads(output.read_text()):
    raise SystemExit(1)

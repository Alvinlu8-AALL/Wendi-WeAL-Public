"""Three inactive, owned Qt windows. Only their child process operates macOS AX."""
import ctypes
import json
import os
from pathlib import Path
import platform
import queue
import secrets
import subprocess
import sys
import threading
import time
from typing import NamedTuple

wheels, library, output = map(Path, sys.argv[1:4])
sys.path.insert(0, str(wheels))
os.environ["QT_MAC_DISABLE_FOREGROUND_APPLICATION_TRANSFORM"] = "1"
from PyQt5.QtCore import Qt, QEvent, QCoreApplication, qVersion
from PyQt5.QtGui import QStandardItem, QStandardItemModel
from PyQt5.QtWidgets import QApplication, QWidget, QVBoxLayout, QListView, QLineEdit, QPushButton, QLabel

QApplication.setAttribute(Qt.AA_PluginApplication)
app = QApplication(["Detached chat fixture", "-platform", "cocoa"])
app.setQuitOnLastWindowClosed(False)
bridge = ctypes.CDLL(str(library))
assert bridge.fixture_prohibit_activation() and qVersion() == "5.15.14"
activated = []


def record_activation(state):
    if state == Qt.ApplicationActive:
        activated.append(int(state))


app.applicationStateChanged.connect(record_activation)
nonce = secrets.token_hex(16)
prefix = "WeAL Qt fixture " + nonce + " "
account = "fixture-logged-account"
main_caption = QLabel("main A")
deliveries = []
pressed = []
switch_on_press = False
chat_ids = {
    "main": "fixture-main-id",
    "private": "fixture-private-id",
    "group": "fixture-room@chatroom",
    "replacement": "fixture-another-peer",
}


class ChatWindow(NamedTuple):
    window: QWidget
    model: QStandardItemModel
    editor: QLineEdit


def make_window(room, title):
    w = QWidget()
    w.setAttribute(Qt.WA_ShowWithoutActivating)
    w.setAttribute(Qt.WA_DeleteOnClose)
    w.setWindowTitle(prefix + title)
    w.setWindowOpacity(0)
    w.move(-10000, 10)
    w.resize(420, 340)
    layout = QVBoxLayout(w)
    model = QStandardItemModel(w)
    history = QListView()
    history.setModel(model)
    editor = QLineEdit("draft " + room if room in ("main", "replacement") else "shared detached draft")
    editor.setAccessibleName("Fixture detached composer")
    button = QPushButton("Fixture detached send")

    def on_press():
        global account
        pressed.append(room)
        if room == "private":
            main_caption.setText("main E")
        if switch_on_press:
            account = "fixture-second-account"

    def on_click():
        deliveries.append({
            "account": account,
            "target": chat_ids[room],
            "text": editor.text(),
            "main_selection": main_caption.text(),
        })
        editor.clear()

    button.pressed.connect(on_press)
    button.clicked.connect(on_click)
    if room == "main":
        layout.addWidget(main_caption)
    for widget in (history, editor, button):
        layout.addWidget(widget)
    w.show()
    app.processEvents()
    count = bridge.fixture_hide_windows()
    if count < 1 or bridge.fixture_is_active():
        raise RuntimeError(f"Unable to hide {room} window (count={count}, active={bridge.fixture_is_active()})")
    return ChatWindow(w, model, editor)


def wait_for(check, timeout=30):
    end = time.monotonic() + timeout
    while not check():
        if time.monotonic() >= end:
            raise TimeoutError("fixture UI did not reach the requested state")
        app.processEvents()
        time.sleep(.001)


main, private, group = (make_window(room, room) for room in ("main", "private", "group"))
closed_model = QStandardItemModel()
probe = subprocess.Popen(
    [str(library.with_name("qt-detached-probe"))],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1,
)
answers = queue.Queue()


def read_responses():
    try:
        for line in probe.stdout:
            answers.put(json.loads(line))
    finally:
        answers.put(None)


reader = threading.Thread(target=read_responses, daemon=True)
reader.start()
probe.stdin.write(f"{os.getpid()} {nonce}\n")
probe.stdin.flush()


def command(op):
    probe.stdin.write(op + "\n")
    probe.stdin.flush()
    wait_for(lambda: not answers.empty())
    value = answers.get()
    if value is None:
        raise RuntimeError(f"probe exited during {op}")
    return value


def message(model, text, index, chat):
    row = QStandardItem(text)
    row.setEditable(False)
    row.setData(str(740020000000000000 + index), Qt.UserRole)
    row.setData(chat_ids[chat], Qt.UserRole + 1)
    row.setData("fixture-group-member" if chat == "group" else chat_ids[chat], Qt.UserRole + 2)
    row.setData(["fixture-logged-account"] if chat == "group" else [], Qt.UserRole + 3)
    model.appendRow(row)


def model_rows(model):
    rows = []
    for i in range(model.rowCount()):
        row = model.item(i)
        rows.append({
            "body": row.text(),
            "message_id": row.data(Qt.UserRole),
            "chat": row.data(Qt.UserRole + 1),
            "author": row.data(Qt.UserRole + 2),
            "mentions": row.data(Qt.UserRole + 3),
        })
    return rows


def run():
    global switch_on_press
    out = {"qt": qVersion(), "arch": platform.machine(), "os": platform.mac_ver()[0]}
    out["bind"] = command("bind")
    if out["bind"]["windows_status"] or out["bind"]["bound"] != 2:
        return out
    out["observe"] = command("observe")
    out["startup_notices"] = command("notices")
    private.window.setWindowTitle(prefix + "same name")
    group.window.setWindowTitle(prefix + "same name")
    out["title_notices"] = command("notices")
    for n in (1, 2):
        message(private.model, "Same incoming bubble", n, "private")
        message(group.model, "Same incoming bubble", n + 2, "group")
    closed_model.appendRow(QStandardItem("Only in closed chat D"))
    out["incoming_notices"] = command("notices")
    out["after_incoming"] = command("read")
    out["model_rows"] = {"private": model_rows(private.model), "group": model_rows(group.model)}
    # Positive controls are projected only after capturing the unmodified AX rows.
    for w in (private, group):
        for i in range(w.model.rowCount()):
            row = w.model.item(i)
            row.setData(row.data(Qt.UserRole), Qt.AccessibleDescriptionRole)
    out["after_explicit_ids"] = command("read")
    main.editor.setCursorPosition(len(main.editor.text()))
    main.editor.insert(" + typed in main")
    out["old_target_draft"] = private.editor.text()
    out["private_submit"] = command("private")
    wait_for(lambda: len(deliveries) == 1)
    out["draft_after_private_submit"] = private.editor.text()
    switch_on_press = True
    out["group_submit"] = command("group")
    wait_for(lambda: len(deliveries) == 2)
    switch_on_press = False
    private.window.close()
    QCoreApplication.sendPostedEvents(None, QEvent.DeferredDelete)
    app.processEvents()
    replacement = make_window("replacement", "same name")
    out["after_reopen"] = command("read")
    out["stale_submit"] = command("private")
    # Let an accepted deferred click finish before reporting the actual target.
    end = time.monotonic() + .4
    wait_for(lambda: time.monotonic() >= end)
    out.update(
        deliveries=deliveries, pressed=pressed,
        intact_main=main.editor.text(), replacement_draft=replacement.editor.text(),
        main_selection=main_caption.text(), closed_model_rows=closed_model.rowCount(),
        transparent_windows_at_end=bridge.fixture_hide_windows(),
        activations=activated, active_at_end=bool(bridge.fixture_is_active()),
    )
    return out


try:
    result = run()
finally:
    probe.stdin.close()
    wait_for(lambda: probe.poll() is not None)
    reader.join(timeout=1)
if probe.returncode:
    raise RuntimeError(f"AX child exited with {probe.returncode}")
output.write_text(json.dumps(result, indent=2) + "\n")

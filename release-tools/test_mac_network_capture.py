"""Build the in-process capture component and exercise it only in an owned executable."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import os
import socket
import struct
import sys

from build_native_macos import ROOT


def verify_installed_profile(app):
    sys.path.insert(0, str(ROOT / "weal/app/mac"))
    from native_image import Image
    with Image(app / "Contents/Resources/wechat.dylib", "arm64") as image:
        summary = image.summary()
        assert summary["sha256"] == "9beeba8587f6b342a459e7e583d662859da2a701268787967f849f17dfc00596"
        assert summary["uuid"] == "DCB33DF7-9EBD-390F-A9BE-0AD0EB3CDD80"
        functions = {}
        for name, address, digest in [
            ("network_constructor", 0x45BF724, "7ffd9614ecaa47dfad09d42ca019a559938b7acd445a0e24074c049ce0be2a58"),
            ("message_finalizer", 0x45C0B2C, "8bcd19585a1cdd40c88cdf06b3bd6307b253f78e714ae092e9fbfdd27da0b27b"),
            ("context_getter", 0x4032264, "56589b1d6505d3e6e373a6da8cbd80f0199795ce5393b70da7ef00909a106299"),
            ("account_accessor", 0x40390DC, "bfbed7538e3b17304401279d5dd7ab2402ab8472bd5133d52326ab86870833be")
        ]:
            data = image.function(address)
            assert hashlib.sha256(data).hexdigest() == digest
            functions[name] = {"rva":hex(address), "bytes":len(data), "sha256":digest}
        constructor = image.function(0x45BF724)
        assert struct.unpack_from("<3I", constructor, 0x45BFB9C - 0x45BF724) == (0xAA1303E0, 0x52800021, 0x940003E2)
        return {"image":summary, "functions":functions, "network_call_rva":"0x45bfba4",
                "account_context_vtable_rva":"0x977ef70", "runtime_account_or_chat_accessed":False}


def compile_and_check(directory, architecture):
    directory.mkdir(parents=True, exist_ok=True)
    source = ROOT / "weal/native/macos/capture"
    sdk = Path(subprocess.check_output(["xcrun", "--sdk", "macosx", "--show-sdk-path"], text=True).strip())
    flags = ["xcrun", "clang++", "-std=c++17", "-fobjc-arc", "-fblocks", "-arch", architecture,
             "-mmacosx-version-min=13.0", "-O2", "-Wall", "-Wextra", "-Werror",
             "-isystem", str(sdk / "usr/include/libxml2")]
    component = directory / "libWeALCapture.dylib"
    core = [source / "callsite.mm", source / "network_capture.mm", source / "event_stream.mm"]
    subprocess.run(flags + ["-dynamiclib", *core, source / "image_profile.mm", "-framework", "Foundation",
                           "-Wl,-adhoc_codesign", "-o", component], check=True)
    # The rejected-image executable links the real production image resolver.
    # It must not find or load WeChat in a process that only contains our test.
    reject = directory / "unsupported.mm"
    reject.write_text('#import "network_capture.h"\n#include <cassert>\nint main() { @autoreleasepool {\n'
                      'assert(!wealPrepareNetworkCapture()); assert(!wealReadNativeCaptureAccount());\n'
                      'assert(wealInstallNetworkCapture(^(uintptr_t, void *, int, weal_read_bytes) {}) == '
                      'weal::CallsiteResult::unsupported);\n} }\n')
    executable = directory / "unsupported"
    subprocess.run(flags + ["-I", source, reject, "-L", directory, "-lWeALCapture",
                           "-Wl,-rpath,@executable_path", "-framework", "Foundation", "-o", executable], check=True)
    subprocess.run([executable], check=True, timeout=15)
    fixture = directory / "capture-fixture"
    target = directory / "libFixtureNetwork.dylib"
    if architecture == "arm64":
        subprocess.run(flags + ["-dynamiclib", ROOT / "release-tools/mac-network-target-fixture.mm",
                               ROOT / "release-tools/mac-network-capture-fixture.S",
                               "-install_name", "@rpath/libFixtureNetwork.dylib", "-Wl,-adhoc_codesign",
                               "-o", target], check=True)
    target_flags = ["-L", directory, "-lFixtureNetwork", "-Wl,-rpath,@executable_path"] if target.exists() else []
    subprocess.run(flags + [*core, ROOT / "weal/native/macos/receive/decoder.mm",
                           ROOT / "weal/native/macos/receive/text_quote.mm",
                           ROOT / "weal/native/macos/receive/image_original.mm",
                           ROOT / "weal/native/macos/receive/video_original.mm",
                           ROOT / "weal/native/macos/receive/file_original.mm",
                           ROOT / "weal/native/macos/receive/emoticon_original.mm",
                           ROOT / "release-tools/mac-network-capture-fixture.mm", *target_flags,
                           "-framework", "Foundation", "-lxml2", "-Wl,-adhoc_codesign", "-o", fixture], check=True)
    events = []
    if architecture == "arm64":
        parent, child = socket.socketpair()
        with parent, child:
            parent.settimeout(8)
            process = subprocess.Popen([fixture], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                       pass_fds=(child.fileno(),),
                                       env={**os.environ, "WEAL_CAPTURE_FIXTURE_SOCKET": str(child.fileno())})
            child.close()
            def read_exact(size):
                data = b""
                while len(data) < size:
                    chunk = parent.recv(size - len(data))
                    assert chunk, "capture stream closed before its next complete frame"
                    data += chunk
                return data
            try:
                for _ in range(2):
                    length, = struct.unpack(">I", read_exact(4))
                    assert 1 < length <= 262144
                    frame = read_exact(length)
                    assert frame[0] == 1
                    events.append(json.loads(frame[1:]))
                parent.sendall(b"Y")
                stdout, stderr = process.communicate(timeout=12)
                assert process.returncode == 0, stderr
                report = json.loads(stdout)
                assert events == report["captured_originals"]
            finally:
                if process.poll() is None:
                    process.kill()
                    process.communicate()
    else:
        result = subprocess.run([fixture], check=True, text=True, capture_output=True, timeout=20)
        report = json.loads(result.stdout)
    report["cross_process_events"] = len(events)
    if events:
        consumed = subprocess.run(["node", ROOT / "release-tools/mac-capture-inbox-check.cjs"],
                                  input=json.dumps(events), text=True, capture_output=True, check=True, timeout=30)
        report["weal_and_wendi"] = json.loads(consumed.stdout)
    report.update(architecture=architecture, production_image_rejected_in_owned_process=True,
                  component_sha256=hashlib.sha256(component.read_bytes()).hexdigest())
    (directory / "verification.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arch", choices=("arm64", "x86_64"), default="arm64")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--verify-app", type=Path, help="Read only the installed bundle's static program bytes")
    args = parser.parse_args()
    if args.out:
        report = compile_and_check(args.out.resolve(), args.arch)
    else:
        with tempfile.TemporaryDirectory(prefix="weal-capture-") as temporary:
            report = compile_and_check(Path(temporary), args.arch)
    if args.verify_app:
        report["static_profile"] = verify_installed_profile(args.verify_app)
        if args.out:
            (args.out / "verification.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(report, ensure_ascii=False))

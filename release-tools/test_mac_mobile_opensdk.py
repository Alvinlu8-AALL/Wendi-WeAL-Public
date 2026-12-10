"""Check the native platform and documented request types of Tencent iOS OpenSDK 2.1.0."""

import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import re
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

SOURCE = "https://dldir1.qq.com/WechatWebDev/opensdk/XCFramework/OpenSDK2.1.0.zip"
ZIP_SHA256 = "1f46ce001d14c9aaad598d6ebfd50ddb4113afa31e13a3fbf2366f0488ff1310"
FRAMEWORK = "WechatOpenSDK.xcframework"


def declarations(text, name):
    match = re.search(rf"@interface {name}\s*:\s*BaseReq\b(.*?)@end", text, re.S)
    if not match:
        raise ValueError(f"Missing request declaration: {name}")
    return re.findall(r"@property\s*\([^)]*\)[^;]*?\b(\w+)\s*;", match[1])


def check(archive):
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    if digest != ZIP_SHA256:
        raise ValueError("The supplied ZIP differs from the inspected 2.1.0 release")
    libraries = []
    controls = {}
    with TemporaryDirectory(prefix="weal-sdk-platform-") as temp, ZipFile(archive) as sdk:
        temp = Path(temp).resolve()
        main = temp / "caller.m"
        main.write_text("#import <Foundation/Foundation.h>\n@interface WXApi : NSObject\n@end\n"
                        "int main(void) { return [WXApi class] == Nil; }\n")
        native = temp / "native.m"
        native.write_text("#import <Foundation/Foundation.h>\n@interface WXApi : NSObject\n@end\n"
                          "@implementation WXApi\n@end\n")
        plist = plistlib.loads(sdk.read(f"{FRAMEWORK}/Info.plist"))
        for lib in plist["AvailableLibraries"]:
            name = lib["LibraryIdentifier"]
            prefix = f"{FRAMEWORK}/{name}/"
            binary = sdk.read(prefix + lib["BinaryPath"])
            library = temp / (name + ".a")
            library.write_bytes(binary)
            headers = prefix + lib["LibraryPath"] + "/Headers/"
            public = {n: sdk.read(headers + n) for n in ("WXApiObject.h", "WXApi.h")}
            objects, api = [public[n].decode() for n in ("WXApiObject.h", "WXApi.h")]
            requests = {n: declarations(objects, n) for n in
                        ("SendMessageToWXReq", "GetMessageFromWXReq", "ShowMessageFromWXReq")}
            if not (re.search(r"WXSceneSpecifiedSession\s*=\s*3\b", objects)
                    and {"text", "scene", "toUserOpenId"} <= set(requests["SendMessageToWXReq"])
                    and "sendReq:(BaseReq *)req" in api):
                raise ValueError("Expected public sharing declarations are missing")
            observations = []
            for arch in lib["SupportedArchitectures"]:
                target = arch + "-apple-macos13.0"
                flags = ["/usr/bin/xcrun", "--sdk", "macosx", "clang", "-target", target]
                link = [*flags, main, "-framework", "Foundation", "-o", temp / "test"]
                if arch not in controls:
                    native_obj = temp / (arch + ".o")
                    native_lib = temp / (arch + ".a")
                    subprocess.run([*flags, "-c", native, "-o", native_obj], check=True)
                    subprocess.run(["/usr/bin/ar", "rcs", native_lib, native_obj], check=True)
                    subprocess.run([*link, native_lib], check=True)
                    controls[arch] = target
                attempt = subprocess.run([*link, library], text=True, capture_output=True)
                expected = "iOS-simulator" if lib.get("SupportedPlatformVariant") == "simulator" else "iOS"
                if (attempt.returncode == 0 or "building for 'macOS'" not in attempt.stderr
                        or f"built for '{expected}'" not in attempt.stderr):
                    raise RuntimeError(f"{name} ({arch}) did not produce the expected platform diagnostic: {attempt.stderr}")
                observations.append({"arch": arch, "returncode": attempt.returncode, "object_platform": expected,
                                     "diagnostic": attempt.stderr.splitlines()[0].replace(str(temp) + "/", "")})
            libraries.append({"identifier": name, "platform": lib["SupportedPlatform"],
                              "variant": lib.get("SupportedPlatformVariant"), "requests": requests,
                              "header_sha256": {k: hashlib.sha256(v).hexdigest() for k, v in public.items()},
                              "binary_sha256": hashlib.sha256(binary).hexdigest(), "mac_link_attempts": observations})
    return {"source": SOURCE, "sdk_version": "2.1.0", "zip_sha256": digest, "libraries": libraries,
            "native_control_targets_linked": controls, "executed_sdk": False, "opened_wechat": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sdk-zip", required=True, type=Path)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    report = json.dumps(check(args.sdk_zip), ensure_ascii=False, indent=2) + "\n"
    if args.report:
        args.report.write_text(report)
    print(report, end="")

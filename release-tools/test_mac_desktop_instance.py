"""Check process-scoped routing against real, locally owned macOS processes."""
import argparse
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]


def build_fixture(path, arch):
    subprocess.run(["xcrun", "clang", "-arch", arch, "-mmacosx-version-min=13.0", "-fobjc-arc",
                    "-Wall", "-Wextra", "-Werror", ROOT / "release-tools/mac-desktop-instance-fixture.m",
                    "-framework", "Foundation", "-framework", "Security", "-o", path], check=True)
    subprocess.run(["/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none",
                    "--identifier", "org.weal.test.desktop-instance", path], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arch", choices=("arm64", "x86_64"), default=os.uname().machine)
    args = parser.parse_args()
    with TemporaryDirectory(prefix="weal-desktop-instance-") as directory:
        fixture = Path(directory) / "fixture"
        build_fixture(fixture, args.arch)
        subprocess.run(["node", "--test", "--test-reporter=tap",
                        "--test-name-pattern=macOS verifies a fixture desktop process|macOS login owner",
                        ROOT / "weal/tests/macos-onebot.test.cjs"],
                       env={**os.environ, "WEAL_TEST_DESKTOP_FIXTURE": str(fixture)}, check=True, timeout=90)

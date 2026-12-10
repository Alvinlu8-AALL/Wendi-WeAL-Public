#!/bin/sh
set -eu
cd "$(dirname "$0")"
arch=$(/usr/bin/uname -m)
printf 'Mac processor: %s\n' "$arch"
for name in "温迪 公开版" "WeAL 公开版"; do
  contents="$PWD/$name.app/Contents"
  runtime="$contents/Frameworks/Electron.app"
  test -x "$contents/MacOS/launch"
  test -f "$contents/Resources/app/index.html"
  /usr/bin/plutil -lint "$contents/Info.plist"
  if /usr/bin/codesign --verify --deep --strict "$runtime" 2>/dev/null; then
    printf '%s\n' 'Embedded runtime signature verified.'
  else
    printf '%s\n' 'Upstream runtime has no verifiable bundle signature; testing executable directly.'
  fi
  ELECTRON_RUN_AS_NODE=1 "$runtime/Contents/MacOS/Electron" -p 'process.platform+" "+process.arch+" / Node "+process.versions.node'
done
py="$PWD/温迪 公开版.app/Contents/Resources/python/bin/python3"
"$py" -I -B -c 'import sqlite3,ssl; from PIL import Image; db=sqlite3.connect(":memory:"); db.execute("CREATE VIRTUAL TABLE t USING fts5(body)"); print("Python, SQLite FTS5, SSL, Pillow OK")'
printf '%s\n' '环境检查完成。可打开两个应用继续验证微信收发。'

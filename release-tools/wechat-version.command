#!/bin/zsh -f
# Read only public application metadata. Do not launch WeChat or access its data.
set -eu
app=${1:-/Applications/WeChat.app}
plist="$app/Contents/Info.plist"
field() {
  /usr/bin/plutil -extract "$1" raw -o - "$plist" 2>/dev/null || true
}
if [[ ! -f "$plist" || "$(field CFBundleIdentifier)" != com.tencent.xinWeChat ]]; then
  print '未找到微信。请在终端中把 WeChat.app 路径作为第一个参数传入。'
  exit 2
fi
release=$(field WeChatBundleVersion)
short=$(field CFBundleShortVersionString)
build=$(field CFBundleVersion)
for value in "$release" "$short" "$build"; do
  if [[ "$value" == *[^0-9.]* ]]; then
    print '版本字段格式异常，已停止。'
    exit 3
  fi
done
channel='未检测到 App Store 收据'
if [[ -f "$app/Contents/_MASReceipt/receipt" ]]; then channel='有 App Store 收据'; fi
cpu=Intel
if [[ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null || true)" == 1 ]]; then cpu='Apple Silicon'; fi
print "macOS $(/usr/bin/sw_vers -productVersion) / $cpu"
print "微信 ${release:-未提供完整版本}（短版本 ${short:-未知}，构建 ${build:-未知}）"
print "$channel"
print '仅核对版本信息，未测试微信连接。'

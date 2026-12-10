# 温迪与 WeAL · macOS 公开预览

## 2026-12-10 · 已发布

[下载本次 Mac 公开预览](https://github.com/Alvinlu8-AALL/Wendi-WeAL-Public/releases/tag/v0.1.4-macos-preview.20261210)。发行标签为 `v0.1.4-macos-preview.20261210`，应用源码提交为 `06ac93827484cd72210dccc27be6dbcfd75e987c`。公开源码已同步到 main 与 codex/macos-public-release-20261210；现有 Windows Release 附件保持不变。

- 应用：温迪 0.1.4-preview、WeAL 0.4.7-public-preview，两款均为可运行的 arm64 .app。
- 微信：4.2.1.96（构建 270688），还需通过精确二进制指纹核验。
- macOS：已核对 27.2.1（26B131）；13.0 仅为编译最低目标，其他版本未逐版验收。Intel 个人微信原生接入不受支持。
- 签名：ad hoc，未使用 Developer ID、未公证。首次打开和微信共享数据访问按 macOS 提示由使用者确认。
- 分发：完整双应用 ZIP、源码 ZIP、安装与兼容说明、SHA256SUMS.txt。四个附件的服务器 SHA-256 均与本地一致。

应用从公开源码和固定哈希依赖构建，不复制运行资料。没有预置微信账号、Bot 授权、模型 Key、聊天、私人记忆、日志或接入副本。首次运行由使用者自行登录和配置。旧开发应用、两款应用的本机测试资料、专属测试加密凭据及旧权限记录已清理。

本机源码在本文件所在仓库；全新应用位于 `~/Applications/温迪 公开版.app` 和 `~/Applications/WeAL 公开版.app`，尚未用个人配置打开。分发文件位于仓库同级 `macOS-public-20261210/files/`，发行元数据位于其上层 release.json。

## 代码与打包检查

完整 Node 回归 571 项：552 通过、19 条件跳过、0 失败。发行应用的隔离配置检查通过温迪 16 页和 WeAL 10 页，包含管理表单刷新保留、API 端口并发/冲突与认证。两款包严格签名核验通过，ZIP CRC 及个人标识/运行资料边界扫描通过。检查产生的本机运行目录不进入发行包。

当前是公开预览，尚不等同 Windows 全功能版。原生媒体发送、真正成员提醒、部分目录/历史及更广版本仍有实现缺口；模型端到端、群聊、长时与睡眠恢复等还有实机验收边界。详见 README.md、docs/MACOS.md 和 docs/MACOS-WINDOWS-014-SYNC.md。

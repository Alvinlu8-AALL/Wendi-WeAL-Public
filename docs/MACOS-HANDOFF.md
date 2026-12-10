# macOS 公开版维护交接

## 当前发行

[Mac 公开预览 v0.1.4-macos-preview.20261210](https://github.com/Alvinlu8-AALL/Wendi-WeAL-Public/releases/tag/v0.1.4-macos-preview.20261210) 已发布，应用源码为 `06ac93827484cd72210dccc27be6dbcfd75e987c`。包含两款 arm64 应用、源码、安装说明和校验值；原 Windows 附件保持不变。兼容、签名及功能限制以 README.md 与 MACOS.md 为准。

本文件不记录维护者的微信标识、聊天、密钥或授权数据。公开包为首次配置状态，没有维护者的运行资料或腾讯客户端。旧本机测试资料和开发包已清理，后续不能使用过期的开发路径或先前会话继续发送。

## 位置与入口

源码为本文件上一级仓库，分支 codex/macos-public-release-20261210。dashboard/app 是温迪共享逻辑；weal/app 是 WeAL 自有界面和本机后端；weal/native/macos 是固定微信构建的原生适配。

本机全新应用位于 `~/Applications/温迪 公开版.app`、`~/Applications/WeAL 公开版.app`。发行文件在仓库同级 `macOS-public-20261210/files/`，release.json 记录 GitHub 链接、源码提交和公开附件摘要。两款应用没有沿用旧 profile；正常启动直接打开对应 .app，再由使用者自行登录、配置和授权。

## 构建与检查

```sh
python3 release-tools/build_native_macos.py CACHE OUTPUT --arch arm64
node --test --test-concurrency=2 dashboard/tests/*.test.cjs weal/tests/*.test.cjs
```

固定构建依赖和签名方法见 release-tools/mac-package/README.md。隔离应用检查使用 release-tools/macos-full-app-smoke.cjs；必须使用隔离资料目录，不连接维护者的账号。维护用自动化测试源码保留，私人验收数据和运行日志不分发。

本次修复包括本机 HTTP 端口持久化及串行启停、原生回执在同一超时预算内有限只读重查、管理页状态刷新保留 iframe/表单，以及打包签名验证。没有通过重新发送来掩盖未知发送结果。

## 后续边界

只声明已实现和有证据的能力；新增微信构建须独立核对指纹及调用约定。不能将管理入口、上传媒体或模拟样本当作原生收发完成。重点仍是媒体发送、成员提醒、群聊/真实 @、长时恢复和完整温迪端到端。生产签名、公证、Intel 与其他 macOS 版本仍需后续工作。

## 2026-12-10 · 本机后续清理

用户明确要求保全 Windows 版后继续清理冗余 Mac 版。Windows PE 程序和六个 DLL 与原 Windows 包匹配，54 个受保护 Windows 文件清理前后摘要一致，Windows 虚拟磁盘未操作。

6 份旧 Mac .app 已删除，8 个旧 Mac 应用安装 ZIP 已删除；后者先核对应用包标识、版本、启动器及原生 Mach-O，再删除。旧源码与源码包未删除。系统旧测试注册项已清理，不再沿用它们定位应用。

继续使用的应用位置仍为 ~/Applications 中的温迪公开版和 WeAL 公开版，以及 /Applications/WeChat.app 原安装。当前发行源码、分发文件位置及构建命令沿用上文。此次没有变更远端 Release。废纸篓未清空；本机应用清理不代表删除微信原始聊天。

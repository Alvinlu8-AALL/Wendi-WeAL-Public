# macOS 公开源码维护说明

本文件不包含维护者的本机路径、账号、聊天、凭据或操作记录。

代码入口：dashboard/app 为温迪共享逻辑，weal/app 为 WeAL 界面和本机后端，weal/native/macos 为固定微信构建的原生组件。Mac 构建命令为 `python3 release-tools/build_native_macos.py CACHE OUTPUT --arch arm64`，固定依赖见 release-tools/mac-package/README.md。

自动检查：`node --test --test-concurrency=2 dashboard/tests/*.test.cjs weal/tests/*.test.cjs`。隔离应用检查使用 release-tools/macos-full-app-smoke.cjs，不应连接维护者的运行资料。

本次发行平台和能力边界以 README.md 与 MACOS.md 为准；新微信构建须独立核对指纹、调用关系和运行条件，不能直接扩大版本声明。打包只使用已跟踪的公开源码与固定运行依赖，禁止纳入用户资料、接入副本、日志和密钥。

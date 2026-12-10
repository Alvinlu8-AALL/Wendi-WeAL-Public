# macOS 程序包说明

温迪提供模型、人设、权限、上下文及回复管理。Mac 版 WeAL 的本机服务、系统接口与消息连接层在本项目中维护。当前为公开预览，已有指定微信构建的单好友文字和原生引用能力；完整群聊、媒体和生命周期仍有实现及验收缺口，详见 MACOS.md。

本包不包含 Windows 原生微信收发核心，也不包含腾讯微信程序、修改后的微信或任何用户账号和聊天数据。

实际分发的第三方组件包括 Electron / Chromium、CPython、Pillow、whisper.cpp 及其语音模型、sax、ws、parse5，以及React/React DOM、scheduler、lucide与Saira字体。原版权、许可证和来源说明保留于各组件目录及应用的 Resources/licenses 中。Node-API 头文件用于编译 macOS 系统接口模块，相应许可同样保留。

OneBot 开发连接层依据公开协议文档独立编写，不附带文档提供方的微信修改工具或原生 Hook。协议参考与组件来源详见 weal/app/mac/vendor/NOTICE.md。

macOS 原生加载方案参考 Wemac-auto 的辅助程序库验证与连接寿命设计，固定参考提交及独立核对范围见 docs/MACOS-WEMAC-REFERENCE.md。MIT 归属和许可保存在 weal/native/macos/loader/NOTICE.md 与 LICENSE.wemac-reference；没有引入该项目的 Frida 运行库、微信副本或账号资料。

温迪基础人格与视觉素材中的《原神》角色内容属于相应权利人，相关事项见 RIGHTS-TODO.md。项目本身的许可不覆盖第三方作品。

管理界面的第三方许可在 app/management/THIRD-PARTY-LICENSES.txt；Saira OFL与LCCC来源说明随包保留。parse5来源、逐文件摘要和MIT许可保存在 app/mac/vendor/parse5-6.0.1。Mac管理功能由本项目Node后端实现；同步Windows1.2.16源码不表示已生成或运行同名Rust管理宿主。

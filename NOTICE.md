# 项目来源

WeAL不是WeRC的官方版本，也不代表其作者背书。

Windows 版 WeAL 的本机微信服务、HTTP API/MCP以及相关原生实现基于并修改了RulerCor的WeRC：
https://github.com/RulerCor/WeRC

基线：v1.2.16，commit 1987cf8060a902e2d3778f803ea3490e61ebd96f。
主要修改：独立Electron控制界面、隐藏的服务宿主、公开版身份与首次连接核验、账号提及来源、版本适配、引用/收图映射、后台连接恢复，以及与温迪权限和回复链路的整合。

原许可和版权声明保留于weal-core/LICENSE及各组件目录；helper派生代码保留其非商业许可。没有用本项目许可证覆盖第三方许可。

原神素材仍属于相应权利人，授权待办见docs/RIGHTS-TODO.md。

本版原生与服务 crates 采用未修改的上游1.2.16。自有 Electron 控制台、隐藏 IPC 宿主和管理桥为 WeAL 改动。内置 LCCC 真人对话条目的来源与 MIT 许可见 dashboard/app/ai/corpus/SOURCES.md 和 LICENSE-LCCC.txt。

macOS 本机连接层、系统界面检测与版本分析另行实现，不包含 Windows 原生收发核心。Mac 组件说明见 docs/MACOS-NOTICE.md。跨平台同步保留第三方许可与来源，具体功能以当前 Mac 适配和验收记录为准。

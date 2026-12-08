# 构建与验证

Node.js 24：`node --test --test-concurrency=2 dashboard/tests/*.test.cjs`，以及 `node --test weal/tests/*.test.cjs`。不需要真实模型凭据。

WeAL 独立服务对应 weal-core 源码（WeRC v1.2.16），桌面宿主入口 apps/desktop/src-tauri/src/weal_bridge.rs。原生与服务 crates 未改动。先安装锁定的 Rust 工具链、Visual Studio C++ Build Tools 与 Node.js 依赖，运行 `npm ci`，再构建 `apps/desktop` 的 Vite 前端。使用 tauri.weal.conf.json 作为 TAURI_CONFIG，在 Windows x64 release 模式编译 werc-desktop，产物重命名为 WeALService.exe。该产物只接受 WeAL 管道服务启动参数，不显示上游桌面。

编译时需要 WERC_WORKER_SHA256、WERC_SQLCIPHER_WORKER_SHA256、WERC_MESSAGE_HOST_SHA256、WERC_VOICE_CODEC_SHA256、WERC_EMOTICON_CODEC_SHA256，与随包 weal-build.json 中对应组件一致。辅助组件从经过整包和逐文件哈希校验的 WeRC v1.2.16 发布包选取，排除其桌面程序和 WebView 安装器；许可证和对应源码压缩包保留。构建本机路径应通过编译路径映射移除，发布前再次扫描。

管理前端位于 weal-core/apps/management，编译输出放到 weal/app/management；Electron 应用代码在 dashboard/app 和 weal/app。公开版使用 WendiPublic 与 WeALPublic 资料目录，WeAL 默认端口5043。服务内部产品标识是 WeAL，运行资料由宿主显式指定，与私人版隔离。

Electron基线45.0.0。配套旧运行依赖包仍可用于温迪 Python、图像等模块，但不要拿旧 WeAL 内核覆盖本版。视频 FFmpeg/PyAV 不随包，见 VIDEO-SETUP。保持全部第三方许可。

本版附完整便携包与SHA256，不需要从开发者电脑复制任何配置、缓存、聊天或日志。源码和发行包均须经隐私扫描。实际 Windows x64 全新机器和手机端验收仍需要用户自身环境验证。

可复用构建脚本：`weal-core/scripts/build-weal-public.ps1 -ToolRoot C:\Build\Tools -UpstreamDirectory C:\Build\Verified-WeRC-1.2.16`。ToolRoot 包含 cargo/rustup；先按上文构建 Vite 前端。输入必须是已核验的官方1.2.16组件清单，不是自己的运行资料目录。

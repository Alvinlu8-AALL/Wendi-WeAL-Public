# 2026-12-09 完整应用启动与连接故障阶段

在旧 Windows 基线补写后的双应用包（来源 `c6d2a93`）上，以固定 Electron 45 运行时加载包内真实 main、preload、renderer 和 WeAL 后端。使用独立临时 appData、sessionData 和空白设置。温迪 16 页、WeAL 9 页渲染及 IPC 通过，两款应用的外观设置保存/读取通过，WeAL 实际本机 API 启动、健康请求和停止通过，无 renderer 错误。测试入口 `release-tools/macos-full-app-smoke.cjs`。这是完整应用源码路径验证，不是 Finder 启动或真实微信验收。

使用系统 Samantha 合成自有固定英文音频，转换为 16 kHz PCM WAV，经包内实际 Whisper tiny 推理，输出全部预期单词，标点有差异。该次没有 stub，也没有外部服务；单一样本不能代表微信语音或通用识别准确率。记录在源码外 `macOS-validation/full-apps-20261209/result.json`，保留首次夹具断言失败与修正后的结果。

原生诊断补丁 `f640472` 将旧 socket 错误日志拆为 socket、close-on-exec、nonblocking、no-sigpipe、path-length、connect、poll、socket-error-query、socket-error、poll-events 和 timeout 等固定阶段，仅记录步骤和 errno，不记录私有邀请、账号或路径。五个 arm64 组件编译通过，未运行这些组件，也尚未装入上述旧双应用 ZIP。编译证据 `macOS-validation/connection-stage-20261209/arm64/build.json`。

重新核对已有 270645 r3 现场记录：已收到连接邀请，但旧日志各调用共用一条错误，不能确定 EPERM 来自 connect(2)。记录也没有同一 PID、时点、端点的 sandbox deny。旧270604的文件拒绝是另一次试验，不能作为根因。当前连接仍未修复，无 ready、账号或收发证据。没有重试此前被自动审查拒绝的替代 IPC。

用户随后更新任务顺序：先同步 GitHub 最新 Windows Release 的全部功能，再继续微信接入。已确认最新为 `v0.1.4-preview.20261208`（温迪0.1.4、WeAL0.4.7、独立服务1.2.16）。旧104项逻辑对照不覆盖最新版本。后续须以新标签源码和实际功能建立差异清单；保留当前 Mac 原生实现，不以远端覆盖本地，也不宣称已达95%。

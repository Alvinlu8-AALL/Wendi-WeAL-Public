# macOS 收到的语音转换

2026-12-08。从 `812d2d5` 后的工作区实现。此部分消费已取得且经过原消息授权的音频字节，**不提供微信语音来源、不读取微信缓存或账号**。

## 产品链路

`ReceivedVoice` 继续按账号、读取许可和精确收件位置取原件。媒体协议现在允许 `audio/wav`、`audio/silk`、`audio/amr`；历史未填写 MIME 的语音描述符仍按 WAV 处理。WAV 走原有规范化流程，SILK/AMR 先交给独立 `weal-voice-codec` 进程，再将实际 PCM 包装成 16 kHz 单声道 PCM16 WAV，交给既有 Whisper 转写入口。原消息音频不会放入命令行或临时文件。

转换器通过 stdin/stdout 接收一个有长度的请求并返回实际 PCM。SILK/AMR 输入最多 512 KiB，输出最多 60 秒；真实微信来源可采用更小的原件上限。取消或十秒期限结束会终止转换进程。产品只调用解码操作；辅助程序的编码操作用于自有音频验证，不代表微信语音发送能力。

SILK 支持 Tencent 前缀、标准 `#!SILK_V3` 头和标准终止包。实际 SDK 解码一个包内的 1–5 个 20 ms 帧，时长依据解码出的样本而非简单包数。AMR-NB 使用 macOS AudioToolbox 的内存文件解码，接受完整 speech/SID/no-data 帧，输出样本数须匹配完整 20 ms 帧数；不声明 AMR-WB 支持。

## 构建与许可

复用仓库已固定的 `weal-core/native/silk/` 110 个 C 源文件，来自 `silk-rs 0.2.0` 源发行物；逐文件 SHA-256 在编译前与既有 `SOURCE.json` 核对。使用通用 C 实现，`NO_ASM`，不依赖本机装好的 codec 或 ffmpeg。

C 核心适用 Skype BSD 式许可，原文明确不授予专利权；不能把 Rust 包装的 MIT 许可当作 C 核心许可。原许可、包装许可和来源清单已加入 Mac 应用打包清单。AMR 解码使用系统框架，不分发第三方 AMR 编码器。

`build_native_macos.py` 会构建并随 WeAL 打包转换器，`build_macos.py` 的应用源码白名单包含新的 `voice-codec.cjs`。新增文件须进入 Git 索引后再调用使用 `git ls-files` 的打包入口。此次尚未重建整个应用。

```sh
python3 release-tools/mac-package/build_voice_codec.py --arch arm64 --out <输出路径> --record <记录.json>
WEAL_VOICE_CODEC_TEST_BINARY=<转换器路径> node --test weal/tests/received-voice-codec.test.cjs weal/tests/received-voice-pcm.test.cjs
```

## 验证与范围

- arm64 helper 由固定的 110 个 SILK C 源文件和自有 C++ 适配器实际编译成功，只链接 AudioToolbox、libc++ 和 libSystem。
- 原生自测 15 项通过，包含实际 SILK 编码/解码、20/40/100 ms 包、非零音频输出、标准头与终止、截断拒绝和 AMR no-data 解码。
- Node 定向测试 10 项通过（7 项新测试与 3 项既有 WAV 测试）：实际解码 Tencent/标准 SILK、AMR 合成 speech-mode 参数包，完整 ReceivedVoice API 将真实 PCM 交给转写函数、WAV 原路径、取消、格式与旧描述符兼容。
- API 测试在转写函数边界核对实际 PCM，文字结果使用 stub；没有把这项测试说成 Whisper 识别准确率验证。
- 初次 AMR 测试尝试使用系统 `afconvert` 由合成正弦波编码 AMR，系统编码器拒绝格式。产品 AMR 解码器没有在该步骤失败。保留首次失败日志；之后改为自造完整的 AMR-NB speech-mode 参数帧，实际系统解码得到非零 PCM。没有下载或读取真实录音。

准确证据位于源码外 `macOS-validation/native-voice-codec-20261208/` 的 `build-arm64.json`、`node-tests.log`、`node-tests-initial.log` 和 `result.json`。实际验证环境为 macOS **27.2.1（26B131）Apple Silicon**；部署目标 macOS 13.0 只是编译设置，其他系统的 AMR 运行支持未验证。没有执行微信、修改微信签名/登录、发送消息或发布 GitHub。

## 暂停检查点的交付验证

随后补齐原生内联媒体交付验证：6 例自产音频覆盖私聊/群聊 × Tencent SILK、标准 SILK 和 AMR-NB。每例经过实际媒体 remember、begin、poll、两块 chunk 重组，再用真实转换器得到 16 kHz WAV；每例 18 项原生断言。没有调用微信下载或使用真实录音。记录为 `macOS-validation/native-voice-codec-20261208/media-delivery-r2/result.json`。

语音来源的独立实现及准确范围见 [暂停检查点](MACOS-PAUSE-20261208.md)。用户要求暂停后，完整应用未继续构建；不要把转换器分项通过当作真实微信接通。

## 2026-12-09：收到的完整语音持久缓存

补齐 Windows 公开版已有的收到语音保存链：`OneBotChannel` 在已授权语音通知写入收件箱前取得完整原音频，`ReceivedVoiceCache` 使用 Electron `safeStorage` 加密后保存到 WeAL 自己的 SQLite。键同时绑定账号、登录会话、聊天、发送路由和原消息 ID。WAV、SILK 和 AMR 使用同一缓存，转写时仍经过既有解码、WAV 规范化和 `ReceivedVoice` API。

后续读取先检查当前登录、语音权限和所选聊天，再从缓存取原件。缓存不受原生原件的 120 秒寿命限制；同一登录短暂断开后重绑、或者 WeAL 重启后重新连接，可以继续使用原件，不需要微信再次交付。缓存最多保留 256 项或 64 MiB 原音频，按最早保存顺序淘汰；不是无限存档。完全没有连接时，现有转写接口仍返回通道不可用。新登录不能读取旧登录的缓存，Bot 读取授权撤销后不能转写。

系统加密不可用时不写明文缓存，也不主动预取；仍保留原有在连接有效时即时读取的路径。该缓存仅保存用户已选择范围内、由现有收件订阅实际交付的完整音频，不扫描微信文件、不读取微信历史语音库、不重组未知网络片段。新增 `received-voice-cache.cjs` 已加入 Mac 打包白名单。

`received-voice-cache.test.cjs` 用自有 AES-GCM 存储替身、自造 WAV 和源码 codec 实际编码的 SILK，验证模拟经过 180001 ms、关闭再打开数据库、同登录重绑后，实际温迪 HTTP 客户端和 `VoiceRecognition` 仍取得转写结果。原生读取被设为过期/失败陷阱，重取次数保持为零。SILK 实际解码并进入 WAV 规范化；仅 Whisper 引擎文字回执为替身，不是识别准确率测试。去掉语音权限、移除聊天、撤销 Bot 读取权限、新登录四类情况均在转写前拒绝。

新增 3 项与实际 codec 7 项专项合计 10/10 通过、没有跳过；受影响 OneBot 回归 122 项中 120 通过，2 项原有独立 macOS 工具链用例未在该 Node 命令运行。命令与源码摘要保存在源码外 `macOS-validation/received-voice-cache-20261209/result.json`。未执行或读取真实微信、用户账号/音频，未改签、登录或发送。

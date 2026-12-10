# macOS 通用媒体资产

本轮补齐 WeAL 本地 API 的文件、视频、音频、图片和表情上传、保存、取回及删除。资产处理在 WeAL 内完成，已有授权在微信暂时断开或 WeAL 重启后仍可使用；这些操作不会产生微信发送任务。

## Windows 实际基线

依据公开版提交 `ef33c5c46649251f6213ddfeb759caccf4db8b75`：

- `weal-core/crates/http-api/src/files.rs`、`http-api/src/lib.rs`：仅一个名为 `file` 的 multipart 字段，账号及 `media:write` 权限，成功返回 HTTP 201 和 `{data, sent:false}`。
- `domain/src/file.rs`：文件非空、最多 8 MiB，普通文件名为 1–120 UTF-8 字节。
- `domain/src/video.rs::inspect_send_mp4`：上传视频使用文件资产池，为 `.mp4` H.264/AAC，1–60 秒、最多 8 MiB。收到视频的 16 MiB/10 分钟范围属于另一条接收路径。
- `domain/src/media.rs::inspect_wav`：上传音频为完整 PCM16 RIFF/WAVE，8–96 kHz、单/双声道、最多 8 MiB/10 分钟。返回实际样本数量、时长、峰值和 RMS。该接口不直接接受 SILK、AMR 或 MP3。
- `application/src/file_media.rs`、`application/src/media.rs`、`infrastructure/src/file_store.rs`、`infrastructure/src/media_store.rs`：24 小时有效期；文件与上传视频共享每账号 64 MiB/128 项，音频独立 64 MiB/128 项。
- `domain/src/image.rs`、`application/src/image_media.rs`、`http-api/src/images.rs`：图片上传接受完整静态 PNG/JPEG，8 MiB、4096 边长、4194304 像素；JPEG 方向需正确应用，保存无原元数据的 PNG，返回 `source_sha256`、转换后 `sha256` 和 `image` 尺寸。上传图片使用独立 64 MiB/128 项、24 小时资产池。
- `domain/src/emoticon.rs`、`application/src/emoticon_send.rs`：上传完整 `.gif`，1 MiB、1024 边长、120 帧、60 秒和累计 3200 万帧像素，完整解码后保留原 GIF，使用文件资产池。

## 已接入产品

| API | 行为 |
| --- | --- |
| `GET/POST /api/v1/media/files?account_id=…` | 列出文件资产或上传普通文件；上传视频也出现在文件列表 |
| `POST /api/v1/media/videos?account_id=…` | 解析 H.264/AAC MP4 和样本表，保存完整视频原字节 |
| `GET/POST /api/v1/media/audio?account_id=…` | 列出音频资产或解析/保存 PCM16 WAV |
| `GET/POST /api/v1/media/images?account_id=…` | 列出上传图片或解码 PNG/JPEG、处理方向、保存 PNG |
| `POST /api/v1/media/emoticons?account_id=…` | 验证 GIF 所有帧和 LZW 数据，保存原 GIF |
| `GET/DELETE /api/v1/media/{files,videos,audio,images,emoticons}/{asset_id}?account_id=…` | 取回资产字节或删除资产 |

`incoming-media.cjs` 使用既有 `ReceivedMediaAssets`，没有另建重复存储。数据以 AES-GCM 加密，独立数据密钥由 Electron `safeStorage` 保护；加密不可用时不落明文。音频格式和采样统计位于 `media-upload.cjs`；视频解析复用 `received-media-assets.cjs`，新上传还检查被样本表引用的实际 MP4 数据范围。已保存文件可以按视频接口验证和取回。

上传和删除检查已有账号的 `media:write` 授权，读取检查 `media:read`；上传结束前再次检查授权。资产操作不要求当前存在微信会话或发送器，原生发送能力也不会因上传成功而被开启。

图片与表情使用自有 `weal-image-codec` 工具（`release-tools/mac-package/image-codec.mm`），通过 stdin 接受上传字节；PNG/JPEG 由 macOS ImageIO 真正解码，应用方向并输出 RGBA，Node 生成无原元数据 PNG。GIF 先检查完整容器、每帧 LZW 和范围，再由 ImageIO 解码所有帧。它不读取文件路径、微信缓存或网络，不引入新的第三方 codec 依赖，已加入双架构打包。

原 `outbox` 的图片/表情发送从同一个加密资产池读取；仍须具备有效发送授权、当前会话与该类型的真实 sender 能力。旧开发资源的内存读取仅作为兼容回退，在其原有效期内保留；HTTP 上传已全部交由持久资产接口。

## 本轮验证

`weal/tests/media-upload.test.cjs` 和既有 `received-media-assets.test.cjs` 最终共 **9/9 通过、无跳过**，验证五类资产真实 HTTP 上传、断开微信后操作、数据库重开取回、原字节与摘要一致、授权撤回、删除、128 项独立音频配额、24 小时过期，以及视频样本范围和 96 kHz 双声道 PCM 解析。

其中一个用例先由自有源码编译的真实 SILK helper 编码合成 PCM，再通过实际接收 codec 解码为 WAV，上传并取回字节相同的 WAV。没有使用真人音频、微信缓存或微信进程。系统 `safeStorage` 在夹具中替换为自有 AES-GCM 密钥；产品仍使用 Electron 提供的保护。

前三类记录位于源码外 `macOS-validation/media-uploads-20261209/result.json` 与 `node-tests-r2.log`。首次运行的一个夹具误把自有视频 640×360 写成 32×32，已改正并保留 `node-tests-r1.log`；产品上传链当次已通过。

图片/表情加入后的最终记录在 `macOS-validation/image-uploads-20261209/result.json` 与 `node-tests-r2.log`，12 个被验证文件前后摘要一致。`weal-image-codec` 的 arm64 和 x86_64 均以 `-Wall -Wextra -Werror` 编译成功，仅执行 arm64 自有工具。实际验证 JPEG 方向 6 的四角像素映射、静态 PNG 重编码、GIF 两帧/1600 ms、损坏或追加容器拒绝；重开数据库后经过原 outbox 的 2 次明确开发 sender 调用按 PNG/GIF 读取资源。没有能力时不建立发送任务，删除资产后不再提交，旧内存资源读取兼容。初次 helper 编译仅遇一处缩进警告，已修正；后续两次双架构编译均成功。

本记录仅证明 WeAL 资产链条，不证明真实微信发送、组件加载或真实聊天已接通。

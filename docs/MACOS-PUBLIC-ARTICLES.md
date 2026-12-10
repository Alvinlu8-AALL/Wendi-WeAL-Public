# macOS 公开文章资料

实现位于 `weal/app/mac/management-articles.cjs`，对齐 Windows core 1.2.16 的 `domain/articles.rs`、`application/articles.rs`、`application/article_jobs.rs` 和桌面命令。

用户可以直接输入公开的 `https://mp.weixin.qq.com/s/...` 或带 `__biz/mid/idx/sn` 的文章地址。读取先形成加密预览，确认保存后成为已保存正文并写入本机资料库的 article 分类。刷新产生的新预览不会覆盖旧保存版，放弃预览会保留原保存版。标题、署名、可见发布时间和正文按 Windows 的 HTML token 投影规则提取；不会运行网页脚本、导入微信 Cookie、读取微信账户目录或绕过登录、验证码页面。

已保存副本可编辑、删除，支持 HTML、Markdown、JSON、XLSX 和 ZIP 导出。导出只取已保存版本，经过系统保存对话框的单次路径授权，已有文件不覆盖。资料库镜像若被用户单独编辑，之后刷新或删除文章不会覆盖这份独立编辑过的资料。超过单篇资料 2MiB 正文限制时，资料库镜像分为多段；公开文章本身读取上限仍为 4MiB。

公开图片只会在点击保存图片，或明确勾选采集计划的图片选项后下载。地址限定为正文已声明的 `mmbiz.qpic.cn` / `mmbiz.qlogo.cn` HTTPS 地址。PNG/JPEG 使用随包真实图片解码器并规范化为 PNG；当前 GIF 使用既有完整帧解码校验，限制 1MiB。WebP 暂无文章所需的完整帧校验入口，明确返回 `ARTICLE_IMAGE_CODEC_UNAVAILABLE`，不会把动画伪装成静态图。保存的图片加密持久化；ZIP 真实包含已缓存图片，`images.json` 对其余图片列出 missing 和原链接，不声称已保存。

采集计划只处理用户列出的最多 100 个公开文章 URL。手动开始、继续或明确开启定时计划授权该计划联网；仅打开管理页不会新建授权。已启用的计划在重开应用后继续同一批未完成读取；完成读取后等待用户逐批确认。手动任务在退出中止后需要点击继续。取消保留已完成的条目，失败项单独列出；保存后按选定格式逐项确认导出位置。当前 Mac 使用目录字段作为导出文件名前缀，不未经确认写入用户目录。公众号账号发现与自动公众号历史不在当前 Mac 接口内。

归档链接选择调用已有 `captures.call('capture_page', {accountId,id,index})`，只提取该页实际保存的可见公开 URL。不从标题猜地址；部分规范化消息没有保存原始 URL 时会报告没有可用链接。返回 `visible_text_only:true`、`rows_without_public_url`、`complete_remote_history:false`，不表示公众号完整历史。

## 集成接口

```js
new MacManagementArticles({
  backend, store,
  captures: () => captureInstance,
  consumeSaveTarget: async ({path,format}) => confirmedAbsolutePath,
  onChange
})
```

`call` / `supports` 支持 `article_action`、`article_export`、`article_job_action`。转发 `cancel_browse` 到 `cancel(requestId)`；关闭数据库前等待 `dispose()`。重启后的“定位文件”可调用异步 `hasArtifact(path)`，仅当加密任务记录内已发布的产物与实际文件大小及 SHA256 一致时返回 true；任意路径、修改后文件、符号链接或已移除账号的产物返回 false。`consumeSaveTarget` 必须消费本机保存选择授权；模块不把传入的 path 当作任意文件写入许可。生产默认使用系统 fetch；测试的 fetch 依赖注入仅把经过生产公开地址校验的请求转送到自有本机 HTTP 服务器。

HTML tokenizer 使用未修改的 parse5 6.0.1 子集及 MIT 许可，来源和逐文件 SHA256 保存在 `weal/app/mac/vendor/parse5-6.0.1/SOURCE.json`。需将该目录递归打包。上游为 <https://github.com/inikulin/parse5/tree/v6.0.1>。

## 验证记录

2026-12-09：`weal/tests/macOS-management-articles.test.cjs` 共 12 项通过、零失败、零跳过。覆盖固定 HTML 实体/脚本排除、公开地址与验证页处理、真实加密资料持久化及编辑、五种导出、真实图片 codec / ZIP 图片内容、批次部分成功、定时明确授权、取消/退出收尾、实际加密归档来源，已启用任务从未完成 URL 恢复，以及另一账户不能通过运行编号中止正在读取的任务。

记录位于源码目录之外的 `../macOS-validation/windows-014-management-articles-20261209/result-r6.json` 与 `node-tests-r6.log`。此轮网络为自有 HTTP 样本，图片为自产 PNG；没有读取真实聊天或访问真实公众号文章，因而不把这些测试表述为真实微信连接验收。

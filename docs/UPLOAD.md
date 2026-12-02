# 由你手动上传

本目录仅含公开版。不要上传桌面整个「温迪」文件夹，也不要上传私人版、备份、验证日志或自己运行后生成的用户数据。

## 先处理发布待办

阅读 RIGHTS-TODO.md：确认游戏素材再分发授权，确定自有代码的许可证，核对随包二进制对应的源码和第三方声明。当前目录是可审阅的发布候选，不代表这些权利问题已经解决。

## 源码仓库

1. 在 GitHub 新建空仓库。建议先设为 Private，核对内容后再公开。
2. 用 GitHub Desktop 添加解压后的「GitHub源码」文件夹为本地仓库。
3. 检查 Changes：应为 dashboard、weal、weal-core、release-tools、docs 及根目录说明。不能出现 Key、聊天数据库、连接配置、运行日志、node_modules 或 target。
4. Commit 后 Publish repository。要公开时检查仓库可见性；本助手没有代为上传。

也可以使用自己熟悉的 Git 命令。源码文件较多，不建议逐个拖进网页上传。

## 给普通使用者的下载

在仓库 Releases 新建预览发布，上传配套 Windows x64 便携 ZIP 和 SHA256SUMS.txt。运行依赖 ZIP 面向开发者，可作为另一项 Release 附件。不要把这些大 ZIP 提交到 Git 历史。

发布说明明确写：预览版、需要用户自己登录微信并配置模型/API Key、受支持微信版本见 STATUS.md、当前未完成的能力和素材授权事项。不要把“连接成功”当作全部功能已验收。

源码 ZIP 是额外快照；仓库根目录应直接看到 README.md 和代码目录，避免再套一层「GitHub源码」。

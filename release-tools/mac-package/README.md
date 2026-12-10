# macOS 本机构建

在 Mac 开发机上安装 Node 22.12 或更高版本、Python 3.11 或更高版本、Pillow、CMake 和 Apple Command Line Tools。在此目录运行 `npm ci --ignore-scripts` 安装锁定的打包工具。准备与 `release-tools/build_macos.py` 内 SHA-256 相符的 Electron、CPython 和 Pillow 构建输入。

将多语言 ggml-tiny.bin 放在同一个构建缓存目录。语音引擎从仓库随附的 whisper.cpp 源码编译。构建脚本依据 weal-core/native/asr/MODEL.json 校验权重的大小和 SHA-256。[模型权重](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin)

在仓库根目录执行 `python3 release-tools/build_native_macos.py /path/to/cache /path/to/output --arch arm64`。Intel 包将架构改为 `x64`。生成的每个开发预览 ZIP 包含温迪、WeAL 和使用说明。两款应用各有独立的 bundle ID 和可执行文件，随包携带各自的 Python。用户无需安装开发工具。

构建使用本地临时签名。GitHub Release 可托管未经 Developer ID 签名、公证的程序包，发布说明需明确签名状态、功能范围和已知限制。macOS 的默认安全策略仍会检查下载的应用，首次打开可能需要用户在系统设置中确认。Developer ID 签名与公证用于改善正常下载后的启动体验。下面的签名流程供持有发布凭据的维护者使用。[GitHub Release](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases) · [Apple 应用启动说明](https://support.apple.com/en-us/102445)

## 正式分发用的签名包

在公开源码提交上运行以下命令。发布者需要在钥匙串持有自己的 Developer ID Application 证书和对应私钥，并已配置 Apple notarytool 钥匙串凭据。命令中的指纹来自 `security find-identity -v -p codesigning`。配置名指向钥匙串中保存的凭据。普通安装用户只需下载应用。

```sh
python3 release-tools/sign_macos.py /path/to/cache /path/to/output \
  --arch arm64 --version v1.2.3-macos.1 \
  --identity CERTIFICATE_FINGERPRINT --keychain-profile PROFILE_NAME
```

把示例版本替换为本次发布的版本号。Intel 选择 `--arch x64`。命令重新构建并核查当前提交的两个应用，签署嵌套程序及其外层应用，可执行代码启用加固运行时。Apple 接受提交后，脚本将公证票据附加到两款应用，重新生成 ZIP，并解压验证票据、签名和 Gatekeeper 评估。最终输出目录包含下载包、SHA-256 和构建提交记录。公开 Git 标签应指向该记录中的提交。微信功能验收和 GitHub Release 发布各自记录。[Apple 公证工作流程](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow)

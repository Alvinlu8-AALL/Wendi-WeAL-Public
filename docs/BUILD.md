# 构建与检查

## 源码回归

安装Node.js 24后，在仓库根目录运行：

```powershell
node --test --test-concurrency=2 dashboard/tests/*.test.cjs
node --test weal/tests/*.test.cjs
```

这些测试不需要自己的真实Key。不要在CI中注入私人聊天和生产凭据。部分本机能力测试需要Windows及对应运行依赖。

## WeAL核心

需要Windows、Visual Studio C++ Build Tools和Windows SDK、Node.js、锁定的Rust工具链。保留 `weal-core/Cargo.lock`、`package-lock.json` 和 `rust-toolchain.toml`。

核心入口为 `weal-core/scripts/build-weal-components.ps1`，可显式指定 `-ToolRoot`、`-UpstreamDirectory`、`-NativeBuildDirectory`、`-CargoTargetDirectory`。ToolRoot下为cargo/rustup及脚本注明的Node工具目录。UpstreamDirectory可指向已核对整包SHA256的本发行便携包中 `WeAL公开版/native-core`：随包的manifest.json提供构建输入及逐文件哈希，不含旧主程序。这是保留上游辅助组件的WeAL派生组件集合，不声称修改过的桥接DLL仍是上游原件。不要使用陌生第三方下载或已被修改的目录。脚本从当前源码编译message bridge，运行离线fixture，绑定主程序所需组件哈希，再输出 `target/weal-service`。公开核心使用 `local.weal.public.core`，不要改成私人应用标识。

原始参考：[WeRC发布页](https://github.com/RulerCor/WeRC/releases/tag/v1.2.6)。原生桥接、独立编解码、ASR与依赖重建说明保留在weal-core的scripts、native和licenses目录。

## Electron便携包

本次基线Electron 45.0.0，官方来源：<https://github.com/electron/electron/releases/tag/v45.0.0>。下载后按官方SHASUMS256核对。不得把开发机安装目录、用户数据或旧日志作为发行输入。

源码包排除了Python解释器、原生DLL/EXE、OCR WASM与压缩语言数据等大型运行依赖。配套 Wendi-WeAL-runtime-dependencies-20261202.zip 包含这些应用依赖及逐文件SHA256，不包含微信客户端或任何用户数据。先校验发行SHA256，再解压到仓库根目录，按同名相对目录还原。WeAL核心需另行构建；不要把别人已使用的应用数据目录作为依赖复制。

准备好完整公开应用树、解压的Electron运行时和公开核心 `weal-service` 后：

```powershell
python release-tools/build_portable.py . C:\Build\electron C:\Build\weal-service .\dist-candidate
```

目标目录必须不存在。脚本检查核心manifest，保留已有ICO、公开应用标识和数据目录，生成逐文件SHA256；不会启动微信或发消息。它不会把程序变成已签名安装器。

编译器可能把构建机路径写入二进制的诊断字符串。优先在编译时使用路径重映射；本候选的打包脚本也支持重复传入 `--build-prefix` 清理自己的构建目录前缀。该处理只允许PE非代码区的已识别源码/调试路径，保持字节数和偏移不变，并重算组件哈希；拒绝修改代码区或无法识别的字符串。不要把自己的真实目录写进公开构建命令示例。旧的定人前台测试工具已从公开应用移除，当前后台链路不使用它。

架构以文件名和发行说明为准：ARM64程序不能在普通x64 Windows运行；x64程序在ARM64上需要系统仿真。现有本机验证环境为Windows ARM64虚拟机、x64微信；必须补做原生x64全新电脑验收。

## 发布检查

检查来源及素材授权、运行依赖许可、源码与二进制对应关系、空用户数据首次启动，以及用户自己连接/授权后文字收发。运行 `release-tools/scan_release.py` 扫描候选目录，再计算最终ZIP哈希。检查结果不代替全部隐私或法律审查。

公开构建输入不应预装 av/av.libs；video 模块为用户可选依赖。配套依赖包必须含 wechat-native/runtime/python313.zip。打包前执行 release-tools/test_release_boundaries.py，并以无用户数据的打包解释器实测启动。

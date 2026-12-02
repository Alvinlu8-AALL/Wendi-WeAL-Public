# 可选视频识别运行库

2026-12-02 起，公开下载包不附 PyAV、av.libs 及其 FFmpeg/x264/x265 运行库，配套运行依赖 ZIP 同样不包含它们。视频收取和处理入口保留，但首次安装不能直接分析视频画面；此时返回 video_runtime_missing，不伪装已经看过视频。普通图片与 GIF 使用的 Pillow 保留。

这项调整不影响项目所有者已安装的私人版。它也不表示第三方视频库没有许可，或用户安装后就不再需要遵守相应条款；只是本项目当前不再分发这一套二进制。

## 使用者自行安装

需要自行安装官方 Windows x64 Python 3.13（https://www.python.org/downloads/windows/），并确认第三方包和模型的使用条件。关闭温迪后，在 PowerShell 切换到便携包解压根目录（其中包含“温迪公开版”和“WeAL公开版”），运行：

```powershell
py -3.13 -m pip install --index-url https://pypi.org/simple --only-binary=:all: --no-deps --target '.\温迪公开版\resources\app\video\runtime-libs' 'av==19.0.2'
```

该命令直接从 PyPI 下载视频库到自己的应用目录，不需要模型 Key。请不要在来路不明的终端命令中输入密钥。重复安装前自行处理已有目录；不要加参数覆盖整个应用。安装完成后重新打开温迪。

源码使用者把 target 改成 `dashboard/app/video/runtime-libs`。本项目使用自带 Python 启动隔离进程，不会直接使用系统 Python 的 site-packages，所以仅在系统里运行 pip install av 并不足够。

上游：https://pypi.org/project/av/19.0.2/ 。现有基线依赖 PyAV 19.0.2；如果使用其他版本，应重新验证抽帧和线程/解码限制。不要把安装好私人依赖的文件夹重新打包当成本项目已审查的发行包。

## 能力边界

安装运行库不等于所有视频都支持：当前本地采样只处理受限 MP4，最长约60秒、最高4K、最多6帧，不识别声音。还需要微信后端能下载该文件，以及用户选择的模型支持图片。完整路径、依赖和访问错误在本机日志排查，不把视频文件名当成画面内容。

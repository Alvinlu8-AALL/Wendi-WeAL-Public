# 分发检查记录（2026-12-02）

本记录区分文件检查与未解决的授权问题，不是法律意见或完整合规认证。当前仍为私有发布候选。用户已选择公开包不附视频运行库，见 VIDEO-SETUP.md。

| 范围 | 已核对 | 状态及限制 |
| --- | --- | --- |
| 本项目新增原创部分 | 所有者选择非商业免费使用、修改、分发，根目录 LICENSE 已补齐 | 不覆盖第三方原有许可 |
| WeRC、helper | 原文、来源和修改说明保留，WeAL 非完全原创声明已写明 | 非商业条件保留 |
| 核心依赖清单 | 351 条依赖都有通知路径，逐项检查路径存在 | 不代表仅有文本就完成全部义务 |
| 独立动图解码器 | 对应源码 ZIP 含包装器、CMake、libde265、JBIG-KIT、协议及许可证，CRC 校验通过 | 独立程序；没有重新编译证明与现有二进制逐字节一致 |
| 修改的 mp4parse | 源码 ZIP、MPL 文本与说明随包，CRC 校验通过 | 修改范围及源码路径保留 |
| 其余 MPL 组件 | 清单列有精确版本源码地址，许可文本存在 | 不能把地址存在误写成已在本机重建 |
| Electron、Python、Pillow、pypdf、pefile | 原许可文本随对应运行时或 dist-info 保留 | 系统及运行时依赖仍各自适用原条款 |
| 视频 PyAV/FFmpeg | PyAV 19.0.2 源码归档按 PyPI SHA256 核对；定位到 pyav-ffmpeg 9.0.2-1 构建配方 | 相关运行库已从新版公开包排除，未解决项仅影响未来再次捆绑 |
| 游戏头像、截图和风元素标志 | 用户决定保留；出处说明保留 | 没有取得新的权利人授权证明 |
| 代码签名 | 当前发行物未签名 | 这是明确披露的发行状态，不是假装已签名 |

## 视频组件需要处理的事项

PyAV v19.0.2 的 scripts/ffmpeg-latest.json 指向 pyav-ffmpeg 9.0.2-1；该标签提交为 `bac889417e26be29615cb6a3f38318151fed55cd`。
该构建的 patches/ffmpeg.patch 将 libx264、libx265 从 FFmpeg 的 GPL 库检测列表移到 version3 列表。
因此，随包 avcodec 自报 LGPL、配置不含 enable-gpl，并不足以单独证明所有编码器及组合产物的许可结论；也不能仅根据这一补丁断言作者侵权。
应核实精确组件版本、上游授权、补丁及对应构建源码，或用明确许可的解码依赖替换后重新验收。当前尚未提供完整的 FFmpeg 及其随包库对应源码集合，不能把 PyAV 自身的源码归档当成整个依赖链的源码。

## 打包边界修复

源码目录建立 Git 仓库后，旧归档代码会把 .git 元数据一起遍历。更新后的源码清单、ZIP 和审查遍历排除 .git/.hg/.svn（包括子模块指针文件），并有回归测试。旧上传源码 ZIP 生成于 git init 之前，不因这次发现就断言旧包曾含 .git。

## 官方及上游依据

- WeRC 条款：https://github.com/RulerCor/WeRC/blob/v1.2.6/LICENSE
- PyAV 19.0.2：https://pypi.org/project/av/19.0.2/
- 构建配方：https://github.com/PyAV-Org/pyav-ffmpeg/tree/9.0.2-1
- 许可检测补丁：https://github.com/PyAV-Org/pyav-ffmpeg/blob/9.0.2-1/patches/ffmpeg.patch
- FFmpeg 分发说明：https://ffmpeg.org/legal.html
- 原神实体周边说明：https://www.hoyolab.com/article/1372702 （不能据此推定软件中原图分发的授权）

## 本轮处置

公开源码当前树、便携包及配套运行依赖 ZIP 均排除 av、av.libs 和 av 的 dist-info。保留抽帧代码、Pillow、来源记录和自行安装说明。旧版本附件需要由新版替换，Git历史不因一次删除提交自动消失。

实际启动还发现公开 Python 解释器缺少 python313.zip。已从 Python 3.13.17 官方嵌入式发行包恢复，核对官方包的 python.exe、python313.dll、python3.dll 与现有文件一致；不会从私人聊天数据或已使用的配置复制运行依赖。

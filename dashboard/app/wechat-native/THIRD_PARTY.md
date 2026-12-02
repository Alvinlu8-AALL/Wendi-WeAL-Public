# 原生微信通道来源

原生 SDK 来自 https://github.com/Prometheus-first/helper ，固定提交
9ea83a4411ea4fe7fa4b524b6d40fb100826a297。其 LICENSE、THIRD_PARTY_NOTICES
及相关源文件保留在 vendor/helper。仅允许个人非商业使用；其他使用遵循上游许可。
温迪只启用已绑定小号与唯一测试员之间的文本通道，不启动上游完整机器人、插件或 Web 服务。
温迪对 SDK 的唯一导入路径调整见 vendor/helper/WENDI_MODIFICATIONS.md。

Python 3.13.17 Windows embeddable x64 来自 python.org，许可在 runtime/LICENSE.txt。
pefile 2023.2.7 为 MIT 许可，相关元数据在 vendor/python。
依赖固定版本及哈希见 sdk-manifest.json。

参考设计：https://github.com/RulerCor/Mon3trBot_Remake/releases/tag/v1.9.4
固定提交 83ed9e7af8bc5912ed252177ce8108b22cde575c；未复制或执行其代码。
借鉴发送器分层、可停止的生命周期，以及真正发送完成后才记录成功的设计。
温迪不使用该项目的 UIA 发送器或其模型通道配置。

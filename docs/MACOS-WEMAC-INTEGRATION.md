# Wemac-auto 源码导入与接入草稿

2026-12-08，从本地产品提交 `197a35c` 继续。用户明确要求直接复用 Wemac-auto 的微信连接代码。

## 本次保存

上游固定提交为 `2154537556ba1f5fb85bbe3d8c77a18217eec4e8`，版本 0.4.0。
已将 `src/wechat_aumac` 的 39 个运行源码文件按原字节导入
[`weal/app/mac/vendor/wemac-auto-0.4.0`](../weal/app/mac/vendor/wemac-auto-0.4.0/NOTICE.md)。
这次实际包含 `NativeSession`、原生收件脚本、文字/引用提交、完成回调以及媒体等上游代码，
不再只是借鉴其外围设计。MIT 原许可、版权、依赖声明和逐文件 SHA-256 来源清单一并保存。
没有复制微信二进制、账号数据、作者的本机 profile 或编译后的辅助库。

另保存 [`LocalNativeProvider`](../weal/app/mac/local-native-provider.cjs) 通用协议草稿。
它将显式传入的 Driver 转为 WeAL 已支持的本机 WebSocket/HTTP 接口，保留所选聊天、
文字/引用许可和回执响应。它没有默认 Driver，没有启动程序、载入组件或连接微信的代码。
账号确认后的订阅才转发消息。该模块未接入应用服务或界面，不能独立提供微信消息。

## 未完成的接入

计划中的 Python 宿主负责调用上游 `NativeSession` 并将其结果交付给协议层。
生成此宿主的子任务被平台自动安全检查拦截，原始提示为
“This content was flagged for possible cybersecurity risk.”
没有取得宿主实现，也没有通过换代理或改写请求重试。
本轮已撤回依赖它的临时界面、服务接线和启动器改动，产品应用逻辑仍为 `197a35c`。
这不是 MIT 许可缺失，也不是实机测试失败，不能表述为技术上证明无法连接。

即使完成宿主，上游的公开后端仍固定在 arm64 微信 `270601` 的独立客户端及匹配辅助库，
当前开发机记录的官方微信为 `270604`。上游源码不含已验证的 `270604` profile，
也没有证明能直接复用官方当前登录。不能通过只修改版本字段套用原生函数地址。
上游 `identity()` 返回当前账号，不提供独立的同号重新登录生命周期，
因此通用协议草稿不生成或冒充 `login_session_id`。

## 验证范围

- 固定 Git 对象导入后，39 个源码文件逐字节 SHA-256 与来源清单一致。
- `node --test weal/tests/macos-local-native-provider.test.cjs` 两项通过，全部使用进程内合成 Driver。
  检查订阅后的聊天范围、文字/引用和未知结果转发；不证明上游 SDK、微信或原生回执可用。
- 没有安装或执行上游、附加微信、修改签名、读取真实账号/聊天、发送消息或改变登录。
- 未重建 `.app`、双应用 ZIP，未推送 GitHub 或发布 Release。现有 Windows 下载不变。

原目标仍未达到。后续应先解决实际宿主、具体版本和原登录复用条件，再决定是否启用应用入口。
源码已导入和本机模拟接口通过，均不能称为官方微信后台收发已接通或 Windows 功能完全对等。

参考：[固定版本 README](https://github.com/HaoyeShen/Wemac-auto/blob/2154537556ba1f5fb85bbe3d8c77a18217eec4e8/README.md)、
[MIT 许可](https://github.com/HaoyeShen/Wemac-auto/blob/2154537556ba1f5fb85bbe3d8c77a18217eec4e8/LICENSE)、
[账号隔离](https://github.com/HaoyeShen/Wemac-auto/blob/2154537556ba1f5fb85bbe3d8c77a18217eec4e8/docs/account-isolation.md)。

# macOS 发送失败回执验证

2026 年 12 月 8 日。验证基于 `codex/macos-personal-wechat` 的 `8d86050e55ae0405ae1596e0150e305725727e9e`，以及下列 13 个文件的工作区修改。

## 回执语义

已有回调报告终态失败、且能与原任务匹配时，原生账本保存 `native_failed` 和精确的客户端消息编号。发送门保留原任务、会话和引用来源的绑定。陈旧的排队证据无法覆盖终态，矛盾的终态证据走结果未知路径。

WeAL 的鉴权发件 API 返回 `state: "unknown"`、`evidence: "native_failed"` 和 `evidence_source: "mac-personal-wechat"`。客户端发送任务已经失败，消息是否曾到达服务器或收件人仍未确认。Windows 公开接口也将客户端排队置于 `unknown`，其 `rejected` 对应提交前拒绝。macOS 用证据字段区分已知的客户端终态失败。

WeAL 和温迪均显示「客户端发送任务失败，送达未确认」。温迪通过已授权连接核对账号、同一发件任务编号和证据来源。记录终态后，温迪清除旧的排队标记，保留原任务编号用于去重。两个应用都只回查原任务。重复的幂等请求返回原发件记录。

## 定向验证

在仓库根目录执行，工作区含本次改动。环境为 macOS 27.2.1（26B131）、arm64、Node.js v24.22.3、Python 3.14.7、Apple clang 21.0.0。

```sh
test_dir=$(mktemp -d /tmp/weal-synthetic-receipt.XXXXXX)
python3 release-tools/test_mac_native_send.py --out "$test_dir/result"

node --test --test-name-pattern='terminal failure evidence|scoped receipts bind|desktop delivery history|older send tasks' weal/tests/macos-onebot.test.cjs

node --test --test-name-pattern='scoped Mac terminal receipt|Mac failure in the original quote|exact native-queued multipart|queue evidence survives restart' dashboard/tests/werc-transport.test.cjs dashboard/tests/werc-group-discovery.test.cjs

node --check dashboard/app/dashboard.js
node --check dashboard/app/wechat-native/ui.js
git -c core.whitespace=blank-at-eol,blank-at-eof,space-before-tab,cr-at-eol diff --check
```

| 范围 | 结果 |
| --- | --- |
| 原生合成回调和发送门 | 38 项通过。验证失败回执与原任务绑定、精确编号和账本写入，旧排队回执无法覆盖失败，失败与成功相互冲突时返回未知。 |
| WeAL 定向 Node 测试 | 4 项通过。验证同一账号、会话和任务的失败回执回查、客户端发送失败显示、兼容提供方报告的同名状态不被采纳，以及同幂等键只提交一次。 |
| 温迪定向 Node 测试 | 4 项通过。验证失败回执同账号、同任务绑定，引用的初始失败响应，排队状态清除、重开记录后仍禁止重发，以及原排队和多段回复行为。 |
| 语法和差异检查 | 两个温迪界面语法检查通过。差异检查通过，保留源码原有 CRLF。 |

原生检查只使用自有合成对象和回调。Node 检查使用临时记录、模拟提供方和本机测试 HTTP 服务。此次没有启动或加载真实微信，没有读取真实账号或聊天，也没有发送真实消息。验证时微信构建 270645 的发送 profile 仍待适配，本记录只验证回执处理链。

## 修改清单

- `weal/native/macos/capture/native_sender.mm`
- `weal/native/macos/capture/send_gate.mm`
- `weal/app/mac/onebot-channel.cjs`
- `weal/app/mac/onebot-receipts.cjs`
- `weal/app/outbox.cjs`
- `weal/app/locales.js`
- `dashboard/app/wechat-native/werc-transport.cjs`
- `dashboard/app/wechat-native/send-journal.cjs`
- `dashboard/app/wechat-native/ui.js`
- `dashboard/app/dashboard.js`
- `release-tools/mac-native-send-fixture.mm`
- `weal/tests/macos-onebot.test.cjs`
- `dashboard/tests/werc-transport.test.cjs`

独立验证记录保存在仓库外的 `macOS-validation/native-send-270645-20261208/failure-receipts/`，包括原生夹具原始结果和 Node 定向运行输出。

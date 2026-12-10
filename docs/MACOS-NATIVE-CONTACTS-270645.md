# 微信 270645 的已加载联系人目录适配

2026-12-08，从 `8916c16` 继续。为微信 **4.2.1.53 / 270645，arm64** 添加独立联系人 Profile，保留 270390/270604。接口仍只枚举已经加载的主缓存和 LRU，返回 `source: loaded_cache`、`complete: false`。这不是完整通讯录查询，也没有证明真实账号连接或 Windows 功能对等。

## 2026-12-09 全量目录来源复核

复核基线为 `938bdf7deb4d75403065a69453cb09eb8000504f`。对上述确切 arm64 切片做只读盘点，核对了 `contact`、联系人名称及关系字段的字符串，整个切片中有一处 UTF-8 `contact.db` 字节序列。主包检查到共享与文件提供扩展，所查清单和资源没有声明可查询通讯录的 AppleScript 或 Services 入口。字符串只支持数据库线索，尚未建立同一登录的完整读取句柄、稳定分页或已读完全部行的凭据。

Windows 公开标签 `v0.1.1-preview.20261203` 指向 `ef33c5c46649251f6213ddfeb759caccf4db8b75`。该版本对已授权本地 `contact` 关系表按行锚点分页，核对来源指纹、分页边界和连接绑定，超过 50,000 条时明确报错。关系分类还消费删除、验证与业务分类等字段。当前 270645 缓存只复制已加载 ID、昵称、备注和 alias，这些字段不能证明全量覆盖或 Windows 分类语义。 [Windows 目录调用](../weal-core/crates/application/src/live_contacts.rs#L118) · [Windows 只读查询](../weal-core/workers/sqlcipher/src/contacts.rs#L129)

固定的 Wemac-auto `2154537556ba1f5fb85bbe3d8c77a18217eec4e8` 通过客户端已打开的 `contact.db` 执行带条件的单条查询。上游报告只核对三个指定目标，通用分批读取函数没有用于联系人全量验证。当前 Mac 自带接口在采集端和 Node 端都核对 `loaded_cache` 与 `complete: false`，本轮保留该契约。 [Wemac-auto 联系人查询](https://github.com/HaoyeShen/Wemac-auto/blob/2154537556ba1f5fb85bbe3d8c77a18217eec4e8/src/wechat_aumac/native/database.py#L70) · [上游实测范围](https://github.com/HaoyeShen/Wemac-auto/blob/2154537556ba1f5fb85bbe3d8c77a18217eec4e8/docs/backend-completion-4.2.1.md#L25)

可复核的脚本 `static_directory_audit.py` 和输出 `static-directory-audit.json` 在源码外 `macOS-validation/native-contact-directory-270645-20261209/`。脚本锁定安装包构建和切片摘要，只统计预先列出的标识及安装包声明。未运行微信、读取用户数据库或联系人。生产目录仍需要能证明绑定同一次登录的完整只读来源。

在同一镜像上重新核对了联系人 Profile 的 15 段指纹及 8 个已有角色的直接分支。其中缓存查找有 73 处直接分支，来自 61 个函数。批量更新有一个直接调用函数，单条更新仍直接调用 Contact 深复制。已知联系人角色的直接调用函数与另行保存的 41 个 SQLite 调用点的所属函数均无交集。`contact.db` 标识位于 `__TEXT,__const`。这些结果只约束已核对的直接分支，尚未证实数据库打开、稳定快照和同一登录之间的关系。 [现有缓存实现](../weal/native/macos/capture/native_contacts.mm#L184)

新增独立联系人查询组件。从同一已授权的只读 SQLite 快照，以有符号 `rowid` 分页读取 `main.contact`，在每页前后核对授权，超过限额、标识冲突或快照失效时拒绝返回部分结果。内存 SQLite 验证通过 16 项，覆盖两页、SQLite 整数边界、Unicode、空值、重复标识和撤权。组件未接入生产联系人入口。实际用户目录仍为 `loaded_cache`，Windows 联系人关系分类仍需对照 Mac 数据源独立确认。 [分页组件](../weal/native/macos/capture/native_contacts_directory.mm) · [自有数据验证](../release-tools/mac-contact-directory-snapshot-fixture.mm)

新增证据存放在同一外部目录，含 `cache_callers_audit.py`、`cache-callers-audit.json`、`build_owned_directory.py` 和 `owned-snapshot/result.json`。编译及运行只涉及自有组件和内存 SQLite，未加载微信。

## 实现依据

精确核心镜像 UUID `4C4C4463-5555-3144-A1F1-1D597DB7759C`、SHA-256 `cbec1b3945083f8676dd0bbb8b7da6276c56d916714bba85db62fa96dd7618f4`。从本机磁盘静态核对了原生 registry、缓存构造、查找/插入、Contact 深复制、字段注册和 LRU 链；没有调用微信函数或打开用户数据库。

| 绑定 | 270645 |
| --- | --- |
| 登录对象虚表 | `0x8942e88`；既有 core Profile 与本轮构造函数指纹分别核对 |
| 联系人缓存虚表 | `0x8940ae0`，构造 `0x3be5c00` |
| 已加载 Contact 的 shared owner | `0x887e0f0`，对象仍在 owner `+0x18`；复制调用 `0x3be65b0 → 0x2110a54` |
| registry / cache 锁 | registry `+0x30`、cache `+0x130`；沿用当前锁内复制行为 |
| 缓存结构 | 主目录 `+0xa8/+0xb0`；LRU sentinel `+0xc0`，节点键 `+0x10`，shared pair `+0x28/+0x30` |
| 标识与显示字段 | username `+8`、alias `+0x20`、remark `+0x60`、nick_name `+0xa8`；字段名字符串与注册偏移分别核对 |
| 服务引用释放 | `0x1fb2b14` 是已核对的通用 shared-pointer 释放实例，原子引用计数、虚调用槽及 weak-release helper 与缓存路径一致；不声称是唯一旧符号重定位 |

15 段函数摘要随源码保存。字段注册函数的全局表地址改变，目标对象字段偏移保持不变；其余相关结构、锁与控制流经独立比较一致。普通选择流程继续以精确标识路由，昵称和备注只用于显示。旧 270390 仍保持仅主目录标识，不新增未核实的标签和 LRU 能力。

## 完成后验证

- 28 项静态断言通过；仅磁盘镜像分析。
- 新增 `release-tools/mac-native-contacts-fixture.mm` 与 `test_mac_native_contacts.py`：38 项自有对象检查、3 个版本通过。运行真正的产品目录函数，但 registry、缓存、账号、标签和引用释放函数均为合成数据/自有实现，没有加载或执行微信。
- 检查覆盖准确私聊/群聊标识、UTF-8 长字符串和 emoji、已知空备注、主目录优先去重、旧版能力边界、缓存忙时立即返回及引用释放、登录结束不枚举、`complete: false`。
- 捕获库 `libWeALCapture.dylib` 重新编译链接通过，`-Wall -Wextra -Werror`；复用上一节未改变的接收库，没有重复构建不受影响组件。

运行命令：

```sh
python3 release-tools/test_mac_native_contacts.py --out <新的独立目录>
```

实际构建/合成运行环境为 **macOS 27.2.1（26B131）Apple Silicon**，最低部署 macOS 13.0 仅是编译设置。没有真实联系人读取、聊天订阅、发送、微信签名/登录变更或应用启动。本轮未更新应用包、双应用 ZIP 或 GitHub。

准确外部记录：`macOS-validation/native-contacts-270645-20261208/` 的 `record_contact_profile.py`、`contact-profile-270645.json`、`owned-cache-fixture/result.json` 和 `capture-arm64/build.json`。构建与测试记录含实际源码摘要；真实数据通道仍是前一节记录的 EPERM，账号、完整目录与实际消息链尚未打通。

## 2026-12-09 原生两表目录与实际关系字段

当前生产目录已使用同账号原生调度器和客户端 WCDB 句柄，依次读取现有两张本机联系人表。只有两次查询均到达 EOF，才返回 `source:native_local_database, complete:true`；这是本机表完整，不是服务器通讯录完整。前面的 `native_contacts_directory.mm` 通用 SQLite 试验仍未接入生产；实际入口为 `native_contacts_query.mm`。

同一镜像的字段注册 `0x4174a30` 明确将 `local_type` 映射至 +4、`delete_flag` 至 +0x50、`flag` 至 +0x54；字段 setter 逐一核对为 32 位。不能把可路由的 private ID 自动认作好友。对 `gh_` 记录，再按同一 store 的原生 `0x2652fcc` 查询 biz_info；返回的 0x120 字节 optional 对象在 +8 开始存放记录。校验其 username，读取真实 type +0x20，并使用 `0x25fd534` 释放所有权。不存在的业务行保留未知。

Node 按公开 Windows `contact_category` 的顺序区分好友、删除、黑名单、曾有关系、群、企业类型及公众号。不能订阅的目录项使用 `kind:other`，仍可在单独同意本机目录的 Bot 授权中读取；不扩大消息的可选聊天或收发范围。旧的仅所选名称授权保持原范围。

`/contacts/directory`、`/contacts/friends`、`/contacts/group-names` 已接入当前账号的真实目录投影。温迪的昵称/备注读取也使用个人接入目录。40 项自有原生查询检查通过，另有 Node 实际 HTTP 目录接线检查。静态关系依据及运行记录在 `macOS-validation/native-contact-directory-270645-20261209/relation-projection-static.json`、`query-relations/result.json`。没有读取真实联系人。

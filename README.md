# TicketMate · 票伴

在发起 SSH 的 **本机 Mac** 上自动维护 Kerberos 票据的 Codex / ChatGPT 桌面插件。

提供插件原生设置开关、票据状态、按到期时间续期、可选的钥匙串重新获取，以及独立的 `launchd` 后台任务。**开关位于 TicketMate 插件详情页，不会插入客户端自带的「SSH 连接 → 设置」。** 后者目前没有公开扩展接口。

## 安装

要求 macOS 图形登录会话、Node.js ≥ 22.17、支持本地插件的 Codex / ChatGPT 桌面客户端，以及已经可以从本机使用 Kerberos SSH 的环境。

仓库包含锁定依赖构建的自包含插件，无须在安装时执行 `npm install`：

```sh
codex plugin marketplace add wujiaming88/chatgpt-ssh-kerberos-ticketmate
codex plugin add ticketmate@ticketmate-marketplace
```

重新打开客户端或新建本地聊天，在插件目录中找到 **TicketMate · 票伴**，打开详情/设置。宿主须支持 `openai/settings`；不支持时仍可通过 MCP 工具或下方 CLI 配置。插件只在本机执行，不能在远程 SSH 聊天、Linux devbox 或纯云端 ChatGPT 中访问 Mac 的票据。

首次设置：

1. 点击「票据状态」，插件会自动读取当前 Kerberos 身份，并识别本机 SSH 配置中的 Kerberos 别名，结果直接显示在该行。无需手填账号或连接列表。
2. 在「票据管理」中开启「自动续期」。启用时固定当前身份，默认提前 60 分钟检查是否需要刷新。
3. 点击「票据状态」在设置行内查看当前身份、到期时间、剩余有效时间、后台运行状态与最近检查结果；点击「检查并续期」执行检查，仅在需要时续期或重新获取。错误、暂停和等待重试都会给出明确反馈。
4. 如果票据不能续期，而且希望使用已有钥匙串凭据自动重新获取，在「续期选项」中开启「允许自动重新获取票据」。此项默认关闭。

如果系统未配置钥匙串，请**自己在终端**执行一次：

```sh
kinit --keychain -r 7d alice@EXAMPLE.COM
```

密码只输入到系统终端或系统认证界面。TicketMate 不读取钥匙串密码，不接收聊天中的密码，不创建密码文件。钥匙串访问控制、SSO/MFA 和 KDC 策略仍然有效；后台无法完成认证时会进入 `needs-login`，不会假报刷新成功。

## 工作方式

```text
插件设置开关 → 本机 MCP 服务 → 私有设置文件 + launchd
                                   ↓ 每 5 分钟/登录/错过计划后的唤醒
                             读取系统默认票据
                                   ↓
             有效且未临期 → 无操作
             可续期      → kinit -R → 读回验证
             无法续期    → 已允许时用 kinit 重新获取 → 读回验证
             需要交互    → 提示重新登录
```

- 重启后 macOS 票据缓存可能丢失，并非到期时间突然缩短。已开启自动续期和钥匙串重新获取时，后台会尝试为已固定的身份重新获取票据；网络、钥匙串解锁和认证策略仍须满足。无票据或读取失败时，状态查询会返回原因并允许重新检查。
- 调度采用 `StartCalendarInterval`，睡眠错过的计划在唤醒后补执行；退出登录时停止、登录时加载。网络故障在下一个计划点按退避重试，最长一小时；没有专门的网络恢复事件监听。
- `enabled` 管理的是共享身份，而不是单条 SSH 连接。别名自动从 `~/.ssh/config` 及其 Include 文件中的具体 Host 项识别，筛选启用 GSSAPI 的配置；只显示配置结果，不证明已经连接或使用同一认证身份。**不监听 Codex 的连接活动**。开启后即使 SSH 断开、聊天关闭或客户端退出，也继续维护，直到主动关闭或退出 macOS 登录。
- 默认身份发生变化时停止维护，避免覆盖其他账号。当前版本维护一个默认身份，不支持多个同时独立管理的身份。
- 不主动重连 SSH，不刷新远端已委派票据。刷新本机票据也不会自动替换远端缓存。
- 续期窗口结束后不能无限 `kinit -R`。`-r 7d` 只是请求最长续期窗口，最终由 KDC 决定。
- 使用官方 MCP SDK 和 OpenAI MCP Extensions，设置项由宿主原生渲染，无模型定时循环、无云端凭据服务、无监听端口。

## 本地开发与命令行

```sh
git clone https://github.com/wujiaming88/chatgpt-ssh-kerberos-ticketmate.git
cd chatgpt-ssh-kerberos-ticketmate
npm ci
npm run check

npm run ticketmate -- discover
npm run ticketmate -- status
npm run ticketmate -- login
npm run ticketmate -- enable --hosts devbox,devbox2
# 如确实允许使用已授权的钥匙串：
npm run ticketmate -- enable --hosts devbox,devbox2 --allow-reacquire
npm run ticketmate -- check
npm run ticketmate -- refresh
npm run ticketmate -- disable
```

`enable` 未指定 `--principal` 时使用已配置身份或系统当前身份。可通过 `--principal alice@EXAMPLE.COM` 显式指定。`check` 遵守到期阈值和失败退避；`refresh` 跳过这两个等待条件，但仍尊重开关、身份与重新获取权限。

本机端到端验证（会短暂关闭/重开 TicketMate，并在指定主机执行 `/usr/bin/true`）：

```sh
npm run verify:local -- --hosts devbox,devbox2 --test-toggle --refresh
```

此验证关闭 SSH 连接复用，禁用公钥和密码回退，并检查 `gssapi-with-mic` 认证结果。不会上传原始 SSH 调试日志、票据、密码或本机配置。`npm test` 使用隔离存储和假凭据，不操作用户真实票据/launchd。

## 设置与工具

| 设置 | 默认 | 含义 |
| --- | --- | --- |
| `enabled` | `false` | 后台维护开关 |
| `allowReacquire` | `false` | 允许系统 kinit 使用既有凭据重新获取 |
| `renewBeforeMinutes` | `60` | 提前维护阈值，5–720 分钟 |

身份和 SSH 别名不再作为原生设置输入项；内部配置仍保存开启时的身份与别名快照，CLI 保留显式参数用于高级用法。切换账号时先关闭再开启，避免后台静默更换维护身份。

设置页将「自动续期」开关以及「票据状态」「检查并续期」两个行内动作放在「票据管理」中，钥匙串和提前续期时间放在「续期选项」中。点击动作后直接在该行显示紧凑的单行文字结果，不打开 MCP App 弹窗，因此不会触发宿主沙箱的首次冷启动；「票据状态」按状态优先展示，例如 `有效至 12/24 03:43（剩余 16 小时 48 分钟） · 自动续期运行中 · 今天 10:55 已检查 · alice@EXAMPLE.COM`，身份放在末尾；「检查并续期」只展示本次动作结论（无需续期、续期成功、暂停未检查等），避免两行重复。不支持设置扩展的宿主仍可通过 MCP 工具或 CLI 获取同样的中文摘要。

MCP 工具：`settings.read`、`settings.update`、`ticketmate.status`、`ticketmate.discover`、`ticketmate.check`、`ticketmate.refresh`。

状态：`pending` / `healthy` / `renewed` / `reacquired` / `needs-login` / `identity-mismatch` / `retrying` / `backoff` / `disabled` / `error`。`serviceLoaded` 仅表示任务已经加载，票据刷新是否成功要看 `lastCheck`。

## 停用、升级和卸载

**卸载插件前，先在插件设置关闭自动维护，或运行 `npm run ticketmate -- disable`。** 宿主没有可依赖的卸载回调，因此独立的 launchd 任务不会随插件包卸载而消失。

然后：

```sh
codex plugin remove ticketmate@ticketmate-marketplace
```

若插件文件已经被移除，可用独立运行副本关闭：

```sh
node "$HOME/Library/Application Support/TicketMate/runtime/cli.cjs" disable
```

停用会移除 `~/Library/LaunchAgents/com.ticketmate.kerberos.plist`，保留私有配置和最后一次检查结果，不删除 Kerberos 凭据。

状态与独立运行副本位于 `~/Library/Application Support/TicketMate/`，目录权限 `0700`、JSON 文件 `0600`。后台采用同一个进程锁防止重复刷新与设置写入冲突；异常退出后自动回收过期锁。升级插件后关闭再开启开关，更新后台副本（开关启用需有当前票据；无票据时可运行新版 CLI 的 `enable`，沿用已保存的身份与授权配置）。Node.js 必须保留可用；Homebrew 安装优先使用其稳定的 `bin/node` 路径。

`--state-dir` 可用于隔离诊断，不同目录使用不同的 launchd 标签。

## 验证范围

见 [本机验证记录](docs/validation.md)。单元测试覆盖状态机、输入校验、XML 转义、失败退避、增量设置合并、私有权限及并发控制；协议测试通过真实 stdio 握手验证原生设置能力、开关读写和行内状态摘要。32 项自动测试还覆盖状态摘要、空缓存诊断、自动识别和身份切换保护。睡眠/唤醒、MFA、其他 macOS 版本、远端委派票据不在本次实机验证范围内。

依赖锁定于 `package-lock.json`。通过 override 将 MCP Extensions 的 Zod 统一到已修复的直接依赖版本，避免引入旧版验证器漏洞。

仓库附带 [GitHub Actions 配置模板](docs/ci.example.yml)。本次 GitHub 授权不含 `workflow` scope，因此未启用 Actions；具备相应权限的维护者可将模板放入 `.github/workflows/ci.yml`。上述检查已在本机完成。

官方接口依据：[插件设置](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#structured-settings)、[插件打包](https://developers.openai.com/plugins/build/plugins)、[本地插件](https://developers.openai.com/plugins/deploy/desktop-only)。本仓库使用 Git marketplace 分发，未发布到官方公共插件目录。

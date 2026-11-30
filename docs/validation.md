# 本机验证记录

日期：2026-11-30。环境：本机 macOS 桌面会话、系统 `/usr/bin/kinit` / `/usr/bin/klist` / OpenSSH，Node.js 25.7.0，Codex CLI 0.171.0。

| 项目 | 结果 | 验证方式 |
| --- | --- | --- |
| TypeScript strict | 通过 | `npm run typecheck` |
| 自动测试 | 19 项通过 | `npm test`；覆盖状态机、存储、并发、命令超时、原生设置协议和交互登录限制 |
| 自包含构建 | 通过 | `npm run build`，插件安装不依赖开发目录的 node_modules |
| 生产依赖审计 | 0 个已知漏洞 | `npm audit --omit=dev` |
| 本机插件安装 | 通过 | CLI marketplace 注册、安装，版本 0.1.0 |
| 已安装插件 MCP | 通过 | 从插件缓存目录启动，真实 stdio 握手，读取 `openai/settings` 能力 |
| 原生设置协议开关 | 通过 | 通过已安装 MCP 的 `settings.update` 关闭/开启，分别读回 launchd 未加载/已加载 |
| 真实续期 | 通过 | `ticketmate.refresh` 执行系统 `kinit -R`，读回有效票据，结果 `renewed` |
| 已授权钥匙串重新获取 | 通过 | 调用实际 MacCredentials.acquire，无 stdin、无密码传参，退出 0，读回身份一致且票据有效 |
| 真实 SSH | 3 个目标均通过 | 新建连接执行 `/usr/bin/true`；关闭连接复用、公钥/密码/键盘交互认证，确认 `gssapi-with-mic` |

真实凭据验证由用户在本机终端完成 `kinit --keychain -r 7d` 初始化后进行。测试期间未读取或记录密码，没有将票据、账号、SSH 调试原文或私有配置提交到仓库。

## 明确未验证的范围

- **客户端设置页视觉验收**：桌面自动化工具禁止访问 Codex 自身；已验证的是官方原生设置协议及真实后台副作用，未自动点击或截图确认实际控件。
- **睡眠/唤醒实测**：已验证正确生成 `StartCalendarInterval` 和加载任务，但未让用户电脑睡眠来进行端到端实验。
- **长期运行、MFA 与其他系统版本**：未跨越真实票据到期/续期上限，也未验证组织策略变化、MFA、锁屏钥匙串访问或其他 macOS 版本。
- **远端委派缓存**：本版本只维护本机默认票据，未刷新远端已委派票据。
- **GitHub Actions**：当前 GitHub 授权没有 `workflow` scope，配置仅作为 `docs/ci.example.yml` 模板提供，未执行云端 CI。

自动化测试采用隔离状态目录及假凭据，不会修改本机系统票据或真实 launchd 任务。真实验证脚本仅在显式执行 `npm run verify:local` 时访问当前用户环境。

---
name: ticketmate
description: 在本机 macOS 检查或自动维护 SSH 使用的 Kerberos 票据；配置 TicketMate 开关、诊断到期和钥匙串重新获取问题。
---

# TicketMate · 票伴

仅在发起 SSH 的本机 Mac 桌面会话使用。不得在远端 devbox 或云端运行。

1. 调用 `ticketmate.status` 查看默认身份与票据状态，再调用 `ticketmate.discover` 检查 SSH GSSAPI 配置。
2. 用户要求启用时，通过 `settings.update` 设置 `enabled: true`；插件会自动识别当前票据身份和 SSH 别名，不需要用户手填。运行中身份变化时会停止维护；用户切换账号后应先关闭再开启。
3. 续期不需要保存密码。无法续期且用户希望自动重新获取时，解释这会由本机 kinit 使用已授权钥匙串，然后设置 `allowReacquire: true`。不读取钥匙串密码，不让用户把密码发到聊天。
4. 调用 `ticketmate.check` 检查；用户要求立即刷新时调用 `ticketmate.refresh`。读回状态区分 renewed、reacquired、needs-login 与 retrying。
5. 需要重新登录时，让用户自行在终端运行 `kinit --keychain USER@REALM`，然后重新检查。不要通过 MCP 收集密码或 MFA，不使用明文密码文件。
6. 用户关闭或卸载时，先用 `settings.update` 设置 `enabled: false`，确认 `serviceLoaded: false`，再卸载插件。独立后台任务不会随插件管理器卸载自动停止。

设置开关位于插件详情页，不在 Codex 原生 SSH 连接设置页。是否显示原生控件取决于宿主对 `openai/settings` 的支持；不支持时使用以上工具。

配置启用 GSSAPI 只是候选证据，不代表实际连接采用 Kerberos。不要宣称已验证真实 SSH，除非另行执行了禁用其他认证方式和连接复用的测试。

多台主机共享默认身份时仅维护一次本机票据。启用后即使 SSH 断开或聊天关闭也会持续维护；不会刷新远端已委派的票据，也不会主动重连 SSH。

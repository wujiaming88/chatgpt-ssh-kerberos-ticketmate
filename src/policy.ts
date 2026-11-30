import type { Settings, Ticket, CheckResult, Credentials, CommandResult } from './types.js';

export type Decision = 'disabled' | 'healthy' | 'renew' | 'acquire' | 'needs-login' | 'identity-mismatch';

export function decide(settings: Settings, ticket: Ticket | null, now: number, force = false): Decision {
  if (!settings.enabled) return 'disabled';
  if (!settings.principal) return 'needs-login';
  if (ticket && ticket.principal !== settings.principal) return 'identity-mismatch';
  if (ticket && !force && ticket.expiresAt - now > settings.renewBeforeMinutes * 60_000) return 'healthy';
  if (ticket && ticket.expiresAt > now && ticket.renewable && (ticket.renewUntil === null || ticket.renewUntil > now)) return 'renew';
  return settings.allowReacquire ? 'acquire' : 'needs-login';
}

function commandFailure(result: CommandResult, now: number): CheckResult {
  const network = /unable to reach|cannot contact|unreachable|timed out|network|resolve|locate.*kdc/i.test(result.stderr);
  return { phase: network ? 'retrying' : 'needs-login', checkedAt: now,
    message: network ? '暂时无法连接 KDC，将退避重试。' : '无法无交互获取凭据，请在本机终端重新登录；不会保存密码。' };
}

export async function maintain(settings: Settings, credentials: Credentials, now: number, force = false): Promise<CheckResult> {
  const ticket = await credentials.inspect();
  const action = decide(settings, ticket, now, force);
  const base = { checkedAt: now, ...(ticket ? { expiresAt: ticket.expiresAt } : {}) };
  if (action === 'disabled') return { ...base, phase: action, message: '自动维护已关闭。' };
  if (action === 'healthy') return { ...base, phase: action, message: '票据有效，无需刷新。' };
  if (action === 'identity-mismatch') return { ...base, phase: action, message: '系统默认身份已变化，已停止维护以避免覆盖其他身份。' };
  if (action === 'needs-login') return { ...base, phase: action, message: '票据无法续期；请登录，或启用已授权钥匙串的重新获取。' };
  let acquired = action === 'acquire';
  let result = action === 'renew' && ticket ? await credentials.renew(ticket)
    : await credentials.acquire(settings.principal, ticket?.cache);
  if (result.code !== 0 && action === 'renew' && settings.allowReacquire) {
    // 网络故障不反复尝试不同认证路径，避免不必要的 KDC 请求。
    if (commandFailure(result, now).phase === 'retrying') return commandFailure(result, now);
    result = await credentials.acquire(settings.principal, ticket?.cache);
    acquired = true;
  }
  if (result.code !== 0) return commandFailure(result, now);
  const updated = await credentials.inspect();
  if (!updated || updated.principal !== settings.principal || updated.expiresAt <= now) {
    return { ...base, phase: 'error', message: '命令完成，但未读回有效的目标身份票据。' };
  }
  return { checkedAt: now, expiresAt: updated.expiresAt, phase: acquired ? 'reacquired' : 'renewed',
    message: acquired ? '已重新获取并验证票据。' : '已续期并验证票据。' };
}

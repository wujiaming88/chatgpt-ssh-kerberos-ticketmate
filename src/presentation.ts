import type { StatusData, CheckResult } from './types.js';

export interface Headline { title: string; description: string; tone: 'success' | 'warning' | 'neutral' | 'error' }
const phases: Record<CheckResult['phase'], Headline> = {
  healthy: { title: '票据有效', description: '当前无需刷新，后台会在临近到期时维护。', tone: 'success' },
  renewed: { title: '续期成功', description: '已读回并验证新的有效票据。', tone: 'success' },
  reacquired: { title: '重新获取成功', description: '已通过系统凭据重新获取并验证票据。', tone: 'success' },
  disabled: { title: '自动维护已暂停', description: '本次未更新票据。开启自动维护后即可检查并续期。', tone: 'neutral' },
  pending: { title: '等待首次检查', description: '后台任务已配置，即将检查票据。', tone: 'neutral' },
  'needs-login': { title: '需要重新登录', description: '请在本机终端完成 Kerberos 登录，再重试检查。', tone: 'warning' },
  'identity-mismatch': { title: '当前身份已变化', description: '已停止维护，避免更新其他账号的票据。', tone: 'warning' },
  retrying: { title: '暂时无法连接认证服务', description: '已安排重试，请检查本机网络或 VPN。', tone: 'warning' },
  backoff: { title: '正在等待重试', description: '尚未到下一次重试时间，本次未更新票据。', tone: 'warning' },
  error: { title: '检查未完成', description: '无法确认票据状态，请稍后重试或检查系统配置。', tone: 'error' },
};

export function headline(data: StatusData, now = Date.now()): Headline {
  if (data.ticketError) return { title: '暂时无法读取票据', description: data.ticketError, tone: 'error' };
  if (data.result) return data.result.phase === 'healthy'
    ? { ...phases.healthy, title: '检查完成，票据有效' } : phases[data.result.phase];
  if (data.settings.enabled && data.ticket && data.ticket.principal !== data.settings.principal) return phases['identity-mismatch'];
  if (!data.ticket) {
    if (data.lastCheck && ['needs-login', 'retrying', 'backoff', 'error'].includes(data.lastCheck.phase)) return phases[data.lastCheck.phase];
    return { title: '未检测到票据', description: data.settings.enabled && data.settings.allowReacquire
      ? '重启后票据缓存可能为空。后台将尝试通过已授权的钥匙串恢复，也可点击「检查并续期」。'
      : '请在本机终端登录；如需自动恢复，可开启自动续期和已授权钥匙串重新获取。', tone: 'warning' };
  }
  if (data.ticket.expiresAt <= now) return { title: '没有有效票据', description: '请在本机终端登录，或开启已授权钥匙串重新获取。', tone: 'warning' };
  return { ...phases.healthy, description: data.settings.enabled ? phases.healthy.description : '票据当前可用，自动维护尚未开启。' };
}

export function dateText(value: number | null | undefined, seconds = false): string {
  if (value == null) return '—';
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    ...(seconds ? { second: '2-digit' as const } : {}), hour12: false }).format(value);
}

export function remaining(value: number | undefined, now = Date.now()): string {
  if (value === undefined) return '无票据';
  if (value <= now) return '已到期';
  const minutes = Math.ceil((value - now) / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} 小时 ${minutes % 60} 分钟` : `${minutes} 分钟`;
}

export function readableSummary(data: StatusData): string {
  const view = headline(data);
  const principal = data.ticket?.principal ?? (data.settings.principal ? `${data.settings.principal}（维护身份）` : '未识别到身份，请先在本机登录');
  const maintenance = !data.settings.enabled ? '已暂停' : data.serviceLoaded ? '已开启 · 后台运行' : '已开启，但后台服务未加载';
  const expiry = data.ticketError ? '未知' : data.ticket ? `${dateText(data.ticket.expiresAt)}（${remaining(data.ticket.expiresAt)}）` : '无票据';
  const checked = `最近检查：${dateText((data.result ?? data.lastCheck)?.checkedAt, true)}`;
  return `${view.title}。${view.description}\n身份：${principal} · 自动维护：${maintenance}\n票据到期：${expiry} · ${checked}`;
}

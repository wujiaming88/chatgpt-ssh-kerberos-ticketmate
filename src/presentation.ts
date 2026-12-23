import type { StatusData, CheckResult } from './types.js';

const actionLabels: Record<CheckResult['phase'], string> = {
  healthy: '检查完成，票据有效，无需续期',
  renewed: '续期成功',
  reacquired: '重新获取成功',
  disabled: '自动续期已暂停，未执行检查',
  pending: '等待首次检查',
  'needs-login': '需要重新登录，请在本机终端完成 kinit 后重试',
  'identity-mismatch': '当前身份已变化，已停止自动续期',
  retrying: '暂时无法连接认证服务，已安排重试',
  backoff: '等待下次重试，本次未检查',
  error: '检查未完成，请稍后重试',
};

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

function maintenanceText(data: StatusData): string {
  if (!data.settings.enabled) return '自动续期已暂停';
  return data.serviceLoaded ? '自动续期运行中' : '自动续期未运行（后台服务未加载）';
}

function ticketText(data: StatusData, now: number): string {
  if (data.ticketError) return '无法读取票据，请稍后重试';
  if (!data.ticket) return data.settings.allowReacquire ? '未检测到票据（重启后缓存可能为空）' : '未检测到票据，请在本机终端登录';
  if (data.ticket.expiresAt <= now) return `票据已过期（${dateText(data.ticket.expiresAt)}）`;
  return `有效至 ${dateText(data.ticket.expiresAt)}（剩余 ${remaining(data.ticket.expiresAt, now)}）`;
}

function checkTimeText(value: number, now: number): string {
  const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(value);
  const startOfDay = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOfDay(new Date(now)) - startOfDay(new Date(value))) / 86_400_000);
  if (days === 0) return `今天 ${time}`;
  if (days === 1) return `昨天 ${time}`;
  return dateText(value);
}

function statusSummary(data: StatusData, now: number): string {
  const principal = data.ticket?.principal ?? data.settings.principal;
  const mismatch = Boolean(data.ticket && data.settings.enabled && data.ticket.principal !== data.settings.principal);
  const parts = [
    mismatch ? '当前身份已变化' : ticketText(data, now),
    mismatch ? '自动续期已停止' : maintenanceText(data),
    ...(data.lastCheck ? [`${checkTimeText(data.lastCheck.checkedAt, now)} 已检查`] : []),
    ...(principal ? [principal] : []),
  ];
  return parts.join(' · ');
}

function actionSummary(data: StatusData): string {
  const phase = data.result!.phase;
  const label = actionLabels[phase];
  if ((phase === 'renewed' || phase === 'reacquired') && data.ticket) {
    return `${label}，有效至 ${dateText(data.ticket.expiresAt)}`;
  }
  return label;
}

/** 设置页行内空间有限，摘要保持单行紧凑格式，避免宿主折叠换行后变成大段文字。 */
export function readableSummary(data: StatusData, now = Date.now()): string {
  return data.result ? actionSummary(data) : statusSummary(data, now);
}

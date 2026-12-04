import { panelDataSchema, type PanelData } from '../src/types.js';
import { dateText, headline, remaining } from '../src/presentation.js';

export type CallTool = (name: string) => Promise<unknown>;
export interface Panel { receive(result: unknown): void; fail(message: string): void; ready(): void; perform(check: boolean): Promise<void> }

function element<T extends HTMLElement>(root: Document, id: string): T {
  const found = root.getElementById(id);
  if (!found) throw new Error(`缺少面板元素 ${id}`);
  return found as T;
}

function render(root: Document, data: PanelData): void {
  const view = headline(data);
  element(root, 'panel').dataset.tone = view.tone;
  const fields = { headline: view.title, description: view.description,
    principal: data.ticket?.principal ?? (data.settings.principal ? `${data.settings.principal}（维护身份）` : '未识别到身份，请先在本机登录'),
    remaining: data.ticketError ? '未知' : remaining(data.ticket?.expiresAt), expires: dateText(data.ticket?.expiresAt),
    maintenance: !data.settings.enabled ? '已暂停' : data.serviceLoaded ? '已开启 · 后台运行' : '已开启，但后台服务未加载',
    renew: data.ticketError ? '未知' : !data.ticket ? '—' : data.ticket.renewable ? dateText(data.ticket.renewUntil) : '此票据不可续期',
    checked: `最近检查：${dateText((data.result ?? data.lastCheck)?.checkedAt, true)}` };
  Object.entries(fields).forEach(([id, value]) => { element(root, id).textContent = value; });
  const retryAt = (data.result ?? data.lastCheck)?.nextRetryAt;
  if (retryAt) element(root, 'checked').textContent += ` · 下次重试：${dateText(retryAt)}`;
  const hosts = element(root, 'hosts');
  hosts.replaceChildren(...data.discovery.aliases.map((alias) => {
    const chip = root.createElement('span'); chip.className = 'chip'; chip.textContent = alias; return chip;
  }));
  if (!data.discovery.aliases.length) hosts.textContent = '尚未识别到支持 Kerberos 的 SSH 别名';
  element(root, 'discovery-note').textContent = data.discovery.error ? '无法读取本机 SSH 配置，请检查文件权限。'
    : `从本机 SSH 配置识别，不代表当前已连接。${data.discovery.failed.length ? ` ${data.discovery.failed.length} 项配置未能解析。` : ''}`;
}

/** 将工具协议结果转换成持久可读状态，不把服务返回值直接拼成 HTML。 */
export function mountPanel(root: Document, callTool: CallTool): Panel {
  let connected = false, busy = false;
  const check = element<HTMLButtonElement>(root, 'check'), reload = element<HTMLButtonElement>(root, 'reload');
  const updateButtons = (): void => { check.disabled = reload.disabled = !connected || busy; };
  const fail = (message: string): void => {
    element(root, 'error').hidden = false; element(root, 'error').textContent = message;
    element(root, 'panel').dataset.tone = 'error';
    element(root, 'headline').textContent = '检查未完成';
    element(root, 'description').textContent = '未能获取最新结果。下方如有数据，是上次成功读取的状态。';
    element(root, 'checked').textContent = '本次未能获得最新结果';
  };
  const receive = (value: unknown): void => {
    const envelope = value as { isError?: boolean; structuredContent?: unknown } | null;
    if (envelope?.isError) { fail('本机服务返回错误，请稍后刷新状态，或检查系统 Kerberos 配置。'); return; }
    const parsed = panelDataSchema.safeParse(envelope?.structuredContent);
    if (!parsed.success) { fail('未收到完整的票据状态，请刷新后重试。'); return; }
    element(root, 'error').hidden = true; render(root, parsed.data);
  };
  const perform = async (checking: boolean): Promise<void> => {
    if (!connected || busy) return;
    busy = true; updateButtons(); element(root, 'panel').setAttribute('aria-busy', 'true');
    element(root, 'panel').dataset.tone = 'neutral';
    element(root, 'headline').textContent = checking ? '正在检查票据…' : '正在读取状态…';
    element(root, 'check-label').textContent = checking ? '正在检查…' : '正在读取…';
    element(root, 'checked').textContent = checking ? '正在检查票据，请稍候…' : '正在读取最新状态…';
    try { receive(await callTool(checking ? 'ticketmate.check_data' : 'ticketmate.snapshot')); }
    catch { fail('暂时无法连接本机服务，请稍后重试。'); }
    finally {
      busy = false; updateButtons(); element(root, 'panel').setAttribute('aria-busy', 'false');
      element(root, 'check-label').textContent = '检查并续期';
    }
  };
  check.onclick = () => { void perform(true); }; reload.onclick = () => { void perform(false); };
  return { receive, fail, perform, ready: () => { connected = true; updateButtons(); } };
}

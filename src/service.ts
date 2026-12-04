import { Store } from './store.js';
import { maintain } from './policy.js';
import { hostAliases, validateHosts, discoverConnections } from './ssh.js';
import { patchSchema, settingsSchema, type Credentials, type Settings, type Supervisor, type CheckResult, type Snapshot, type Discovery, type Ticket } from './types.js';

export class TicketMate {
  constructor(readonly store: Store, private readonly credentials: Credentials,
    private readonly supervisor: Supervisor, private readonly validate: (hosts: string) => Promise<void> = validateHosts,
    private readonly detect: () => Promise<Discovery> = discoverConnections) {}

  async status(): Promise<Snapshot> {
    const settings = await this.store.settings();
    let ticket: Ticket | null = null;
    let ticketError: string | undefined;
    // 状态查询可降级展示，读取错误不能阻止宿主打开诊断面板。
    try { ticket = await this.credentials.inspect(); }
    catch { ticketError = '无法读取本机票据，请稍后刷新状态或检查系统 Kerberos 服务。'; }
    return { settings, ...(ticketError ? { ticketError } : {}), discovery: await this.detect(), serviceLoaded: await this.supervisor.loaded(), lastCheck: await this.store.result(),
      ticket: ticket ? { principal: ticket.principal, expiresAt: ticket.expiresAt,
        renewable: ticket.renewable, renewUntil: ticket.renewUntil } : null };
  }

  async update(input: unknown, automatic = false): Promise<Settings> {
    const patch = patchSchema.parse(input);
    return this.store.exclusive(async () => {
      const old = await this.store.settings();
      const detected = automatic && patch.enabled === true ? await this.activation(old) : {};
      const next = settingsSchema.parse({ ...old, ...patch, ...detected });
      hostAliases(next.sshHosts);
      if (next.enabled) await this.validateEnabled(next);
      // 先关闭持久配置，避免安装/卸载过程中旧进程继续更新票据。
      await this.store.write('settings.json', { ...next, enabled: false });
      try {
        if (next.enabled) await this.supervisor.install(); else await this.supervisor.remove();
        await this.store.write('settings.json', next);
        await this.store.write('status.json', { phase: next.enabled ? 'pending' : 'disabled',
          message: next.enabled ? '自动维护已启用，等待首次检查。' : '自动维护已关闭。', checkedAt: Date.now() });
      } catch (error) {
        await this.store.write('status.json', { phase: 'error', checkedAt: Date.now(), message: '服务配置失败，已关闭自动维护。' });
        throw error;
      }
      return next;
    });
  }

  private async activation(old: Settings): Promise<Pick<Settings, 'principal' | 'sshHosts'>> {
    const ticket = await this.credentials.inspect();
    if (!ticket) throw new Error('未检测到当前 Kerberos 身份，请先在本机终端登录。');
    if (old.enabled && old.principal !== ticket.principal) throw new Error('当前身份已变化，请先关闭维护，再开启以选择新身份。');
    const discovery = await this.detect();
    if (discovery.error) throw new Error('无法读取本机 SSH 配置，请检查文件权限。');
    if (!discovery.aliases.length) throw new Error('未识别到支持 Kerberos 的 SSH 别名，请先配置 SSH。');
    return { principal: ticket.principal, sshHosts: discovery.aliases.join(',') };
  }

  private async validateEnabled(settings: Settings): Promise<void> {
    if (!settings.principal) throw new Error('启用前必须指定 Kerberos 身份。');
    await this.validate(settings.sshHosts);
    const ticket = await this.credentials.inspect();
    if (ticket && ticket.principal !== settings.principal) throw new Error('配置身份与系统默认票据身份不一致。');
  }

  async check(force = false, now = Date.now()): Promise<CheckResult> {
    return this.store.exclusive(async () => {
      const settings = await this.store.settings();
      if (!settings.enabled) return { phase: 'disabled', checkedAt: now, message: '自动维护已关闭。' };
      const previous = await this.store.result();
      if (!force && previous?.nextRetryAt && previous.nextRetryAt > now) {
        return { ...previous, phase: 'backoff' };
      }
      let result: CheckResult;
      try { result = await maintain(settings, this.credentials, now, force); }
      catch { result = { phase: 'error', checkedAt: now, message: '本机票据检查失败，请检查系统 Kerberos 配置。' }; }
      if (['retrying', 'needs-login', 'error'].includes(result.phase)) {
        const failures = Math.min((previous?.failures ?? 0) + 1, 8);
        const delay = result.phase === 'needs-login' ? 3600_000 : Math.min(300_000 * 2 ** (failures - 1), 3600_000);
        result = { ...result, failures, nextRetryAt: now + delay };
      }
      await this.store.write('status.json', result);
      return result;
    });
  }
}

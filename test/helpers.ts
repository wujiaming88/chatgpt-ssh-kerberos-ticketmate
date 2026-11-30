import type { Credentials, Ticket, CommandResult, Supervisor } from '../src/types.js';

export const NOW = Date.parse('2026-11-30T08:00:00Z');
export const ticket: Ticket = { principal: 'alice@EXAMPLE.COM', cache: 'API:test', expiresAt: NOW + 30 * 60_000,
  renewable: true, renewUntil: NOW + 86400_000 };
export const success: CommandResult = { code: 0, stdout: '', stderr: '', timedOut: false };

export class FakeCredentials implements Credentials {
  value: Ticket | null = { ...ticket };
  calls: string[] = [];
  renewResult = success;
  acquireResult = success;
  async inspect(): Promise<Ticket | null> { return this.value; }
  async renew(): Promise<CommandResult> {
    this.calls.push('renew');
    if (this.renewResult.code === 0) this.value = { ...ticket, expiresAt: NOW + 86400_000 };
    return this.renewResult;
  }
  async acquire(): Promise<CommandResult> {
    this.calls.push('acquire');
    if (this.acquireResult.code === 0) this.value = { ...ticket, expiresAt: NOW + 86400_000 };
    return this.acquireResult;
  }
}

export class FakeSupervisor implements Supervisor {
  active = false;
  fail = false;
  async install(): Promise<void> { if (this.fail) throw new Error('install failed'); this.active = true; }
  async remove(): Promise<void> { this.active = false; }
  async loaded(): Promise<boolean> { return this.active; }
}

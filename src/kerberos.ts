import { z } from 'zod';
import { run } from './command.js';
import { principalSchema, type Credentials, type Runner, type Ticket, type CommandResult } from './types.js';

// macOS 在默认缓存丢失时仍返回退出码 0，仅输出版本字段。
const emptyListingSchema = z.object({ version: z.literal(1) }).strict();
const missingCache = /no credentials|(?:credentials )?cache.*(?:not found|does not exist)/i;

const listingSchema = z.object({
  principal: z.string(), cache: z.string(),
  tickets: z.array(z.object({ Principal: z.string(), Expires: z.string() })),
});

export function parseTimestamp(value: string): number {
  if (!/^\d{14}$/.test(value)) throw new Error('无法解析 macOS Kerberos 到期时间。');
  const stamp = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(8, 10)}:${value.slice(10, 12)}:${value.slice(12, 14)}Z`;
  const result = Date.parse(stamp);
  if (!Number.isFinite(result) || new Date(result).toISOString() !== stamp.replace('Z', '.000Z')) {
    throw new Error('Kerberos 返回了无效时间。');
  }
  return result;
}

export function parseTicket(json: string, verbose: string): Ticket | null {
  const value: unknown = JSON.parse(json);
  if (emptyListingSchema.safeParse(value).success) return null;
  const listing = listingSchema.parse(value);
  const realm = listing.principal.split('@')[1];
  const server = `krbtgt/${realm}@${realm}`;
  const tgt = listing.tickets.find((entry) => entry.Principal === server);
  if (!tgt) return null;
  const block = verbose.split(/\n(?=Server:)/).find((entry) => entry.startsWith(`Server: ${server}\n`)) ?? '';
  const flags = block.match(/^Ticket flags:\s*(.+)$/m)?.[1]?.split(/,\s*/) ?? [];
  const renewText = block.match(/^Renew (?:till|until|time):\s*(.+)$/mi)?.[1];
  const renewUntil = renewText ? Date.parse(`${renewText} UTC`) : NaN;
  return { principal: listing.principal, cache: listing.cache,
    expiresAt: parseTimestamp(tgt.Expires), renewable: flags.includes('renewable'),
    renewUntil: Number.isFinite(renewUntil) ? renewUntil : null };
}

export class MacCredentials implements Credentials {
  constructor(private readonly execute: Runner = run) {}

  async inspect(): Promise<Ticket | null> {
    const listing = await this.execute('/usr/bin/klist', ['--json'], 5000);
    if (listing.timedOut) throw new Error('读取系统 Kerberos 票据缓存超时。');
    if (listing.code !== 0) {
      if (missingCache.test(listing.stderr)) return null;
      throw new Error('无法读取系统 Kerberos 票据缓存。');
    }
    if (!parseTicket(listing.stdout, '')) return null;
    const detail = await this.execute('/usr/bin/klist', ['-v'], 5000);
    if (detail.code !== 0) throw new Error('无法读取 Kerberos 票据续期标志。');
    return parseTicket(listing.stdout, detail.stdout);
  }

  renew(ticket: Ticket): Promise<CommandResult> {
    return this.execute('/usr/bin/kinit', ['-R', '-c', ticket.cache]);
  }

  acquire(principal: string, cache?: string): Promise<CommandResult> {
    principalSchema.parse(principal);
    // macOS kinit 可使用已授权的钥匙串项；不读取、不传递也不保存密码。
    return this.execute('/usr/bin/kinit', [...(cache ? ['-c', cache] : []), '-l', '1d', '-r', '7d', principal]);
  }
}

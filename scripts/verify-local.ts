import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { z } from 'zod';
import { run, requireLocalMac } from '../src/command.js';
import { hostAliases } from '../src/ssh.js';

const settingsResult = z.object({ values: z.object({ enabled: z.boolean() }).passthrough() });
const statusResult = z.object({ serviceLoaded: z.boolean(), ticket: z.unknown(), lastCheck: z.unknown() });

/** 只执行 /usr/bin/true；禁止连接复用和认证回退，以证明实际使用 Kerberos。 */
interface SshVerification { alias: string; exitCode: number; kerberosAuthenticated: boolean; connectionReuseDisabled: boolean }

async function verifySsh(alias: string): Promise<SshVerification> {
  const options = { BatchMode: 'yes', StrictHostKeyChecking: 'yes', ConnectTimeout: '10',
    ConnectionAttempts: '1', ControlMaster: 'no', ControlPath: 'none',
    PreferredAuthentications: 'gssapi-with-mic', PubkeyAuthentication: 'no',
    PasswordAuthentication: 'no', KbdInteractiveAuthentication: 'no', GSSAPIDelegateCredentials: 'no' };
  const args = Object.entries(options).flatMap(([key, value]) => ['-o', `${key}=${value}`]);
  const result = await run('/usr/bin/ssh', ['-v', ...args, alias, '/usr/bin/true'], 30_000);
  return { alias, exitCode: result.code, kerberosAuthenticated: result.stderr.includes('using "gssapi-with-mic"'),
    connectionReuseDisabled: true };
}

async function main(): Promise<void> {
  requireLocalMac();
  const { values } = parseArgs({ options: { hosts: { type: 'string' },
    bundle: { type: 'string', default: 'plugins/ticketmate/dist/cli.cjs' }, refresh: { type: 'boolean' },
    'test-toggle': { type: 'boolean' } } });
  const client = new Client({ name: 'ticketmate-local-verification', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve(values.bundle), 'serve'], stderr: 'pipe' }));
  try {
    const settings = settingsResult.parse((await client.callTool({ name: 'settings.read', arguments: {} })).structuredContent);
    const report: Record<string, unknown> = { settingsCapability: client.getServerCapabilities()?.experimental?.['openai/settings'] };
    if (values['test-toggle']) {
      if (!settings.values.enabled) throw new Error('启停验证要求先完成启用配置。');
      await client.callTool({ name: 'settings.update', arguments: { set: { enabled: false } } });
      const stopped = statusResult.parse((await client.callTool({ name: 'ticketmate.status', arguments: {} })).structuredContent);
      await client.callTool({ name: 'settings.update', arguments: { set: { enabled: true } } });
      const started = statusResult.parse((await client.callTool({ name: 'ticketmate.status', arguments: {} })).structuredContent);
      report.toggle = { stopped: !stopped.serviceLoaded, started: started.serviceLoaded };
    }
    if (values.refresh) report.refresh = (await client.callTool({ name: 'ticketmate.refresh', arguments: {} })).structuredContent;
    const ssh = await Promise.all(hostAliases(values.hosts ?? '').map(verifySsh));
    report.ssh = ssh;
    const toggle = report.toggle as { stopped: boolean; started: boolean } | undefined;
    const refreshed = report.refresh as { result?: { phase?: string } } | undefined;
    report.passed = ssh.every((item) => item.exitCode === 0 && item.kerberosAuthenticated)
      && (!toggle || (toggle.stopped && toggle.started))
      && (!values.refresh || ['renewed', 'reacquired'].includes(refreshed?.result?.phase ?? ''));
    console.log(JSON.stringify(report, null, 2));
    if (!report.passed) process.exitCode = 1;
  } finally { await client.close(); }
}

main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : '验证失败'); process.exitCode = 1; });

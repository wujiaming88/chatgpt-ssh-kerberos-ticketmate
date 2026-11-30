import { parseArgs } from 'node:util';
import { join, dirname, resolve } from 'node:path';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { Store } from './store.js';
import { LaunchAgent } from './launchd.js';
import { MacCredentials } from './kerberos.js';
import { TicketMate } from './service.js';
import { createServer } from './server.js';
import { requireLocalMac } from './command.js';
import { discoverAliases, inspectHost } from './ssh.js';
import { loginInTerminal } from './login.js';

declare const __TICKETMATE_UI__: string;

const HELP = `TicketMate — macOS Kerberos 凭据维护
用法: node cli.cjs <命令> [选项]
  status                 查看配置、票据和后台状态
  discover               检测本机 SSH GSSAPI 配置（不发起连接）
  login [--principal P]  用户在交互终端登录并保存系统钥匙串凭据
  enable --principal P --hosts H [--allow-reacquire]
                         启用后台维护；P 可省略以使用当前票据身份
  disable                停止并删除 launchd 任务，保留配置
  check                  根据到期时间检查并维护
  refresh                立即尝试续期/已允许的重新获取
  serve                  启动本地 MCP stdio 服务
  tick                   launchd 内部入口
选项: --state-dir PATH    独立状态目录（仅用于测试/诊断）
注意：从插件管理器卸载前先 disable；凭据不会被删除。`;

async function enable(service: TicketMate, credentials: MacCredentials, values: Record<string, string | boolean | undefined>): Promise<unknown> {
  const current = await service.store.settings();
  const principal = typeof values.principal === 'string' ? values.principal
    : current.principal || (await credentials.inspect())?.principal || '';
  return service.update({ enabled: true, principal,
    sshHosts: typeof values.hosts === 'string' ? values.hosts : current.sshHosts,
    allowReacquire: values['allow-reacquire'] === true || current.allowReacquire });
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    'state-dir': { type: 'string' }, principal: { type: 'string' }, hosts: { type: 'string' },
    'allow-reacquire': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  const command = positionals[0];
  if (values.help || !command) { console.log(HELP); return; }
  requireLocalMac();
  const store = new Store(values['state-dir'] ? resolve(values['state-dir']) : undefined);
  const credentials = new MacCredentials();
  const bundle = join(dirname(resolve(process.argv[1]!)), 'cli.cjs');
  const service = new TicketMate(store, credentials, new LaunchAgent(store.directory, bundle));
  if (command === 'serve') { serveStdio(() => createServer(service, __TICKETMATE_UI__)); return; }
  if (command === 'login') {
    await loginInTerminal(values.principal || (await store.settings()).principal || (await credentials.inspect())?.principal || '');
    return;
  }
  let result: unknown;
  if (command === 'status') result = await service.status();
  else if (command === 'discover') result = await Promise.all((await discoverAliases()).map((alias) => inspectHost(alias)));
  else if (command === 'enable') result = await enable(service, credentials, values);
  else if (command === 'disable') result = await service.update({ enabled: false });
  else if (['tick', 'check', 'refresh'].includes(command)) result = await service.check(command === 'refresh');
  else throw new Error('未知命令，请使用 --help。');
  if (command !== 'tick') console.log(JSON.stringify(result, null, 2));
}

main().catch((error: unknown) => {
  // 不输出底层进程 stderr、环境或票据内容，详细状态仅保存在本机私有目录。
  console.error(error instanceof Error ? error.message : 'TicketMate 执行失败。');
  process.exitCode = 1;
});

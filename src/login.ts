import { spawn } from 'node:child_process';
import { principalSchema } from './types.js';

/** 仅在用户自己的交互终端使用，密码直接由系统 kinit 读取。 */
export async function loginInTerminal(principal: string): Promise<void> {
  principalSchema.parse(principal);
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('登录必须由用户在本机交互终端执行；请勿通过 MCP 或聊天发送密码。');
  }
  const code = await new Promise<number>((resolve, reject) => {
    const child = spawn('/usr/bin/kinit', ['--keychain', '-l', '1d', '-r', '7d', principal], { stdio: 'inherit' });
    child.once('error', reject);
    child.once('close', (status) => resolve(status ?? 1));
  });
  if (code !== 0) throw new Error('系统 Kerberos 登录失败，请检查终端中的系统提示。');
  console.log('系统登录已完成。请运行 TicketMate refresh 验证后台续期/重新获取。');
}

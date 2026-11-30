import { spawn } from 'node:child_process';
import type { CommandResult, Runner } from './types.js';

export function requireLocalMac(): void {
  if (process.platform !== 'darwin' || process.env.SSH_CONNECTION || process.env.SSH_TTY) {
    throw new Error('TicketMate 必须在发起 SSH 的本机 macOS 桌面会话运行。');
  }
}

/** 不经过 shell，不传密码；限制执行时间和输出，避免后台等待交互输入。 */
export const run: Runner = (file, args, timeoutMs = 20_000): Promise<CommandResult> => {
  const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: 'C', TZ: 'UTC' };
  delete env.KRB5CCNAME;
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    const append = (kind: 'stdout' | 'stderr', chunk: Buffer): void => {
      if (kind === 'stdout') stdout += chunk.toString(); else stderr += chunk.toString();
      if (stdout.length + stderr.length > 1024 * 1024) child.kill('SIGKILL');
    };
    child.stdout.on('data', (chunk: Buffer) => append('stdout', chunk));
    child.stderr.on('data', (chunk: Buffer) => append('stderr', chunk));
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr, timedOut });
    });
  });
};

import { copyFile, mkdir, writeFile, unlink, access } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { run, requireLocalMac } from './command.js';
import { defaultDirectory } from './store.js';
import type { Runner, Supervisor } from './types.js';

export const LABEL = 'com.ticketmate.kerberos';
export function xml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!);
}

export function labelFor(directory: string): string {
  return directory === defaultDirectory() ? LABEL
    : `${LABEL}.isolated.${createHash('sha256').update(directory).digest('hex').slice(0, 12)}`;
}

export function makePlist(node: string, script: string, directory: string): string {
  const args = [node, script, 'tick', '--state-dir', directory].map((arg) => `<string>${xml(arg)}</string>`).join('');
  const calendar = Array.from({ length: 12 }, (_, index) => `<dict><key>Minute</key><integer>${index * 5}</integer></dict>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${labelFor(directory)}</string>
<key>ProgramArguments</key><array>${args}</array>
<key>RunAtLoad</key><true/>
<key>StartCalendarInterval</key><array>${calendar}</array>
<key>ProcessType</key><string>Background</string>
<key>Umask</key><integer>63</integer>
</dict></plist>\n`;
}

export class LaunchAgent implements Supervisor {
  private readonly domain = `gui/${process.getuid?.() ?? -1}`;
  private readonly plist: string;
  private readonly label: string;
  constructor(private readonly directory: string, private readonly bundle: string, private readonly execute: Runner = run) {
    this.label = labelFor(directory);
    this.plist = join(homedir(), 'Library', 'LaunchAgents', `${this.label}.plist`);
  }

  async loaded(): Promise<boolean> {
    return (await this.execute('/bin/launchctl', ['print', `${this.domain}/${this.label}`])).code === 0;
  }

  async install(): Promise<void> {
    requireLocalMac();
    const runtime = join(this.directory, 'runtime');
    await mkdir(runtime, { recursive: true, mode: 0o700 });
    const target = join(runtime, 'cli.cjs');
    if (this.bundle !== target) await copyFile(this.bundle, target);
    // 使用稳定路径，避免 Homebrew 小版本升级后 launchd 仍指向旧 Cellar 路径。
    const stableNode = process.arch === 'arm64' ? '/opt/homebrew/bin/node' : '/usr/local/bin/node';
    const node = await access(stableNode).then(() => stableNode, () => process.execPath);
    await this.remove();
    await mkdir(join(homedir(), 'Library', 'LaunchAgents'), { recursive: true, mode: 0o700 });
    await writeFile(this.plist, makePlist(node, target, this.directory), { mode: 0o600 });
    const lint = await this.execute('/usr/bin/plutil', ['-lint', this.plist]);
    if (lint.code !== 0) throw new Error('TicketMate launchd 配置校验失败。');
    const result = await this.execute('/bin/launchctl', ['bootstrap', this.domain, this.plist]);
    if (result.code !== 0) throw new Error('无法加载 TicketMate，请在本机图形登录会话启用。');
  }

  async remove(): Promise<void> {
    requireLocalMac();
    if (await this.loaded()) {
      const result = await this.execute('/bin/launchctl', ['bootout', `${this.domain}/${this.label}`]);
      if (result.code !== 0) throw new Error('无法停止 TicketMate 后台任务。');
    }
    try { await unlink(this.plist); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}

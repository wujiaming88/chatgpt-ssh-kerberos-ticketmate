import { readFile } from 'node:fs/promises';
import { globSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { aliasSchema, type Runner, type Discovery } from './types.js';
import { run } from './command.js';

export interface SshHost { alias: string; gssapiConfigured: boolean; authentication: 'unverified' }

export function hostAliases(value: string): string[] {
  const aliases = value.split(/[\s,]+/).filter(Boolean).map((alias) => aliasSchema.parse(alias));
  if (aliases.length > 32) throw new Error('最多配置 32 个 SSH 别名。');
  return [...new Set(aliases)];
}

/** 只解析具体 Host 别名；认证是否实际使用 Kerberos 必须另做真实连接验证。 */
export async function discoverAliases(file = join(homedir(), '.ssh', 'config'), seen = new Set<string>()): Promise<string[]> {
  if (seen.has(file) || seen.size >= 32) return [];
  seen.add(file);
  let text: string;
  try { text = await readFile(file, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error('无法读取 SSH 配置。', { cause: error });
  }
  const aliases: string[] = [];
  for (const line of text.split('\n')) {
    const words = line.trim().replace(/\s+#.*$/, '').split(/[\s=]+/);
    const key = words.shift()?.toLowerCase();
    if (key === 'host') aliases.push(...words.filter((word) => aliasSchema.safeParse(word).success));
    if (key !== 'include') continue;
    for (const pattern of words) {
      const expanded = pattern.replace(/^~\//, `${homedir()}/`);
      const absolute = isAbsolute(expanded) ? expanded : join(homedir(), '.ssh', expanded);
      for (const included of globSync(absolute)) aliases.push(...await discoverAliases(included, seen));
    }
  }
  return [...new Set(aliases)].slice(0, 32);
}

export async function inspectHost(alias: string, execute: Runner = run): Promise<SshHost> {
  aliasSchema.parse(alias);
  const result = await execute('/usr/bin/ssh', ['-G', '-o', 'PermitLocalCommand=no', alias], 5000);
  if (result.code !== 0) throw new Error('SSH 配置解析失败，请先在终端检查 ssh -G。');
  return { alias, gssapiConfigured: /^gssapiauthentication yes$/m.test(result.stdout), authentication: 'unverified' };
}

export async function validateHosts(hosts: string): Promise<void> {
  const aliases = hostAliases(hosts);
  if (!aliases.length) throw new Error('启用前请配置至少一个使用 GSSAPI 的 SSH 别名。');
  for (const alias of aliases) {
    if (!(await inspectHost(alias)).gssapiConfigured) throw new Error(`SSH 别名 ${alias} 未启用 GSSAPIAuthentication。`);
  }
}

/** 逐项报告无法解析的别名，避免一条坏配置掩盖其他可用连接。 */
export async function discoverConnections(): Promise<Discovery> {
  let aliases: string[];
  try { aliases = await discoverAliases(); }
  catch { return { aliases: [], failed: [], error: true }; }
  const results = await Promise.allSettled(aliases.map((alias) => inspectHost(alias)));
  const detected: Discovery = { aliases: [], failed: [], error: false };
  results.forEach((result, index) => {
    if (result.status === 'rejected') detected.failed.push(aliases[index]!);
    else if (result.value.gssapiConfigured) detected.aliases.push(result.value.alias);
  });
  return detected;
}

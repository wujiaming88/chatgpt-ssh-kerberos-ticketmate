import { mkdir, readFile, rename, writeFile, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import lockfile from 'proper-lockfile';
import { settingsSchema, checkResultSchema, type Settings, type CheckResult } from './types.js';

export function defaultDirectory(): string {
  return join(homedir(), 'Library', 'Application Support', 'TicketMate');
}

export class Store {
  constructor(readonly directory: string = defaultDirectory()) {}

  async prepare(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    await chmod(this.directory, 0o700);
  }

  async read(name: string): Promise<unknown> {
    try { return JSON.parse(await readFile(join(this.directory, name), 'utf8')) as unknown; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new Error(`无法读取 TicketMate ${name}，请检查文件格式与权限。`, { cause: error });
    }
  }

  async settings(): Promise<Settings> {
    return settingsSchema.parse(await this.read('settings.json') ?? {});
  }

  async write(name: string, value: unknown): Promise<void> {
    await this.prepare();
    const target = join(this.directory, name);
    const temporary = `${target}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(temporary, target);
  }

  async result(): Promise<CheckResult | null> {
    const value = await this.read('status.json');
    return value === null ? null : checkResultSchema.parse(value);
  }

  async exclusive<T>(action: () => Promise<T>): Promise<T> {
    await this.prepare();
    const release = await lockfile.lock(this.directory, {
      stale: 90_000, update: 10_000, retries: { retries: 12, minTimeout: 250, maxTimeout: 1000 },
    });
    try { return await action(); } finally { await release(); }
  }
}

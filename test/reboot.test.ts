import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MacCredentials } from '../src/kerberos.js';
import { maintain } from '../src/policy.js';
import { settingsSchema, type CommandResult } from '../src/types.js';
import { NOW, success } from './helpers.js';

const listing = JSON.stringify({ principal: 'alice@EXAMPLE.COM', cache: 'API:test',
  tickets: [{ Principal: 'krbtgt/EXAMPLE.COM@EXAMPLE.COM', Expires: '20261201000000' }] });

test('macOS 空缓存 JSON 返回成功时视为无票据，不再读取 verbose', async () => {
  const calls: string[][] = [];
  const credentials = new MacCredentials(async (_file, args) => {
    calls.push(args); return { ...success, stdout: '{ "version" : 1 }' };
  });
  assert.equal(await credentials.inspect(), null);
  assert.deepEqual(calls, [['--json']]);
});

test('重启空缓存仅在已授权时获取固定身份，并读回有效票据', async () => {
  const calls: string[][] = [];
  let acquired = false;
  const credentials = new MacCredentials(async (file, args): Promise<CommandResult> => {
    if (file.endsWith('/kinit')) { calls.push(args); acquired = true; return success; }
    if (args.includes('--json')) return { ...success, stdout: acquired ? listing : '{"version":1}' };
    return { ...success, stdout: 'Server: krbtgt/EXAMPLE.COM@EXAMPLE.COM\nTicket flags: initial\n' };
  });
  const settings = settingsSchema.parse({ enabled: true, principal: 'alice@EXAMPLE.COM' });
  assert.equal((await maintain(settings, credentials, NOW)).phase, 'needs-login');
  assert.deepEqual(calls, []);
  const result = await maintain({ ...settings, allowReacquire: true }, credentials, NOW);
  assert.equal(result.phase, 'reacquired');
  assert.equal(result.expiresAt, Date.parse('2026-12-01T00:00:00Z'));
  assert.deepEqual(calls, [['-l', '1d', '-r', '7d', 'alice@EXAMPLE.COM']]);
});

test('只有已知空缓存格式可视为无票据，异常输出不得触发重新获取', async () => {
  for (const stdout of ['{}', '{"version":1,"principal":"bob@EXAMPLE.COM"}', 'broken']) {
    let acquired = false;
    const credentials = new MacCredentials(async (file) => {
      if (file.endsWith('/kinit')) acquired = true;
      return { ...success, stdout };
    });
    await assert.rejects(maintain(settingsSchema.parse({ enabled: true, allowReacquire: true,
      principal: 'alice@EXAMPLE.COM' }), credentials, NOW));
    assert.equal(acquired, false);
  }
});

test('明确的 Cache not found 返回无票据，权限或超时错误仍上报', async () => {
  for (const stderr of ['klist: Cache not found: API:test', 'klist: No credentials cache found']) {
    assert.equal(await new MacCredentials(async () => ({ ...success, code: 1, stderr })).inspect(), null);
  }
  await assert.rejects(new MacCredentials(async () => ({ ...success, code: 1, stderr: 'Permission denied' })).inspect());
  await assert.rejects(new MacCredentials(async () => ({ ...success, code: -1, timedOut: true })).inspect());
});

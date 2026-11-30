import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsSchema } from '../src/types.js';
import { decide, maintain } from '../src/policy.js';
import { FakeCredentials, NOW, ticket, success } from './helpers.js';

const settings = settingsSchema.parse({ enabled: true, principal: ticket.principal, sshHosts: 'devbox' });

test('提前维护、续期上限、过期与不可续期分支', () => {
  assert.equal(decide(settings, ticket, NOW), 'renew');
  assert.equal(decide(settings, { ...ticket, expiresAt: NOW + 7200_000 }, NOW), 'healthy');
  assert.equal(decide(settings, { ...ticket, renewUntil: NOW }, NOW), 'needs-login');
  assert.equal(decide(settings, { ...ticket, expiresAt: NOW }, NOW), 'needs-login');
  assert.equal(decide(settings, { ...ticket, renewable: false }, NOW), 'needs-login');
  assert.equal(decide({ ...settings, allowReacquire: true }, null, NOW), 'acquire');
  assert.equal(decide({ ...settings, enabled: false }, null, NOW), 'disabled');
});

test('默认身份改变时即使强制刷新也不能覆盖', async () => {
  const credentials = new FakeCredentials();
  credentials.value = { ...ticket, principal: 'bob@EXAMPLE.COM' };
  const result = await maintain({ ...settings, allowReacquire: true }, credentials, NOW, true);
  assert.equal(result.phase, 'identity-mismatch');
  assert.deepEqual(credentials.calls, []);
});

test('续期成功后重新读取票据', async () => {
  const credentials = new FakeCredentials();
  const result = await maintain(settings, credentials, NOW);
  assert.equal(result.phase, 'renewed');
  assert.equal(result.expiresAt, NOW + 86400_000);
  assert.deepEqual(credentials.calls, ['renew']);
});

test('只有明确开启时才在续期失败后重新获取', async () => {
  const credentials = new FakeCredentials();
  credentials.renewResult = { ...success, code: 1, stderr: 'Ticket is not renewable' };
  assert.equal((await maintain(settings, credentials, NOW)).phase, 'needs-login');
  assert.deepEqual(credentials.calls, ['renew']);
  credentials.calls = [];
  assert.equal((await maintain({ ...settings, allowReacquire: true }, credentials, NOW)).phase, 'reacquired');
  assert.deepEqual(credentials.calls, ['renew', 'acquire']);
});

test('网络错误退避，不重复尝试重新认证', async () => {
  const credentials = new FakeCredentials();
  credentials.renewResult = { ...success, code: 1, stderr: 'Cannot contact any KDC' };
  assert.equal((await maintain({ ...settings, allowReacquire: true }, credentials, NOW)).phase, 'retrying');
  assert.deepEqual(credentials.calls, ['renew']);
});

test('后台交互失败不会输出 stderr 中的敏感信息', async () => {
  const credentials = new FakeCredentials();
  credentials.value = null;
  credentials.acquireResult = { ...success, code: 1, stderr: 'password secret-marker', timedOut: true };
  const result = await maintain({ ...settings, allowReacquire: true }, credentials, NOW);
  assert.equal(result.phase, 'needs-login');
  assert.ok(!JSON.stringify(result).includes('secret-marker'));
});

test('命令退出零但缓存无有效票据时不报告成功', async () => {
  const credentials = new FakeCredentials();
  credentials.renew = async () => { credentials.value = null; return success; };
  assert.equal((await maintain(settings, credentials, NOW)).phase, 'error');
});

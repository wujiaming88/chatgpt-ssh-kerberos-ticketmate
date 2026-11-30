import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';
import { TicketMate } from '../src/service.js';
import { FakeCredentials, FakeSupervisor, NOW, ticket, success } from './helpers.js';

async function fixture(): Promise<{ service: TicketMate; supervisor: FakeSupervisor; credentials: FakeCredentials; cleanup: () => Promise<void> }> {
  const directory = await mkdtemp(join(tmpdir(), 'ticketmate-test-'));
  const supervisor = new FakeSupervisor(), credentials = new FakeCredentials();
  return { service: new TicketMate(new Store(directory), credentials, supervisor, async () => {},
    async () => ({ aliases: ['devbox', 'devbox2'], failed: [], error: false })),
    supervisor, credentials, cleanup: () => rm(directory, { recursive: true, force: true }) };
}

test('开关启停、保留其他字段和私有文件权限', async () => {
  const f = await fixture();
  try {
    await f.service.update({ principal: ticket.principal, sshHosts: 'devbox', enabled: true });
    assert.equal(f.supervisor.active, true);
    await f.service.update({ enabled: false });
    assert.equal(f.supervisor.active, false);
    assert.equal((await f.service.store.settings()).principal, ticket.principal);
    assert.equal((await stat(join(f.service.store.directory, 'settings.json'))).mode & 0o777, 0o600);
    assert.equal((await f.service.check()).phase, 'disabled');
    assert.deepEqual(f.credentials.calls, []);
  } finally { await f.cleanup(); }
});

test('仅开启开关即可识别身份和 SSH 别名，运行中不静默切换身份', async () => {
  const f = await fixture();
  try {
    const settings = await f.service.update({ enabled: true }, true);
    assert.equal(settings.principal, ticket.principal);
    assert.equal(settings.sshHosts, 'devbox,devbox2');
    f.credentials.value = { ...ticket, principal: 'bob@EXAMPLE.COM' };
    await assert.rejects(f.service.update({ enabled: true }, true), /身份已变化/);
    assert.equal((await f.service.store.settings()).principal, ticket.principal);
    await f.service.update({ enabled: false }, true);
    assert.equal((await f.service.update({ enabled: true }, true)).principal, 'bob@EXAMPLE.COM');
  } finally { await f.cleanup(); }
});

test('自动识别缺少票据时明确报错且不开启服务', async () => {
  const f = await fixture();
  try {
    f.credentials.value = null;
    await assert.rejects(f.service.update({ enabled: true }, true), /未检测到/);
    assert.equal(f.supervisor.active, false);
  } finally { await f.cleanup(); }
});

test('服务安装失败后保持关闭，不伪报启用', async () => {
  const f = await fixture();
  try {
    f.supervisor.fail = true;
    await assert.rejects(f.service.update({ principal: ticket.principal, sshHosts: 'devbox', enabled: true }));
    assert.equal((await f.service.store.settings()).enabled, false);
    assert.equal((await f.service.store.result())?.phase, 'error');
  } finally { await f.cleanup(); }
});

test('失败退避，用户强制检查可绕过退避', async () => {
  const f = await fixture();
  try {
    await f.service.update({ principal: ticket.principal, sshHosts: 'devbox', enabled: true });
    f.credentials.renewResult = { ...success, code: 1, stderr: 'Cannot contact KDC' };
    assert.equal((await f.service.check(false, NOW)).phase, 'retrying');
    assert.equal((await f.service.check(false, NOW + 1000)).phase, 'backoff');
    assert.equal(f.credentials.calls.length, 1);
    await f.service.check(true, NOW + 2000);
    assert.equal(f.credentials.calls.length, 2);
  } finally { await f.cleanup(); }
});

test('并发设置更新串行合并，不丢字段', async () => {
  const f = await fixture();
  try {
    await Promise.all([f.service.update({ principal: ticket.principal }), f.service.update({ sshHosts: 'devbox' })]);
    const settings = await f.service.store.settings();
    assert.equal(settings.principal, ticket.principal);
    assert.equal(settings.sshHosts, 'devbox');
    await writeFile(join(f.service.store.directory, 'settings.json'), 'broken');
    await assert.rejects(f.service.store.settings());
  } finally { await f.cleanup(); }
});

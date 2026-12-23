import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readableSummary, remaining } from '../src/presentation.js';
import { settingsSchema, type CheckResult, type StatusData } from '../src/types.js';

function data(): StatusData {
  return { settings: settingsSchema.parse({ enabled: true, principal: 'alice@EXAMPLE.COM' }),
    serviceLoaded: true, lastCheck: null, discovery: { aliases: ['devbox', 'devbox2'], failed: [], error: false },
    ticket: { principal: 'alice@EXAMPLE.COM', expiresAt: Date.now() + 86400_000, renewable: true, renewUntil: Date.now() + 7 * 86400_000 } };
}

test('状态摘要紧凑展示身份、有效期、维护状态与最近检查', () => {
  const value = data();
  value.lastCheck = { phase: 'healthy', message: '票据有效，无需刷新。', checkedAt: Date.parse('2026-12-23T02:25:05Z') };
  const text = readableSummary(value);
  assert.match(text, /^alice@EXAMPLE\.COM · 有效至 .+（.+） · 自动维护：后台运行 · 最近检查 /);
  assert.ok(!text.includes('\n'));
  value.settings.enabled = false; value.serviceLoaded = false;
  assert.match(readableSummary(value), /自动维护：已暂停/);
  value.settings.enabled = true; value.serviceLoaded = false;
  assert.match(readableSummary(value), /自动维护：后台服务未加载/);
});

test('无票据、过期、身份变化与读取失败给出简短原因', () => {
  const value = data(); value.ticket = null; value.settings.allowReacquire = true;
  assert.equal(readableSummary(value), 'alice@EXAMPLE.COM · 未检测到票据（重启后缓存可能为空） · 自动维护：后台运行');
  value.settings.allowReacquire = false;
  assert.match(readableSummary(value), /未检测到票据，请在本机终端登录/);
  value.ticket = { ...data().ticket!, expiresAt: 0 };
  assert.match(readableSummary(value), /票据已过期/);
  assert.equal(remaining(0), '已到期');
  value.ticket = { ...data().ticket!, principal: 'bob@EXAMPLE.COM' };
  assert.match(readableSummary(value), /^bob@EXAMPLE\.COM · 当前身份已变化，已停止维护/);
  value.ticket = null; value.ticketError = '无法读取本机票据';
  assert.match(readableSummary(value), /无法读取票据，请稍后重试/);
});

test('检查成功类结果只展示动作结论与有效到期', () => {
  const cases: Array<[CheckResult['phase'], RegExp]> = [
    ['healthy', /^检查完成，票据有效，无需续期$/],
    ['renewed', /^续期成功，有效至 /],
    ['reacquired', /^重新获取成功，有效至 /],
    ['disabled', /^自动维护已暂停，未执行检查$/],
  ];
  for (const [phase, pattern] of cases) {
    const value = data(); value.result = { phase, message: '', checkedAt: Date.now() };
    assert.match(readableSummary(value), pattern);
  }
});

test('需要登录、重试与错误结果不伪报成功', () => {
  const cases: Array<[CheckResult['phase'], RegExp]> = [
    ['pending', /^等待首次检查$/],
    ['needs-login', /^需要重新登录，请在本机终端完成 kinit 后重试$/],
    ['identity-mismatch', /^当前身份已变化，已停止维护$/],
    ['retrying', /^暂时无法连接认证服务，已安排重试$/],
    ['backoff', /^等待下次重试，本次未检查$/],
    ['error', /^检查未完成，请稍后重试$/],
  ];
  for (const [phase, pattern] of cases) {
    const value = data(); value.result = { phase, message: '', checkedAt: Date.now() };
    assert.match(readableSummary(value), pattern);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readableSummary, remaining } from '../src/presentation.js';
import { settingsSchema, type CheckResult, type StatusData } from '../src/types.js';

const NOW = new Date(2026, 11, 23, 10, 57).getTime();

function data(): StatusData {
  return { settings: settingsSchema.parse({ enabled: true, principal: 'alice@EXAMPLE.COM' }),
    serviceLoaded: true, lastCheck: null, discovery: { aliases: ['devbox', 'devbox2'], failed: [], error: false },
    ticket: { principal: 'alice@EXAMPLE.COM', expiresAt: new Date(2026, 11, 24, 3, 43).getTime(), renewable: true,
      renewUntil: new Date(2026, 11, 30, 10, 0).getTime() } };
}

test('状态摘要状态优先，紧凑展示有效期、续期、检查时间与身份', () => {
  const value = data();
  value.lastCheck = { phase: 'healthy', message: '票据有效，无需刷新。', checkedAt: new Date(2026, 11, 23, 10, 55).getTime() };
  assert.equal(readableSummary(value, NOW),
    '有效至 12/24 03:43（剩余 16 小时 46 分钟） · 自动续期运行中 · 今天 10:55 已检查 · alice@EXAMPLE.COM');
  value.lastCheck.checkedAt = new Date(2026, 11, 22, 10, 55).getTime();
  assert.match(readableSummary(value, NOW), / · 昨天 10:55 已检查 · /);
  value.lastCheck.checkedAt = new Date(2026, 11, 20, 10, 55).getTime();
  assert.match(readableSummary(value, NOW), / · 12\/20 10:55 已检查 · /);
  value.settings.enabled = false; value.serviceLoaded = false;
  assert.match(readableSummary(value, NOW), / · 自动续期已暂停 · /);
  value.settings.enabled = true; value.serviceLoaded = false;
  assert.match(readableSummary(value, NOW), / · 自动续期未运行（后台服务未加载） · /);
});

test('无票据、过期、身份变化与读取失败给出简短原因', () => {
  const value = data(); value.ticket = null; value.settings.allowReacquire = true;
  assert.equal(readableSummary(value, NOW), '未检测到票据（重启后缓存可能为空） · 自动续期运行中 · alice@EXAMPLE.COM');
  value.settings.allowReacquire = false;
  assert.match(readableSummary(value, NOW), /未检测到票据，请在本机终端登录/);
  value.ticket = { ...data().ticket!, expiresAt: 0 };
  assert.match(readableSummary(value, NOW), /^票据已过期（.+） · 自动续期运行中 · alice@EXAMPLE\.COM$/);
  assert.equal(remaining(0, NOW), '已到期');
  value.ticket = { ...data().ticket!, principal: 'bob@EXAMPLE.COM' };
  assert.equal(readableSummary(value, NOW), '当前身份已变化 · 自动续期已停止 · bob@EXAMPLE.COM');
  value.ticket = null; value.ticketError = '无法读取本机票据';
  assert.match(readableSummary(value, NOW), /^无法读取票据，请稍后重试 · 自动续期运行中 · alice@EXAMPLE\.COM$/);
});

test('检查成功类结果只展示动作结论与有效到期', () => {
  const cases: Array<[CheckResult['phase'], RegExp]> = [
    ['healthy', /^检查完成，票据有效，无需续期$/],
    ['renewed', /^续期成功，有效至 /],
    ['reacquired', /^重新获取成功，有效至 /],
    ['disabled', /^自动续期已暂停，未执行检查$/],
  ];
  for (const [phase, pattern] of cases) {
    const value = data(); value.result = { phase, message: '', checkedAt: NOW };
    assert.match(readableSummary(value, NOW), pattern);
  }
});

test('需要登录、重试与错误结果不伪报成功', () => {
  const cases: Array<[CheckResult['phase'], RegExp]> = [
    ['pending', /^等待首次检查$/],
    ['needs-login', /^需要重新登录，请在本机终端完成 kinit 后重试$/],
    ['identity-mismatch', /^当前身份已变化，已停止自动续期$/],
    ['retrying', /^暂时无法连接认证服务，已安排重试$/],
    ['backoff', /^等待下次重试，本次未检查$/],
    ['error', /^检查未完成，请稍后重试$/],
  ];
  for (const [phase, pattern] of cases) {
    const value = data(); value.result = { phase, message: '', checkedAt: NOW };
    assert.match(readableSummary(value, NOW), pattern);
  }
});

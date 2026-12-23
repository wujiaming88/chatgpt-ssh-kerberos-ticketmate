import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headline, readableSummary } from '../src/presentation.js';
import { settingsSchema, type StatusData } from '../src/types.js';

function data(): StatusData {
  return { settings: settingsSchema.parse({ enabled: true, principal: 'alice@EXAMPLE.COM' }),
    serviceLoaded: true, lastCheck: null, discovery: { aliases: ['devbox', 'devbox2'], failed: [], error: false },
    ticket: { principal: 'alice@EXAMPLE.COM', expiresAt: Date.now() + 86400_000, renewable: true, renewUntil: Date.now() + 7 * 86400_000 } };
}

test('暂停、失败退避、过期都不伪报刷新成功', () => {
  const value = data();
  value.result = { phase: 'disabled', message: '关闭', checkedAt: Date.now() };
  assert.equal(headline(value).title, '自动维护已暂停');
  value.result.phase = 'backoff'; assert.equal(headline(value).tone, 'warning');
  delete value.result; value.ticket!.expiresAt = 0;
  assert.equal(headline(value).title, '没有有效票据');
});

test('行内状态摘要包含身份、维护状态、到期时间与最近检查', () => {
  const text = readableSummary(data());
  assert.match(text, /^票据有效。当前无需刷新/);
  assert.match(text, /身份：alice@EXAMPLE\.COM · 自动维护：已开启 · 后台运行/);
  assert.match(text, /票据到期：.+（.+） · 最近检查：/);
  const checked = data();
  checked.result = { phase: 'healthy', message: '票据有效，无需刷新。', checkedAt: Date.now() };
  assert.match(readableSummary(checked), /^检查完成，票据有效。当前无需刷新/);
});

test('空缓存保留维护身份，读取失败给出明确诊断', () => {
  const value = data(); value.ticket = null; value.settings.allowReacquire = true;
  assert.equal(headline(value).title, '未检测到票据');
  assert.match(readableSummary(value), /重启后票据缓存可能为空/);
  assert.match(readableSummary(value), /身份：alice@EXAMPLE\.COM（维护身份）/);
  assert.match(readableSummary(value), /票据到期：无票据/);
  value.ticketError = '无法读取本机票据';
  assert.equal(headline(value).title, '暂时无法读取票据');
  assert.match(readableSummary(value), /票据到期：未知/);
});

test('检查结果优先展示，身份变化停止维护', () => {
  const value = data();
  value.result = { phase: 'renewed', message: '已续期', checkedAt: Date.now() };
  assert.match(readableSummary(value), /^续期成功。已读回并验证新的有效票据。/);
  delete value.result; value.ticket!.principal = 'bob@EXAMPLE.COM';
  assert.equal(headline(value).title, '当前身份已变化');
  value.settings.enabled = false; value.serviceLoaded = false;
  assert.match(readableSummary(value), /自动维护：已暂停/);
});

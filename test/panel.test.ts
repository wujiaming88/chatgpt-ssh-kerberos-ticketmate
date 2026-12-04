import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { readFileSync } from 'node:fs';
import { mountPanel, type CallTool } from '../ui/panel.js';
import { settingsSchema, type PanelData } from '../src/types.js';
import { headline, remaining } from '../src/presentation.js';

function data(): PanelData {
  return { settings: settingsSchema.parse({ enabled: true, principal: 'alice@EXAMPLE.COM' }),
    serviceLoaded: true, lastCheck: null, discovery: { aliases: ['devbox', 'devbox2'], failed: [], error: false },
    ticket: { principal: 'alice@EXAMPLE.COM', expiresAt: Date.now() + 86400_000, renewable: true, renewUntil: Date.now() + 7 * 86400_000 } };
}

function fixture(call: CallTool): { root: Document; panel: ReturnType<typeof mountPanel> } {
  const window = new Window();
  window.document.write(readFileSync('ui/panel.html', 'utf8'));
  const root = window.document as unknown as Document;
  return { root, panel: mountPanel(root, call) };
}

test('检查时显示加载并防重复，完成后持久展示结果和时间', async () => {
  let finish: (value: unknown) => void = () => {};
  let calls = 0;
  const { root, panel } = fixture(async () => { calls++; return new Promise((resolve) => { finish = resolve; }); });
  panel.receive({ structuredContent: data() }); panel.ready();
  assert.equal(root.getElementById('check-label')?.textContent, '检查并续期');
  const pending = panel.perform(true);
  assert.equal(root.getElementById('check-label')?.textContent, '正在检查…');
  assert.equal(root.querySelector<HTMLButtonElement>('#check')?.disabled, true);
  await panel.perform(true); assert.equal(calls, 1);
  finish({ structuredContent: { ...data(), result: { phase: 'healthy', checkedAt: Date.now(), message: '无需刷新' } } });
  await pending;
  assert.equal(root.getElementById('headline')?.textContent, '检查完成，票据有效');
  assert.equal(root.getElementById('check-label')?.textContent, '检查并续期');
  assert.match(root.getElementById('checked')!.textContent!, /最近检查：\d/);
  assert.equal(root.querySelector<HTMLButtonElement>('#check')?.disabled, false);
  assert.equal(root.getElementById('panel')?.getAttribute('aria-busy'), 'false');
});

test('调用失败和 MCP isError 都可见，按钮恢复并可重试', async () => {
  const { root, panel } = fixture(async () => { throw new Error('private diagnostic'); });
  panel.ready(); await panel.perform(true);
  assert.equal(root.getElementById('error')?.hidden, false);
  assert.match(root.getElementById('error')!.textContent!, /无法连接/);
  assert.ok(!root.body.textContent.includes('private diagnostic'));
  assert.equal(root.querySelector<HTMLButtonElement>('#check')?.disabled, false);
  panel.receive({ isError: true }); assert.match(root.getElementById('error')!.textContent!, /返回错误/);
  panel.receive({ structuredContent: data() }); assert.equal(root.getElementById('error')?.hidden, true);
});

test('身份与别名按纯文本渲染，不执行输入中的 HTML', () => {
  const value = data(); value.ticket!.principal = '<img src=x onerror=alert(1)>@EXAMPLE.COM';
  value.discovery.aliases = ['<script>alert(1)</script>'];
  const { root, panel } = fixture(async () => ({}));
  panel.receive({ structuredContent: value });
  assert.equal(root.querySelector('#principal img'), null);
  assert.equal(root.querySelector('#hosts script'), null);
  assert.match(root.getElementById('principal')!.textContent!, /<img/);
});

test('暂停、失败退避、过期都不伪报刷新成功', () => {
  const value = data();
  value.result = { phase: 'disabled', message: '关闭', checkedAt: Date.now() };
  assert.equal(headline(value).title, '自动维护已暂停');
  value.result.phase = 'backoff'; assert.equal(headline(value).tone, 'warning');
  delete value.result; value.ticket!.expiresAt = 0;
  assert.equal(headline(value).title, '没有有效票据');
  assert.equal(remaining(0), '已到期');
});


test('空缓存保留维护身份，读取失败显示未知并允许刷新', async () => {
  const value = data(); value.ticket = null;
  const { root, panel } = fixture(async () => ({ structuredContent: data() }));
  value.settings.allowReacquire = true;
  panel.receive({ structuredContent: value }); panel.ready();
  assert.equal(root.getElementById('headline')?.textContent, '未检测到票据');
  assert.match(root.getElementById('description')!.textContent!, /重启.*钥匙串恢复/);
  assert.match(root.getElementById('principal')!.textContent!, /alice@EXAMPLE.COM（维护身份）/);
  assert.equal(root.getElementById('renew')?.textContent, '—');
  value.ticketError = '无法读取本机票据';
  panel.receive({ structuredContent: value });
  assert.equal(root.getElementById('headline')?.textContent, '暂时无法读取票据');
  assert.equal(root.getElementById('remaining')?.textContent, '未知');
  assert.equal(root.querySelector<HTMLButtonElement>('#reload')?.disabled, false);
  await panel.perform(false);
  assert.equal(root.getElementById('headline')?.textContent, '票据有效');
});

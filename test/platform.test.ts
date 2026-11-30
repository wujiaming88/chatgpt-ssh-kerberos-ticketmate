import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTicket, parseTimestamp, MacCredentials } from '../src/kerberos.js';
import { makePlist, labelFor } from '../src/launchd.js';
import { hostAliases, inspectHost } from '../src/ssh.js';
import { run } from '../src/command.js';
import { success } from './helpers.js';
import { loginInTerminal } from '../src/login.js';

test('登录不接受无交互调用，防止经 MCP 收集密码', async () => {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    await assert.rejects(loginInTerminal('alice@EXAMPLE.COM'), /交互终端/);
  }
});

test('解析 macOS JSON 与 verbose，只选本 realm TGT', () => {
  const json = JSON.stringify({ principal: 'alice@EXAMPLE.COM', cache: 'API:test', tickets: [
    { Principal: 'krbtgt/OTHER.COM@EXAMPLE.COM', Expires: '20270101000000' },
    { Principal: 'krbtgt/EXAMPLE.COM@EXAMPLE.COM', Expires: '20261201000000' },
  ] });
  const verbose = 'Header\nServer: krbtgt/EXAMPLE.COM@EXAMPLE.COM\nTicket flags: initial, renewable, forwardable\nRenew till: Dec 7 00:00:00 2026\n';
  const ticket = parseTicket(json, verbose);
  assert.equal(ticket?.expiresAt, Date.parse('2026-12-01T00:00:00Z'));
  assert.equal(ticket?.renewUntil, Date.parse('2026-12-07T00:00:00Z'));
  assert.equal(ticket?.renewable, true);
  assert.throws(() => parseTimestamp('yesterday'));
  assert.throws(() => parseTimestamp('20260230000000'));
  assert.throws(() => parseTicket('{}', ''));
});

test('无续期标志的票据不会假设可以续期', () => {
  const json = JSON.stringify({ principal: 'a@R', cache: 'API:x', tickets: [{ Principal: 'krbtgt/R@R', Expires: '20261201000000' }] });
  assert.equal(parseTicket(json, 'Server: krbtgt/R@R\nTicket flags: initial\n')?.renewable, false);
});

test('launchd 使用参数数组并正确转义 XML，睡眠错过计划可补执行', () => {
  const plist = makePlist('/a & b/node', '/a <b>/cli.cjs', '/state');
  assert.ok(plist.includes('/a &amp; b/node'));
  assert.ok(plist.includes('/a &lt;b&gt;/cli.cjs'));
  assert.ok(plist.includes('StartCalendarInterval'));
  assert.ok(!plist.includes('/bin/bash'));
  assert.equal((plist.match(/<key>Minute<\/key>/g) ?? []).length, 12);
  assert.notEqual(labelFor('/test-a'), labelFor('/test-b'));
});

test('SSH 参数注入被拒绝，配置不冒充真实认证结果', async () => {
  assert.throws(() => hostAliases('devbox,-oProxyCommand=evil'));
  assert.deepEqual(hostAliases('devbox, devbox devbox2'), ['devbox', 'devbox2']);
  const host = await inspectHost('devbox', async () => ({ ...success, stdout: 'gssapiauthentication yes\n' }));
  assert.equal(host.gssapiConfigured, true);
  assert.equal(host.authentication, 'unverified');
});

test('命令以参数传递 principal，拒绝非法身份', async () => {
  const calls: string[][] = [];
  const credentials = new MacCredentials(async (_file, args) => { calls.push(args); return success; });
  await credentials.acquire('alice@EXAMPLE.COM', 'API:test');
  assert.deepEqual(calls[0], ['-c', 'API:test', '-l', '1d', '-r', '7d', 'alice@EXAMPLE.COM']);
  assert.throws(() => credentials.acquire('-x;touch file'));
});

test('子进程 stdin 关闭，超时会被终止', async () => {
  const result = await run(process.execPath, ['-e', 'setInterval(()=>{},1000)'], 50);
  assert.equal(result.timedOut, true);
  assert.notEqual(result.code, 0);
  const stdin = await run(process.execPath, ['-e', 'process.stdin.on("end",()=>console.log("closed"));process.stdin.resume()']);
  assert.equal(stdin.stdout.trim(), 'closed');
});

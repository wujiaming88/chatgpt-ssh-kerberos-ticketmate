import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';

const settingsResult = z.object({ values: z.record(z.string(), z.unknown()) });

test('设置动作返回行内文字结果，不挂载 MCP App 沙箱', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ticketmate-actions-'));
  const client = new Client({ name: 'ticketmate-actions-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: ['--import', 'tsx', 'test/mcp-fixture.ts', directory], stderr: 'pipe' }));
    const settings = await client.callTool({ name: 'settings.read', arguments: {} });
    const layout = z.object({ layout: z.array(z.object({
      items: z.array(z.object({ kind: z.string(), tool: z.string().optional() })),
    })) }).parse(settings.structuredContent).layout;
    const actions = layout.flatMap((group) => group.items).filter((item) => item.kind === 'tool');
    assert.deepEqual(actions.map((item) => item.tool), ['ticketmate.status', 'ticketmate.check']);
    const tools = await client.listTools();
    assert.equal(tools.tools.find((item) => item.name === 'ticketmate.status')?.title, '票据状态');
    assert.equal(tools.tools.find((item) => item.name === 'ticketmate.check')?.title, '检查并续期');
    for (const name of ['ticketmate.status', 'ticketmate.check']) {
      const tool = tools.tools.find((item) => item.name === name);
      assert.equal(tool?._meta?.ui, undefined);
      assert.equal(tool?._meta?.['openai/outputTemplate'], undefined);
      const result = await client.callTool({ name, arguments: {} });
      const text = z.array(z.object({ type: z.literal('text'), text: z.string() })).parse(result.content)[0]!.text;
      assert.ok(!text.trim().startsWith('{'));
      assert.ok(!text.includes('\n'));
      if (name === 'ticketmate.status') assert.match(text, /^alice@EXAMPLE\.COM · (有效至 .+（.+）|票据已过期（.+）) · 自动维护：已暂停$/);
      else assert.equal(text, '自动维护已暂停，未执行检查');
      assert.ok(result.structuredContent);
    }
  } finally { await client.close(); await rm(directory, { recursive: true, force: true }); }
});

test('真实 stdio MCP 握手、原生 settings capability 与开关读写', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ticketmate-mcp-'));
  const transport = new StdioClientTransport({ command: process.execPath,
    args: ['--import', 'tsx', 'test/mcp-fixture.ts', directory], stderr: 'pipe' });
  const client = new Client({ name: 'ticketmate-test', version: '1' });
  try {
    await client.connect(transport);
    const capability = client.getServerCapabilities()?.experimental?.['openai/settings'];
    assert.deepEqual(capability, { readTool: 'settings.read', updateTool: 'settings.update' });
    const read = await client.callTool({ name: 'settings.read', arguments: {} });
    assert.equal(settingsResult.parse(read.structuredContent).values.enabled, false);
    assert.ok(!('principal' in settingsResult.parse(read.structuredContent).values));
    assert.ok(!('sshHosts' in settingsResult.parse(read.structuredContent).values));
    const update = await client.callTool({ name: 'settings.update', arguments: {
      set: { enabled: true },
    } });
    assert.ok(!update.isError);
    assert.equal(settingsResult.parse(update.structuredContent).values.enabled, true);
    const invalid = await client.callTool({ name: 'settings.update', arguments: { set: { renewBeforeMinutes: 0 } } });
    assert.equal(invalid.isError, true);
    const disabled = await client.callTool({ name: 'settings.update', arguments: { set: { enabled: false } } });
    assert.equal(settingsResult.parse(disabled.structuredContent).values.enabled, false);
  } finally { await client.close(); await rm(directory, { recursive: true, force: true }); }
});


test('设置优先展示主开关和状态，续期选项明确单位与用途', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ticketmate-settings-ux-'));
  const client = new Client({ name: 'ticketmate-settings-ux-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: ['--import', 'tsx', 'test/mcp-fixture.ts', directory], stderr: 'pipe' }));
    const result = await client.callTool({ name: 'settings.read', arguments: {} });
    const settings = z.object({
      schema: z.object({ properties: z.record(z.string(), z.object({ title: z.string(), description: z.string() })) }),
      layout: z.array(z.object({ title: z.string(), items: z.array(z.object({
        kind: z.string(), property: z.string().optional(), tool: z.string().optional(), description: z.string().optional(),
      })) })),
    }).parse(result.structuredContent);
    assert.deepEqual(settings.layout.map((group) => group.title), ['票据管理', '续期选项']);
    assert.deepEqual(settings.layout[0]!.items.map((item) => item.property ?? item.tool), ['enabled', 'ticketmate.status', 'ticketmate.check']);
    assert.deepEqual(settings.layout[1]!.items.map((item) => item.property), ['allowReacquire', 'renewBeforeMinutes']);
    assert.match(settings.layout[0]!.items[1]!.description!, /有效期.*检查结果/);
    assert.match(settings.layout[0]!.items[2]!.description!, /检查票据.*续期/);
    assert.equal(settings.schema.properties.enabled!.title, '自动续期');
    assert.match(settings.schema.properties.allowReacquire!.description, /无法续期.*钥匙串/);
    assert.match(settings.schema.properties.renewBeforeMinutes!.title, /分钟/);
    assert.match(settings.schema.properties.renewBeforeMinutes!.description, /60.*5–720/);
  } finally { await client.close(); await rm(directory, { recursive: true, force: true }); }
});


test('空缓存或票据读取错误时状态与检查工具仍返回可读结果', async () => {
  for (const mode of ['empty', 'inspect-error']) {
    const directory = await mkdtemp(join(tmpdir(), 'ticketmate-reboot-ui-'));
    const client = new Client({ name: 'ticketmate-reboot-test', version: '1' });
    try {
      await client.connect(new StdioClientTransport({ command: process.execPath,
        args: ['--import', 'tsx', 'test/mcp-fixture.ts', directory, mode], stderr: 'pipe' }));
      for (const name of ['ticketmate.status', 'ticketmate.check']) {
        const result = await client.callTool({ name, arguments: {} });
        assert.ok(!result.isError);
        const data = z.object({ ticket: z.null(), ticketError: z.string().optional(),
          result: z.object({ phase: z.string() }).optional() }).parse(result.structuredContent);
        assert.equal(Boolean(data.ticketError), mode === 'inspect-error');
        if (name === 'ticketmate.check') assert.equal(data.result?.phase, 'disabled');
        assert.ok(!JSON.stringify(result).includes('private diagnostic'));
        const text = z.array(z.object({ type: z.literal('text'), text: z.string() })).parse(result.content)[0]!.text;
        assert.ok(!text.includes('\n'));
        if (name === 'ticketmate.status') assert.match(text, mode === 'empty' ? /^未检测到票据，请在本机终端登录 · 自动维护：已暂停$/ : /^无法读取票据，请稍后重试 · 自动维护：已暂停$/);
        else assert.equal(text, '自动维护已暂停，未执行检查');
      }
    } finally { await client.close(); await rm(directory, { recursive: true, force: true }); }
  }
});

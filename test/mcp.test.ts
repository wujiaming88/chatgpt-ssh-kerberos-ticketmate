import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';

const settingsResult = z.object({ values: z.record(z.string(), z.unknown()) });

test('设置动作提供可见面板和可读结果，不输出 JSON 提示框', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ticketmate-ui-'));
  const client = new Client({ name: 'ticketmate-ui-test', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: ['--import', 'tsx', 'test/mcp-fixture.ts', directory], stderr: 'pipe' }));
    const settings = await client.callTool({ name: 'settings.read', arguments: {} });
    const layout = z.object({ layout: z.array(z.object({
      items: z.array(z.object({ kind: z.string(), tool: z.string().optional() })),
    })) }).parse(settings.structuredContent).layout;
    const actions = layout.flatMap((group) => group.items).filter((item) => item.kind === 'tool');
    assert.deepEqual(actions.map((item) => item.tool), ['ticketmate.status']);
    const tools = await client.listTools();
    assert.equal(tools.tools.find((item) => item.name === 'ticketmate.status')?.title, '票据状态');
    for (const name of ['ticketmate.status', 'ticketmate.check']) {
      const tool = tools.tools.find((item) => item.name === name);
      assert.equal((tool?._meta?.ui as { resourceUri?: string })?.resourceUri, 'ui://ticketmate/status-v2.html');
      const result = await client.callTool({ name, arguments: {} });
      const text = z.array(z.object({ type: z.literal('text'), text: z.string() })).parse(result.content)[0]!.text;
      assert.ok(!text.trim().startsWith('{'));
      assert.match(text, /票据|维护/);
      assert.ok(result.structuredContent);
    }
    const resource = await client.readResource({ uri: 'ui://ticketmate/status-v2.html' });
    assert.equal(resource.contents[0]?.mimeType, 'text/html;profile=mcp-app');
    assert.match(z.object({ text: z.string() }).parse(resource.contents[0]).text, /role="status"/);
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

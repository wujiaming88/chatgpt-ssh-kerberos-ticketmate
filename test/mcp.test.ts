import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';

const settingsResult = z.object({ values: z.record(z.string(), z.unknown()) });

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
    const update = await client.callTool({ name: 'settings.update', arguments: {
      set: { principal: 'alice@EXAMPLE.COM', sshHosts: 'devbox', enabled: true },
    } });
    assert.ok(!update.isError);
    assert.equal(settingsResult.parse(update.structuredContent).values.enabled, true);
    const invalid = await client.callTool({ name: 'settings.update', arguments: { set: { renewBeforeMinutes: 0 } } });
    assert.equal(invalid.isError, true);
    const disabled = await client.callTool({ name: 'settings.update', arguments: { set: { enabled: false } } });
    assert.equal(settingsResult.parse(disabled.structuredContent).values.enabled, false);
  } finally { await client.close(); await rm(directory, { recursive: true, force: true }); }
});

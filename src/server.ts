import { McpServer } from '@modelcontextprotocol/server';
import { OpenAIExtensions } from '@openai/mcp-extensions/server';
import { z } from 'zod';
import { discoverAliases, inspectHost } from './ssh.js';
import type { TicketMate } from './service.js';

function reply(data: Record<string, unknown>): { content: { type: 'text'; text: string }[]; structuredContent: Record<string, unknown> } {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
}

export function createServer(service: TicketMate): McpServer {
  const server = new McpServer({ name: 'ticketmate', version: '0.1.0' });
  const extensions = new OpenAIExtensions(server);
  extensions.settings.register({
    fields: {
      enabled: { schema: z.boolean(), title: '自动维护 Kerberos 票据', description: '在这台 Mac 后台维护共享票据，即使聊天关闭。' },
      principal: { schema: z.string().max(256), title: 'Kerberos 身份', description: '例如 user@EXAMPLE.COM；不填写密码。' },
      sshHosts: { schema: z.string().max(2048), title: 'SSH 连接别名', description: '逗号分隔；这些连接共享上述身份。检查 GSSAPI 配置，不代表实际认证已确认。' },
      allowReacquire: { schema: z.boolean(), title: '允许钥匙串重新获取', description: '无法续期时，允许系统 kinit 使用已授权钥匙串；需要交互时停止并提示登录。' },
      renewBeforeMinutes: { schema: z.number().int().min(5).max(720), title: '提前维护（分钟）' },
    },
    layout: [{ kind: 'group', title: 'TicketMate · 本机 SSH 凭据', items: [
      { kind: 'property', property: 'principal' }, { kind: 'property', property: 'sshHosts' },
      { kind: 'property', property: 'enabled' }, { kind: 'property', property: 'allowReacquire' },
      { kind: 'property', property: 'renewBeforeMinutes' },
      { kind: 'tool', tool: 'ticketmate.status' }, { kind: 'tool', tool: 'ticketmate.check' },
    ] }],
    read: () => service.store.settings(), update: (set) => service.update(set),
  });
  server.registerTool('ticketmate.status', { title: '查看票据状态', inputSchema: z.object({}),
    annotations: { readOnlyHint: true } }, async () => reply(await service.status()));
  server.registerTool('ticketmate.check', { title: '立即检查', inputSchema: z.object({}),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
  async () => reply({ result: await service.check() }));
  server.registerTool('ticketmate.refresh', { title: '立即续期或重新获取', inputSchema: z.object({}),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false } },
  async () => reply({ result: await service.check(true) }));
  server.registerTool('ticketmate.discover', { title: '检测 SSH 配置', inputSchema: z.object({}),
    annotations: { readOnlyHint: true } }, async () => {
      const aliases = await discoverAliases();
      return reply({ hosts: await Promise.all(aliases.map((alias) => inspectHost(alias))) });
    });
  return server;
}

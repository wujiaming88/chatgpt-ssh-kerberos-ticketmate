import { McpServer } from '@modelcontextprotocol/server';
import { OpenAIExtensions } from '@openai/mcp-extensions/server';
import { z } from 'zod';
import type { TicketMate } from './service.js';
import type { PanelData, Settings } from './types.js';
import { readableSummary } from './presentation.js';

const URI = 'ui://ticketmate/status-v3.html';
const ui = { ui: { resourceUri: URI }, 'openai/outputTemplate': URI };

function reply(data: PanelData): { content: { type: 'text'; text: string }[]; structuredContent: PanelData } {
  return { content: [{ type: 'text', text: readableSummary(data) }], structuredContent: data };
}

function preferences(settings: Settings): Pick<Settings, 'enabled' | 'allowReacquire' | 'renewBeforeMinutes'> {
  return { enabled: settings.enabled, allowReacquire: settings.allowReacquire, renewBeforeMinutes: settings.renewBeforeMinutes };
}

function registerSettings(server: McpServer, service: TicketMate): void {
  new OpenAIExtensions(server).settings.register({
    fields: {
      enabled: { schema: z.boolean(), title: '自动续期',
        description: '自动识别本机身份和 SSH 配置，到期前尝试续期。关闭 Codex 后仍在后台运行。' },
      allowReacquire: { schema: z.boolean(), title: '允许自动重新获取票据',
        description: '无法续期时，使用已授权的 macOS 钥匙串凭据重新获取。插件不保存密码。' },
      renewBeforeMinutes: { schema: z.number().int().min(5).max(720), title: '到期前多久续期（分钟）',
        description: '自动续期开启时生效。建议 60 分钟，可设为 5–720 分钟。' },
    },
    layout: [{ kind: 'group', title: '票据管理', items: [
      { kind: 'property', property: 'enabled' },
      { kind: 'tool', tool: 'ticketmate.status', description: '查看当前身份、有效期和最近检查结果。' },
    ] }, { kind: 'group', title: '续期选项', items: [
      { kind: 'property', property: 'allowReacquire' },
      { kind: 'property', property: 'renewBeforeMinutes' },
    ] }],
    read: async () => preferences(await service.store.settings()),
    update: async (set) => preferences(await service.update(set, true)),
  });
}

function registerActions(server: McpServer, service: TicketMate): void {
  const status = async (): Promise<ReturnType<typeof reply>> => reply(await service.status());
  const check = async (): Promise<ReturnType<typeof reply>> => {
    const result = await service.check();
    return reply({ ...await service.status(), result });
  };
  server.registerTool('ticketmate.status', { title: '票据状态', inputSchema: z.object({}),
    _meta: ui, annotations: { readOnlyHint: true } }, status);
  server.registerTool('ticketmate.check', { title: '检查并续期', inputSchema: z.object({}),
    _meta: ui, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } }, check);
  // 面板内更新走纯数据工具，避免每次检查重新挂载界面。
  server.registerTool('ticketmate.snapshot', { title: '读取状态', inputSchema: z.object({}),
    _meta: { ui: { visibility: ['app'] } }, annotations: { readOnlyHint: true } }, status);
  server.registerTool('ticketmate.check_data', { title: '检查并续期', inputSchema: z.object({}),
    _meta: { ui: { visibility: ['app'] } }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } }, check);
  server.registerTool('ticketmate.refresh', { title: '立即续期或重新获取', inputSchema: z.object({}),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false } }, async () => {
    const result = await service.check(true); return reply({ ...await service.status(), result });
  });
  server.registerTool('ticketmate.discover', { title: '检测 SSH 配置', inputSchema: z.object({}),
    annotations: { readOnlyHint: true } }, async () => {
    const { discovery } = await service.status();
    return { content: [{ type: 'text', text: `识别到 ${discovery.aliases.length} 个支持 Kerberos 的 SSH 别名。` }], structuredContent: discovery };
  });
}

export function createServer(service: TicketMate, panelHtml: string): McpServer {
  const server = new McpServer({ name: 'ticketmate', version: '0.2.3' });
  server.registerResource('ticketmate-panel', URI, { mimeType: 'text/html;profile=mcp-app' }, async () => ({
    contents: [{ uri: URI, mimeType: 'text/html;profile=mcp-app', text: panelHtml,
      _meta: { ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } } } }],
  }));
  registerSettings(server, service); registerActions(server, service);
  return server;
}

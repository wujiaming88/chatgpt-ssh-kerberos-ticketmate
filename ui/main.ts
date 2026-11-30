import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
import { mountPanel } from './panel.js';

const app = new App({ name: 'TicketMate', version: '0.2.1' });
const panel = mountPanel(document, (name) => app.callServerTool({ name, arguments: {} }));

function applyTheme(): void {
  const context = app.getHostContext();
  if (context?.theme) applyDocumentTheme(context.theme);
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables);
}

app.ontoolresult = (result) => panel.receive(result);
app.ontoolcancelled = () => panel.fail('检查已取消，可重新检查或刷新状态。');
app.onhostcontextchanged = () => applyTheme();
app.connect().then(() => { applyTheme(); panel.ready(); }).catch(() => {
  panel.fail('无法连接插件界面，请关闭后重新打开 TicketMate。');
});

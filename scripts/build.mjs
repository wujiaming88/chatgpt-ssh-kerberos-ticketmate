import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

await mkdir('plugins/ticketmate/dist', { recursive: true });
const browser = await build({ entryPoints: ['ui/main.ts'], bundle: true, platform: 'browser',
  target: 'es2022', format: 'iife', minify: true, write: false, legalComments: 'inline' });
const script = browser.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = (await readFile('ui/panel.html', 'utf8')).replace('<!--TICKETMATE_SCRIPT-->', () => `<script>${script}</script>`);
await writeFile('plugins/ticketmate/dist/panel.html', html);
await build({
  entryPoints: ['src/cli.ts'], outfile: 'plugins/ticketmate/dist/cli.cjs',
  bundle: true, platform: 'node', target: 'node22', format: 'cjs',
  minify: true, legalComments: 'external',
  define: { __TICKETMATE_UI__: JSON.stringify(html) },
});

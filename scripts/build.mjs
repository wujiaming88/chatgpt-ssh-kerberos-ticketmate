import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';

await mkdir('plugins/ticketmate/dist', { recursive: true });
await build({
  entryPoints: ['src/cli.ts'], outfile: 'plugins/ticketmate/dist/cli.cjs',
  bundle: true, platform: 'node', target: 'node22', format: 'cjs',
  minify: true, legalComments: 'external',
});

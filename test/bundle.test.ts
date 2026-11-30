import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';

test('最终打包的 HTML 内嵌脚本可以解析，不被替换字符串中的美元符号损坏', () => {
  const html = readFileSync('plugins/ticketmate/dist/panel.html', 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new Script(scripts[0]![1]!));
  assert.ok(!html.includes('<!--TICKETMATE_SCRIPT-->'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig } from '../src/config.ts';
import { loadPort } from '../src/app.ts';

test('parseConfig 解析键值，忽略空行和注释', async () => {
  assert.deepEqual(await parseConfig('a=1\n\n# c\nb = 2'), { a: '1', b: '2' });
});

test('parseConfig 遇到无效行拒绝', async () => {
  await assert.rejects(parseConfig('oops'), /无效行：oops/);
});

test('loadPort 读取 PORT', async () => {
  assert.equal(await loadPort('PORT=8080'), 8080);
});

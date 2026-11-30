import test from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig } from '../src/config.ts';
import { loadPort } from '../src/app.ts';

test('parseConfig 返回 Promise 并解析键值', async () => {
  assert.deepEqual(await parseConfig('a=1\n# c\n\nb = 2'), { a: '1', b: '2' });
});
test('无效行：拒绝并带上原文', async () => {
  await assert.rejects(parseConfig('oops'), /无效行：oops/);
});
test('loadPort 返回端口数字', async () => {
  assert.equal(await loadPort('PORT=8080'), 8080);
});
test('PORT 不是整数：拒绝', async () => {
  await assert.rejects(loadPort('PORT=abc'), /PORT/);
});
test('缺少 PORT：拒绝', async () => {
  await assert.rejects(loadPort('X=1'), /PORT/);
});

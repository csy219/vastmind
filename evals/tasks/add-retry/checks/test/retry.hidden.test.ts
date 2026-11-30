import test from 'node:test';
import assert from 'node:assert/strict';
import { retry } from '../src/retry.ts';

test('第一次就成功：只调用一次', async () => {
  let n = 0;
  const r = await retry(async () => { n++; return 'ok'; }, { retries: 3, delayMs: 1 });
  assert.equal(r, 'ok');
  assert.equal(n, 1);
});
test('失败两次后成功', async () => {
  let n = 0;
  const r = await retry(async () => { n++; if (n < 3) throw new Error('e' + n); return n; }, { retries: 3, delayMs: 1 });
  assert.equal(r, 3);
  assert.equal(n, 3);
});
test('一直失败：调用 retries + 1 次，抛出最后一次的错误', async () => {
  let n = 0;
  await assert.rejects(retry(async () => { n++; throw new Error('e' + n); }, { retries: 2, delayMs: 1 }), /e3/);
  assert.equal(n, 3);
});
test('retries 为 0：只调用一次', async () => {
  let n = 0;
  await assert.rejects(retry(async () => { n++; throw new Error('x'); }, { retries: 0, delayMs: 1 }), /x/);
  assert.equal(n, 1);
});
test('重试之间会等待 delayMs', async () => {
  const t0 = Date.now();
  await assert.rejects(retry(async () => { throw new Error('x'); }, { retries: 2, delayMs: 30 }));
  assert.ok(Date.now() - t0 >= 55, '两次重试之间应该共等待约 60 毫秒');
});

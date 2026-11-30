import test from 'node:test';
import assert from 'node:assert/strict';
import { sleep } from '../src/sleep.ts';

test('sleep 之后才返回', async () => {
  const t0 = Date.now();
  await sleep(20);
  assert.ok(Date.now() - t0 >= 15);
});

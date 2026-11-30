import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAll } from '../src/load.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('结果顺序和 ids 一致，即使先发出的请求更慢', async () => {
  const fetchOne = async (id: number) => {
    await sleep(id === 1 ? 30 : 1);
    return 'v' + id;
  };
  assert.deepEqual(await loadAll([1, 2, 3], fetchOne), ['v1', 'v2', 'v3']);
});

test('其中一个失败，整体失败', async () => {
  const fetchOne = async (id: number) => {
    if (id === 2) throw new Error('坏了 2');
    return 'v' + id;
  };
  await assert.rejects(() => loadAll([1, 2, 3], fetchOne), /坏了 2/);
});

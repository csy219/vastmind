import test from 'node:test';
import assert from 'node:assert/strict';
import { paginate } from '../src/paginate.ts';

const xs = [1, 2, 3, 4, 5];

test('第 1、2、3 页', () => {
  assert.deepEqual(paginate(xs, 1, 2), [1, 2]);
  assert.deepEqual(paginate(xs, 2, 2), [3, 4]);
  assert.deepEqual(paginate(xs, 3, 2), [5]);
});
test('超出最后一页返回空', () => assert.deepEqual(paginate(xs, 4, 2), []));
test('每页比总数大', () => assert.deepEqual(paginate(xs, 1, 10), [1, 2, 3, 4, 5]));

import test from 'node:test';
import assert from 'node:assert/strict';
import { sortNumbers } from '../src/sort.ts';

test('多位数按数值排', () => assert.deepEqual(sortNumbers([10, 9, 1]), [1, 9, 10]));
test('负数', () => assert.deepEqual(sortNumbers([-1, -10, 5]), [-10, -1, 5]));
test('不修改传入的数组', () => {
  const xs = [3, 1, 2];
  sortNumbers(xs);
  assert.deepEqual(xs, [3, 1, 2]);
});

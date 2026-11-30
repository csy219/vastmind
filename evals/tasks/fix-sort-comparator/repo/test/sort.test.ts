import test from 'node:test';
import assert from 'node:assert/strict';
import { sortNumbers } from '../src/sort.ts';

test('空数组', () => assert.deepEqual(sortNumbers([]), []));
test('个位数', () => assert.deepEqual(sortNumbers([3, 1, 2]), [1, 2, 3]));

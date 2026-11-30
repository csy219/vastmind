import test from 'node:test';
import assert from 'node:assert/strict';
import { paginate } from '../src/paginate.ts';

test('空列表', () => assert.deepEqual(paginate([], 1, 10), []));
test('页码超出范围', () => assert.deepEqual(paginate([1, 2, 3], 5, 10), []));

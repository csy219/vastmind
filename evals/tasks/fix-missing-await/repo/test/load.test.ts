import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAll } from '../src/load.ts';

test('空列表', async () => assert.deepEqual(await loadAll([], async () => 'x'), []));

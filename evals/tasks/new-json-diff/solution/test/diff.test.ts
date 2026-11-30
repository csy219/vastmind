import test from 'node:test';
import assert from 'node:assert/strict';
import { diff } from '../src/diff.ts';

test('相同', () => assert.deepEqual(diff({ a: 1 }, { a: 1 }), []));

import test from 'node:test';
import assert from 'node:assert/strict';
import { makeOptions } from '../src/options.ts';

test('带 tags 和 limit', () => {
  const o = makeOptions({ tags: ['a'], limit: 5 });
  assert.deepEqual(o.tags, ['a']);
  assert.equal(o.limit, 5);
});

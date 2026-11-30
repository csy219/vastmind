import test from 'node:test';
import assert from 'node:assert/strict';
import { LRUCache } from '../src/lru.ts';

test('读写', () => {
  const c = new LRUCache<string, number>(1);
  c.set('a', 1);
  assert.equal(c.get('a'), 1);
});

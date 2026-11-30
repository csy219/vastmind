import test from 'node:test';
import assert from 'node:assert/strict';
import { LRUCache } from '../src/lru.ts';

test('基本读写和 size', () => {
  const c = new LRUCache<string, number>(2);
  c.set('a', 1);
  c.set('b', 2);
  assert.equal(c.get('a'), 1);
  assert.equal(c.size, 2);
  assert.equal(c.get('x'), undefined);
});
test('超过容量淘汰最久没用的', () => {
  const c = new LRUCache<string, number>(2);
  c.set('a', 1);
  c.set('b', 2);
  c.set('c', 3);
  assert.equal(c.has('a'), false);
  assert.equal(c.has('b'), true);
  assert.equal(c.has('c'), true);
});
test('get 会刷新使用顺序', () => {
  const c = new LRUCache<string, number>(2);
  c.set('a', 1);
  c.set('b', 2);
  c.get('a');
  c.set('c', 3);
  assert.equal(c.has('a'), true);
  assert.equal(c.has('b'), false);
});
test('更新也算最近使用，且不增加条目数', () => {
  const c = new LRUCache<string, number>(2);
  c.set('a', 1);
  c.set('b', 2);
  c.set('a', 10);
  assert.equal(c.size, 2);
  c.set('c', 3);
  assert.equal(c.get('a'), 10);
  assert.equal(c.has('b'), false);
});
test('has 不刷新使用顺序', () => {
  const c = new LRUCache<string, number>(2);
  c.set('a', 1);
  c.set('b', 2);
  c.has('a');
  c.set('c', 3);
  assert.equal(c.has('a'), false);
});
test('容量为 1', () => {
  const c = new LRUCache<number, number>(1);
  c.set(1, 1);
  c.set(2, 2);
  assert.equal(c.has(1), false);
  assert.equal(c.get(2), 2);
});
test('非法容量抛 RangeError', () => {
  assert.throws(() => new LRUCache(0), RangeError);
  assert.throws(() => new LRUCache(1.5), RangeError);
});

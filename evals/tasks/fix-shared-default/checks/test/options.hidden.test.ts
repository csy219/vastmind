import test from 'node:test';
import assert from 'node:assert/strict';
import { makeOptions } from '../src/options.ts';

test('第二次调用不带上第一次的内容', () => {
  makeOptions({ tags: ['a'], limit: 5 });
  const second = makeOptions();
  assert.deepEqual(second.tags, []);
  assert.equal(second.limit, 10);
});

test('每次返回不同的对象，改它不影响后面', () => {
  const a = makeOptions();
  a.tags.push('脏');
  a.limit = 99;
  const b = makeOptions();
  assert.notEqual(a, b);
  assert.deepEqual(b.tags, []);
  assert.equal(b.limit, 10);
});

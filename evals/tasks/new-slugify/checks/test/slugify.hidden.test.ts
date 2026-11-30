import test from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../src/slugify.ts';

test('例子', () => {
  assert.equal(slugify('Hello, World!'), 'hello-world');
  assert.equal(slugify('  A__B  '), 'a-b');
  assert.equal(slugify('你好'), 'n-a');
});
test('数字和连续分隔符', () => {
  assert.equal(slugify('Node 22 -- Fast!!'), 'node-22-fast');
  assert.equal(slugify('a---b'), 'a-b');
});
test('中文夹在英文中间只当分隔符', () => assert.equal(slugify('abc 测试 def'), 'abc-def'));
test('空串和纯符号', () => {
  assert.equal(slugify(''), 'n-a');
  assert.equal(slugify('!!!'), 'n-a');
});
test('已经是 slug 的保持不变', () => assert.equal(slugify('already-a-slug'), 'already-a-slug'));

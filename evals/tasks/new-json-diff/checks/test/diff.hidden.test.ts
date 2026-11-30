import test from 'node:test';
import assert from 'node:assert/strict';
import { diff } from '../src/diff.ts';

test('相同的值没有差异', () => assert.deepEqual(diff({ a: 1, b: [1, 2] }, { a: 1, b: [1, 2] }), []));
test('对象的增删改，路径用点号，结果排序', () => {
  assert.deepEqual(diff({ a: 1, b: 2, c: 3 }, { a: 1, b: 5, d: 4 }), [
    { path: 'b', type: 'changed' },
    { path: 'c', type: 'removed' },
    { path: 'd', type: 'added' },
  ]);
});
test('嵌套对象', () => {
  assert.deepEqual(diff({ user: { name: 'A', age: 1 } }, { user: { name: 'B', age: 1 } }), [
    { path: 'user.name', type: 'changed' },
  ]);
});
test('数组按下标比较', () => {
  assert.deepEqual(diff({ tags: ['x', 'y'] }, { tags: ['x', 'z', 'w'] }), [
    { path: 'tags.1', type: 'changed' },
    { path: 'tags.2', type: 'added' },
  ]);
});
test('类型不同算 changed', () => assert.deepEqual(diff({ a: 1 }, { a: '1' }), [{ path: 'a', type: 'changed' }]));
test('原始值之间', () => {
  assert.deepEqual(diff(1, 2), [{ path: '', type: 'changed' }]);
  assert.deepEqual(diff('a', 'a'), []);
});
test('null 和对象', () => assert.deepEqual(diff({ a: null }, { a: { b: 1 } }), [{ path: 'a', type: 'changed' }]));

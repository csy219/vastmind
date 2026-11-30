import test from 'node:test';
import assert from 'node:assert/strict';
import { TodoList } from '../src/todo.ts';

test('add 返回从 1 递增的 id，list 按 id 升序', () => {
  const t = new TodoList();
  assert.equal(t.add('买牛奶'), 1);
  assert.equal(t.add('写代码'), 2);
  assert.deepEqual(t.list().map((x) => x.id), [1, 2]);
});
test('title 去掉首尾空格', () => {
  const t = new TodoList();
  t.add('  洗碗  ');
  assert.equal(t.list()[0]!.title, '洗碗');
});
test('空标题抛错', () => {
  const t = new TodoList();
  assert.throws(() => t.add('   '), Error);
  assert.throws(() => t.add(''), Error);
});
test('complete 标记完成，filter 过滤', () => {
  const t = new TodoList();
  t.add('a');
  t.add('b');
  t.complete(1);
  assert.deepEqual(t.list('done').map((x) => x.id), [1]);
  assert.deepEqual(t.list('open').map((x) => x.id), [2]);
  assert.equal(t.list('all').length, 2);
  assert.equal(t.list('all')[0]!.done, true);
});
test('complete 不存在的 id 抛错', () => {
  const t = new TodoList();
  assert.throws(() => t.complete(99), Error);
});
test('id 不会因为完成而复用', () => {
  const t = new TodoList();
  t.add('a');
  t.complete(1);
  assert.equal(t.add('b'), 2);
});

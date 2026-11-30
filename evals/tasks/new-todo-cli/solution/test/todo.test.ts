import test from 'node:test';
import assert from 'node:assert/strict';
import { TodoList } from '../src/todo.ts';

test('add 和 list', () => {
  const t = new TodoList();
  assert.equal(t.add('a'), 1);
  assert.equal(t.list().length, 1);
});

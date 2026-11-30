import test from 'node:test';
import assert from 'node:assert/strict';
import { greet, timeout } from '../src/app.ts';

test('自定义问候语', () => assert.equal(greet('小明', '你好'), '你好, 小明!'));
test('默认问候语', () => {
  assert.equal(greet('A'), 'Hello, A!');
  assert.equal(greet('A', undefined), 'Hello, A!');
});
test('timeout 仍然导出', () => assert.equal(timeout, 5000));

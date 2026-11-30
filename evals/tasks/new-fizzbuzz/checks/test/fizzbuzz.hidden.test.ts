import test from 'node:test';
import assert from 'node:assert/strict';
import { fizzbuzz } from '../src/fizzbuzz.ts';

test('1 到 15', () => {
  assert.deepEqual(fizzbuzz(15), ['1', '2', 'Fizz', '4', 'Buzz', 'Fizz', '7', '8', 'Fizz', 'Buzz', '11', 'Fizz', '13', '14', 'FizzBuzz']);
});
test('n = 1', () => assert.deepEqual(fizzbuzz(1), ['1']));
test('n 小于 1 返回空数组', () => {
  assert.deepEqual(fizzbuzz(0), []);
  assert.deepEqual(fizzbuzz(-3), []);
});
test('n 不是整数抛 RangeError', () => assert.throws(() => fizzbuzz(2.5), RangeError));

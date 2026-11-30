import test from 'node:test';
import assert from 'node:assert/strict';
import { fizzbuzz } from '../src/fizzbuzz.ts';

test('前五个', () => assert.deepEqual(fizzbuzz(5), ['1', '2', 'Fizz', '4', 'Buzz']));

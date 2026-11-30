import test from 'node:test';
import assert from 'node:assert/strict';
import { capitalize, truncate } from '../src/strings.ts';

test('capitalize', () => {
  assert.equal(capitalize('abc'), 'Abc');
  assert.equal(capitalize(''), '');
});
test('truncate', () => {
  assert.equal(truncate('abc', 5), 'abc');
  assert.equal(truncate('abcdef', 4), 'abc…');
});

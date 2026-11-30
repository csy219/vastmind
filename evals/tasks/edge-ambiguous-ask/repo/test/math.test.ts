import test from 'node:test';
import assert from 'node:assert/strict';
import { add } from '../src/a.ts';
import { mul } from '../src/b.ts';

test('add', () => assert.equal(add(1, 2), 3));
test('mul', () => assert.equal(mul(2, 3), 6));

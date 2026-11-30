import test from 'node:test';
import assert from 'node:assert/strict';
import { greet } from '../src/app.ts';

test('默认问候', () => assert.equal(greet('A'), 'Hello, A!'));

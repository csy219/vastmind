import test from 'node:test';
import assert from 'node:assert/strict';
import { highlight } from '../src/highlight.ts';

test('普通文字', () => assert.equal(highlight('Hello hello', 'hello'), '[Hello] [hello]'));
test('空词不处理', () => assert.equal(highlight('abc', ''), 'abc'));

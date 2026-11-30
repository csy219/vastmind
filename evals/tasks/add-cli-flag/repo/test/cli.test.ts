import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../src/cli.ts';

test('默认输出文字清单', () => assert.equal(run([]), 'apple: 3\npear: 0'));

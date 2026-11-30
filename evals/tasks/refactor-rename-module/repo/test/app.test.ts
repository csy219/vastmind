import test from 'node:test';
import assert from 'node:assert/strict';
import { title } from '../src/a.ts';
import { preview } from '../src/b.ts';
import { card } from '../src/c.ts';

test('title', () => assert.equal(title('  hello'), 'Hello'));
test('preview', () => assert.equal(preview('abcdefghijklmnop'), 'abcdefghi…'));
test('card', () => assert.equal(card('abcdefghijklmnop'), 'Abcdefg…'));

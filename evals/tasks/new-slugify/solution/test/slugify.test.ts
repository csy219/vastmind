import test from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../src/slugify.ts';

test('基本', () => assert.equal(slugify('Hello World'), 'hello-world'));

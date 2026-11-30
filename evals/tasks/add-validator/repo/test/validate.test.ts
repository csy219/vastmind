import test from 'node:test';
import assert from 'node:assert/strict';
import { isEmail } from '../src/validate.ts';

test('合法邮箱', () => assert.equal(isEmail('a@b.co'), true));
test('非法邮箱', () => assert.equal(isEmail('a@b'), false));

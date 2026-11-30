import test from 'node:test';
import assert from 'node:assert/strict';
import { isEmail, isPhoneCN } from '../src/validate.ts';

test('合法号码', () => {
  for (const s of ['13800138000', '138-0013-8000', '138 0013 8000', '+8613800138000', '+86 138 0013 8000', '8613912345678', '19987654321']) {
    assert.equal(isPhoneCN(s), true, s);
  }
});
test('非法号码', () => {
  for (const s of ['', '1380013800', '138001380000', '23800138000', '12800138000', '13800138oo0', '+85213800138000', 'abc']) {
    assert.equal(isPhoneCN(s), false, s);
  }
});
test('isEmail 没被改坏', () => assert.equal(isEmail('a@b.co'), true));

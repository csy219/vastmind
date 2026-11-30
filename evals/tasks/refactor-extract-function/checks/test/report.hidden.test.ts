import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAdmin, formatUser } from '../src/report.ts';

test('名字比 12 个字符长时不截断', () => {
  const u = { name: 'abcdefghijklmnop', role: 'x', logins: 1 };
  assert.equal(formatUser(u), 'abcdefghijklmnop|x       |   1');
});
test('登录次数超过 4 位时不截断', () => {
  assert.equal(formatAdmin({ name: 'a', role: 'r', logins: 12345 }), 'a           |r       |12345|*');
});
test('空名字', () => assert.equal(formatUser({ name: '', role: '', logins: 0 }), ' '.repeat(12) + '|' + ' '.repeat(8) + '|   0'));

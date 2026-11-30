import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAdmin, formatUser } from '../src/report.ts';

const ann = { name: 'ann', role: 'admin', logins: 3 };

test('formatUser', () => assert.equal(formatUser(ann), 'ann'.padEnd(12) + '|' + 'admin'.padEnd(8) + '|' + '   3'));
test('formatAdmin 末尾多一个 |*', () => assert.equal(formatAdmin(ann), 'ann'.padEnd(12) + '|' + 'admin'.padEnd(8) + '|' + '   3|*'));

import test from 'node:test';
import assert from 'node:assert/strict';
import { addMonths } from '../src/dates.ts';

test('普通日期加一个月', () => {
  const r = addMonths(new Date(2024, 4, 15), 1);
  assert.equal(r.getMonth(), 5);
  assert.equal(r.getDate(), 15);
});

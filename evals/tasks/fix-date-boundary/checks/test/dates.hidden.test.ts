import test from 'node:test';
import assert from 'node:assert/strict';
import { addMonths } from '../src/dates.ts';

const ymd = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];

test('1 月 31 日加 1 个月：平年 2 月 28 日', () => assert.deepEqual(ymd(addMonths(new Date(2023, 0, 31), 1)), [2023, 2, 28]));
test('1 月 31 日加 1 个月：闰年 2 月 29 日', () => assert.deepEqual(ymd(addMonths(new Date(2024, 0, 31), 1)), [2024, 2, 29]));
test('3 月 31 日加 1 个月是 4 月 30 日', () => assert.deepEqual(ymd(addMonths(new Date(2024, 2, 31), 1)), [2024, 4, 30]));
test('跨年', () => assert.deepEqual(ymd(addMonths(new Date(2023, 11, 15), 2)), [2024, 2, 15]));
test('减月份', () => assert.deepEqual(ymd(addMonths(new Date(2024, 2, 31), -1)), [2024, 2, 29]));
test('加 0 个月不变', () => assert.deepEqual(ymd(addMonths(new Date(2024, 4, 31), 0)), [2024, 5, 31]));
test('不改传入的日期对象', () => {
  const d = new Date(2024, 0, 31);
  addMonths(d, 1);
  assert.deepEqual(ymd(d), [2024, 1, 31]);
});

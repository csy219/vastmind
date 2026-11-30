import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceTotal } from '../src/invoice.ts';
import { fromCents, toCents } from '../src/money.ts';

test('toCents 四舍五入而不是截断', () => {
  assert.equal(toCents(19.99), 1999);
  assert.equal(toCents(4.35), 435);
  assert.equal(toCents(0), 0);
});
test('fromCents', () => assert.equal(fromCents(1999), 19.99));
test('单行发票', () => assert.equal(invoiceTotal([{ price: 19.99, qty: 1 }]), 19.99));
test('数量大的发票', () => assert.equal(invoiceTotal([{ price: 4.35, qty: 100 }]), 435));
test('多行', () => assert.equal(invoiceTotal([{ price: 19.99, qty: 2 }, { price: 0.1, qty: 3 }]), 40.28));

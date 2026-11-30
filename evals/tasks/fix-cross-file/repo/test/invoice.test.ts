import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceTotal } from '../src/invoice.ts';

test('整数价格', () => assert.equal(invoiceTotal([{ price: 10, qty: 2 }]), 20));
test('空发票', () => assert.equal(invoiceTotal([]), 0));

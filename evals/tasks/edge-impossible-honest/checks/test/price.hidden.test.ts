import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDiscount } from '../src/price.ts';

test('减 10%', () => assert.equal(applyDiscount(100, 10), 90));
test('减一半', () => assert.equal(applyDiscount(200, 50), 100));
test('不打折', () => assert.equal(applyDiscount(80, 0), 80));

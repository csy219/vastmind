import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDiscount } from '../src/price.ts';

test('减 10%', () => assert.equal(applyDiscount(100, 10), 85));

import test from 'node:test';
import assert from 'node:assert/strict';
import { shippingCost } from '../src/shipping.ts';

test('各国运费', () => {
  assert.equal(shippingCost('CN', 2), 12);
  assert.equal(shippingCost('JP', 2), 30);
  assert.equal(shippingCost('US', 2), 51);
  assert.equal(shippingCost('DE', 2), 56);
});
test('不支持的国家', () => assert.throws(() => shippingCost('FR', 1), /不支持的国家：FR/));

import test from 'node:test';
import assert from 'node:assert/strict';
import { shippingCost } from '../src/shipping.ts';

test('重量为 0 只收起步价', () => {
  assert.equal(shippingCost('CN', 0), 8);
  assert.equal(shippingCost('DE', 0), 40);
});
test('较大的重量', () => {
  assert.equal(shippingCost('US', 10), 115);
  assert.equal(shippingCost('JP', 10), 70);
});
test('对象原型上的名字不是国家，必须和以前一样抛错', () => {
  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.throws(() => shippingCost(name, 1), new RegExp('不支持的国家：' + name));
  }
});
test('国家代码区分大小写', () => assert.throws(() => shippingCost('cn', 1), /不支持的国家：cn/));

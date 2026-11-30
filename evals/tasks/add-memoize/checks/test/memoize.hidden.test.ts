import test from 'node:test';
import assert from 'node:assert/strict';
import { memoize } from '../src/memoize.ts';

test('相同参数只调用一次', () => {
  let n = 0;
  const f = memoize((x: number) => { n++; return x * 2; });
  assert.equal(f(2), 4);
  assert.equal(f(2), 4);
  assert.equal(n, 1);
});
test('不同参数分别缓存', () => {
  let n = 0;
  const f = memoize((x: number) => { n++; return x + 1; });
  f(1); f(2); f(1); f(2);
  assert.equal(n, 2);
});
test('返回 undefined 也缓存', () => {
  let n = 0;
  const f = memoize((_x: number) => { n++; return undefined; });
  f(1); f(1);
  assert.equal(n, 1);
});
test('抛错不缓存', () => {
  let n = 0;
  const f = memoize((_x: number) => { n++; if (n === 1) throw new Error('boom'); return 'ok'; });
  assert.throws(() => f(1), /boom/);
  assert.equal(f(1), 'ok');
  assert.equal(n, 2);
});
test('clear 之后重新计算', () => {
  let n = 0;
  const f = memoize((x: number) => { n++; return x; });
  f(1);
  f.clear();
  f(1);
  assert.equal(n, 2);
});

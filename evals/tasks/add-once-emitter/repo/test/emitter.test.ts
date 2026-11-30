import test from 'node:test';
import assert from 'node:assert/strict';
import { Emitter } from '../src/emitter.ts';

test('on 和 emit', () => {
  const e = new Emitter();
  const got: unknown[] = [];
  e.on('x', (v) => got.push(v));
  e.emit('x', 1);
  e.emit('x', 2);
  assert.deepEqual(got, [1, 2]);
});
test('off 之后不再触发', () => {
  const e = new Emitter();
  let n = 0;
  const f = () => { n++; };
  e.on('x', f);
  e.off('x', f);
  e.emit('x');
  assert.equal(n, 0);
});

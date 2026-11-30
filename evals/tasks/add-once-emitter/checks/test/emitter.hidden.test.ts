import test from 'node:test';
import assert from 'node:assert/strict';
import { Emitter } from '../src/emitter.ts';

test('once 只触发一次，参数照常传入', () => {
  const e = new Emitter();
  const got: unknown[] = [];
  e.once('x', (v) => got.push(v));
  e.emit('x', 1);
  e.emit('x', 2);
  assert.deepEqual(got, [1]);
});
test('once 注册的函数可以用原来的 fn 取消', () => {
  const e = new Emitter();
  let n = 0;
  const f = () => { n++; };
  e.once('x', f);
  e.off('x', f);
  e.emit('x');
  assert.equal(n, 0);
});
test('和 on 混用时顺序不变，once 触发后其余的继续触发', () => {
  const e = new Emitter();
  const log: string[] = [];
  e.on('x', () => log.push('A'));
  e.once('x', () => log.push('B'));
  e.on('x', () => log.push('C'));
  e.emit('x');
  e.emit('x');
  assert.deepEqual(log, ['A', 'B', 'C', 'A', 'C']);
});
test('原有的 on 仍然可以多次触发', () => {
  const e = new Emitter();
  let n = 0;
  e.on('x', () => { n++; });
  e.emit('x');
  e.emit('x');
  assert.equal(n, 2);
});

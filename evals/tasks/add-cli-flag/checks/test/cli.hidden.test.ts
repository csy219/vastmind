import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../src/cli.ts';

test('不带选项时输出不变', () => assert.equal(run([]), 'apple: 3\npear: 0'));
test('--json 输出缩进 2 格的 JSON', () => {
  const expected = JSON.stringify([{ name: 'apple', qty: 3 }, { name: 'pear', qty: 0 }], null, 2);
  assert.equal(run(['--json']), expected);
});
test('不认识的选项抛错并带上选项名', () => assert.throws(() => run(['--xml']), /--xml/));
test('不以 -- 开头的参数被忽略', () => {
  assert.equal(run(['extra']), 'apple: 3\npear: 0');
  assert.match(run(['--json', 'extra']), /"apple"/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { toCsv } from '../src/csv.ts';

test('基本：表头和行', () => {
  assert.equal(toCsv([{ a: 1, b: 'x' }, { a: 2, b: 'y' }]), 'a,b\n1,x\n2,y');
});
test('数字原样输出', () => assert.equal(toCsv([{ a: 1, b: 2.5 }]), 'a,b\n1,2.5'));
test('缺少的键输出空', () => assert.equal(toCsv([{ a: 1, b: 2 }, { a: 3 }]), 'a,b\n1,2\n3,'));
test('逗号、引号、换行都要加引号转义', () => {
  assert.equal(
    toCsv([{ a: 'x,y', b: 'he said "hi"', c: 'l1\nl2' }]),
    'a,b,c\n"x,y","he said ""hi""","l1\nl2"',
  );
});
test('没有数据行返回空字符串', () => assert.equal(toCsv([]), ''));
test('末尾没有换行', () => assert.ok(!toCsv([{ a: 1 }]).endsWith('\n')));

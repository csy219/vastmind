import test from 'node:test';
import assert from 'node:assert/strict';
import { highlight } from '../src/highlight.ts';

test('带括号', () => assert.equal(highlight('x a(b y', 'a(b'), 'x [a(b] y'));
test('带加号，不区分大小写', () => assert.equal(highlight('c++ and C++', 'c++'), '[c++] and [C++]'));
test('点号只匹配点号', () => assert.equal(highlight('a.b', '.'), 'a[.]b'));
test('方括号和反斜杠', () => assert.equal(highlight('p[0]\\q', '[0]'), 'p[[0]]\\q'));
test('星号和问号', () => assert.equal(highlight('what? *ok*', '?'), 'what[?] *ok*'));

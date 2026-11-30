import test from 'node:test';
import assert from 'node:assert/strict';
import { displayName } from '../src/user.ts';

test('没有 profile', () => assert.equal(displayName({ id: 1 }), '匿名'));
test('profile 是空对象', () => assert.equal(displayName({ id: 1, profile: {} }), '匿名'));
test('只有昵称', () => assert.equal(displayName({ id: 1, profile: { nick: '阿花' } }), '阿花'));
test('昵称优先于名字', () => assert.equal(displayName({ id: 1, profile: { nick: 'n', name: 'm' } }), 'n'));

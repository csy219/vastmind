import test from 'node:test';
import assert from 'node:assert/strict';
import { displayName } from '../src/user.ts';

test('有昵称', () => assert.equal(displayName({ id: 1, profile: { nick: '小明', name: '明' } }), '小明'));
test('只有名字', () => assert.equal(displayName({ id: 2, profile: { name: '明' } }), '明'));

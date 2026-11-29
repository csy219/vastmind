import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRedactor } from '../src/storage/redact.js';
import { Store } from '../src/storage/store.js';

let dir: string;
let store: Store;
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'vm-chain-')));
  store = Store.open(path.join(dir, 'v.db'), createRedactor());
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const textOf = (m: { content: unknown[] }) => (m.content[0] as { text: string }).text;

describe('任务链（交互模式）', () => {
  it('沿 parent_id 链读取对话：祖先在前，新消息只追加到自己名下', () => {
    const a = store.createSession({ workspaceRoot: '/ws', task: '1', mode: 'default' });
    store.appendMessage(a, { role: 'user', content: [{ type: 'text', text: 'A' }] });
    const b = store.createSession({ workspaceRoot: '/ws', task: '2', mode: 'default', parentId: a });
    store.appendMessage(b, { role: 'user', content: [{ type: 'text', text: 'B' }] });
    const c = store.createSession({ workspaceRoot: '/ws', task: '3', mode: 'default', parentId: b });
    store.appendMessage(c, { role: 'user', content: [{ type: 'text', text: 'C' }] });

    expect(store.chainOf(c)).toEqual([a, b, c]);
    expect(store.loadMessages(c, { withAncestors: true }).map(textOf)).toEqual(['A', 'B', 'C']);
    expect(store.loadMessages(c).map(textOf)).toEqual(['C']);
  });

  it('没有 parent 的会话，链就是它自己', () => {
    const a = store.createSession({ workspaceRoot: '/ws', task: '1', mode: 'default' });
    expect(store.chainOf(a)).toEqual([a]);
  });
});

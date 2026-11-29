import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDb } from '../src/storage/db.js';
import { createRecorder } from '../src/storage/recorder.js';
import { createRedactor } from '../src/storage/redact.js';
import { Store } from '../src/storage/store.js';

let dir: string, file: string;
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'vm-db-')));
  file = path.join(dir, 'vastmind.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const open = () => Store.open(file, createRedactor(['sk-live-secret-value-1']));

describe('迁移', () => {
  it('重复打开不报错，版本号保持', () => {
    openDb(file).close();
    const db = openDb(file);
    const v = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string };
    expect(v.value).toBe('3');
    db.close();
  });
});

describe('Store', () => {
  it('会话、消息按顺序存取并还原', () => {
    const s = open();
    const id = s.createSession({ workspaceRoot: '/ws', task: '修 bug', mode: 'default' });
    s.appendMessage(id, { role: 'user', content: [{ type: 'text', text: '修 bug' }] });
    s.appendMessage(id, { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'read', input: { path: 'a.ts' } }] });
    s.appendMessage(id, { role: 'user', content: [{ type: 'tool_result', toolUseId: 'c1', content: 'x', isError: false }] });
    expect(s.loadMessages(id).map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(s.loadMessages(id)[1]!.content[0]).toMatchObject({ type: 'tool_use', name: 'read' });
    s.close();
  });

  it('密钥在消息、事件、任务和摘要里都被脱敏，落库后的 JSON 仍然合法', () => {
    const s = open();
    const id = s.createSession({ workspaceRoot: '/ws', task: '用 sk-live-secret-value-1 调接口', mode: 'default' });
    s.appendMessage(id, { role: 'user', content: [{ type: 'text', text: 'key=sk-live-secret-value-1 "x"' }] });
    s.appendEvent(id, { type: 'tool_started', id: 'c1', name: 'run', input: { command: 'echo sk-live-secret-value-1' } });
    s.finishSession(id, {
      status: 'completed', summary: '用了 sk-live-secret-value-1', steps: 1, usage: { inputTokens: 1, outputTokens: 2 },
    });

    const all = JSON.stringify([s.getSession(id), s.loadMessages(id), s.loadEvents(id)]);
    expect(all).not.toContain('sk-live-secret-value-1');
    expect(all).toContain('[已脱敏]');
    s.close();
  });

  it('两个连接交替写同一个会话，序号不重复', () => {
    const a = open();
    const id = a.createSession({ workspaceRoot: '/ws', task: 't', mode: 'default' });
    const b = open();
    for (let i = 0; i < 5; i++) {
      a.appendEvent(id, { type: 'gate_blocked', reason: `a${i}` });
      b.appendEvent(id, { type: 'gate_blocked', reason: `b${i}` });
    }
    expect(a.loadEvents(id).map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    a.close();
    b.close();
  });

  it('按工作区列出会话，最新的在前', () => {
    const s = open();
    const a = s.createSession({ workspaceRoot: '/ws1', task: '1', mode: 'default' });
    const b = s.createSession({ workspaceRoot: '/ws1', task: '2', mode: 'default' });
    s.createSession({ workspaceRoot: '/ws2', task: '3', mode: 'default' });
    expect(s.listSessions({ workspaceRoot: '/ws1' }).map((r) => r.id)).toEqual([b, a]);
    s.close();
  });
});

describe('createRecorder', () => {
  it('不记录 text_delta；run_finished 把会话状态改成最终状态', () => {
    const s = open();
    const id = s.createSession({ workspaceRoot: '/ws', task: 't', mode: 'default' });
    const rec = createRecorder(s, id);
    expect(s.getSession(id)!.status).toBe('running');
    rec.onEvent({ type: 'text_delta', text: '你好' });
    rec.onEvent({
      type: 'run_finished', status: 'completed', summary: 'ok', changedFiles: [], checks: [],
      usage: { inputTokens: 5, outputTokens: 6 }, steps: 2,
    });
    expect(s.loadEvents(id).map((e) => e.type)).toEqual(['run_finished']);
    expect(s.getSession(id)).toMatchObject({
      status: 'completed', steps: 2, input_tokens: 5, output_tokens: 6, owner_pid: null,
    });
    s.close();
  });
});

describe('Store：进度与耗时', () => {
  it('setProgress 每步写入步数和耗时；收工时耗时不会被空值覆盖', () => {
    const s = open();
    const id = s.createSession({ workspaceRoot: '/ws', task: 't', mode: 'default' });
    s.setProgress(id, { steps: 3, elapsedMs: 12_345 });
    expect(s.getSession(id)).toMatchObject({ steps: 3, elapsed_ms: 12_345 });
    s.finishSession(id, { status: 'blocked', summary: 's', steps: 3, usage: { inputTokens: 1, outputTokens: 1 } });
    expect(s.getSession(id)!.elapsed_ms).toBe(12_345);
    s.close();
  });
});

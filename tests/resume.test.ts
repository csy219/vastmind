import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describeEffect } from '../src/core/effects.js';
import { planResume } from '../src/core/resume.js';
import type { ContentBlock } from '../src/model/types.js';
import { createRedactor } from '../src/storage/redact.js';
import { Store } from '../src/storage/store.js';
import { makeSandbox, type Sandbox } from './helpers.js';

type Use = Extract<ContentBlock, { type: 'tool_use' }>;
let sb: Sandbox, store: Store;
beforeEach(() => {
  sb = makeSandbox();
  store = Store.open(path.join(sb.base, 'v.db'), createRedactor());
  writeFileSync(sb.file('a.ts'), 'const x = 1;\n');
});
afterEach(() => {
  store.close();
  sb.cleanup();
});

const patchInput = { path: 'a.ts', oldText: 'x = 1', newText: 'x = 2' };
const patchUse: Use = { type: 'tool_use', id: 'c1', name: 'patch', input: patchInput };

/** 构造「assistant 发出了一个工具调用，动作已登记为 running，进程随后死掉」的会话。 */
function crashedSession(use: Use, pid?: number) {
  const sid = store.createSession({ workspaceRoot: sb.root, task: 't', mode: 'default' });
  store.appendMessage(sid, { role: 'user', content: [{ type: 'text', text: 't' }] });
  store.appendMessage(sid, { role: 'assistant', content: [use] });
  const eff = describeEffect(use.name, use.input, sb.root);
  const a = store.startAction({
    sessionId: sid, callId: use.id, tool: use.name, input: use.input, preHash: eff.pre, expectHash: eff.expect,
  });
  if (pid) store.setActionPid(a, pid);
  return { sid, actionId: a, session: () => store.getSession(sid)! };
}
const lastResult = (sid: string) => {
  const m = store.loadMessages(sid);
  return m[m.length - 1]!.content[0] as Extract<ContentBlock, { type: 'tool_result' }>;
};

describe('planResume：中断时刻的核对', () => {
  it('补丁已经写入、回执还没记：确认已应用，不重复执行', async () => {
    const { sid, session } = crashedSession(patchUse);
    await sb.call('patch', patchInput); // 模拟进程在写入之后才死掉
    const plan = await planResume(store, session(), sb.root, null);
    expect(lastResult(sid)).toMatchObject({ isError: false, content: expect.stringContaining('已应用') });
    expect(store.actionsOf(sid)[0]!.state).toBe('done');
    expect(plan.changed).toEqual(['a.ts']);
    expect(sb.text('a.ts')).toBe('const x = 2;\n'); // 没有被再改一次
  });

  it('补丁还没写入：告诉模型未生效，让它重新发起', async () => {
    const { sid, session } = crashedSession(patchUse);
    const plan = await planResume(store, session(), sb.root, null);
    expect(lastResult(sid)).toMatchObject({ isError: true, content: expect.stringContaining('未生效') });
    expect(store.actionsOf(sid)[0]!.state).toBe('failed');
    expect(plan.changed).toEqual([]);
  });

  it('文件被改成别的内容：状态不明，要求重新读取', async () => {
    const { sid, session } = crashedSession(patchUse);
    writeFileSync(sb.file('a.ts'), 'something else');
    await planResume(store, session(), sb.root, null);
    expect(lastResult(sid)).toMatchObject({ isError: true, content: expect.stringContaining('状态不明') });
    expect(store.actionsOf(sid)[0]!.state).toBe('unknown');
  });

  it('命令被中断且进程已不在：提示结果未知，不让模型直接重跑', async () => {
    const use: Use = { type: 'tool_use', id: 'c1', name: 'run', input: { command: 'npm publish' } };
    const { sid, session } = crashedSession(use, 999_999_999);
    const plan = await planResume(store, session(), sb.root, null);
    expect(plan.blockers).toEqual([]);
    expect(lastResult(sid)).toMatchObject({ isError: true, content: expect.stringContaining('结果未知') });
  });

  it('命令的旧进程还活着：拦住恢复，并且不改动任何记录', async () => {
    const use: Use = { type: 'tool_use', id: 'c1', name: 'run', input: { command: 'npm start' } };
    const { sid, session } = crashedSession(use, process.pid); // 当前进程一定活着
    const before = store.loadMessages(sid).length;
    const plan = await planResume(store, session(), sb.root, null);
    expect(plan.blockers).toHaveLength(1);
    expect(store.loadMessages(sid)).toHaveLength(before);
    expect(store.actionsOf(sid)[0]!.state).toBe('running');
  });

  it('已完成的动作：把保存的结果原样带回', async () => {
    const use: Use = { type: 'tool_use', id: 'c1', name: 'read', input: { path: 'a.ts' } };
    const { sid, session, actionId } = crashedSession(use);
    store.finishAction(actionId, { status: 'ok', summary: '1\tconst x = 1;' });
    await planResume(store, session(), sb.root, null);
    expect(lastResult(sid)).toMatchObject({ isError: false, content: '1\tconst x = 1;' });
  });

  it('没有登记过的调用：说明未执行', async () => {
    const sid = store.createSession({ workspaceRoot: sb.root, task: 't', mode: 'default' });
    store.appendMessage(sid, { role: 'user', content: [{ type: 'text', text: 't' }] });
    store.appendMessage(sid, { role: 'assistant', content: [{ type: 'tool_use', id: 'c9', name: 'read', input: {} }] });
    await planResume(store, store.getSession(sid)!, sb.root, null);
    expect(lastResult(sid)).toMatchObject({ isError: true, content: expect.stringContaining('未执行') });
  });

  it('最后一条不是悬空的工具调用：不追加任何消息', async () => {
    const sid = store.createSession({ workspaceRoot: sb.root, task: 't', mode: 'default' });
    store.appendMessage(sid, { role: 'user', content: [{ type: 'text', text: 't' }] });
    store.appendMessage(sid, { role: 'assistant', content: [{ type: 'text', text: '好了' }] });
    const plan = await planResume(store, store.getSession(sid)!, sb.root, null);
    expect(plan.messages).toHaveLength(2);
  });
});

describe('planResume：验收门的初始状态', () => {
  function sessionWithPatchAndCheck(receiptFp: string) {
    const sid = store.createSession({ workspaceRoot: sb.root, task: 't', mode: 'default' });
    const p = store.startAction({ sessionId: sid, callId: 'p', tool: 'patch', input: patchInput, preHash: null, expectHash: null });
    store.finishAction(p, { status: 'ok', summary: 'ok' });
    const r = store.startAction({ sessionId: sid, callId: 'r', tool: 'run', input: { command: 'npm test' }, preHash: null, expectHash: null });
    store.finishAction(r, {
      status: 'ok', summary: 'exit=0', exitCode: 0,
      receipt: { command: 'npm test', fingerprintBefore: 'X', fingerprint: receiptFp },
    });
    return store.getSession(sid)!;
  }

  it('最新成功检查的指纹等于当前工作区：视为已验证', async () => {
    const plan = await planResume(store, sessionWithPatchAndCheck('T2'), sb.root, { fresh: async () => 'T2' });
    expect(plan.unverified).toBe(false);
  });

  it('检查之后代码又变了（指纹不同）：旧回执失效，视为未验证', async () => {
    const plan = await planResume(store, sessionWithPatchAndCheck('T2'), sb.root, { fresh: async () => 'T3' });
    expect(plan.unverified).toBe(true);
  });

  it('有改动却没有成功检查：未验证', async () => {
    const sid = store.createSession({ workspaceRoot: sb.root, task: 't', mode: 'default' });
    const p = store.startAction({ sessionId: sid, callId: 'p', tool: 'patch', input: patchInput, preHash: null, expectHash: null });
    store.finishAction(p, { status: 'ok', summary: 'ok' });
    expect((await planResume(store, store.getSession(sid)!, sb.root, { fresh: async () => 'T' })).unverified).toBe(true);
  });

  it('没有任何改动：不需要验证', async () => {
    const sid = store.createSession({ workspaceRoot: sb.root, task: 't', mode: 'default' });
    expect((await planResume(store, store.getSession(sid)!, sb.root, null)).unverified).toBe(false);
  });
});

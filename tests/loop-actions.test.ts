import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import type { ActionHooks, FingerprintSource } from '../src/core/actions.js';
import { runAgent } from '../src/core/loop.js';
import { DEFAULT_POLICY } from '../src/core/permission.js';
import type { Message } from '../src/model/types.js';
import { makeSandbox, ScriptedModel, yes, type Sandbox } from './helpers.js';

let sb: Sandbox;
beforeEach(() => {
  sb = makeSandbox();
  writeFileSync(sb.file('a.ts'), 'const x = 1;\n');
});
afterEach(() => sb.cleanup());

const read = { name: 'read', input: { path: 'a.ts' } };
const patch = { name: 'patch', input: { path: 'a.ts', oldText: 'x = 1', newText: 'x = 2' } };
const runOk = { name: 'run', input: { command: 'node -e "process.exit(0)"' } };

function hooks(log: string[]): ActionHooks {
  return {
    start: (i) => {
      log.push(`start:${i.tool}`);
      return `id-${log.length}`;
    },
    setPid: () => {},
    finish: (_id, r, extra) => {
      const fp = extra.receipt ? `${extra.receipt.fingerprintBefore}>${extra.receipt.fingerprint}` : '-';
      log.push(`finish:${r.status}:${fp}`);
    },
  };
}
const stubFp = (): FingerprintSource => ({ current: async () => 'B', fresh: async () => 'A', invalidate: () => {} });
const go = (model: ScriptedModel, extra: Partial<Parameters<typeof runAgent>[0]> = {}) =>
  runAgent({ model, systemPrompt: 's', ctx: sb.ctx, policy: DEFAULT_POLICY, approve: yes, task: 't', ...extra });

describe('动作登记', () => {
  it('动作在工具真正执行（含审批）之前登记', async () => {
    const log: string[] = [];
    await go(new ScriptedModel([{ calls: [read] }, { calls: [patch] }, { text: '好' }]), {
      actions: hooks(log),
      maxSteps: 4,
      approve: async () => {
        log.push('approve');
        return true;
      },
    });
    expect(log.slice(0, 5)).toEqual(['start:read', 'finish:ok:-', 'start:patch', 'approve', 'finish:ok:-']);
  });

  it('命令动作带检查前后的指纹回执', async () => {
    const log: string[] = [];
    await go(new ScriptedModel([{ calls: [runOk] }, { text: '好' }]), { actions: hooks(log), fingerprint: stubFp() });
    expect(log).toContain('finish:ok:B>A');
  });
});

describe('恢复时的预算与验收门', () => {
  it('沿用已经用掉的步数', async () => {
    const out = await go(new ScriptedModel([{ text: '完' }]), { initialSteps: 3, maxSteps: 3 });
    expect(out.status).toBe('blocked');
    expect(out.steps).toBe(3);
    const ok = await go(new ScriptedModel([{ text: '完' }]), { initialSteps: 3, maxSteps: 4 });
    expect(ok.status).toBe('completed');
    expect(ok.steps).toBe(4);
  });

  it('恢复时若有未验证的改动，直接收工会被拦回，补跑检查后才放行', async () => {
    const model = new ScriptedModel([{ text: '都好了' }, { calls: [runOk] }, { text: '验证过了' }]);
    const out = await go(model, { initialGate: { changed: ['a.ts'], unverified: true } });
    expect(out.status).toBe('completed');
    expect(out.steps).toBe(3);
    expect(out.changedFiles).toEqual(['a.ts']);
  });

  it('已有的对话原样交给模型，只有新消息才会被记录', async () => {
    const prior: Message[] = [
      { role: 'user', content: [{ type: 'text', text: '旧任务' }] },
      { role: 'assistant', content: [{ type: 'text', text: '做了一半' }] },
    ];
    const recorded: Message[] = [];
    const model = new ScriptedModel([{ text: '继续做完了' }]);
    await go(model, { initialMessages: prior, task: '继续', onMessage: (m) => recorded.push(m) });
    expect(model.requests[0]!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(recorded.map((m) => m.role)).toEqual(['user', 'assistant']); // 新增的「继续」和模型的回答
  });
});

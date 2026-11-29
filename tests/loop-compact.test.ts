import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import type { AgentEvent } from '../src/core/events.js';
import { runAgent } from '../src/core/loop.js';
import { DEFAULT_POLICY } from '../src/core/permission.js';
import type { ContentBlock, Message } from '../src/model/types.js';
import { makeSandbox, ScriptedModel, yes, type Sandbox } from './helpers.js';

let sb: Sandbox;
let events: AgentEvent[];
beforeEach(() => {
  sb = makeSandbox();
  events = [];
  writeFileSync(sb.file('a.ts'), 'const x = 1;\n');
});
afterEach(() => sb.cleanup());

const text = (t: string): ContentBlock => ({ type: 'text', text: t });
const read = { name: 'read', input: { path: 'a.ts' } };

function bigHistory(pairs: number): Message[] {
  const ms: Message[] = [{ role: 'user', content: [text('第一个任务：读一遍所有文件')] }];
  for (let i = 0; i < pairs; i++) {
    ms.push({ role: 'assistant', content: [{ type: 'tool_use', id: `h${i}`, name: 'read', input: { path: `f${i}.ts` } }] });
    ms.push({ role: 'user', content: [{ type: 'tool_result', toolUseId: `h${i}`, content: `首行 ${i}\n` + 'x'.repeat(3000), isError: false }] });
  }
  return ms;
}

const go = (model: ScriptedModel, extra: Partial<Parameters<typeof runAgent>[0]> = {}) =>
  runAgent({
    model, systemPrompt: 'sys', ctx: sb.ctx, policy: DEFAULT_POLICY, approve: yes,
    task: '继续', onEvent: (e) => events.push(e), ...extra,
  });

describe('上下文压缩（主循环）', () => {
  it('窗口不够时压缩发给模型的视图，完整历史原封不动', async () => {
    const initial = bigHistory(40);
    const snapshot = JSON.stringify(initial);
    const model = new ScriptedModel([{ text: '好' }]);
    const out = await go(model, { initialMessages: initial, contextWindow: 6_000 });

    const sent = model.requests[0]!.messages;
    expect(sent.length).toBeLessThan(initial.length);
    expect((sent[1]!.content[0] as { text: string }).text).toContain('[上下文已压缩]');
    expect(out.messages).toHaveLength(initial.length + 2);             // 完整历史 + 新任务 + 模型的回答
    expect(JSON.stringify(out.messages.slice(0, initial.length))).toBe(snapshot);
    expect(events.filter((e) => e.type === 'context_compacted')).toHaveLength(1);
    expect(out.status).toBe('completed');
  });

  it('窗口大到不需要压缩时，不动也不报告', async () => {
    const model = new ScriptedModel([{ text: '好' }]);
    await go(model, { initialMessages: bigHistory(5), contextWindow: 200_000 });
    expect(events.some((e) => e.type === 'context_compacted')).toBe(false);
  });

  it('连最近几步都放不下：阻塞并说明原因，不调用模型', async () => {
    const model = new ScriptedModel([{ text: '好' }]);
    const out = await go(model, { initialMessages: bigHistory(20), contextWindow: 300 });
    expect(out.status).toBe('blocked');
    expect(out.summary).toContain('上下文放不下');
    expect(model.requests).toHaveLength(0);
    expect(out.steps).toBe(0);
  });
});

describe('预算（主循环）', () => {
  it('token 总数达到上限：在下一次调用模型之前阻塞', async () => {
    const model = new ScriptedModel([{ calls: [read], usage: { inputTokens: 80, outputTokens: 30 } }, { text: '不该走到这里' }]);
    const out = await go(model, { budget: { maxTokens: 100 } });
    expect(out.status).toBe('blocked');
    expect(out.summary).toContain('已用 110 tokens');
    expect(out.summary).toContain('resume');
    expect(model.requests).toHaveLength(1);
  });

  it('运行时间达到上限（用假时钟）', async () => {
    let t = 0;
    const clock = () => (t += 60_000);
    const model = new ScriptedModel([{ calls: [read] }, { text: '不该走到这里' }]);
    const out = await go(model, { budget: { maxMinutes: 1.5 }, clock });
    expect(out.status).toBe('blocked');
    expect(out.summary).toContain('分钟');
    expect(model.requests).toHaveLength(1);
  });

  it('恢复时已用的时间接着累计：一开始就已经超了，就不调用模型', async () => {
    const model = new ScriptedModel([{ text: '好' }]);
    const out = await go(model, { budget: { maxMinutes: 5 }, initialElapsedMs: 5 * 60_000 });
    expect(out.status).toBe('blocked');
    expect(model.requests).toHaveLength(0);
    expect(out.elapsedMs).toBeGreaterThanOrEqual(5 * 60_000);
  });

  it('费用达到上限；用量和单价一起算出 cost', async () => {
    const model = new ScriptedModel([{ calls: [read], usage: { inputTokens: 100, outputTokens: 0 } }, { text: '不该走到这里' }]);
    const out = await go(model, {
      pricing: { inputPerMillion: 1_000_000, outputPerMillion: 0 }, budget: { maxCost: 50 },
    });
    expect(out.status).toBe('blocked');
    expect(out.cost).toBeCloseTo(100);
    expect(out.summary).toContain('费用');
  });

  it('设了费用上限却没有单价：费用上限不生效，任务正常完成', async () => {
    const model = new ScriptedModel([{ text: '好', usage: { inputTokens: 1000, outputTokens: 1000 } }]);
    const out = await go(model, { budget: { maxCost: 0.0001 } });
    expect(out.status).toBe('completed');
    expect(out.cost).toBeUndefined();
  });

  it('结束事件带上耗时和费用', async () => {
    const model = new ScriptedModel([{ text: '好', usage: { inputTokens: 10, outputTokens: 10 } }]);
    await go(model, { pricing: { inputPerMillion: 1, outputPerMillion: 1 } });
    const fin = events.find((e) => e.type === 'run_finished');
    expect(fin && fin.type === 'run_finished' && fin.cost).toBeCloseTo(0.00002);
    expect(fin && fin.type === 'run_finished' && typeof fin.elapsedMs).toBe('number');
  });
});

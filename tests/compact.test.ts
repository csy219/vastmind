import { describe, expect, it } from 'vitest';
import { compactForModel } from '../src/context/compact.js';
import type { ContentBlock, Message } from '../src/model/types.js';

const text = (t: string): ContentBlock => ({ type: 'text', text: t });
const use = (id: string, name: string, input: unknown): ContentBlock => ({ type: 'tool_use', id, name, input });
const res = (id: string, content: string, isError = false): ContentBlock => ({ type: 'tool_result', toolUseId: id, content, isError });

/** 一问一答的长对话：每一步 assistant 读一个文件，user 回一条结果。 */
function convo(pairs: number, resultSize: number): Message[] {
  const ms: Message[] = [{ role: 'user', content: [text('任务原话：修复登录失败')] }];
  for (let i = 0; i < pairs; i++) {
    ms.push({ role: 'assistant', content: [text(`第 ${i} 步`), use(`c${i}`, 'read', { path: `f${i}.ts` })] });
    ms.push({ role: 'user', content: [res(`c${i}`, `首行 ${i}\n` + 'x'.repeat(resultSize))] });
  }
  return ms;
}

function pairsOk(ms: Message[]): boolean {
  const uses = new Set<string>();
  const results = new Set<string>();
  for (const m of ms) {
    for (const b of m.content) {
      if (b.type === 'tool_use') uses.add(b.id);
      if (b.type === 'tool_result') results.add(b.toolUseId);
    }
  }
  return [...uses].every((id) => results.has(id)) && [...results].every((id) => uses.has(id));
}

const opts = (window: number) => ({ window, overhead: 100, calibration: 1 });

describe('compactForModel', () => {
  it('没超限：原样返回同一个数组', () => {
    const ms = convo(3, 100);
    const r = compactForModel(ms, opts(100_000));
    expect(r.changed).toBe(false);
    expect(r.messages).toBe(ms);
    expect(r.fits).toBe(true);
  });

  it('第一遍只缩短旧内容：保留首行，最近 8 条一字不改，条数不变', () => {
    const ms = convo(20, 3000);
    const r = compactForModel(ms, opts(20_000));
    expect(r.changed).toBe(true);
    expect(r.shortened).toBe(true);
    expect(r.folded).toBe(0);
    expect(r.messages).toHaveLength(ms.length);
    expect(r.messages.slice(-8)).toEqual(ms.slice(-8));
    const old = r.messages[2]!.content[0] as { type: 'tool_result'; content: string };
    expect(old.content).toContain('首行 0');
    expect(old.content).toContain('已压缩');
    expect(old.content.length).toBeLessThan(400);
    expect(pairsOk(r.messages)).toBe(true);
  });

  it('旧工具输出里的错误行和完整日志的引用会保留', () => {
    const body = ['首行', ...Array(60).fill('噪音噪音噪音噪音噪音噪音'), 'Error: boom at x.ts:3', '…[已省略 99999 字符，完整内容见 C:\\logs\\a.log]…'].join('\n');
    const ms: Message[] = [
      { role: 'user', content: [text('任务')] },
      { role: 'assistant', content: [use('c0', 'run', { command: 'npm test' })] },
      { role: 'user', content: [res('c0', body, true)] },
      ...convo(20, 3000).slice(1),
    ];
    // convo 的 id 从 c0 开始，和上面重复，改名避免配对混乱
    for (const m of ms.slice(3)) for (const b of m.content) {
      if (b.type === 'tool_use') b.id = 'z' + b.id;
      if (b.type === 'tool_result') b.toolUseId = 'z' + b.toolUseId;
    }
    const r = compactForModel(ms, opts(20_000));
    const out = (r.messages[2]!.content[0] as { content: string }).content;
    expect(out).toContain('Error: boom');
    expect(out).toContain('完整内容见 C:\\logs\\a.log');
    expect(out).not.toContain('噪音噪音噪音噪音噪音噪音\n噪音');
  });

  it('旧的写入内容和补丁内容被换成字数，路径和命令保留', () => {
    const ms: Message[] = [
      { role: 'user', content: [text('任务')] },
      { role: 'assistant', content: [use('w', 'write', { path: 'a.ts', content: 'z'.repeat(5000) }), use('p', 'patch', { path: 'b.ts', oldText: 'o'.repeat(900), newText: 'n'.repeat(900) })] },
      { role: 'user', content: [res('w', '已创建 a.ts'), res('p', '已修改 b.ts')] },
      ...convo(25, 3000).slice(1).map((m) => ({
        role: m.role,
        content: m.content.map((b) => (b.type === 'tool_use' ? { ...b, id: 'k' + b.id } : b.type === 'tool_result' ? { ...b, toolUseId: 'k' + b.toolUseId } : b)),
      })),
    ];
    const r = compactForModel(ms, opts(20_000));
    const blocks = r.messages[1]!.content as Array<{ type: 'tool_use'; input: Record<string, string> }>;
    expect(blocks[0]!.input.path).toBe('a.ts');
    expect(blocks[0]!.input.content).toContain('已压缩');
    expect(blocks[1]!.input.path).toBe('b.ts');
    expect(blocks[1]!.input.newText).toContain('已压缩');
  });

  it('第二遍折叠成账本：任务清单、改过的文件、检查、失败的尝试和用户中途说的话都在', () => {
    const ms: Message[] = [
      { role: 'user', content: [text('任务原话：修复登录失败')] },
      { role: 'assistant', content: [use('a1', 'patch', { path: 'auth.ts', oldText: 'o', newText: 'n' })] },
      { role: 'user', content: [res('a1', '已修改 auth.ts，新哈希 abc'), text('顺便：不要动 config.ts')] },
      { role: 'assistant', content: [use('a2', 'run', { command: 'npm test -- auth' })] },
      { role: 'user', content: [res('a2', 'exit=1\nFAIL auth.test.ts', true)] },
      { role: 'assistant', content: [use('a3', 'todo', { items: [] })] },
      { role: 'user', content: [res('a3', '[x] 读代码\n[~] 改 bug')] },
      ...convo(60, 3000).slice(1).map((m) => ({
        role: m.role,
        content: m.content.map((b) => (b.type === 'tool_use' ? { ...b, id: 'f' + b.id } : b.type === 'tool_result' ? { ...b, toolUseId: 'f' + b.toolUseId } : b)),
      })),
    ];
    const r = compactForModel(ms, opts(6_000));
    expect(r.folded).toBeGreaterThan(6);
    expect(r.fits).toBe(true);
    const ledger = (r.messages[1]!.content[0] as { text: string }).text;
    expect(ledger).toContain('[上下文已压缩]');
    expect(ledger).toContain('不要动 config.ts');
    expect(ledger).toContain('auth.ts');
    expect(ledger).toContain('npm test -- auth');
    expect(ledger).toContain('[~] 改 bug');
    expect(ledger).toContain('FAIL auth.test.ts');
    expect(r.messages[0]).toBe(ms[0]);              // 第一条（任务原话）永远不变
    expect(r.messages[2]!.role).toBe('assistant');  // 折叠的边界落在 assistant 上
    expect(pairsOk(r.messages)).toBe(true);
  });

  it('不管怎么压，调用和结果始终成对，第一条消息不变', () => {
    for (const pairs of [5, 12, 30, 80]) {
      for (const window of [3_000, 6_000, 20_000]) {
        for (const size of [200, 3000]) {
          const ms = convo(pairs, size);
          const r = compactForModel(ms, opts(window));
          expect(pairsOk(r.messages), `pairs=${pairs} window=${window} size=${size}`).toBe(true);
          expect(r.messages[0]).toBe(ms[0]);
        }
      }
    }
  });

  it('末尾还没拿到结果的调用原样保留', () => {
    const ms = convo(30, 3000);
    const pending: Message = { role: 'assistant', content: [use('pending', 'run', { command: 'npm test' })] };
    ms.push(pending);
    const r = compactForModel(ms, opts(6_000));
    expect(r.messages[r.messages.length - 1]).toBe(pending);
  });

  it('压缩不修改传入的完整历史', () => {
    const ms = convo(30, 3000);
    const snapshot = JSON.stringify(ms);
    compactForModel(ms, opts(6_000));
    expect(JSON.stringify(ms)).toBe(snapshot);
  });

  it('窗口小到连最近的几步都放不下：fits 为 false', () => {
    expect(compactForModel(convo(10, 3000), opts(400)).fits).toBe(false);
  });

  it('对压缩好的视图再压缩：不再变化', () => {
    const first = compactForModel(convo(60, 3000), opts(6_000));
    expect(first.fits).toBe(true);
    const second = compactForModel(first.messages, opts(6_000));
    expect(second.changed).toBe(false);
    expect(second.messages).toBe(first.messages);
  });

  it('校正系数大于 1（实际比估算更费 token）时更早压缩', () => {
    const ms = convo(10, 1500);
    expect(compactForModel(ms, { window: 12_000, overhead: 100, calibration: 1 }).changed).toBe(false);
    expect(compactForModel(ms, { window: 12_000, overhead: 100, calibration: 2 }).changed).toBe(true);
  });
});

describe('账本：已读过的文件', () => {
  it('折叠后账本里列出读过的文件，提醒内容已被压缩', () => {
    const r = compactForModel(convo(60, 3000), opts(6_000));
    expect(r.folded).toBeGreaterThan(0);
    const ledger = (r.messages[1]!.content[0] as { text: string }).text;
    expect(ledger).toContain('已读过的文件');
    expect(ledger).toContain('f0.ts');
    expect(ledger).toContain('不要为了回忆而反复重读');
  });
});

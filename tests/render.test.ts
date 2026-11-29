import { describe, expect, it } from 'vitest';
import { createRenderer } from '../src/cli/render.js';

function setup(format: 'text' | 'json' | 'stream-json' = 'text') {
  const log: string[] = [];
  const r = createRenderer(format, { write: (s) => log.push(`out:${s}`) }, { write: (s) => log.push(`err:${s}`) });
  return { log, r };
}

describe('createRenderer', () => {
  it('模型文字没有换行时，先补换行再写进度行', () => {
    const { log, r } = setup();
    r.onEvent({ type: 'text_delta', text: '我先看看。' });
    r.onEvent({ type: 'tool_started', id: 'c1', name: 'read', input: { path: 'a.ts' } });
    expect(log).toEqual(['out:我先看看。', 'out:\n', 'err:▸ read a.ts\n']);
  });

  it('文字已经以换行结尾时不重复补', () => {
    const { log, r } = setup();
    r.onEvent({ type: 'text_delta', text: '好的\n' });
    r.onEvent({ type: 'tool_started', id: 'c1', name: 'read', input: { path: 'a.ts' } });
    expect(log).toEqual(['out:好的\n', 'err:▸ read a.ts\n']);
  });

  it('验收提醒和任务清单前同样会补换行', () => {
    const { log, r } = setup();
    r.onEvent({ type: 'text_delta', text: '改好了' });
    r.onEvent({ type: 'gate_blocked', reason: '请跑检查' });
    expect(log.slice(0, 2)).toEqual(['out:改好了', 'out:\n']);
  });

  it('stream-json 每个事件一行，不插入多余换行', () => {
    const { log, r } = setup('stream-json');
    r.onEvent({ type: 'text_delta', text: 'hi' });
    r.onEvent({ type: 'tool_started', id: 'c1', name: 'read', input: {} });
    expect(log).toHaveLength(2);
    expect(log.every((l) => l.startsWith('out:') && l.endsWith('\n'))).toBe(true);
  });
});

describe('createRenderer：压缩提示和结尾汇总', () => {
  it('折叠旧消息和只缩短旧输出，说法不同', () => {
    const { log, r } = setup();
    r.onEvent({ type: 'context_compacted', before: 9000, after: 4000, folded: 12 });
    r.onEvent({ type: 'context_compacted', before: 9000, after: 6000, folded: 0 });
    expect(log[0]).toContain('折叠 12 条旧消息');
    expect(log[1]).toContain('缩短了旧的工具输出');
  });

  it('结尾汇总里有耗时和费用（有就显示，没有就不显示）', () => {
    const base = {
      type: 'run_finished' as const, status: 'completed' as const, summary: '', changedFiles: [], checks: [],
      usage: { inputTokens: 1, outputTokens: 2 }, steps: 3,
    };
    const a = setup();
    a.r.onEvent({ ...base, elapsedMs: 4200, cost: 0.0123 });
    expect(a.log.join('')).toContain('耗时 4.2 秒');
    expect(a.log.join('')).toContain('费用约 0.0123');
    const b = setup();
    b.r.onEvent(base);
    expect(b.log.join('')).not.toContain('费用');
  });
});

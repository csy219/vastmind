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

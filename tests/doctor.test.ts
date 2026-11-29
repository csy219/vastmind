import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { doctorCommand, explain } from '../src/cli/doctor.js';
import { makeSandbox, type Sandbox } from './helpers.js';
import { startSlowServer } from './stream-timing.test.js';

const base = {
  firstChunkMs: 300, firstThinkingMs: undefined as number | undefined, lastThinkingMs: undefined as number | undefined,
  firstContentMs: 300, thinkingChunks: 0, contentChunks: 40, contentChars: 200, maxContentGapMs: 120, totalMs: 2000,
};
const text = (st: Parameters<typeof explain>[0]) => explain(st).join('\n');

describe('explain：给出结论', () => {
  it('正文只有一两个分片：说明接口一次性返回', () => {
    expect(text({ ...base, contentChunks: 1, firstContentMs: 800, totalMs: 820 })).toContain('一次性');
  });
  it('先思考很久再回答：说明是思考造成的，并给出思考时长', () => {
    const t = text({
      ...base, thinkingChunks: 40, firstThinkingMs: 300, lastThinkingMs: 3200, firstContentMs: 3300, totalMs: 4000,
    });
    expect(t).toContain('流式正常');
    expect(t).toContain('先思考了约 2.9 秒');
  });
  it('一切正常：只说流式正常', () => {
    expect(text(base)).toContain('结论：流式正常。');
  });
  it('第一个字等了很久：提示可能在排队', () => {
    expect(text({ ...base, firstContentMs: 6000, totalMs: 8000 })).toContain('等了很久');
  });
  it('没有收到正文', () => {
    expect(text({ ...base, contentChunks: 0, contentChars: 0 })).toContain('没有返回正文');
  });
});

describe('doctorCommand（本机假接口）', () => {
  let sb: Sandbox;
  let out: string[];
  beforeEach(() => {
    sb = makeSandbox();
    out = [];
  });
  afterEach(() => sb.cleanup());

  const run = (env: Record<string, string>) =>
    doctorCommand({ cwd: sb.root }, { env, home: path.join(sb.base, 'home'), stdout: { write: (s) => out.push(s) } });
  const chunk = (c: string) => ({ choices: [{ delta: { content: c } }] });

  it('流式接口：报告各项正常，给出流式正常的结论，且不显示 Key', async () => {
    const { url } = await startSlowServer([
      ...Array.from({ length: 8 }, (_, i) => ({ delay: 30, chunk: chunk(`第${i}句内容。`) })),
      { delay: 0, chunk: '[DONE]' },
    ]);
    const code = await run({ VASTMIND_BASE_URL: url, VASTMIND_MODEL: 'm', VASTMIND_API_KEY: 'sk-secret-123456' });
    const text = out.join('');
    expect(code).toBe(0);
    expect(text).toContain('接口：127.0.0.1:');
    expect(text).toContain('Key：已设置');
    expect(text).toContain('流式正常');
    expect(text).not.toContain('sk-secret-123456');
  });

  it('把正文一次性返回的接口：结论里点明', async () => {
    const { url } = await startSlowServer([
      { delay: 50, chunk: chunk('这是一整段很长很长的回答，'.repeat(8)) },
      { delay: 0, chunk: '[DONE]' },
    ]);
    await run({ VASTMIND_BASE_URL: url, VASTMIND_MODEL: 'm', VASTMIND_API_KEY: 'k' });
    expect(out.join('')).toContain('一次性');
  });

  it('缺少配置：逐项列出，退出码 2，不发请求', async () => {
    const code = await run({});
    expect(code).toBe(2);
    expect(out.join('')).toContain('缺少 API Key');
    expect(out.join('')).toContain('缺少接口地址');
  });
});

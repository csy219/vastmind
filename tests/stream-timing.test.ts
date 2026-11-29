import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { OpenAIClient } from '../src/model/openai.js';
import type { ModelEvent } from '../src/model/types.js';

interface Step {
  delay: number;
  chunk: unknown;
}

let closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(closers.map((c) => c()));
  closers = [];
});

/** 按计划一块一块地发 SSE，每块之前等一段时间：模拟真正流式的接口。 */
export function startSlowServer(plan: Step[]): Promise<{ url: string }> {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', async () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const p of plan) {
        await new Promise((r) => setTimeout(r, p.delay));
        res.write(p.chunk === '[DONE]' ? 'data: [DONE]\n\n' : `data: ${JSON.stringify(p.chunk)}\n\n`);
      }
      res.end();
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      closers.push(() => new Promise<void>((r) => server.close(() => r())));
      resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` });
    }),
  );
}

const content = (c: string) => ({ choices: [{ delta: { content: c } }] });
const thinking = (c: string) => ({ choices: [{ delta: { reasoning_content: c } }] });

async function collect(url: string): Promise<Array<{ ev: ModelEvent; at: number }>> {
  const client = new OpenAIClient({ baseUrl: url, model: 'm', apiKey: 'k', maxRetries: 0 });
  const t0 = performance.now();
  const out: Array<{ ev: ModelEvent; at: number }> = [];
  for await (const ev of client.stream({ system: 's', messages: [], tools: [] })) out.push({ ev, at: performance.now() - t0 });
  return out;
}

describe('流式输出的时间特性', () => {
  it('文字是陆续到达的：第一个字远早于最后一个字', async () => {
    const { url } = await startSlowServer([
      ...Array.from({ length: 6 }, (_, i) => ({ delay: 70, chunk: content(`第${i}段`) })),
      { delay: 0, chunk: '[DONE]' },
    ]);
    const events = await collect(url);
    const deltas = events.filter((e) => e.ev.type === 'text_delta');
    expect(deltas).toHaveLength(6);
    expect(deltas[0]!.at).toBeLessThan(250);
    expect(deltas[5]!.at - deltas[0]!.at).toBeGreaterThan(250); // 五个间隔，每个约 70 毫秒
    const done = events[events.length - 1]!;
    expect(done.ev.type).toBe('message_done');
    expect(done.at).toBeGreaterThanOrEqual(deltas[5]!.at);
  });

  it('推理模型：先收到「思考中」事件，再收到正文；思考内容不进消息', async () => {
    const { url } = await startSlowServer([
      { delay: 10, chunk: thinking('嗯，让我想想') },
      { delay: 10, chunk: thinking('应该这样') },
      { delay: 10, chunk: content('答案是') },
      { delay: 10, chunk: content('42') },
      { delay: 0, chunk: '[DONE]' },
    ]);
    const events = (await collect(url)).map((e) => e.ev);
    expect(events.map((e) => e.type)).toEqual([
      'thinking_delta', 'thinking_delta', 'text_delta', 'text_delta', 'message_done',
    ]);
    const done = events[events.length - 1]!;
    if (done.type === 'message_done') {
      expect(done.message.content).toEqual([{ type: 'text', text: '答案是42' }]);
    }
  });

  it('另一种字段名 reasoning 也算思考', async () => {
    const { url } = await startSlowServer([
      { delay: 5, chunk: { choices: [{ delta: { reasoning: '想' } }] } },
      { delay: 5, chunk: content('好') },
      { delay: 0, chunk: '[DONE]' },
    ]);
    const types = (await collect(url)).map((e) => e.ev.type);
    expect(types[0]).toBe('thinking_delta');
  });
});

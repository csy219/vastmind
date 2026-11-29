import os from 'node:os';
import path from 'node:path';
import { execa } from 'execa';
import { sseData } from '../model/sse.js';
import { createRedactor } from '../storage/redact.js';
import { Store } from '../storage/store.js';
import { resolveWorkspace } from '../workspace/resolve.js';
import { loadConfig, type Config } from './config.js';
import type { RunDeps } from './task.js';

const isLoopback = (h: string) => ['localhost', '127.0.0.1', '[::1]', '::1'].includes(h);
const ms = (n: number) => `${Math.round(n)} 毫秒`;

interface StreamStats {
  firstChunkMs?: number;
  firstThinkingMs?: number;
  lastThinkingMs?: number;
  firstContentMs?: number;
  thinkingChunks: number;
  contentChunks: number;
  contentChars: number;
  maxContentGapMs: number;
  totalMs: number;
}

/** 向接口发一次流式请求，记录每个分片到达的时间。 */
export async function measureStream(baseUrl: string, model: string, apiKey: string): Promise<StreamStats> {
  const t0 = performance.now();
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      stream: true,
      max_tokens: 400,
      messages: [{ role: 'user', content: '请用中文写 6 句话，介绍什么是上下文窗口。不要用列表。' }],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok || !res.body) {
    throw new Error(`接口返回 ${res.status}：${(await res.text().catch(() => '')).slice(0, 300)}`);
  }

  const st: StreamStats = { thinkingChunks: 0, contentChunks: 0, contentChars: 0, maxContentGapMs: 0, totalMs: 0 };
  let lastContentAt: number | undefined;
  for await (const data of sseData(res.body)) {
    const now = performance.now() - t0;
    st.firstChunkMs ??= now;
    if (data === '[DONE]') break;
    let delta: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null } | undefined;
    try {
      delta = (JSON.parse(data) as { choices?: Array<{ delta?: typeof delta }> }).choices?.[0]?.delta;
    } catch {
      continue;
    }
    if (delta?.reasoning_content || delta?.reasoning) {
      st.thinkingChunks++;
      st.firstThinkingMs ??= now;
      st.lastThinkingMs = now;
    }
    if (delta?.content) {
      st.contentChunks++;
      st.contentChars += delta.content.length;
      st.firstContentMs ??= now;
      if (lastContentAt !== undefined) st.maxContentGapMs = Math.max(st.maxContentGapMs, now - lastContentAt);
      lastContentAt = now;
    }
  }
  st.totalMs = performance.now() - t0;
  return st;
}

export function explain(st: StreamStats): string[] {
  const lines: string[] = [];
  if (st.thinkingChunks > 0) {
    lines.push(`  思考内容：${st.thinkingChunks} 个分片，从 ${ms(st.firstThinkingMs!)} 到 ${ms(st.lastThinkingMs!)}`);
  }
  if (st.contentChunks === 0) {
    lines.push('  正文：没有收到');
    lines.push('结论：接口没有返回正文，可能是模型名不对，或这个模型不支持当前的请求格式。');
    return lines;
  }
  lines.push(`  第一个正文分片：${ms(st.firstContentMs!)}`);
  lines.push(`  正文：${st.contentChunks} 个分片，共 ${st.contentChars} 字，分片之间最长隔了 ${ms(st.maxContentGapMs)}`);
  lines.push(`  全部结束：${ms(st.totalMs)}`);

  if (st.contentChunks <= 2 && st.contentChars > 40) {
    lines.push('结论：接口几乎是把正文一次性返回的。中转站或这个模型没有真正做流式输出，这不是 VastMind 能改的。');
  } else if (st.thinkingChunks > 0 && st.firstContentMs! - st.lastThinkingMs! < 3000 && st.firstContentMs! > 1500) {
    lines.push(
      `结论：流式正常。模型先思考了约 ${((st.lastThinkingMs! - st.firstThinkingMs!) / 1000).toFixed(1)} 秒才开始回答，` +
        '所以看起来像是「等了一会儿，正文一下子出来」。',
    );
  } else if (st.firstContentMs! > 4000) {
    lines.push('结论：流式正常，但第一个字等了很久，可能是接口排队或模型启动慢。');
  } else {
    lines.push('结论：流式正常。');
  }
  return lines;
}

export async function doctorCommand(
  opts: { cwd: string; model?: string },
  deps: RunDeps = {},
): Promise<number> {
  const env = deps.env ?? process.env;
  const out = deps.stdout ?? process.stdout;
  const say = (s: string) => out.write(s + '\n');
  const home = deps.home ?? os.homedir();
  const ws = resolveWorkspace(opts.cwd);

  let cfg: Config;
  try {
    cfg = loadConfig(ws.root, { model: opts.model }, home, env);
  } catch (e) {
    say(`配置文件有问题：${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
  const { baseUrl, name } = cfg.model;
  const apiKey = env.VASTMIND_API_KEY;
  let host = '(未设置)';
  try { host = baseUrl ? new URL(baseUrl).host : host; } catch { host = `(不是合法的地址：${baseUrl})`; }

  say(`接口：${host}　模型：${name ?? '(未设置)'}　窗口：${cfg.contextWindow}`);

  const git = await execa('git', ['--version'], { reject: false, windowsHide: true });
  let dbOk = true;
  try {
    Store.open(path.join(home, '.vastmind', 'vastmind.db'), createRedactor()).close();
  } catch {
    dbOk = false;
  }
  say(`Git：${git.exitCode === 0 ? '可用' : '找不到（没有它就不能生成 diff 和撤销）'}　会话库：${dbOk ? '正常' : '打不开'}　Key：${apiKey ? '已设置' : '未设置'}`);

  const problems: string[] = [];
  if (!baseUrl) problems.push('缺少接口地址（VASTMIND_BASE_URL）');
  if (!name) problems.push('缺少模型名（VASTMIND_MODEL）');
  if (!apiKey) problems.push('缺少 API Key（VASTMIND_API_KEY）');
  if (baseUrl) {
    try {
      const u = new URL(baseUrl);
      if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback(u.hostname))) {
        problems.push('接口地址必须是 https（本机地址除外）');
      }
    } catch { /* 上面已经提示过 */ }
  }
  if (problems.length) {
    for (const p of problems) say(`  ✗ ${p}`);
    return 2;
  }

  say('\n测试流式输出……');
  try {
    const st = await measureStream(baseUrl!, name!, apiKey!);
    if (st.firstChunkMs !== undefined) say(`  第一个分片：${ms(st.firstChunkMs)}`);
    for (const l of explain(st)) say(l);
    return 0;
  } catch (e) {
    say(`  ✗ 请求失败：${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

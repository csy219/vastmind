import type { ContentBlock, Message } from '../model/types.js';
import { estimateMessages } from './tokens.js';

export interface CompactOptions {
  window: number;      // 模型的上下文窗口（token）
  overhead: number;    // 系统提示和工具清单占的 token，每次请求都有
  calibration: number; // 用真实用量校正估算的系数
}

export interface CompactResult {
  messages: Message[]; // 发给模型的视图；没压缩时就是传入的同一个数组
  before: number;
  after: number;
  folded: number;      // 被折叠成账本的旧消息条数
  shortened: boolean;  // 是否缩短过旧内容
  fits: boolean;       // 压缩之后放不放得下（不超过窗口的 95%）
  changed: boolean;
}

const TRIGGER = 0.75; // 超过窗口的这个比例才开始压缩
const TARGET = 0.6;   // 压缩到这个比例以内，留出继续工作的余量
const LIMIT = 0.95;   // 压到这个比例仍然放不下，就是放不下
const KEEP_RECENT = 8; // 最近这些消息一字不改

const KEEP_LINE = /(error|错误|失败|fail|✗|exception|exit=|完整内容见)/i;
const LEDGER_HEAD = '[上下文已压缩]';

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s);
/** 首行加上第一条像错误的行：失败的测试名比退出码有用得多。 */
function gist(content: string): string {
  const lines = content.split(/\r?\n/);
  const first = clip((lines[0] ?? '').trim(), 160);
  const more = lines.slice(1).find((l) => KEEP_LINE.test(l));
  return more ? first + ' ｜ ' + clip(more.trim(), 160) : first;
}
const mark = (n: number) => `[已压缩：原 ${n} 字]`;

function shortenResult(content: string): string {
  if (content.length <= 600) return content;
  const lines = content.split(/\r?\n/);
  const keep = [clip(lines[0] ?? '', 200)];
  let extra = 0;
  for (const l of lines.slice(1)) {
    if (extra < 5 && KEEP_LINE.test(l)) {
      keep.push(clip(l.trim(), 200));
      extra++;
    }
  }
  return `${keep.join('\n')}\n…${mark(content.length)}`;
}

function shortenInput(name: string, input: unknown): unknown {
  if (typeof input !== 'object' || input === null) return input;
  const o = { ...(input as Record<string, unknown>) };
  const squash = (key: string) => {
    const v = o[key];
    if (typeof v === 'string' && v.length > 300) o[key] = mark(v.length);
  };
  if (name === 'write') squash('content');
  if (name === 'patch') {
    squash('oldText');
    squash('newText');
  }
  if (name === 'run' && typeof o.command === 'string') o.command = clip(o.command, 400);
  return o;
}

function shortenBlock(b: ContentBlock, role: Message['role']): ContentBlock {
  if (b.type === 'tool_result') return { ...b, content: shortenResult(b.content) };
  if (b.type === 'tool_use') return { ...b, input: shortenInput(b.name, b.input) };
  if (role === 'assistant' && b.text.length > 800) return { ...b, text: b.text.slice(0, 400) + `…${mark(b.text.length)}` };
  return b;
}

/** 第一遍：缩短旧内容，不改变消息条数和结构，所以调用与结果的配对不会被破坏。 */
function shorten(messages: Message[], protectedFrom: number): Message[] {
  return messages.map((m, i) =>
    i === 0 || i >= protectedFrom ? m : { role: m.role, content: m.content.map((b) => shortenBlock(b, m.role)) },
  );
}

/** 账本由程序从被折叠的历史里提取，不依赖模型是否记得。 */
function buildLedger(folded: Message[]): Message {
  const names = new Map<string, string>();
  const inputs = new Map<string, Record<string, unknown>>();
  for (const m of folded) {
    for (const b of m.content) {
      if (b.type === 'tool_use') {
        names.set(b.id, b.name);
        inputs.set(b.id, typeof b.input === 'object' && b.input !== null ? (b.input as Record<string, unknown>) : {});
      }
    }
  }

  const said: string[] = [];
  const changed = new Set<string>();
  const readFiles = new Set<string>();
  const failures: string[] = [];
  let lastCheck: string | undefined;
  let todo: string | undefined;

  for (const m of folded) {
    for (const b of m.content) {
      if (m.role === 'user' && b.type === 'text') {
        const t = b.text.replace(/\s+/g, ' ').trim();
        // 跳过程序自己发的验收提醒和上一份账本
        if (t && !t.startsWith('你修改了文件') && !t.startsWith(LEDGER_HEAD)) said.push(clip(t, 300));
      }
      if (b.type === 'tool_result') {
        const name = names.get(b.toolUseId) ?? '?';
        const input = inputs.get(b.toolUseId) ?? {};
        const path = typeof input.path === 'string' ? input.path : undefined;
        if (!b.isError && (name === 'write' || name === 'patch') && path) changed.add(path);
        if (!b.isError && name === 'read' && path) readFiles.add(path);
        if (name === 'run') lastCheck = `${clip(String(input.command ?? ''), 120)} → ${gist(b.content)}`;
        if (name === 'todo' && !b.isError) todo = b.content;
        if (b.isError) failures.push(`${name}${path ? ' ' + path : ''}：${clip(gist(b.content), 200)}`);
      }
    }
  }

  const parts = [
    `${LEDGER_HEAD} 以下是较早 ${folded.length} 条消息的账本，由程序从历史里整理，完整记录已保存。文件内容可能已经变化，需要时请重新读取确认。`,
  ];
  if (said.length) parts.push('用户说过的话：\n' + said.map((s) => `  · ${s}`).join('\n'));
  if (changed.size) parts.push(`已修改的文件：${[...changed].join('、')}`);
  if (readFiles.size) {
    const list = [...readFiles];
    const shown = list.slice(0, 40).join('、') + (list.length > 40 ? `……等共 ${list.length} 个` : '');
    parts.push(`已读过的文件（内容已被压缩，需要细节时请重新读取，但不要为了回忆而反复重读）：${shown}`);
  }
  if (lastCheck) parts.push(`较早的最近一次检查：${lastCheck}`);
  if (todo) parts.push(`当时的任务清单：\n${todo}`);
  if (failures.length) parts.push('失败的尝试（最近 5 条）：\n' + failures.slice(-5).map((f) => `  · ${f}`).join('\n'));
  return { role: 'user', content: [{ type: 'text', text: parts.join('\n\n') }] };
}

/**
 * 只改「发给模型的视图」，不改历史。永远不拆开调用和结果：
 * 第一遍只缩短内容；第二遍折叠的边界一定落在 assistant 消息上，所以每个 tool_use 都带着它的 tool_result。
 * 注意：应当总是对完整历史调用，而不是对上一次压缩的结果再压缩（旧账本里的细节不会再被展开）。
 */
export function compactForModel(messages: Message[], o: CompactOptions): CompactResult {
  const est = (ms: Message[]) => Math.ceil((o.overhead + estimateMessages(ms)) * o.calibration);
  const before = est(messages);
  const unchanged: CompactResult = {
    messages, before, after: before, folded: 0, shortened: false, fits: before <= o.window * LIMIT, changed: false,
  };
  if (before <= o.window * TRIGGER) return unchanged;

  // 第一遍：缩短旧内容
  const protectedFrom = Math.max(1, messages.length - KEEP_RECENT);
  const shortened = shorten(messages, protectedFrom);
  const afterShort = est(shortened);
  if (afterShort <= o.window * TARGET) {
    return { messages: shortened, before, after: afterShort, folded: 0, shortened: true, fits: true, changed: true };
  }

  // 第二遍：从最老的开始折叠成账本，折叠得越少越好
  let lastAssistant = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === 'assistant') {
      lastAssistant = i;
      break;
    }
  }
  let best: CompactResult | undefined;
  for (let k = 2; k <= lastAssistant; k++) {
    if (messages[k]!.role !== 'assistant') continue;
    const view = [messages[0]!, buildLedger(messages.slice(1, k)), ...shortened.slice(k)];
    const after = est(view);
    best = { messages: view, before, after, folded: k - 1, shortened: true, fits: after <= o.window * LIMIT, changed: true };
    if (after <= o.window * TARGET) return best;
  }
  if (best) return best;
  return { ...unchanged, messages: shortened, after: afterShort, shortened: true, fits: afterShort <= o.window * LIMIT, changed: true };
}

import type { ContentBlock, Message, ModelClient, ModelEvent, Usage } from '../model/types.js';
import { compactForModel } from '../context/compact.js';
import { calibrationFactor, estimateMessages, estimateText } from '../context/tokens.js';
import { toToolSpecs } from '../context/toolSpecs.js';
import { TOOLS } from '../tools/registry.js';
import type { ToolContext, ToolResult } from '../tools/types.js';
import type { ActionHooks, FingerprintSource } from './actions.js';
import { checkBudget, costOf, DEFAULT_CONTEXT_WINDOW, type Budget, type Pricing } from './budget.js';
import { describeEffect, hashFile } from './effects.js';
import type { AgentEvent, CheckRecord, RunStatus, TodoItem } from './events.js';
import { executeTool, type Approver } from './execute.js';
import type { PermissionPolicy } from './permission.js';
import { ReadTracker } from './readTracker.js';
import { knowledgeTools } from '../knowledge/tools.js';

export interface LoopOptions {
  model: ModelClient;
  systemPrompt: string;
  ctx: ToolContext;
  policy: PermissionPolicy;
  approve: Approver;
  task: string;                 // 新任务；恢复时是「继续」的说明
  knowledgeContext?: string;
  maxSteps?: number;            // 模型调用次数上限，默认 40
  onEvent?: (e: AgentEvent) => void;
  onMessage?: (m: Message) => void;
  onStep?: (steps: number) => void;
  // 恢复用
  initialMessages?: Message[];
  initialSteps?: number;
  initialUsage?: Usage;
  initialGate?: { changed: string[]; unverified: boolean };
  // 持久化与验收
  actions?: ActionHooks;
  fingerprint?: FingerprintSource;
  // 上下文窗口与预算
  contextWindow?: number;        // 模型窗口（token），默认 64000
  budget?: Budget;
  pricing?: Pricing;
  initialElapsedMs?: number;     // 恢复：已经累计的运行时间
  clock?: () => number;          // 测试注入
  onProgress?: (p: { steps: number; elapsedMs: number }) => void;
}


export interface RunOutcome {
  status: RunStatus;
  summary: string;
  changedFiles: string[];
  checks: CheckRecord[];
  usage: Usage;
  steps: number;
  elapsedMs: number;
  cost?: number;
  messages: Message[];
}

type ToolUse = Extract<ContentBlock, { type: 'tool_use' }>;

const MAX_NUDGES = 2;

async function safe<T>(f: () => Promise<T> | undefined): Promise<T | undefined> {
  try { return await f(); } catch { return undefined; }
}

// 修改前的检查与补全：patch 必须先读过，且自动带上读取时的哈希；覆盖已有文件同样必须先读。
function prepare(name: string, input: unknown, tracker: ReadTracker, remote?:Map<string,string>): { input: unknown } | { error: string } {
  if (typeof input !== 'object' || input === null) return { input };
  const obj = input as Record<string, unknown>;
  const p = typeof obj.path === 'string' ? obj.path : undefined;
  if (!p) return { input };

  if (name === 'patch') {
    const hash = remote ? remote.get(p) : tracker.expected(p);
    if (!hash) return { error: `请先用 read 读取 ${p} 再修改` };
    return { input: { ...obj, expectedFileHash: hash } }; // 以核心记录的为准，覆盖模型自己传的值
  }
  if (!remote && name === 'write' && obj.overwrite === true && tracker.exists(p) && !tracker.expected(p)) {
    return { error: `覆盖已有文件前请先用 read 读取 ${p}` };
  }
  if(remote && name==='write' && obj.overwrite===true) {
    const hash=remote.get(p);if(!hash)return {error:`覆盖前请先用 read 读取 ${p}`};
    return {input:{...obj,expectedFileHash:hash}};
  }
  return { input };
}

export async function runAgent(o: LoopOptions): Promise<RunOutcome> {
  const emit = o.onEvent ?? (() => {});
  const maxSteps = o.maxSteps ?? 40;
  const root = o.ctx.workspaceRoot;
  const specs = toToolSpecs(o.ctx.knowledge ? [...TOOLS, ...knowledgeTools] : TOOLS, o.policy.mode);
  const tracker = new ReadTracker(root);
  const remoteReads = o.ctx.sandbox ? new Map<string,string>() : undefined;

  const messages: Message[] = o.initialMessages ? [...o.initialMessages] : [];
  const push = (m: Message) => {
    messages.push(m);
    o.onMessage?.(m);
  };
  const usage: Usage = { ...(o.initialUsage ?? { inputTokens: 0, outputTokens: 0 }) };
  const changed = new Set<string>(o.initialGate?.changed ?? []);
  const readCounts = new Map<string, number>(); // 同一个文件被读了几次：压缩后反复重读是最常见的空转
  const checks: CheckRecord[] = [];

  let seq = 0;        // 每次工具调用递增，用来比较「改动」和「检查」的先后
  let lastChange = o.initialGate?.unverified ? 1 : 0; // 恢复时有未验证的改动，就当作「改动晚于检查」
  let lastPass = 0;   // 最近一次成功检查的序号
  let nudges = 0;
  let steps = o.initialSteps ?? 0;
  let lastText = '';

  // 上下文窗口：只压缩「发给模型的视图」，messages 里的完整历史不动
  const window = o.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
  const overhead = estimateText(o.systemPrompt) + estimateText(JSON.stringify(specs));
  let calibration = 1;
  let lastFolded = 0;
  let announcedShorten = false;

  // 预算：时间跨恢复累计
  const now = o.clock ?? Date.now;
  const startedAt = now();
  const elapsed = () => (o.initialElapsedMs ?? 0) + (now() - startedAt);

  const finish = (status: RunStatus, summary: string): RunOutcome => {
    const cost = costOf(usage, o.pricing);
    const elapsedMs = elapsed();
    const out: RunOutcome = {
      status, summary, changedFiles: [...changed], checks, usage, steps, elapsedMs, cost, messages,
    };
    emit({
      type: 'run_finished', status, summary, changedFiles: out.changedFiles, checks, usage, steps, elapsedMs, cost,
    });
    return out;
  };

  push({ role: 'user', content: [{ type: 'text', text: o.task }, ...(o.knowledgeContext ? [{type:'text' as const,text:'<参考知识>\n'+o.knowledgeContext+'\n</参考知识>'}] : [])] });
  emit({ type: 'run_started', workspaceRoot: root, mode: o.policy.mode });
  if (o.ctx.knowledge) emit({type:'knowledge_used',items:o.ctx.knowledge.used});

  for (;;) {
    if (o.ctx.signal?.aborted) return finish('aborted', '已中止');
    if (steps >= maxSteps) return finish('blocked', `达到步数上限 ${maxSteps}，已完成的改动保留在工作区`);

    // 预算：每次调用模型之前检查，这是最早能拦住下一次花钱的地方
    const over = checkBudget(o.budget ?? {}, { usage, elapsedMs: elapsed(), cost: costOf(usage, o.pricing) });
    if (over) return finish('blocked', `${over}。已完成的改动保留在工作区；用 resume 并调高上限可以继续`);

    // 上下文：放不下就明确阻塞，而不是静默丢信息继续跑
    const view = compactForModel(messages, { window, overhead, calibration });
    if (!view.fits) {
      return finish(
        'blocked',
        `上下文放不下：压缩后仍约 ${view.after} tokens，超过窗口 ${window} 的 95%。可以开新话题（交互里用 /clear），或在用户配置里调大 contextWindow`,
      );
    }
    if (view.changed && (view.folded > lastFolded || (view.shortened && !announcedShorten))) {
      emit({ type: 'context_compacted', before: view.before, after: view.after, folded: view.folded });
      lastFolded = Math.max(lastFolded, view.folded);
      announcedShorten = true;
    }

    steps++;
    o.onStep?.(steps);
    o.onProgress?.({ steps, elapsedMs: elapsed() });

    let done: Extract<ModelEvent, { type: 'message_done' }> | undefined;
    try {
      for await (const ev of o.model.stream({
        system: o.systemPrompt, messages: view.messages, tools: specs, signal: o.ctx.signal,
      })) {
        if (ev.type === 'text_delta') emit({ type: 'text_delta', text: ev.text });
        else if (ev.type === 'thinking_delta') emit({ type: 'thinking' });
        else done = ev;
      }
    } catch (e) {
      if (o.ctx.signal?.aborted) return finish('aborted', '已中止');
      return finish('error', `模型调用失败：${e instanceof Error ? e.message : String(e)}`);
    }
    if (!done) return finish('error', '模型没有返回完整消息');

    push(done.message);
    if (done.usage) {
      usage.inputTokens += done.usage.inputTokens;
      usage.outputTokens += done.usage.outputTokens;
      // 用真实用量校正下一次的估算（接口不返回用量时保持原系数）
      calibration = calibrationFactor(overhead + estimateMessages(view.messages), done.usage.inputTokens);
    }
    lastText = done.message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');

    const calls: ToolUse[] = [];
    for (const b of done.message.content) if (b.type === 'tool_use') calls.push(b);

    if (calls.length > 0) {
      const results: ContentBlock[] = [];
      for (const c of calls) {
        // 被中止时，剩下的调用也要补一条结果，保证每个 tool_use 都有配对的 tool_result
        if (o.ctx.signal?.aborted) {
          results.push({ type: 'tool_result', toolUseId: c.id, content: '已中止，未执行', isError: true });
          continue;
        }
        emit({ type: 'tool_started', id: c.id, name: c.name, input: c.input });

        const prep = prepare(c.name, c.input, tracker,remoteReads);
        let r: ToolResult;
        if ('error' in prep) {
          r = { ok: false, status: 'error', summary: prep.error };
        } else {
          const eff = o.ctx.sandbox ? {pre:null,expect:null,path:undefined} : describeEffect(c.name, prep.input, root);
          // 1) 先登记意图：进程在这之后任何一刻死掉，恢复时都能看到这条 running 记录
          const actionId = o.actions?.start({
            callId: c.id, tool: c.name, input: prep.input, preHash: eff.pre, expectHash: eff.expect,
          });
          const fpBefore = c.name === 'run' ? await safe(() => o.fingerprint?.current()) : undefined;
          const ctx: ToolContext = {
            ...o.ctx,
            operationKey: `${o.ctx.sessionId ?? 'task'}:${c.id}`,
            onSpawn: (pid) => { if (actionId) o.actions?.setPid(actionId, pid); },
          };

          // 2) 执行
          r = await executeTool(c.name, prep.input, ctx, o.approve, o.policy);

          // 3) 核对并记回执
          if (c.name === 'write' || c.name === 'patch') o.fingerprint?.invalidate();
          const fpAfter = fpBefore ? await safe(() => o.fingerprint?.fresh()) : undefined;
          if (actionId) {
            o.actions?.finish(actionId, r, {
              postHash: eff.path ? hashFile(root, eff.path) : null,
              receipt:
                fpBefore && fpAfter
                  ? {
                      command: String((prep.input as { command?: unknown }).command ?? ''),
                      fingerprintBefore: fpBefore,
                      fingerprint: fpAfter,
                    }
                  : undefined,
            });
          }
        }

        seq++;
        const input = ('input' in prep ? prep.input : c.input) as Record<string, unknown> | null;
        const path = typeof input?.path === 'string' ? input.path : undefined;

        if (!remoteReads && r.ok && path && (c.name === 'read' || c.name === 'patch' || c.name === 'write')) tracker.record(path);
        if(r.ok && path && r.fileHash) remoteReads?.set(path,r.fileHash);
        if (r.ok && path && (c.name === 'patch' || c.name === 'write')) {
          changed.add(path);
          lastChange = seq;
        }
        if (c.name === 'run') {
          checks.push({ command: String(input?.command ?? ''), exitCode: r.exitCode ?? null, ok: r.ok });
          if (r.ok) lastPass = seq;
        }
        if (c.name === 'todo' && r.ok) emit({ type: 'todo_updated', items: (input?.items ?? []) as TodoItem[] });
        if (c.name === 'read' && r.ok && path) {
          const n = (readCounts.get(path) ?? 0) + 1;
          readCounts.set(path, n);
          if (n >= 3) {
            r = {
              ...r,
              summary:
                `${r.summary}\n\n（提示：这是第 ${n} 次读取 ${path}。如果是因为之前的内容被压缩了，` +
                '请先把要点写进回复，再继续下一步，不要反复重读。）',
            };
          }
        }

        emit({ type: 'tool_finished', id: c.id, name: c.name, result: r });
        results.push({ type: 'tool_result', toolUseId: c.id, content: r.summary, isError: !r.ok });
      }
      push({ role: 'user', content: results });
      continue;
    }

    // 模型没有再调用工具：准备收工，先过验收门
    if (done.stopReason === 'max_tokens') return finish('blocked', '模型输出达到长度上限被截断');

    if (lastChange > lastPass) {
      if (nudges < MAX_NUDGES) {
        nudges++;
        const failedAfter = checks.length > 0 && !checks[checks.length - 1]!.ok;
        const reason = failedAfter
          ? '你修改了文件，最近一次检查失败了，此后没有成功的检查。请修复后重新运行，或明确说明无法通过的原因。'
          : '你修改了文件，但此后没有成功运行任何检查。请运行相关测试、类型检查或构建；确实无法运行时，请明确写出「未验证」和原因。';
        emit({ type: 'gate_blocked', reason });
        push({ role: 'user', content: [{ type: 'text', text: reason }] });
        continue;
      }
      return finish('unverified', lastText || '已修改文件，但没有成功运行任何检查');
    }
    return finish('completed', lastText);
  }
}

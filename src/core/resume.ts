import type { ContentBlock, Message, Usage } from '../model/types.js';
import type { ActionRow, SessionRow, Store } from '../storage/store.js';
import { pidAlive } from '../workspace/lock.js';
import { hashFile } from './effects.js';
import type { Knowledge } from '../knowledge/store.js';
import { KNOWLEDGE_WRITES } from '../knowledge/tools.js';

export interface ResumePlan {
  messages: Message[];
  notes: string[];
  blockers: string[];
  changed: string[];
  unverified: boolean;
  steps: number;
  elapsedMs: number;
  usage: Usage;
}

type ToolUse = Extract<ContentBlock, { type: 'tool_use' }>;

function pendingToolUses(messages: Message[]): ToolUse[] {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'assistant') return [];
  return last.content.filter((b): b is ToolUse => b.type === 'tool_use');
}

function pathOf(a: ActionRow): string | undefined {
  try {
    const p = (JSON.parse(a.input) as { path?: unknown }).path;
    return typeof p === 'string' ? p : undefined;
  } catch {
    return undefined;
  }
}

const result = (id: string, content: string, isError: boolean): ContentBlock => ({
  type: 'tool_result', toolUseId: id, content, isError,
});
const unfinished = (a: ActionRow) => a.state === 'running' || a.state === 'unknown';

export async function planResume(
  store: Store,
  session: SessionRow,
  root: string,
  fp: { fresh(): Promise<string> } | null,
  knowledge?: Knowledge,
  sandbox?: import('../sandbox/docker.js').DockerSandbox,
): Promise<ResumePlan> {
  const messages = store.loadMessages(session.id, { withAncestors: true });
  const notes: string[] = [];
  const blockers: string[] = [];
  const byCall = new Map(store.actionsOf(session.id).map((a) => [a.call_id, a]));
  const pending = pendingToolUses(messages);

  // 第一遍：只检查，有活着的旧命令进程就拦住，不改任何东西
  for (const use of pending) {
    const a = byCall.get(use.id);
    if (!sandbox && a && unfinished(a) && a.tool === 'run' && a.pid && pidAlive(a.pid)) {
      blockers.push(`上次执行的命令进程 ${a.pid} 仍在运行。请先自行结束它，再恢复。`);
    }
  }

  // 第二遍：为每个悬空的 tool_use 补一条结果，保证历史里调用和结果成对
  if (pending.length > 0 && blockers.length === 0) {
    const results: ContentBlock[] = [];
    for (const use of pending) {
      const a = byCall.get(use.id);
      if (!a) {
        results.push(result(use.id, '未执行：进程在这次调用开始前就中断了。请重新发起。', true));
      } else if (!unfinished(a)) {
        results.push(result(use.id, a.result_summary ?? '', a.result_status !== 'ok'));
      } else if (sandbox && ['read','write','patch','search','run','git'].includes(a.tool)) {
        const text='沙箱调用在中断时未确认。工作副本已保留，请先重新读取文件或核对命令产物，再决定下一步，不要盲目重复有副作用的命令。';
        store.reconcileAction(a.id,'unknown',text);
        results.push(result(use.id,text,true));
      } else if (KNOWLEDGE_WRITES.has(a.tool)) {
        const saved = knowledge?.operation(`${session.id}:${use.id}`);
        const text = saved ?? '知识写入结果未确认。请先查询现有条目，不能盲目重复创建；知识功能关闭时可启用后再核对。';
        store.reconcileAction(a.id, saved ? 'done' : 'unknown', text);
        results.push(result(use.id, text, !saved));
      } else if (a.tool === 'write' || a.tool === 'patch') {
        const p = pathOf(a);
        const cur = p ? hashFile(root, p) : null;
        if (a.expect_hash !== null && cur === a.expect_hash) {
          const text = '已应用（恢复时核对：文件内容与预期一致，没有重复执行）。';
          store.reconcileAction(a.id, 'done', text, cur);
          notes.push(`${a.tool} ${p ?? ''}：中断前已经写入，已确认，不会重复执行`);
          results.push(result(use.id, text, false));
        } else if (cur === a.pre_hash) {
          const text = '未生效：进程在写入前中断，文件仍是原样。请重新发起这次修改。';
          store.reconcileAction(a.id, 'failed', text, cur);
          results.push(result(use.id, text, true));
        } else {
          const text = '状态不明：文件现在的内容既不是修改前的，也不是预期的结果（可能被你改过）。请先重新读取该文件再决定。';
          store.reconcileAction(a.id, 'unknown', text, cur);
          notes.push(`${a.tool} ${p ?? ''}：文件内容与预期不符，需要重新读取`);
          results.push(result(use.id, text, true));
        }
      } else if (a.tool === 'run') {
        const text =
          '命令在执行中被中断，结果未知。请先检查工作区状态（例如 git status、产物文件），不要直接重跑可能有副作用的命令。';
        store.reconcileAction(a.id, 'unknown', text);
        notes.push('上次的命令被中断，结果未知，已提示模型先检查再决定');
        results.push(result(use.id, text, true));
      } else {
        const text = '这次调用被中断，没有结果。请重新发起。';
        store.reconcileAction(a.id, 'failed', text);
        results.push(result(use.id, text, true));
      }
    }
    const msg: Message = { role: 'user', content: results };
    store.appendMessage(session.id, msg);
    messages.push(msg);
  }

  // 验收门的初始状态：有改动，且「最新的成功检查」的指纹不等于现在的工作区 → 还没验证
  const changed = store.changedPaths(session.id);
  let unverified = false;
  if (changed.length > 0) {
    const receipt = store.latestOkReceipt(session.id);
    let current: string | null = null;
    try { current = fp ? await fp.fresh() : null; } catch { current = null; }
    unverified = !receipt || current === null || receipt.fingerprint !== current;
  }

  return {
    messages, notes, blockers, changed, unverified, steps: session.steps, elapsedMs: session.elapsed_ms,
    usage: { inputTokens: session.input_tokens, outputTokens: session.output_tokens },
  };
}

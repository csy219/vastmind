import type { AgentEvent, RunStatus } from '../core/events.js';
import type { ContentBlock, Message, Usage } from '../model/types.js';
import { openDb, type Db } from './db.js';
import { newId, nowIso } from './ids.js';
import { redactDeep, type Redactor } from './redact.js';

export interface SessionRow {
  id: string;
  workspace_root: string;
  task: string;
  status: string;
  summary: string | null;
  permission_mode: string;
  baseline_ref: string | null;
  base_head: string | null;
  end_ref: string | null;
  owner_pid: number | null;
  parent_id: string | null;
  elapsed_ms: number;
  steps: number;
  input_tokens: number;
  output_tokens: number;
  created_at: string;
  updated_at: string;
}

export interface ActionRow {
  id: string;
  session_id: string;
  seq: number;
  call_id: string;
  tool: string;
  input: string;
  state: 'running' | 'done' | 'failed' | 'unknown';
  result_status: string | null;
  result_summary: string | null;
  output_ref: string | null;
  exit_code: number | null;
  pre_hash: string | null;
  expect_hash: string | null;
  post_hash: string | null;
  pid: number | null;
  started_at: string;
  finished_at: string | null;
}

export class Store {
  private constructor(readonly db: Db, private readonly redact: Redactor) {}

  static open(file: string, redact: Redactor): Store {
    return new Store(openDb(file), redact);
  }

  close(): void {
    this.db.close();
  }

  // ---- 会话 ----

  createSession(i: { workspaceRoot: string; task: string; mode: string; parentId?: string }): string {
    const id = newId();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO sessions (id, workspace_root, task, status, permission_mode, owner_pid, parent_id, created_at, updated_at)
         VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?)`,
      )
      .run(id, i.workspaceRoot, this.redact(i.task), i.mode, process.pid, i.parentId ?? null, now, now);
    return id;
  }

  /** 从最老的祖先到自己的会话 ID（最多 200 层，防环）。 */
  chainOf(sessionId: string): string[] {
    const chain: string[] = [];
    let cur: string | null | undefined = sessionId;
    while (cur && chain.length < 200) {
      chain.unshift(cur);
      const row = this.db.prepare('SELECT parent_id FROM sessions WHERE id = ?').get(cur) as
        | { parent_id: string | null }
        | undefined;
      cur = row?.parent_id;
    }
    return chain;
  }

  getSession(id: string): SessionRow | undefined {
    return this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
  }

  listSessions(opts: { workspaceRoot?: string; limit?: number } = {}): SessionRow[] {
    const limit = opts.limit ?? 20;
    return (
      opts.workspaceRoot
        ? this.db.prepare('SELECT * FROM sessions WHERE workspace_root = ? ORDER BY id DESC LIMIT ?').all(opts.workspaceRoot, limit)
        : this.db.prepare('SELECT * FROM sessions ORDER BY id DESC LIMIT ?').all(limit)
    ) as SessionRow[];
  }

  finishSession(
    id: string,
    r: { status: RunStatus; summary: string; steps: number; usage: Usage; elapsedMs?: number },
  ): void {
    this.db
      .prepare(
        `UPDATE sessions SET status = ?, summary = ?, steps = ?, input_tokens = ?, output_tokens = ?,
           elapsed_ms = COALESCE(?, elapsed_ms), owner_pid = NULL, updated_at = ? WHERE id = ?`,
      )
      .run(
        r.status, this.redact(r.summary), r.steps, r.usage.inputTokens, r.usage.outputTokens,
        r.elapsedMs ?? null, nowIso(), id,
      );
  }

  /** 每一步更新一次：进程被强杀时，恢复也能知道已经用掉多少步、多少时间。 */
  setProgress(id: string, p: { steps: number; elapsedMs: number }): void {
    this.db
      .prepare('UPDATE sessions SET steps = ?, elapsed_ms = ?, updated_at = ? WHERE id = ?')
      .run(p.steps, p.elapsedMs, nowIso(), id);
  }

  setBaseline(id: string, tree: string, head: string | null): void {
    this.db
      .prepare('UPDATE sessions SET baseline_ref = ?, base_head = ?, updated_at = ? WHERE id = ?')
      .run(tree, head, nowIso(), id);
  }

  setEnd(id: string, tree: string): void {
    this.db.prepare('UPDATE sessions SET end_ref = ?, updated_at = ? WHERE id = ?').run(tree, nowIso(), id);
  }

  setSteps(id: string, steps: number): void {
    this.db.prepare('UPDATE sessions SET steps = ?, updated_at = ? WHERE id = ?').run(steps, nowIso(), id);
  }

  claimSession(id: string, pid: number): void {
    this.db
      .prepare("UPDATE sessions SET owner_pid = ?, status = 'running', updated_at = ? WHERE id = ?")
      .run(pid, nowIso(), id);
  }

  markInterrupted(id: string): void {
    this.db
      .prepare("UPDATE sessions SET status = 'interrupted', owner_pid = NULL, updated_at = ? WHERE id = ? AND status = 'running'")
      .run(nowIso(), id);
  }

  /** 状态是 running 但持有者进程已经不在了，说明上次被强行中断：改成 interrupted。返回修正的个数。 */
  reapInterrupted(isAlive: (pid: number) => boolean): number {
    const rows = this.db
      .prepare("SELECT id, owner_pid FROM sessions WHERE status = 'running'")
      .all() as Array<{ id: string; owner_pid: number | null }>;
    let n = 0;
    for (const r of rows) {
      if (r.owner_pid === null || !isAlive(r.owner_pid)) {
        this.markInterrupted(r.id);
        n++;
      }
    }
    return n;
  }

  // ---- 消息与事件 ----

  appendMessage(sessionId: string, m: Message): void {
    this.db
      .prepare(
        `INSERT INTO messages (session_id, seq, role, content)
         VALUES (?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM messages WHERE session_id = ?), ?, ?)`,
      )
      .run(sessionId, sessionId, m.role, JSON.stringify(redactDeep(m.content, this.redact)));
    this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(nowIso(), sessionId);
  }

  /** withAncestors：沿 parent_id 链把前面任务的对话拼在前面（交互模式的任务共享对话）。 */
  loadMessages(sessionId: string, opts: { withAncestors?: boolean } = {}): Message[] {
    const ids = opts.withAncestors ? this.chainOf(sessionId) : [sessionId];
    return ids.flatMap((id) => this.loadOwnMessages(id));
  }

  private loadOwnMessages(sessionId: string): Message[] {
    const rows = this.db
      .prepare('SELECT role, content FROM messages WHERE session_id = ? ORDER BY seq')
      .all(sessionId) as Array<{ role: 'user' | 'assistant'; content: string }>;
    return rows.map((r) => ({ role: r.role, content: JSON.parse(r.content) as ContentBlock[] }));
  }

  appendEvent(sessionId: string, e: AgentEvent): void {
    this.db
      .prepare(
        `INSERT INTO events (session_id, seq, ts, type, data)
         VALUES (?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM events WHERE session_id = ?), ?, ?, ?)`,
      )
      .run(sessionId, sessionId, nowIso(), e.type, JSON.stringify(redactDeep(e, this.redact)));
  }

  loadEvents(sessionId: string): Array<{ seq: number; ts: string; type: string; data: unknown }> {
    const rows = this.db
      .prepare('SELECT seq, ts, type, data FROM events WHERE session_id = ? ORDER BY seq')
      .all(sessionId) as Array<{ seq: number; ts: string; type: string; data: string }>;
    return rows.map((r) => ({ ...r, data: JSON.parse(r.data) as unknown }));
  }

  // ---- 动作与检查回执 ----

  startAction(i: {
    sessionId: string; callId: string; tool: string; input: unknown; preHash: string | null; expectHash: string | null;
  }): string {
    const id = newId();
    this.db
      .prepare(
        `INSERT INTO actions (id, session_id, seq, call_id, tool, input, state, pre_hash, expect_hash, started_at)
         VALUES (?, ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM actions WHERE session_id = ?), ?, ?, ?, 'running', ?, ?, ?)`,
      )
      .run(
        id, i.sessionId, i.sessionId, i.callId, i.tool,
        JSON.stringify(redactDeep(i.input, this.redact)), i.preHash, i.expectHash, nowIso(),
      );
    return id;
  }

  setActionPid(id: string, pid: number): void {
    this.db.prepare('UPDATE actions SET pid = ? WHERE id = ?').run(pid, id);
  }

  /** 动作状态和检查回执在同一个事务里更新：不会出现「命令跑完了但回执没记上」。 */
  finishAction(id: string, r: {
    status: string; summary: string; outputRef?: string; exitCode?: number | null; postHash?: string | null;
    receipt?: { command: string; fingerprintBefore: string; fingerprint: string };
  }): void {
    this.db.transaction(() => {
      const row = this.db.prepare('SELECT session_id FROM actions WHERE id = ?').get(id) as
        | { session_id: string }
        | undefined;
      if (!row) return;
      this.db
        .prepare(
          `UPDATE actions SET state = ?, result_status = ?, result_summary = ?, output_ref = ?, exit_code = ?,
             post_hash = ?, finished_at = ? WHERE id = ?`,
        )
        .run(
          r.status === 'ok' ? 'done' : 'failed', r.status, this.redact(r.summary), r.outputRef ?? null,
          r.exitCode ?? null, r.postHash ?? null, nowIso(), id,
        );
      if (r.receipt) {
        this.db
          .prepare(
            `INSERT INTO receipts (id, session_id, action_id, command, exit_code, status, fingerprint, fingerprint_before, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            newId(), row.session_id, id, this.redact(r.receipt.command), r.exitCode ?? null, r.status,
            r.receipt.fingerprint, r.receipt.fingerprintBefore, nowIso(),
          );
      }
    })();
  }

  /** 恢复时核对出结论后改写动作状态；summary 就是要回灌给模型的那段结果文字。 */
  reconcileAction(id: string, state: 'done' | 'failed' | 'unknown', summary: string, postHash?: string | null): void {
    this.db
      .prepare(
        `UPDATE actions SET state = ?, result_status = ?, result_summary = ?, post_hash = ?, finished_at = ? WHERE id = ?`,
      )
      .run(state, state === 'done' ? 'ok' : 'error', this.redact(summary), postHash ?? null, nowIso(), id);
  }

  actionsOf(sessionId: string): ActionRow[] {
    return this.db.prepare('SELECT * FROM actions WHERE session_id = ? ORDER BY seq').all(sessionId) as ActionRow[];
  }

  latestOkReceipt(sessionId: string): { command: string; fingerprint: string } | undefined {
    return this.db
      .prepare(
        `SELECT command, fingerprint FROM receipts WHERE session_id = ? AND status = 'ok' AND exit_code = 0
         ORDER BY id DESC LIMIT 1`,
      )
      .get(sessionId) as { command: string; fingerprint: string } | undefined;
  }

  /** 本会话里已经完成的写入类动作改过的文件（去重）。 */
  changedPaths(sessionId: string): string[] {
    const rows = this.db
      .prepare("SELECT input FROM actions WHERE session_id = ? AND tool IN ('write', 'patch') AND state = 'done'")
      .all(sessionId) as Array<{ input: string }>;
    const set = new Set<string>();
    for (const r of rows) {
      try {
        const p = (JSON.parse(r.input) as { path?: unknown }).path;
        if (typeof p === 'string') set.add(p);
      } catch { /* 跳过坏数据 */ }
    }
    return [...set];
  }
}

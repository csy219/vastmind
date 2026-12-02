import os from 'node:os';
import path from 'node:path';
import { createRedactor } from '../storage/redact.js';
import { Store, type SessionRow } from '../storage/store.js';
import { sha256 } from '../tools/fsutil.js';
import { pidAlive, WorkspaceLock } from '../workspace/lock.js';
import { resolveWorkspace } from '../workspace/resolve.js';
import { Shadow } from '../workspace/shadow.js';
import { applyUndo, planUndo } from '../workspace/undo.js';
import { makeApprover, type Writer } from './approve.js';
import { DockerSandbox } from '../sandbox/docker.js';

export interface SessionDeps {
  home?: string;
  stdout?: Writer;
  stderr?: Writer;
  interactive?: boolean;
  ask?: (q: string) => Promise<string>; // 交互模式：确认问题走 REPL 的输入
}

function open(deps: SessionDeps, cwd: string, id: string | undefined) {
  const home = deps.home ?? os.homedir();
  const ws = resolveWorkspace(cwd);
  const store = Store.open(path.join(home, '.vastmind', 'vastmind.db'), createRedactor());
  const session: SessionRow | undefined = id
    ? store.getSession(id)
    : store.listSessions({ workspaceRoot: ws.root, limit: 1 })[0];
  return { home, store, session };
}

export async function diffCommand(
  id: string | undefined,
  o: { cwd: string; stat?: boolean },
  deps: SessionDeps = {},
): Promise<number> {
  const out = deps.stdout ?? process.stdout;
  const err = deps.stderr ?? process.stderr;
  const { home, store, session } = open(deps, o.cwd, id);
  try {
    if (!session) { err.write('找不到会话\n'); return 2; }
    if(DockerSandbox.find(store,session.id,home)){err.write(`请用 vastmind sandbox diff ${session.id}\n`);return 2;}
    if (!session.baseline_ref) { err.write('该会话没有基线快照，无法生成 diff\n'); return 2; }
    const shadow = new Shadow(session.workspace_root, home);
    const end = session.end_ref ?? (await shadow.snapshot(session.id)); // 没结束的会话用当前状态
    out.write(o.stat ? await shadow.stat(session.baseline_ref, end) : await shadow.diff(session.baseline_ref, end));
    return 0;
  } finally {
    store.close();
  }
}

export async function undoCommand(
  id: string | undefined,
  o: { cwd: string; dryRun?: boolean; force?: boolean; yes?: boolean },
  deps: SessionDeps = {},
): Promise<number> {
  const err = deps.stderr ?? process.stderr;
  const { home, store, session } = open(deps, o.cwd, id);
  try {
    if (!session) { err.write('找不到会话\n'); return 2; }
    const baseline = session.baseline_ref;
    if(DockerSandbox.find(store,session.id,home)){err.write(`这是沙箱会话，请用 vastmind sandbox undo ${session.id} 撤销已应用改动\n`);return 2;}
    if (!baseline) { err.write('该会话没有基线快照，无法撤销\n'); return 2; }

    const root = session.workspace_root;
    const shadow = new Shadow(root, home);
    const lock = new WorkspaceLock(
      path.join(home, '.vastmind', 'locks', sha256(root).slice(0, 12) + '.lock'), `undo-${session.id}`,
    );

    return await lock.withLock(async () => {
      let end = session.end_ref;
      if (!end) {
        if (!o.force) {
          err.write(
            '该会话没有正常结束（被强行中断过），无法判断哪些改动是你之后自己做的。\n' +
              '如确认要以当前状态为准撤销，请加 --force（建议先加 --dry-run 查看）。\n',
          );
          return 2;
        }
        end = await shadow.snapshot(session.id);
      }

      const plan = await planUndo(shadow, root, baseline, end, Boolean(o.force));
      for (const it of plan.items) err.write(`${it.action === 'delete' ? '删除' : '还原'} ${it.path}\n`);
      for (const c of plan.conflicts) err.write(`跳过 ${c.path}：${c.reason}\n`);
      if (plan.alreadyReverted.length) err.write(`已是原状：${plan.alreadyReverted.length} 个文件\n`);

      if (plan.items.length === 0) {
        err.write('没有需要撤销的改动\n');
        return plan.conflicts.length ? 1 : 0;
      }
      if (o.dryRun) { err.write('（--dry-run：未做任何修改）\n'); return 0; }

      const approve = makeApprover({
        yes: Boolean(o.yes), err, ask: deps.ask,
        interactive: deps.interactive ?? Boolean(process.stdin.isTTY && process.stderr.isTTY),
      });
      if (!(await approve(`确认撤销以上 ${plan.items.length} 个文件的改动`))) { err.write('已取消\n'); return 2; }

      await applyUndo(shadow, root, baseline, plan);
      err.write(`已撤销 ${plan.items.length} 个文件\n`);
      return plan.conflicts.length ? 1 : 0;
    });
  } finally {
    store.close();
  }
}

const LABEL: Record<string, string> = {
  running: '运行中', completed: '已完成', unverified: '未验证', blocked: '已阻塞',
  error: '出错', aborted: '已中止', interrupted: '已中断',
};

export async function sessionsCommand(
  o: { cwd: string; all?: boolean; limit?: number; json?: boolean },
  deps: SessionDeps = {},
): Promise<number> {
  const out = deps.stdout ?? process.stdout;
  const home = deps.home ?? os.homedir();
  const ws = resolveWorkspace(o.cwd);
  const store = Store.open(path.join(home, '.vastmind', 'vastmind.db'), createRedactor());
  try {
    store.reapInterrupted(pidAlive);
    const rows = store.listSessions({ workspaceRoot: o.all ? undefined : ws.root, limit: o.limit ?? 20 });
    if (o.json) { out.write(JSON.stringify(rows, null, 2) + '\n'); return 0; }
    if (rows.length === 0) { out.write('没有会话记录\n'); return 0; }
    for (const r of rows) {
      const task = r.task.replace(/\s+/g, ' ').slice(0, 40);
      const label = (LABEL[r.status] ?? r.status).padEnd(3, '　');
      out.write(`${r.id}  ${label}  ${r.created_at.slice(0, 16).replace('T', ' ')}  ${String(r.steps).padStart(2)} 步  ${task}\n`);
    }
    return 0;
  } finally {
    store.close();
  }
}

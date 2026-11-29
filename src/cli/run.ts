import { makeApprover } from './approve.js';
import { createRenderer } from './render.js';
import { createSigintHandler } from './sigint.js';
import { prepareRuntime, runTask, type RunCliOptions, type RunDeps } from './task.js';

export { EXIT } from './task.js';
export type { RunCliOptions, RunDeps } from './task.js';

type Spec = { kind: 'new'; task: string } | { kind: 'resume'; sessionId: string; message?: string };

export const runCommand = (task: string, opts: RunCliOptions, deps: RunDeps = {}): Promise<number> =>
  execute({ kind: 'new', task }, opts, deps);

export const resumeCommand = (
  sessionId: string,
  message: string | undefined,
  opts: RunCliOptions,
  deps: RunDeps = {},
): Promise<number> => execute({ kind: 'resume', sessionId, message }, opts, deps);

async function execute(spec: Spec, opts: RunCliOptions, deps: RunDeps): Promise<number> {
  const prepared = await prepareRuntime(
    opts,
    deps,
    spec.kind === 'resume' ? { id: spec.sessionId, message: spec.message } : undefined,
  );
  if (typeof prepared === 'number') return prepared;
  const { rt, session } = prepared;

  try {
    // 两段式 Ctrl+C：第一次优雅停止，第二次强制退出并把会话标成 interrupted
    const ac = new AbortController();
    let sid: string | undefined;
    const onSigint = createSigintHandler({
      onGraceful: () => {
        rt.err.write('\n正在停止…（再按一次 Ctrl+C 强制退出）\n');
        ac.abort();
      },
      onForce: () => {
        try { if (sid) rt.store?.markInterrupted(sid); } catch { /* 尽力而为 */ }
        process.exit(130);
      },
    });
    process.on('SIGINT', onSigint);
    try {
      const r = await runTask(rt, {
        task: spec.kind === 'new' ? spec.task : spec.message?.trim() || '继续完成上一个任务。',
        session,
        policy: rt.cfg.permissions,
        signal: ac.signal,
        approve: makeApprover({
          yes: Boolean(opts.yes),
          err: rt.err,
          interactive: deps.interactive ?? Boolean(process.stdin.isTTY && process.stderr.isTTY),
        }),
        renderer: createRenderer(rt.format, rt.out, rt.err),
        onSession: (s) => { sid = s; },
      });
      return r.code;
    } finally {
      process.removeListener('SIGINT', onSigint);
    }
  } finally {
    rt.store?.close();
  }
}

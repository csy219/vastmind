import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { loadInstructions } from '../context/instructions.js';
import { buildSystemPrompt } from '../context/prompt.js';
import { createActionHooks, Fingerprinter } from '../core/actions.js';
import type { RunStatus } from '../core/events.js';
import { runAgent } from '../core/loop.js';
import type { PermissionMode } from '../core/permission.js';
import { planResume, type ResumePlan } from '../core/resume.js';
import { OpenAIClient } from '../model/openai.js';
import type { ModelClient } from '../model/types.js';
import { newId } from '../storage/ids.js';
import { createRecorder } from '../storage/recorder.js';
import { createRedactor } from '../storage/redact.js';
import { Store, type SessionRow } from '../storage/store.js';
import { sha256 } from '../tools/fsutil.js';
import { pidAlive, WorkspaceLock } from '../workspace/lock.js';
import { resolveWorkspace } from '../workspace/resolve.js';
import { Shadow, userHead } from '../workspace/shadow.js';
import { makeApprover, type Writer } from './approve.js';
import { loadConfig, type Config } from './config.js';
import { createRenderer, type Format } from './render.js';
import { createSigintHandler } from './sigint.js';

export interface RunCliOptions {
  cwd: string;
  outputFormat: string;
  permissionMode?: string;
  allow: string[];
  deny: string[];
  maxSteps?: number;
  model?: string;
  yes?: boolean;
}

export interface RunDeps {
  env?: NodeJS.ProcessEnv;
  home?: string;
  model?: ModelClient;
  stdout?: Writer;
  stderr?: Writer;
  interactive?: boolean;
}

export const EXIT: Record<RunStatus, number> = {
  completed: 0,
  error: 1,
  unverified: 5,
  blocked: 6,
  aborted: 130,
};
const USAGE_ERROR = 2;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

function buildModel(cfg: Config, env: NodeJS.ProcessEnv): ModelClient | { problems: string[] } {
  const problems: string[] = [];
  const { baseUrl, name } = cfg.model;
  const apiKey = env.VASTMIND_API_KEY;

  if (!baseUrl) problems.push('缺少接口地址：设置环境变量 VASTMIND_BASE_URL，或用户配置 model.baseUrl');
  if (!name) problems.push('缺少模型名：用 --model、环境变量 VASTMIND_MODEL，或用户配置 model.name');
  if (!apiKey) problems.push('缺少 API Key：设置环境变量 VASTMIND_API_KEY');
  if (baseUrl) {
    try {
      const u = new URL(baseUrl);
      if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback(u.hostname))) {
        problems.push('接口地址必须是 https（本机地址除外），否则代码和 Key 会明文传输');
      }
    } catch {
      problems.push(`接口地址不是合法的 URL：${baseUrl}`);
    }
  }
  if (problems.length) return { problems };
  return new OpenAIClient({ baseUrl: baseUrl!, model: name!, apiKey: apiKey! });
}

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
  const env = deps.env ?? process.env;
  const out = deps.stdout ?? process.stdout;
  const err = deps.stderr ?? process.stderr;

  const format = z.enum(['text', 'json', 'stream-json']).safeParse(opts.outputFormat);
  const mode = z.enum(['default', 'acceptEdits', 'plan']).optional().safeParse(opts.permissionMode);
  if (!format.success) { err.write('--output-format 只能是 text、json、stream-json\n'); return USAGE_ERROR; }
  if (!mode.success) { err.write('--permission-mode 只能是 default、acceptEdits、plan\n'); return USAGE_ERROR; }

  const home = deps.home ?? os.homedir();
  const redact = createRedactor([env.VASTMIND_API_KEY]);
  const dbFile = path.join(home, '.vastmind', 'vastmind.db');
  const tryOpen = (): Store | undefined => {
    try {
      return Store.open(dbFile, redact);
    } catch (e) {
      err.write(`警告：无法打开会话库，本次运行不会被记录，也无法恢复：${errMsg(e)}\n`);
      return undefined;
    }
  };

  let store: Store | undefined;
  try {
    // 1) 找到会话与工作区
    let session: SessionRow | undefined;
    if (spec.kind === 'resume') {
      store = tryOpen();
      if (!store) return USAGE_ERROR;
      store.reapInterrupted(pidAlive);
      session = store.getSession(spec.sessionId);
      if (!session) { err.write(`找不到会话 ${spec.sessionId}\n`); return USAGE_ERROR; }
      if (session.owner_pid && session.owner_pid !== process.pid && pidAlive(session.owner_pid)) {
        err.write(`该会话正在进程 ${session.owner_pid} 里运行\n`);
        return USAGE_ERROR;
      }
      if (session.status === 'completed' && !spec.message?.trim()) {
        err.write('该会话已经完成。要继续，请在命令后附上新的说明\n');
        return USAGE_ERROR;
      }
    }
    const ws = session
      ? { root: session.workspace_root, hasGit: existsSync(path.join(session.workspace_root, '.git')) }
      : resolveWorkspace(opts.cwd);

    let cfg: Config;
    try {
      cfg = loadConfig(
        ws.root,
        {
          maxSteps: opts.maxSteps, model: opts.model, mode: mode.data as PermissionMode | undefined,
          allow: opts.allow, deny: opts.deny,
        },
        deps.home,
        env,
      );
    } catch (e) {
      err.write(`${errMsg(e)}\n`);
      return USAGE_ERROR;
    }
    for (const w of cfg.warnings) err.write(`警告：${w}\n`);

    const model = deps.model ?? buildModel(cfg, env);
    if ('problems' in model) {
      for (const p of model.problems) err.write(`${p}\n`);
      return USAGE_ERROR;
    }

    const instructions = loadInstructions(ws.root, deps.home);
    for (const w of instructions.warnings) err.write(`警告：${w}\n`);

    // 2) 会话记录与基线快照
    let policy = cfg.permissions;
    const shadow = new Shadow(ws.root, deps.home);
    let sid: string;
    let baseline: string | undefined;
    if (session) {
      sid = session.id;
      baseline = session.baseline_ref ?? undefined; // 恢复时沿用最初的基线
      store!.claimSession(sid, process.pid);
      err.write(`恢复会话 ${sid}\n`);
    } else {
      store = tryOpen();
      sid = store?.createSession({ workspaceRoot: ws.root, task: (spec as { task: string }).task, mode: policy.mode }) ?? newId();
      if (store) err.write(`会话 ${sid}\n`);
      try {
        baseline = await shadow.snapshot(sid);
        store?.setBaseline(sid, baseline, ws.hasGit ? await userHead(ws.root) : null);
      } catch (e) {
        err.write(`警告：无法建立基线快照，本次不能生成 diff 或撤销：${errMsg(e)}\n`);
        if (policy.mode === 'acceptEdits') {
          policy = { ...policy, mode: 'default' };
          err.write('已把 acceptEdits 降为 default：没有基线时，每次写入都需要你确认\n');
        }
      }
    }
    const fingerprint = baseline ? new Fingerprinter(shadow, sid) : undefined;
    const recorder = store ? createRecorder(store, sid) : undefined;

    // 3) 恢复计划：核对中断时刻的现场
    let resumed: ResumePlan | undefined;
    if (session) {
      resumed = await planResume(store!, session, ws.root, fingerprint ?? null);
      for (const n of resumed.notes) err.write(`恢复：${n}\n`);
      if (resumed.blockers.length) {
        for (const b of resumed.blockers) err.write(`${b}\n`);
        store!.markInterrupted(sid);
        return USAGE_ERROR;
      }
    }

    // 4) 两段式 Ctrl+C
    const ac = new AbortController();
    const onSigint = createSigintHandler({
      onGraceful: () => {
        err.write('\n正在停止…（再按一次 Ctrl+C 强制退出）\n');
        ac.abort();
      },
      onForce: () => {
        try { store?.markInterrupted(sid); } catch { /* 尽力而为 */ }
        process.exit(130);
      },
    });
    process.on('SIGINT', onSigint);

    const renderer = createRenderer(format.data as Format, out, err);
    const lock = new WorkspaceLock(path.join(home, '.vastmind', 'locks', sha256(ws.root).slice(0, 12) + '.lock'), sid);
    try {
      const outcome = await runAgent({
        model,
        systemPrompt: buildSystemPrompt({
          workspaceRoot: ws.root, hasGit: ws.hasGit, platform: process.platform,
          mode: policy.mode, instructions,
        }),
        ctx: {
          workspaceRoot: ws.root, hasGit: ws.hasGit, outputDir: cfg.outputDir,
          signal: ac.signal, redact, lock,
        },
        policy,
        approve: makeApprover({
          yes: Boolean(opts.yes), err,
          interactive: deps.interactive ?? Boolean(process.stdin.isTTY && process.stderr.isTTY),
        }),
        task: spec.kind === 'new' ? spec.task : spec.message?.trim() || '继续完成上一个任务。',
        maxSteps: cfg.maxSteps,
        initialMessages: resumed?.messages,
        initialSteps: resumed?.steps,
        initialUsage: resumed?.usage,
        initialGate: resumed ? { changed: resumed.changed, unverified: resumed.unverified } : undefined,
        actions: store ? createActionHooks(store, sid) : undefined,
        fingerprint,
        onMessage: recorder?.onMessage,
        onStep: recorder?.onStep,
        onEvent: (e) => {
          renderer.onEvent(e);
          recorder?.onEvent(e);
        },
      });

      // 收工快照：生成改动统计，并记下终点，供 diff 和 undo 使用
      if (baseline) {
        try {
          const end = await shadow.snapshot(sid);
          store?.setEnd(sid, end);
          const stat = await shadow.stat(baseline, end);
          err.write(
            stat.trim()
              ? `改动统计：\n${stat}查看完整 diff：vastmind diff ${sid}　撤销：vastmind undo ${sid}\n`
              : '没有文件改动\n',
          );
        } catch (e) {
          err.write(`警告：收工快照失败，diff 和撤销可能不完整：${errMsg(e)}\n`);
        }
      }

      renderer.finalize(outcome, { sessionId: store ? sid : undefined });
      return EXIT[outcome.status];
    } finally {
      process.removeListener('SIGINT', onSigint);
    }
  } finally {
    store?.close();
  }
}

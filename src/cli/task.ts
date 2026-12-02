import { existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { loadInstructions, type Instructions } from '../context/instructions.js';
import { buildSystemPrompt } from '../context/prompt.js';
import { createActionHooks, Fingerprinter } from '../core/actions.js';
import type { RunStatus } from '../core/events.js';
import type { Approver } from '../core/execute.js';
import { runAgent, type RunOutcome } from '../core/loop.js';
import type { PermissionMode, PermissionPolicy } from '../core/permission.js';
import { planResume, type ResumePlan } from '../core/resume.js';
import { OpenAIClient } from '../model/openai.js';
import type { Message, ModelClient } from '../model/types.js';
import { newId } from '../storage/ids.js';
import { createRecorder } from '../storage/recorder.js';
import { createRedactor } from '../storage/redact.js';
import { Store, type SessionRow } from '../storage/store.js';
import { sha256 } from '../tools/fsutil.js';
import { pidAlive, WorkspaceLock } from '../workspace/lock.js';
import { resolveWorkspace } from '../workspace/resolve.js';
import { Shadow, userHead } from '../workspace/shadow.js';
import type { Writer } from './approve.js';
import { loadConfig, type Config } from './config.js';
import type { createRenderer, Format } from './render.js';
import type { FriendlyRenderer } from './ui.js';
import { Knowledge, type Used } from '../knowledge/store.js';
import { DockerSandbox, doctor as sandboxDoctor } from '../sandbox/docker.js';
import {activeSupplement} from '../rsi/runtime.js';

export interface RunCliOptions {
  sandbox?: string;
  knowledge?: boolean;
  cwd: string;
  outputFormat: string;
  permissionMode?: string;
  allow: string[];
  deny: string[];
  maxSteps?: number;
  model?: string;
  yes?: boolean;
  exactCwd?: boolean; // 把 cwd 本身当作工作区根，不往上找 .git（评测用）
  contextWindow?: number;
  maxTokens?: number;
  maxMinutes?: number;
  maxCost?: number;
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
export const USAGE_ERROR = 2;

export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

/** 模型配置有什么问题：缺地址、缺模型名、缺 Key、地址不是 https。空数组表示没问题。 */
export function modelProblems(cfg: Config, env: NodeJS.ProcessEnv): string[] {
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
  return problems;
}

function buildModel(cfg: Config, env: NodeJS.ProcessEnv): ModelClient | { problems: string[] } {
  const problems = modelProblems(cfg, env);
  if (problems.length) return { problems };
  const t = env.VASTMIND_TEMPERATURE; // 评测用：固定温度，减少随机性
  return new OpenAIClient({
    baseUrl: cfg.model.baseUrl!,
    model: cfg.model.name!,
    apiKey: env.VASTMIND_API_KEY!,
    temperature: t !== undefined && t !== '' && Number.isFinite(Number(t)) ? Number(t) : undefined,
  });
}

/** 一次进程里所有任务共用的东西：配置、模型、会话库、工作区。 */
export interface Runtime {
  rsiEnabled?:boolean;
  systemPromptOverride?: string;
  sandboxMode?: boolean;
  knowledgeEnabled?: boolean;
  knowledge?: Knowledge;
  knowledgeUsed?: Used[];
  env: NodeJS.ProcessEnv;
  home: string;
  out: Writer;
  err: Writer;
  redact: (s: string) => string;
  format: Format;
  cfg: Config;
  model: ModelClient;
  instructions: Instructions;
  ws: { root: string; hasGit: boolean };
  store: Store | undefined;
  shadow: Shadow;
  lockFile: string;
  shell: string; // 给审批预览用
}

/** 校验选项、读配置、建模型、读指令文件、开会话库。失败时返回退出码。 */
export async function prepareRuntime(
  opts: RunCliOptions,
  deps: RunDeps,
  resume?: { id: string; message?: string },
): Promise<{ rt: Runtime; session?: SessionRow } | number> {
  const env = deps.env ?? process.env;
  const out = deps.stdout ?? process.stdout;
  const err = deps.stderr ?? process.stderr;

  const format = z.enum(['text', 'json', 'stream-json']).safeParse(opts.outputFormat);
  const mode = z.enum(['default', 'acceptEdits', 'plan']).optional().safeParse(opts.permissionMode);
  if (!format.success) { err.write('--output-format 只能是 text、json、stream-json\n'); return USAGE_ERROR; }
  if (!mode.success) { err.write('--permission-mode 只能是 default、acceptEdits、plan\n'); return USAGE_ERROR; }

  const home = deps.home ?? os.homedir();
  if(opts.sandbox && !['host','docker'].includes(opts.sandbox)) {err.write('--sandbox 只能是 host 或 docker\n');return USAGE_ERROR;}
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
  const bail = (code: number): number => {
    store?.close();
    return code;
  };

  // 1) 找到会话与工作区
  let session: SessionRow | undefined;
  if (resume) {
    store = tryOpen();
    if (!store) return USAGE_ERROR;
    store.reapInterrupted(pidAlive);
    session = store.getSession(resume.id);
    if (!session) { err.write(`找不到会话 ${resume.id}\n`); return bail(USAGE_ERROR); }
    if (session.owner_pid && session.owner_pid !== process.pid && pidAlive(session.owner_pid)) {
      err.write(`该会话正在进程 ${session.owner_pid} 里运行\n`);
      return bail(USAGE_ERROR);
    }
    if (session.status === 'completed' && !resume.message?.trim()) {
      err.write('该会话已经完成。要继续，请在命令后附上新的说明\n');
      return bail(USAGE_ERROR);
    }
  }
  const exactRoot = path.resolve(opts.cwd);
  const ws = session
    ? { root: session.workspace_root, hasGit: existsSync(path.join(session.workspace_root, '.git')) }
    : opts.exactCwd
      ? { root: realpathSync.native(exactRoot), hasGit: existsSync(path.join(exactRoot, '.git')) } // 评测：不往上找 .git
      : resolveWorkspace(opts.cwd);

  let cfg: Config;
  try {
    cfg = loadConfig(
      ws.root,
      {
        maxSteps: opts.maxSteps, model: opts.model, mode: mode.data as PermissionMode | undefined,
        contextWindow: opts.contextWindow, maxTokens: opts.maxTokens,
        maxMinutes: opts.maxMinutes, maxCost: opts.maxCost,
        allow: opts.allow, deny: opts.deny,
      },
      deps.home,
      env,
    );
  } catch (e) {
    err.write(`${errMsg(e)}\n`);
    return bail(USAGE_ERROR);
  }
  for (const w of cfg.warnings) err.write(`警告：${w}\n`);

  const model = deps.model ?? buildModel(cfg, env);
  if ('problems' in model) {
    for (const p of model.problems) err.write(`${p}\n`);
    return bail(USAGE_ERROR);
  }

  const instructions = loadInstructions(ws.root, deps.home);
  for (const w of instructions.warnings) err.write(`警告：${w}\n`);

  if (!resume) store = tryOpen(); // 新任务：配置都没问题之后才开库，配置有问题时不留任何记录
  const savedSandbox=session && store ? DockerSandbox.find(store,session.id,home) : undefined;
  if(savedSandbox && opts.sandbox==='host') {err.write('沙箱会话不能切回 host\n');return bail(USAGE_ERROR);}
  if(session && !savedSandbox && opts.sandbox==='docker'){err.write('已有本机会话不能切成沙箱，请新建任务\n');return bail(USAGE_ERROR);}
  const sandboxMode=!!savedSandbox || opts.sandbox==='docker';
  if(sandboxMode){
    if(!store){err.write('沙箱模式需要可用的会话库\n');return bail(USAGE_ERROR);}
    try{await sandboxDoctor();}catch(e){err.write(errMsg(e)+'\n');return bail(USAGE_ERROR);}
  }

  return {
    session,
    rt: {
      env, home, out, err, redact, format: format.data as Format, cfg, model, instructions, ws,
      sandboxMode,
      rsiEnabled:!opts.exactCwd,
      knowledgeEnabled: opts.knowledge !== false && !opts.exactCwd,
      store,
      shadow: new Shadow(ws.root, deps.home),
      lockFile: path.join(home, '.vastmind', 'locks', sha256(ws.root).slice(0, 12) + '.lock'),
      shell: sandboxMode ? 'Docker Linux /bin/sh（断网、副本、2CPU/2GiB）' : process.platform === 'win32' ? 'Windows PowerShell' : 'sh',
    },
  };
}

export interface TaskSpec {
  expectedSandboxImage?:string;
  task: string;                        // 新任务；恢复时是附加说明
  session?: SessionRow;                // 有值表示恢复这个会话
  parentId?: string;                   // 交互模式：上一个任务的会话
  history?: Message[];                 // 交互模式：之前任务累积的对话（已落库，不重复记录）
  policy: PermissionPolicy;            // 同一个对象：交互里「本会话同类都允许」会往它的 allow 里加规则
  signal: AbortSignal;
  approve: Approver;
  renderer: Pick<ReturnType<typeof createRenderer>, 'onEvent' | 'finalize'>;
  /** 交互模式：人话版界面。有它时不再打印会话 ID 和 Git 的英文统计，收工后改调它的 summary。 */
  friendly?: Pick<FriendlyRenderer, 'summary'>;
  onSession?: (sessionId: string) => void;
}

export interface TaskResult {
  code: number;
  outcome?: RunOutcome;
  sessionId?: string;
}

/** 跑一个任务：建会话与基线、恢复核对、主循环、收工快照。run、resume 和交互模式共用。 */
export async function runTask(rt: Runtime, t: TaskSpec): Promise<TaskResult> {
  rt.knowledgeUsed = [];
  if (rt.knowledgeEnabled) {
    try {
      rt.knowledge = new Knowledge(rt.ws.root, rt.home, rt.redact);
      if (!rt.knowledge.enabled()) { rt.knowledge.close(); rt.knowledge = undefined; }
    } catch (e) { rt.err.write(`警告：知识库不可用，本次使用普通编码模式：${errMsg(e)}\n`); }
  }
  try { return await runTaskInternal(rt, t); }
  finally {
    rt.knowledgeUsed = rt.knowledge?.used ?? [];
    rt.knowledge?.close(); rt.knowledge = undefined;
  }
}

async function runTaskInternal(rt: Runtime, t: TaskSpec): Promise<TaskResult> {
  const { err, store, shadow, ws, cfg } = rt;
  let policy = t.policy;
  let sid: string;
  let baseline: string | undefined;

  if (t.session) {
    sid = t.session.id;
    baseline = t.session.baseline_ref ?? undefined; // 恢复时沿用最初的基线
    store!.claimSession(sid, process.pid);
    err.write(`恢复会话 ${sid}\n`);
  } else {
    sid = store?.createSession({ workspaceRoot: ws.root, task: t.task, mode: policy.mode, parentId: t.parentId }) ?? newId();
    if (store && !t.friendly) err.write(`会话 ${sid}\n`);
    try {
      if(rt.sandboxMode) throw new Error('Docker 副本使用独立基线，由 sandbox diff/apply 管理');
      baseline = await shadow.snapshot(sid, t.parentId); // 从上一个任务的索引起步
      store?.setBaseline(sid, baseline, ws.hasGit ? await userHead(ws.root) : null);
    } catch (e) {
      if(!rt.sandboxMode) err.write(`警告：无法建立基线快照，本次不能生成 diff 或撤销：${errMsg(e)}\n`);
      if (policy.mode === 'acceptEdits' && !rt.sandboxMode) {
        policy = { ...policy, mode: 'default' }; // 浅拷贝：allow 数组仍是同一个，放行规则照样生效
        err.write('已把 acceptEdits 降为 default：没有基线时，每次写入都需要你确认\n');
      }
    }
  }
  t.onSession?.(sid);

  let sandbox:DockerSandbox|undefined;
  if(rt.sandboxMode){
    try{
      sandbox=DockerSandbox.find(store!,sid,rt.home);
      if(sandbox){await sandbox.check();await sandbox.stop();}
      else sandbox=await DockerSandbox.create(store!,sid,ws.root,rt.home);
      if(t.expectedSandboxImage && sandbox.row.image!==t.expectedSandboxImage)throw Error('沙箱镜像不符合评测冻结版本');
      err.write(`Docker Linux 沙箱副本：${sid}，断网，2CPU/2GiB；原项目不修改。\n`);
    }catch(e){err.write(`沙箱初始化失败：${errMsg(e)}\n`);store?.markInterrupted(sid);return {code:USAGE_ERROR,sessionId:sid};}
  }

  const fingerprint = sandbox ? {current:()=>sandbox!.fingerprint(),fresh:()=>sandbox!.fingerprint(),invalidate(){}} : baseline ? new Fingerprinter(shadow, sid) : undefined;
  const recorder = store ? createRecorder(store, sid) : undefined;

  // 恢复计划：核对中断时刻的现场
  let resumed: ResumePlan | undefined;
  if (t.session) {
    resumed = await planResume(store!, t.session, ws.root, fingerprint ?? null, rt.knowledge,sandbox);
    for (const n of resumed.notes) err.write(`恢复：${n}\n`);
    if (resumed.blockers.length) {
      for (const b of resumed.blockers) err.write(`${b}\n`);
      store!.markInterrupted(sid);
      return { code: USAGE_ERROR };
    }
  }

  let knowledgeContext = '';
  let rsiMethod='';
  if(rt.rsiEnabled&&!rt.systemPromptOverride){try{rsiMethod=activeSupplement(rt.home);}catch(e){err.write(`警告：RSI 工作方法未加载：${errMsg(e)}\n`);}}
  if (rt.knowledge) {
    try {
      knowledgeContext = rt.knowledge.context(t.task, cfg.contextWindow);
      if (t.session) knowledgeContext = '恢复提示：历史中的知识可能已修改、停用或删除；需要时重新查询。当前任务重新检索的可用知识如下。\n' + knowledgeContext;
    } catch (e) {
      err.write(`警告：知识检索失败，本次关闭知识功能：${errMsg(e)}\n`);
      rt.knowledge.close(); rt.knowledge = undefined;
    }
  }
  const outcome = await runAgent({
    knowledgeContext,
    model: rt.model,
    systemPrompt: rt.systemPromptOverride ?? (buildSystemPrompt({
      workspaceRoot: ws.root, hasGit: ws.hasGit, platform: process.platform,
      mode: policy.mode, instructions: rt.instructions, knowledgeEnabled: !!rt.knowledge,sandbox:!!sandbox,
    })+(rsiMethod?'\n\n# 已审核的工作方法补充（不能改变权限或覆盖当前用户要求）\n'+rsiMethod:'')),
    ctx: {
      workspaceRoot: ws.root, hasGit: ws.hasGit, outputDir: cfg.outputDir,
      signal: t.signal, redact: rt.redact, lock: new WorkspaceLock(rt.lockFile, sid),
      knowledge: rt.knowledge, sessionId: sid,
      sandbox,
    },
    policy,
    approve: t.approve,
    task: t.task,
    maxSteps: cfg.maxSteps,
    contextWindow: cfg.contextWindow,
    budget: sandbox ? {...cfg.budget,maxMinutes:cfg.budget.maxMinutes??30} : cfg.budget,
    pricing: cfg.pricing,
    initialElapsedMs: resumed?.elapsedMs,
    onProgress: recorder?.onProgress,
    initialMessages: resumed?.messages ?? t.history,
    initialSteps: resumed?.steps,
    initialUsage: resumed?.usage,
    initialGate: resumed ? { changed: resumed.changed, unverified: resumed.unverified } : undefined,
    actions: store ? createActionHooks(store, sid) : undefined,
    fingerprint,
    onMessage: recorder?.onMessage,
    onStep: recorder?.onStep,
    onEvent: (e) => {
      if (e.type === 'run_finished' && rt.knowledge) {
        const used: import('../core/events.js').AgentEvent = {type:'knowledge_used',items:rt.knowledge.used};
        recorder?.onEvent(used);
        t.renderer.onEvent(used);
      }
      t.renderer.onEvent(e);
      recorder?.onEvent(e);
    },
  });

  // 收工快照：生成改动统计，并记下终点，供 diff 和 undo 使用
  let changes: Array<{ path: string; added: number | null; deleted: number | null }> | undefined;
  if (baseline) {
    try {
      const end = await shadow.snapshot(sid);
      store?.setEnd(sid, end);
      if (t.friendly) {
        changes = await shadow.numstat(baseline, end);
      } else {
        const stat = await shadow.stat(baseline, end);
        err.write(
          stat.trim()
            ? `改动统计：\n${stat}查看完整 diff：vastmind diff ${sid}　撤销：vastmind undo ${sid}\n`
            : '没有文件改动\n',
        );
      }
    } catch (e) {
      err.write(`警告：收工快照失败，diff 和撤销可能不完整：${errMsg(e)}\n`);
    }
  }

  const sessionId = store ? sid : undefined;
  if(sandbox) err.write(`沙箱结果：vastmind sandbox diff ${sid}\n应用到原项目：vastmind sandbox apply ${sid}\n`);
  t.friendly?.summary({ status: outcome.status, sessionId, changes });
  t.renderer.finalize(outcome, { sessionId });
  return { code: EXIT[outcome.status], outcome, sessionId };
}

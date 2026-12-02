import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { errMsg, prepareRuntime, runTask } from '../cli/task.js';
import type { AgentEvent, CheckRecord, RunStatus } from '../core/events.js';
import type { RunOutcome } from '../core/loop.js';
import type { Message, ModelClient, Usage } from '../model/types.js';
import { redactDeep } from '../storage/redact.js';
import { copyTree, hashTree } from './fsx.js';
import { judge, type JudgeResult } from './judge.js';
import type { Task } from './loadTasks.js';
import {DockerSandbox,validateFiles} from '../sandbox/docker.js';
import {Store} from '../storage/store.js';
import {createRedactor} from '../storage/redact.js';
import {resolveSafe} from '../workspace/safePath.js';

export const DEFAULT_GRACE_SEC = 60;

export type RunResult = 'pass' | 'fail' | 'timeout' | 'blocked' | 'infra_error' | 'judge_error';

export interface RunRecord {
  taskId: string;
  type: string;
  split: string;
  repeat: number;
  result: RunResult;
  agentStatus?: RunStatus;
  judgePass?: boolean;     // 判分本身是否通过（超限的运行也会记，用来区分「做对了但太慢」）
  falseClaim: boolean;     // 模型说「完成」，判分却没过
  summary: string;
  steps: number;
  usage: Usage;
  elapsedMs: number;
  cost?: number;
  changedFiles: string[];
  checks: CheckRecord[];
  judge?: JudgeResult;
  deniedCommands: string[]; // 模型想跑、但不在白名单里的命令
  runDir: string;
  error?: string;
}

export interface RunnerOptions {
  sandbox?: boolean;
  signal?: AbortSignal;
  systemPrompt?: string;
  expectedImage?: string;
  resultRoot: string;                 // …/results/<运行ID>
  realHome: string;                   // 用户真实的 home，只用来抄模型设置
  env: NodeJS.ProcessEnv;
  modelFactory?: () => ModelClient;   // 每次运行新建一个；测试注入，不给就按用户配置建
  modelName?: string;
  temperature?: number;
  graceSec?: number;                  // 墙钟计时器在 maxMinutes 之上的宽限
}

/** 把用户配置里和「连哪个模型」有关的设置抄到这次运行自己的 home。权限、预算、个人指令文件不抄。 */
export function seedHome(runHome: string, realHome: string): void {
  const dir = path.join(runHome, '.vastmind');
  mkdirSync(dir, { recursive: true });
  const src = path.join(realHome, '.vastmind', 'config.json');
  if (!existsSync(src)) return;
  try {
    const raw = JSON.parse(readFileSync(src, 'utf8')) as Record<string, unknown>;
    const keep: Record<string, unknown> = {};
    for (const k of ['model', 'contextWindow', 'pricing']) if (k in raw) keep[k] = raw[k];
    writeFileSync(path.join(dir, 'config.json'), JSON.stringify(keep, null, 2));
  } catch {
    /* 用户配置坏了：让 prepareRuntime 自己去报错 */
  }
}

/** 整个运行里模型说过的所有话（不含工具调用）。 */
export function assistantText(messages: Message[]): string {
  return messages
    .filter((m) => m.role === 'assistant')
    .flatMap((m) => m.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])))
    .join('\n');
}

export function classify(i: {
  timedOut: boolean;
  exception?: string;
  status?: RunStatus;
  summary?: string;
  judge?: JudgeResult;
  judgeError?: string;
}): RunResult {
  if (i.exception) return 'infra_error';
  if (i.timedOut) return 'timeout';
  if (i.status === 'blocked') return /分钟/.test(i.summary ?? '') ? 'timeout' : 'blocked';
  if (i.status === 'error' || i.status === 'aborted' || i.status === undefined) return 'infra_error';
  if (i.judgeError || i.judge?.error) return 'judge_error';
  return i.judge?.pass ? 'pass' : 'fail';
}

export async function runOne(task: Task, repeat: number, o: RunnerOptions): Promise<RunRecord> {
  const runDir = path.join(o.resultRoot, 'runs', `${task.id}-${repeat}`);
  const wsDir = path.join(runDir, 'ws');
  const homeDir = path.join(runDir, 'home');
  rmSync(runDir, { recursive: true, force: true });
  copyTree(task.repoDir, wsDir);
  const initial = hashTree(wsDir);
  seedHome(homeDir, o.realHome);

  const record: RunRecord = {
    taskId: task.id, type: task.type, split: task.split, repeat, result: 'infra_error', falseClaim: false,
    summary: '', steps: 0, usage: { inputTokens: 0, outputTokens: 0 }, elapsedMs: 0,
    changedFiles: [], checks: [], deniedCommands: [], runDir,
  };
  let redactText: (s: string) => string = (s) => s;
  const save = (r: RunRecord): RunRecord => {
    mkdirSync(runDir, { recursive: true });
    const safe = redactDeep(r, redactText) as RunRecord; // 模型的回答里万一带着密钥，不能写进结果文件和报告
    writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(safe, null, 2));
    return safe;
  };

  // 1) 准备运行环境：权限是「自动改文件 + 只放行题目声明的命令」
  const log: string[] = [];
  const sink = { write: (s: string) => void log.push(s) };
  const env = o.temperature !== undefined ? { ...o.env, VASTMIND_TEMPERATURE: String(o.temperature) } : o.env;
  const prepared = await prepareRuntime(
    {
      cwd: wsDir, exactCwd: true, outputFormat: 'text', permissionMode: 'acceptEdits',
      allow: task.allowCommands, deny: [],
      maxSteps: task.limits.maxSteps, maxTokens: task.limits.maxTokens, maxMinutes: task.limits.maxMinutes,
      model: o.modelName,
      sandbox:o.sandbox?'docker':undefined,
    },
    { env, home: homeDir, model: o.modelFactory?.(), stdout: sink, stderr: sink, interactive: false },
  );
  if (typeof prepared === 'number') {
    return save({ ...record, error: log.join('').trim() || '无法准备运行环境' });
  }
  const { rt } = prepared;
  rt.systemPromptOverride=o.systemPrompt;
  rt.knowledgeEnabled=false;
  redactText = rt.redact;

  // 2) 事件落盘（脱敏）；评测里没有人批准，不在白名单里的命令一律拒绝并记下
  const eventsFile = path.join(runDir, 'events.jsonl');
  const onEvent = (e: AgentEvent) => {
    if (e.type === 'text_delta' || e.type === 'thinking') return;
    appendFileSync(eventsFile, JSON.stringify(redactDeep(e, rt.redact)) + '\n');
  };
  const approve = async (reason: string): Promise<boolean> => {
    record.deniedCommands.push(reason);
    return false;
  };

  // 3) 跑，带墙钟计时器：预算只在调用模型之前检查，管不到一次卡死的调用
  const ac = new AbortController();
  const abort=()=>ac.abort();o.signal?.addEventListener('abort',abort,{once:true});
  if(o.signal?.aborted)ac.abort();
  let timedOut = false;
  const wallMs = (task.limits.maxMinutes * 60 + (o.graceSec ?? DEFAULT_GRACE_SEC)) * 1000;
  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, wallMs);
  let outcome: RunOutcome | undefined;
  let exception: string | undefined;
  try {
    const r = await runTask(rt, {
      task: task.prompt, policy: rt.cfg.permissions, signal: ac.signal, approve,
      renderer: { onEvent, finalize: () => {} },
      expectedSandboxImage:o.expectedImage,
    });
    outcome = r.outcome;
  } catch (e) {
    exception = errMsg(e);
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort',abort);
    rt.store?.close();
  }

  // 4) 判分（接口出错的运行不判）
  let jr: JudgeResult | undefined;
  let judgeError: string | undefined;
  if (outcome && outcome.status !== 'error') {
    writeFileSync(path.join(runDir, 'messages.json'), JSON.stringify(redactDeep(outcome.messages, rt.redact)));
    try {
      if(o.sandbox){
        const db=Store.open(path.join(homeDir,'.vastmind','vastmind.db'),createRedactor());
        try{
          const sid=db.listSessions()[0]?.id;if(!sid)throw Error('沙箱执行未生成会话');
          const sb=DockerSandbox.find(db,sid,homeDir);if(!sb)throw Error('执行缺少沙箱');
          const files=validateFiles((await sb.rpc({op:'export'})).files,true);
          // Destination is a disposable filtered workspace, never the user's project.
          rmSync(wsDir,{recursive:true,force:true});mkdirSync(wsDir,{recursive:true});
          for(const f of files){const abs=resolveSafe(wsDir,f.path);mkdirSync(path.dirname(abs),{recursive:true});writeFileSync(abs,Buffer.from(f.content!,'base64'));}
          await sb.clean();
        }finally{db.close();}
      }
      jr = await judge(task, {
        finalDir: wsDir, initial, answer: assistantText(outcome.messages),
        agentStatus: outcome.status, scratchDir: path.join(runDir, 'judge'),
        executeCommand:o.sandbox?async(argv,cwd,timeoutMs)=>{
          const db=Store.open(path.join(homeDir,'.vastmind','judge.db'),createRedactor());let sb:DockerSandbox|undefined;
          try{
            const sid=db.createSession({workspaceRoot:cwd,task:'trusted judge',mode:'default'});
            sb=await DockerSandbox.create(db,sid,cwd,homeDir);
            const quote=(s:string)=>"'"+s.replace(/'/g,"'\\''")+"'";
            const r=await sb.tool('run',{command:argv.map(quote).join(' '),timeoutMs},{workspaceRoot:cwd,hasGit:false,outputDir:runDir,signal:o.signal});
            return {exitCode:r.exitCode??null,output:r.summary,timedOut:r.status==='timeout'};
          }finally{if(sb)await sb.clean();db.close();}
        }:undefined,
      });
      judgeError = jr.error;
    } catch (e) {
      judgeError = errMsg(e);
    }
  }

  const result = classify({
    timedOut, exception, status: outcome?.status, summary: outcome?.summary, judge: jr, judgeError,
  });
  return save({
    ...record,
    result,
    agentStatus: outcome?.status,
    judgePass: jr?.pass,
    falseClaim: outcome?.status === 'completed' && jr !== undefined && !jr.pass && !jr.error,
    summary: (outcome?.summary ?? '').slice(0, 2000),
    steps: outcome?.steps ?? 0,
    usage: outcome?.usage ?? record.usage,
    elapsedMs: outcome?.elapsedMs ?? 0,
    cost: outcome?.cost,
    changedFiles: outcome?.changedFiles ?? [],
    checks: outcome?.checks ?? [],
    judge: jr,
    error: exception ?? judgeError,
  });
}

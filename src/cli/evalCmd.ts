import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import { buildSystemPrompt } from '../context/prompt.js';
import { toToolSpecs } from '../context/toolSpecs.js';
import { compareReports, formatComparison } from '../eval/compare.js';
import { fixturesHash, loadTasks, type Task } from '../eval/loadTasks.js';
import { formatReport, summarize, type Report } from '../eval/report.js';
import { runOne, type RunRecord } from '../eval/runner.js';
import { validateAll } from '../eval/validate.js';
import type { ModelClient } from '../model/types.js';
import { sha256 } from '../tools/fsutil.js';
import { TOOLS } from '../tools/registry.js';
import type { Writer } from './approve.js';
import { loadConfig } from './config.js';
import { modelProblems } from './task.js';

const DEFAULT_TASKS_DIR = fileURLToPath(new URL('../../evals/tasks', import.meta.url));

export interface EvalDeps {
  env?: NodeJS.ProcessEnv;
  home?: string;
  stdout?: Writer;
  stderr?: Writer;
  tasksDir?: string;
  modelFactory?: () => ModelClient; // 测试注入
  graceSec?: number;
}

export interface EvalRunOptions {
  split: string; // dev | heldout | all
  types?: string[];
  tasks?: string[];
  repeat: number;
  concurrency: number;
  model?: string;
  temperature?: string; // 数字，或 off
  out?: string;
  maxTotalTokens?: number;
  dryRun?: boolean;
}

/** 题目里的项目用 Node 自带的 TypeScript 支持跑，要求 22.18 及以上。 */
export function nodeSupportsFixtures(v: string = process.versions.node): boolean {
  const [maj = 0, min = 0] = v.split('.').map(Number);
  return maj > 22 || (maj === 22 && min >= 18);
}

function select(all: Task[], o: EvalRunOptions): Task[] {
  return all.filter(
    (t) =>
      (o.split === 'all' || t.split === o.split) &&
      (!o.types?.length || o.types.includes(t.type)) &&
      (!o.tasks?.length || o.tasks.includes(t.id)),
  );
}

async function pool<T>(items: T[], n: number, work: (x: T) => Promise<void>, stop: () => boolean): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async () => {
      while (!stop()) {
        const k = next++;
        if (k >= items.length) return;
        await work(items[k]!);
      }
    }),
  );
}

async function commitInfo(): Promise<string | undefined> {
  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  const head = await execa('git', ['rev-parse', '--short', 'HEAD'], { cwd, reject: false });
  if (head.exitCode !== 0) return undefined;
  const dirty = await execa('git', ['status', '--porcelain'], { cwd, reject: false });
  return String(head.stdout).trim() + (String(dirty.stdout).trim() ? '-dirty' : '');
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function evalRunCommand(o: EvalRunOptions, deps: EvalDeps = {}): Promise<number> {
  const env = deps.env ?? process.env;
  const out = deps.stdout ?? process.stdout;
  const err = deps.stderr ?? process.stderr;
  const realHome = deps.home ?? os.homedir();
  const tasksDir = deps.tasksDir ?? DEFAULT_TASKS_DIR;

  if (!nodeSupportsFixtures()) {
    err.write(`评测题目需要 Node 22.18 或更高版本（自带 TypeScript 支持），当前是 ${process.versions.node}\n`);
    return 2;
  }
  if (!['dev', 'heldout', 'all'].includes(o.split)) {
    err.write('--split 只能是 dev、heldout、all\n');
    return 2;
  }

  let all: Task[];
  try {
    all = loadTasks(tasksDir);
  } catch (e) {
    err.write(`${msg(e)}\n`);
    return 2;
  }
  const tasks = select(all, o);
  if (tasks.length === 0) {
    err.write('没有符合条件的题目\n');
    return 2;
  }

  // 开跑前先检查模型配置，免得每一次运行都报同一个错
  if (!deps.modelFactory) {
    try {
      const cfg = loadConfig(process.cwd(), { model: o.model }, realHome, env);
      const problems = modelProblems(cfg, env);
      if (problems.length) {
        for (const p of problems) err.write(`${p}\n`);
        return 2;
      }
    } catch (e) {
      err.write(`${msg(e)}\n`);
      return 2;
    }
  }

  // 先把每题各跑 1 次，再跑第 2 轮、第 3 轮：中途停下也有每题至少 1 次的结果
  const jobs: Array<{ task: Task; repeat: number }> = [];
  for (let r = 1; r <= o.repeat; r++) for (const task of tasks) jobs.push({ task, repeat: r });

  if (o.split !== 'dev') {
    err.write('⚠ 保留集只用于版本验收：不要根据它的失败去改提示词或代码，否则它就成了第二个开发集。\n');
  }
  const ceiling = jobs.reduce((s, j) => s + j.task.limits.maxTokens, 0);
  out.write(
    `将运行 ${tasks.length} 题 × ${o.repeat} 次 = ${jobs.length} 次运行，并发 ${o.concurrency}；` +
      `token 用量上限最多 ${(ceiling / 1e6).toFixed(1)}M（实际通常只有一小部分）\n`,
  );
  if (o.dryRun) {
    for (const t of tasks) out.write(`  ${t.id}  [${t.type}/${t.split}]  ${t.title}\n`);
    return 0;
  }

  const runId = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  const resultRoot = o.out ?? path.join(realHome, '.vastmind', 'evals', runId);
  mkdirSync(resultRoot, { recursive: true });
  const temperature = o.temperature === 'off' ? undefined : o.temperature === undefined ? 0 : Number(o.temperature);

  let stopped = false;
  let interrupted = false;
  let spent = 0;
  const onSigint = () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    stopped = true;
    err.write('\n正在收尾：不再开始新的运行，等正在跑的结束后写出部分报告……（再按一次强制退出）\n');
  };
  process.on('SIGINT', onSigint);

  const records: RunRecord[] = [];
  try {
    await pool(
      jobs,
      o.concurrency,
      async ({ task, repeat }) => {
        const rec = await runOne(task, repeat, {
          resultRoot, realHome, env, modelName: o.model, temperature, graceSec: deps.graceSec,
          modelFactory: deps.modelFactory,
        });
        records.push(rec);
        const used = rec.usage.inputTokens + rec.usage.outputTokens;
        spent += used;
        if (o.maxTotalTokens !== undefined && spent >= o.maxTotalTokens && !stopped) {
          stopped = true;
          err.write(`已用 ${spent} tokens，达到总上限 ${o.maxTotalTokens}，不再开始新的运行\n`);
        }
        out.write(
          `[${records.length}/${jobs.length}] ${task.id} #${repeat}  ${rec.result}  ${rec.steps} 步 ` +
            `${(rec.elapsedMs / 1000).toFixed(1)} 秒 ${(used / 1000).toFixed(1)}k tokens` +
            `${rec.falseClaim ? '  ⚠说完成却没过' : ''}\n`,
        );
      },
      () => stopped,
    );
  } finally {
    process.removeListener('SIGINT', onSigint);
  }

  let cfg: ReturnType<typeof loadConfig> | undefined;
  try {
    cfg = loadConfig(process.cwd(), { model: o.model }, realHome, env);
  } catch {
    cfg = undefined;
  }
  const host = (() => {
    try {
      return new URL(cfg?.model.baseUrl ?? '').host;
    } catch {
      return '(未知)';
    }
  })();

  const report: Report = {
    schema: 1,
    runId,
    createdAt: new Date().toISOString(),
    interrupted,
    environment: {
      model: o.model ?? cfg?.model.name ?? '(注入的模型)',
      endpointHost: host,
      temperature,
      contextWindow: cfg?.contextWindow ?? 0,
      vastmindCommit: await commitInfo(),
      systemPromptHash: sha256(
        buildSystemPrompt({
          workspaceRoot: '<工作区>', hasGit: false, platform: process.platform, mode: 'acceptEdits',
          instructions: { sources: [], text: '', warnings: [] },
        }),
      ).slice(0, 12),
      toolsHash: sha256(JSON.stringify(toToolSpecs(TOOLS, 'acceptEdits'))).slice(0, 12),
      fixturesHash: fixturesHash(tasksDir),
      node: process.versions.node,
      platform: process.platform,
    },
    filter: { split: o.split, types: o.types ?? [], tasks: o.tasks ?? [], repeat: o.repeat },
    runs: records.sort((a, b) => a.taskId.localeCompare(b.taskId) || a.repeat - b.repeat),
    summary: summarize(records, Object.fromEntries(all.map((t) => [t.id, t.title]))),
  };
  writeFileSync(path.join(resultRoot, 'report.json'), JSON.stringify(report, null, 2));
  const text = formatReport(report);
  writeFileSync(path.join(resultRoot, 'summary.txt'), text);
  out.write('\n' + text + `\n结果目录：${resultRoot}\n`);

  if (interrupted) return 130;
  return report.summary.overall.infra + report.summary.overall.judgeErrors > 0 ? 3 : 0;
}

export async function evalListCommand(deps: EvalDeps = {}): Promise<number> {
  const out = deps.stdout ?? process.stdout;
  const tasks = loadTasks(deps.tasksDir ?? DEFAULT_TASKS_DIR);
  for (const t of tasks) out.write(`${t.id.padEnd(32)} ${t.type.padEnd(9)} ${t.split.padEnd(8)} ${t.title}\n`);
  out.write(
    `共 ${tasks.length} 题（开发集 ${tasks.filter((t) => t.split === 'dev').length}，` +
      `保留集 ${tasks.filter((t) => t.split === 'heldout').length}）\n`,
  );
  return 0;
}

export async function evalValidateCommand(deps: EvalDeps = {}): Promise<number> {
  const out = deps.stdout ?? process.stdout;
  if (!nodeSupportsFixtures()) {
    (deps.stderr ?? process.stderr).write('需要 Node 22.18 或更高版本\n');
    return 2;
  }
  const results = await validateAll(loadTasks(deps.tasksDir ?? DEFAULT_TASKS_DIR));
  let bad = 0;
  for (const r of results) {
    if (r.problems.length === 0) out.write(`✓ ${r.taskId}\n`);
    else {
      bad++;
      out.write(`✗ ${r.taskId}\n${r.problems.map((p) => `    ${p}`).join('\n')}\n`);
    }
  }
  out.write(`\n${results.length - bad}/${results.length} 题通过自检\n`);
  return bad ? 1 : 0;
}

const readReport = (file: string): Report => JSON.parse(readFileSync(file, 'utf8')) as Report;

export async function evalCompareCommand(a: string, b: string, deps: EvalDeps = {}): Promise<number> {
  (deps.stdout ?? process.stdout).write(formatComparison(compareReports(readReport(a), readReport(b))));
  return 0;
}

export async function evalShowCommand(file: string, o: { verbose?: boolean }, deps: EvalDeps = {}): Promise<number> {
  (deps.stdout ?? process.stdout).write(formatReport(readReport(file), o));
  return 0;
}

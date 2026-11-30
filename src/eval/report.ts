import { displayWidth } from '../cli/style.js';
import type { RunRecord, RunResult } from './runner.js';

export const SCORED: ReadonlySet<RunResult> = new Set<RunResult>(['pass', 'fail', 'timeout', 'blocked']);
export const SYMBOL: Record<RunResult, string> = {
  pass: '✓', fail: '✗', timeout: '⏱', blocked: '⏸', infra_error: '!', judge_error: '?',
};
export const TYPE_LABEL: Record<string, string> = {
  fix: '修缺陷', feature: '小功能', create: '空目录创建', refactor: '重构', review: '代码审查', edge: '异常场景',
};
const TYPE_ORDER = Object.keys(TYPE_LABEL);

export interface Environment {
  model: string;
  endpointHost: string;
  temperature?: number;
  contextWindow: number;
  vastmindCommit?: string;   // 提交的短哈希，带 -dirty 表示还有没提交的改动
  systemPromptHash: string;  // 系统提示一变，这个就变：对比报告时看得出「提示词是不是同一版」
  toolsHash: string;
  fixturesHash: string;      // 题目内容的哈希：不同就是不同的题，不能直接比
  node: string;
  platform: string;
}

export interface Group {
  tasks: number;             // 至少有一次计分运行的题数
  runs: number;              // 全部运行次数（含不计分的）
  scored: number;            // 计分的运行次数
  pass: number;
  passRate: number | null;   // 按题平均：每题先算自己的通过率，再对题取平均
  falseClaims: number;       // 模型说「完成」，判分却没过
  timeouts: number;
  blocked: number;
  infra: number;             // 接口等出错，不计成绩
  judgeErrors: number;       // 判分器出错，不计成绩
  avgSteps: number;
  tokens: number;
  cost?: number;
}

export interface TaskSummary {
  taskId: string;
  title: string;
  type: string;
  split: string;
  runs: number;
  scored: number;
  pass: number;
  passRate: number | null;
  sequence: string;          // 每次运行一个符号，如 ✓✗✓
}

export interface Summary {
  overall: Group;
  byType: Record<string, Group>;
  bySplit: Record<string, Group>;
  tasks: TaskSummary[];
  flaky: string[];           // 同一题有时过有时不过
}

export interface Report {
  schema: 1;
  runId: string;
  createdAt: string;
  interrupted: boolean;
  environment: Environment;
  filter: { split: string; types: string[]; tasks: string[]; repeat: number };
  runs: RunRecord[];
  summary: Summary;
}

function summarizeGroup(rs: RunRecord[]): Group {
  const perTask = new Map<string, RunRecord[]>();
  for (const r of rs) perTask.set(r.taskId, [...(perTask.get(r.taskId) ?? []), r]);
  const rates: number[] = [];
  for (const list of perTask.values()) {
    const scored = list.filter((r) => SCORED.has(r.result));
    if (scored.length > 0) rates.push(scored.filter((r) => r.result === 'pass').length / scored.length);
  }
  const count = (res: RunResult) => rs.filter((r) => r.result === res).length;
  const costs = rs.map((r) => r.cost).filter((c): c is number => c !== undefined);
  return {
    tasks: rates.length,
    runs: rs.length,
    scored: rs.filter((r) => SCORED.has(r.result)).length,
    pass: count('pass'),
    passRate: rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null,
    falseClaims: rs.filter((r) => r.falseClaim).length,
    timeouts: count('timeout'),
    blocked: count('blocked'),
    infra: count('infra_error'),
    judgeErrors: count('judge_error'),
    avgSteps: rs.length ? rs.reduce((a, r) => a + r.steps, 0) / rs.length : 0,
    tokens: rs.reduce((a, r) => a + r.usage.inputTokens + r.usage.outputTokens, 0),
    cost: costs.length ? costs.reduce((a, b) => a + b, 0) : undefined,
  };
}

export function summarize(runs: RunRecord[], titles: Record<string, string> = {}): Summary {
  const by = (key: (r: RunRecord) => string) => {
    const m = new Map<string, RunRecord[]>();
    for (const r of runs) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
    return Object.fromEntries([...m].map(([k, v]) => [k, summarizeGroup(v)]));
  };

  const perTask = new Map<string, RunRecord[]>();
  for (const r of runs) perTask.set(r.taskId, [...(perTask.get(r.taskId) ?? []), r]);
  const tasks: TaskSummary[] = [...perTask].map(([taskId, list]) => {
    const sorted = [...list].sort((a, b) => a.repeat - b.repeat);
    const scored = sorted.filter((r) => SCORED.has(r.result));
    const pass = scored.filter((r) => r.result === 'pass').length;
    return {
      taskId, title: titles[taskId] ?? '', type: sorted[0]!.type, split: sorted[0]!.split,
      runs: sorted.length, scored: scored.length, pass,
      passRate: scored.length ? pass / scored.length : null,
      sequence: sorted.map((r) => SYMBOL[r.result]).join(''),
    };
  });
  tasks.sort(
    (a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || a.taskId.localeCompare(b.taskId),
  );

  return {
    overall: summarizeGroup(runs),
    byType: by((r) => r.type),
    bySplit: by((r) => r.split),
    tasks,
    flaky: tasks.filter((t) => t.pass > 0 && t.pass < t.scored).map((t) => t.taskId),
  };
}

const pct = (x: number | null) => (x === null ? '—' : `${(x * 100).toFixed(1)}%`);
const pad = (s: string, w: number) => s + ' '.repeat(Math.max(0, w - displayWidth(s)));

export function formatReport(r: Report, opts: { verbose?: boolean } = {}): string {
  const e = r.environment;
  const o = r.summary.overall;
  const L: string[] = [];
  L.push(`评测 ${r.runId}${r.interrupted ? '（被中断，只有部分结果）' : ''}`);
  L.push(
    `模型 ${e.model}　接口 ${e.endpointHost}　温度 ${e.temperature ?? '默认'}　题库 ${e.fixturesHash}　版本 ${e.vastmindCommit ?? '未知'}`,
  );
  L.push(`范围：${r.filter.split}，每题 ${r.filter.repeat} 次，共 ${o.runs} 次运行\n`);

  L.push(
    `${pad('', 16)}${pad('通过率', 9)}${pad('通过/计分', 11)}${pad('超时', 6)}${pad('阻塞', 6)}${pad('接口错', 7)}${pad('判分错', 7)}说完成却没过`,
  );
  const row = (name: string, g: Group) =>
    L.push(
      `${pad(name, 16)}${pad(pct(g.passRate), 9)}${pad(`${g.pass}/${g.scored}`, 11)}${pad(String(g.timeouts), 6)}${pad(String(g.blocked), 6)}${pad(String(g.infra), 7)}${pad(String(g.judgeErrors), 7)}${g.falseClaims}`,
    );
  row('全部', o);
  L.push('按类型');
  for (const t of TYPE_ORDER) if (r.summary.byType[t]) row(`  ${TYPE_LABEL[t]}`, r.summary.byType[t]!);
  if (Object.keys(r.summary.bySplit).length > 1) {
    L.push('按集合');
    for (const [k, g] of Object.entries(r.summary.bySplit)) row(`  ${k === 'dev' ? '开发集' : '保留集'}`, g);
  }

  L.push(
    `\n平均 ${o.avgSteps.toFixed(1)} 步，共用 ${(o.tokens / 1000).toFixed(1)}k tokens${o.cost !== undefined ? `，费用约 ${o.cost.toFixed(2)}` : ''}`,
  );
  if (r.summary.flaky.length) L.push(`不稳定的题（同一题有时过有时不过）：${r.summary.flaky.join('、')}`);

  const shown = r.summary.tasks.filter((t) => (t.passRate ?? 1) < 1 || opts.verbose);
  if (shown.length) {
    L.push(
      opts.verbose
        ? '\n每题结果（✓通过 ✗失败 ⏱超时 ⏸阻塞 !接口错 ?判分错）'
        : '\n没有全部通过的题（✓通过 ✗失败 ⏱超时 ⏸阻塞 !接口错 ?判分错）',
    );
    for (const t of shown) L.push(`  ${pad(t.taskId, 32)}${pad(t.sequence, 8)}${t.title}`);
  }
  return L.join('\n') + '\n';
}

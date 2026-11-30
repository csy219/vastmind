import type { Report } from './report.js';

export interface TaskDelta {
  taskId: string;
  type: string;
  a: { pass: number; scored: number };
  b: { pass: number; scored: number };
  delta: number;
  verdict: 'better' | 'worse' | 'same';
}

export interface Comparison {
  warnings: string[];
  overall: {
    a: number | null;
    b: number | null;
    delta: number | null;
    se: number;
    verdict: 'better' | 'worse' | 'unclear';
  };
  tasks: TaskDelta[];
  onlyInA: string[];
  onlyInB: string[];
  falseClaims: { a: number; b: number };
}

/** 按题平均的标准误差，粗估：每题的方差用平滑后的通过率算，避免「3 次全过」被当成方差为 0。 */
function standardError(ts: Array<{ pass: number; scored: number }>): number {
  if (ts.length === 0) return 0;
  const v = ts.reduce((acc, t) => {
    const p = (t.pass + 0.5) / (t.scored + 1);
    return acc + (p * (1 - p)) / t.scored;
  }, 0);
  return Math.sqrt(v) / ts.length;
}

export function compareReports(a: Report, b: Report): Comparison {
  const warnings: string[] = [];
  if (a.environment.fixturesHash !== b.environment.fixturesHash) {
    warnings.push('两份报告用的不是同一套题（题库哈希不同），成绩不能直接比较；下面只比较两边都有的题');
  }
  if (a.environment.model !== b.environment.model) {
    warnings.push(`模型不同：${a.environment.model} 对 ${b.environment.model}`);
  }
  if (a.environment.temperature !== b.environment.temperature) warnings.push('温度设置不同');
  if (a.filter.split !== b.filter.split) warnings.push(`测的集合不同：${a.filter.split} 对 ${b.filter.split}`);
  if (a.environment.systemPromptHash === b.environment.systemPromptHash && a.environment.toolsHash === b.environment.toolsHash) {
    warnings.push('系统提示和工具清单完全一样：如果成绩有差别，来自模型的随机性或代码里别的改动');
  }

  const rates = (r: Report) =>
    new Map(
      r.summary.tasks
        .filter((t) => t.scored > 0)
        .map((t) => [t.taskId, { pass: t.pass, scored: t.scored, type: t.type }] as const),
    );
  const ra = rates(a);
  const rb = rates(b);
  const common = [...ra.keys()].filter((id) => rb.has(id)).sort();

  const tasks: TaskDelta[] = common.map((id) => {
    const x = ra.get(id)!;
    const y = rb.get(id)!;
    const delta = y.pass / y.scored - x.pass / x.scored;
    return {
      taskId: id, type: x.type, a: x, b: y, delta,
      verdict: delta > 0 ? 'better' : delta < 0 ? 'worse' : 'same',
    };
  });

  const mean = (side: 'a' | 'b') =>
    tasks.length ? tasks.reduce((s, t) => s + t[side].pass / t[side].scored, 0) / tasks.length : null;
  const ma = mean('a');
  const mb = mean('b');
  const se = Math.sqrt(standardError(tasks.map((t) => t.a)) ** 2 + standardError(tasks.map((t) => t.b)) ** 2);
  const delta = ma !== null && mb !== null ? mb - ma : null;

  return {
    warnings,
    overall: {
      a: ma, b: mb, delta, se,
      verdict: delta === null ? 'unclear' : delta > 2 * se ? 'better' : delta < -2 * se ? 'worse' : 'unclear',
    },
    tasks,
    onlyInA: [...ra.keys()].filter((id) => !rb.has(id)).sort(),
    onlyInB: [...rb.keys()].filter((id) => !ra.has(id)).sort(),
    falseClaims: { a: a.summary.overall.falseClaims, b: b.summary.overall.falseClaims },
  };
}

export function formatComparison(c: Comparison): string {
  const pct = (x: number | null) => (x === null ? '—' : `${(x * 100).toFixed(1)}%`);
  const L: string[] = [];
  for (const w of c.warnings) L.push(`⚠ ${w}`);
  const o = c.overall;
  const d = o.delta === null ? '—' : `${o.delta >= 0 ? '+' : ''}${(o.delta * 100).toFixed(1)} 个百分点`;
  L.push(`通过率：${pct(o.a)} → ${pct(o.b)}（${d}，误差约 ±${(2 * o.se * 100).toFixed(1)}）`);
  L.push(`结论：${{ better: '明显变好', worse: '明显变差', unclear: '没有明显差别（在随机波动的范围内）' }[o.verdict]}`);
  L.push(`说完成却没过：${c.falseClaims.a} → ${c.falseClaims.b}`);
  const worse = c.tasks.filter((t) => t.verdict === 'worse');
  const better = c.tasks.filter((t) => t.verdict === 'better');
  const line = (t: TaskDelta) => `  ${t.taskId}  ${t.a.pass}/${t.a.scored} → ${t.b.pass}/${t.b.scored}`;
  if (worse.length) L.push('\n退步的题：', ...worse.map(line));
  if (better.length) L.push('\n进步的题：', ...better.map(line));
  if (c.onlyInA.length) L.push(`\n只有旧报告里有：${c.onlyInA.join('、')}`);
  if (c.onlyInB.length) L.push(`只有新报告里有：${c.onlyInB.join('、')}`);
  return L.join('\n') + '\n';
}

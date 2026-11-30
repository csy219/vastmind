import { describe, expect, it } from 'vitest';
import { compareReports, formatComparison } from '../src/eval/compare.js';
import type { RunRecord } from '../src/eval/runner.js';
import { mk, rec } from './evalReportHelpers.js';

/** n 道题，每道 3 次，passes(i) 是第 i 道题通过的次数。 */
function runs(n: number, passes: (i: number) => number): RunRecord[] {
  const out: RunRecord[] = [];
  for (let i = 0; i < n; i++) {
    for (let r = 1; r < 4; r++) {
      const ok = r - 1 < passes(i);
      out.push(rec('t' + i, r, ok ? 'pass' : 'fail'));
    }
  }
  return out;
}

describe('compareReports', () => {
  it('同一份报告对比自己：没有明显差别', () => {
    const a = mk(runs(10, () => 2));
    const c = compareReports(a, a);
    expect(c.overall.delta).toBe(0);
    expect(c.overall.verdict).toBe('unclear');
    expect(c.tasks.every((t) => t.verdict === 'same')).toBe(true);
  });

  it('多道题同时变差：明显变差，并列出退步的题', () => {
    const c = compareReports(mk(runs(10, () => 3)), mk(runs(10, () => 0)));
    expect(c.overall.verdict).toBe('worse');
    expect(c.tasks.filter((t) => t.verdict === 'worse')).toHaveLength(10);
    expect(formatComparison(c)).toContain('退步的题');
  });

  it('多道题同时变好：明显变好', () => {
    const c = compareReports(mk(runs(10, () => 0)), mk(runs(10, () => 3)));
    expect(c.overall.verdict).toBe('better');
  });

  it('只有一道不稳定的题翻转：落在随机波动范围内，不下结论', () => {
    const a = mk(runs(10, () => 3));
    const b = mk(runs(10, (i) => (i === 0 ? 2 : 3)));
    const c = compareReports(a, b);
    expect(c.overall.delta).toBeLessThan(0);
    expect(c.overall.verdict).toBe('unclear');
    expect(c.tasks.filter((t) => t.verdict === 'worse').map((t) => t.taskId)).toEqual(['t0']);
  });

  it('题库哈希、模型、温度、集合不同时给警告', () => {
    const a = mk(runs(2, () => 3));
    const b = mk(runs(2, () => 3), {
      environment: { ...a.environment, fixturesHash: 'other', model: 'm2', temperature: 1 },
      filter: { ...a.filter, split: 'heldout' },
    });
    const w = compareReports(a, b).warnings.join('\n');
    expect(w).toContain('不是同一套题');
    expect(w).toContain('模型不同');
    expect(w).toContain('温度');
    expect(w).toContain('集合不同');
  });

  it('只在一边出现的题单独列出，只比较两边都有的', () => {
    const c = compareReports(mk(runs(3, () => 3)), mk(runs(2, () => 3)));
    expect(c.onlyInA).toEqual(['t2']);
    expect(c.tasks).toHaveLength(2);
  });

  it('不计分的运行（接口错）不参与对比', () => {
    const a = mk([rec('x', 1, 'infra_error'), rec('y', 1, 'pass')]);
    const c = compareReports(a, a);
    expect(c.tasks.map((t) => t.taskId)).toEqual(['y']);
  });
});

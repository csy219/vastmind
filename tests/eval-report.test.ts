import { describe, expect, it } from 'vitest';
import { formatReport, summarize } from '../src/eval/report.js';
import { mk, rec } from './evalReportHelpers.js';

describe('summarize', () => {
  it('通过率按题平均：一题 1 次、另一题 3 次，两题权重相同', () => {
    const s = summarize([
      rec('a', 1, 'pass'),
      rec('b', 1, 'pass'),
      rec('b', 2, 'fail'),
      rec('b', 3, 'fail'),
    ]);
    expect(s.overall.tasks).toBe(2);
    expect(s.overall.passRate).toBeCloseTo((1 + 1 / 3) / 2);
    expect(s.overall.pass).toBe(2);
    expect(s.overall.scored).toBe(4);
  });

  it('接口错和判分错不进分母；全是这两种的题不算一道题', () => {
    const s = summarize([
      rec('a', 1, 'infra_error'),
      rec('a', 2, 'pass'),
      rec('b', 1, 'infra_error'),
      rec('c', 1, 'judge_error'),
    ]);
    expect(s.overall.tasks).toBe(1);
    expect(s.overall.passRate).toBe(1);
    expect(s.overall.infra).toBe(2);
    expect(s.overall.judgeErrors).toBe(1);
  });

  it('超时和阻塞计入分母，按失败算', () => {
    const s = summarize([rec('a', 1, 'timeout'), rec('a', 2, 'blocked'), rec('a', 3, 'pass')]);
    expect(s.overall.passRate).toBeCloseTo(1 / 3);
    expect(s.overall.timeouts).toBe(1);
    expect(s.overall.blocked).toBe(1);
  });

  it('不稳定的题：同一题有时过有时不过', () => {
    const s = summarize([
      rec('flaky', 1, 'pass'),
      rec('flaky', 2, 'fail'),
      rec('solid', 1, 'pass'),
      rec('solid', 2, 'pass'),
      rec('never', 1, 'fail'),
    ]);
    expect(s.flaky).toEqual(['flaky']);
  });

  it('按类型和集合分组；说完成却没过单独计数；符号序列', () => {
    const s = summarize([
      rec('a', 1, 'pass'),
      rec('b', 1, 'fail', { type: 'edge', split: 'heldout', falseClaim: true }),
      rec('b', 2, 'timeout', { type: 'edge', split: 'heldout' }),
    ]);
    expect(s.byType.fix!.passRate).toBe(1);
    expect(s.byType.edge!.passRate).toBe(0);
    expect(s.bySplit.heldout!.falseClaims).toBe(1);
    expect(s.tasks.find((t) => t.taskId === 'b')!.sequence).toBe('✗⏱');
  });
});

describe('formatReport', () => {
  it('有通过率、各类型、说完成却没过，以及没全部通过的题', () => {
    const text = formatReport(
      mk([
        rec('a', 1, 'pass'),
        rec('b', 1, 'pass'),
        rec('b', 2, 'fail', { falseClaim: true }),
        rec('b', 3, 'fail'),
      ]),
    );
    expect(text).toContain('通过率');
    expect(text).toContain('修缺陷');
    expect(text).toContain('66.7%');
    expect(text).toContain('✓✗✗');
    expect(text).toContain('说完成却没过');
  });

  it('被中断的报告要说明只有部分结果', () => {
    expect(formatReport(mk([rec('a', 1, 'pass')], { interrupted: true }))).toContain('只有部分结果');
  });
});

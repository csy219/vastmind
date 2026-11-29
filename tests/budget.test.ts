import { describe, expect, it } from 'vitest';
import { checkBudget, costOf } from '../src/core/budget.js';

const usage = (i: number, o: number) => ({ inputTokens: i, outputTokens: o });

describe('costOf', () => {
  it('按每百万 token 的单价计算', () => {
    expect(costOf(usage(1_000_000, 500_000), { inputPerMillion: 2, outputPerMillion: 8 })).toBeCloseTo(6);
  });
  it('没有配置单价就没有费用', () => {
    expect(costOf(usage(10, 10))).toBeUndefined();
  });
});

describe('checkBudget', () => {
  it('没设上限就不拦', () => {
    expect(checkBudget({}, { usage: usage(1e9, 1e9), elapsedMs: 1e12, cost: 1e9 })).toBeUndefined();
  });
  it('token 总数（输入加输出）达到上限', () => {
    expect(checkBudget({ maxTokens: 100 }, { usage: usage(60, 40), elapsedMs: 0 })).toContain('100');
    expect(checkBudget({ maxTokens: 100 }, { usage: usage(60, 39), elapsedMs: 0 })).toBeUndefined();
  });
  it('运行时间达到上限', () => {
    expect(checkBudget({ maxMinutes: 2 }, { usage: usage(0, 0), elapsedMs: 120_000 })).toContain('分钟');
    expect(checkBudget({ maxMinutes: 2 }, { usage: usage(0, 0), elapsedMs: 119_999 })).toBeUndefined();
  });
  it('费用达到上限；算不出费用时（没配单价）不拦', () => {
    expect(checkBudget({ maxCost: 1 }, { usage: usage(0, 0), elapsedMs: 0, cost: 1.5 })).toContain('费用');
    expect(checkBudget({ maxCost: 1 }, { usage: usage(0, 0), elapsedMs: 0 })).toBeUndefined();
  });
});

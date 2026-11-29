import { describe, expect, it } from 'vitest';
import { calibrationFactor, estimateMessages, estimateText } from '../src/context/tokens.js';

describe('estimateText', () => {
  it('空串是 0', () => expect(estimateText('')).toBe(0));
  it('英文约 3.5 个字符 1 token', () => {
    expect(estimateText('a'.repeat(350))).toBe(100);
  });
  it('中文约 1 字 1 token，比英文贵得多', () => {
    expect(estimateText('你'.repeat(100))).toBe(100);
    expect(estimateText('你'.repeat(100))).toBeGreaterThan(estimateText('a'.repeat(100)));
  });
  it('中英混合分别计算', () => {
    expect(estimateText('你好' + 'a'.repeat(35))).toBe(2 + 10);
  });
});

describe('estimateMessages', () => {
  it('工具调用的参数和工具结果都算进去', () => {
    const small = estimateMessages([{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]);
    const big = estimateMessages([
      { role: 'assistant', content: [{ type: 'tool_use', id: 'c', name: 'write', input: { content: 'x'.repeat(3500) } }] },
      { role: 'user', content: [{ type: 'tool_result', toolUseId: 'c', content: 'y'.repeat(3500), isError: false }] },
    ]);
    expect(big).toBeGreaterThan(small + 1900);
  });
});

describe('calibrationFactor', () => {
  it('真实值比估算高就放大，低就缩小', () => {
    expect(calibrationFactor(1000, 1500)).toBeCloseTo(1.5);
    expect(calibrationFactor(1000, 700)).toBeCloseTo(0.7);
  });
  it('限制在 0.5 到 2 之间，异常值不会带偏后面的判断', () => {
    expect(calibrationFactor(1000, 100000)).toBe(2);
    expect(calibrationFactor(1000, 1)).toBe(0.5);
  });
  it('没有可用数据时保持 1', () => {
    expect(calibrationFactor(0, 100)).toBe(1);
    expect(calibrationFactor(100, 0)).toBe(1);
  });
});

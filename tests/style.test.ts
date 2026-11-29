import { afterEach, describe, expect, it } from 'vitest';
import { box, colorEnabled, createStyle, displayWidth, stripAnsi } from '../src/cli/style.js';

describe('displayWidth', () => {
  it('汉字和全角字符占 2 列，英文占 1 列', () => {
    expect(displayWidth('你好')).toBe(4);
    expect(displayWidth('ab')).toBe(2);
    expect(displayWidth('（）')).toBe(4);
    expect(displayWidth('가나')).toBe(4);
  });
  it('不把颜色控制码算进去', () => {
    expect(displayWidth('\x1b[31m你\x1b[39m')).toBe(2);
    expect(stripAnsi('\x1b[1m粗\x1b[22m')).toBe('粗');
  });
});

describe('box', () => {
  const plain = createStyle(false);
  it('每一行显示宽度相同，中英混排也对齐', () => {
    const lines = box(['工作区  D:\\a', 'abc', '你好世界'], 30, plain).split('\n');
    expect(new Set(lines.map(displayWidth)).size).toBe(1);
    expect(displayWidth(lines[0]!)).toBe(30);
  });
  it('过长的行用省略号截断，不撑破框', () => {
    const lines = box(['长'.repeat(50)], 20, plain).split('\n');
    expect(lines.every((l) => displayWidth(l) === 20)).toBe(true);
    expect(lines[1]).toContain('…');
  });
  it('带样式的行也能正确补齐', () => {
    const s = createStyle(true);
    const lines = box([s.bold('标题'), '普通'], 24, s).split('\n');
    expect(new Set(lines.map(displayWidth)).size).toBe(1);
  });
});

describe('createStyle', () => {
  it('关掉颜色时原样返回', () => {
    const s = createStyle(false);
    expect(s.cyan('x')).toBe('x');
    expect(s.bold('x')).toBe('x');
  });
  it('打开颜色时带上控制码并复位', () => {
    const s = createStyle(true);
    expect(s.cyan('x')).toBe('\x1b[36mx\x1b[39m');
    expect(s.bold('x')).toBe('\x1b[1mx\x1b[22m');
  });
});

describe('colorEnabled', () => {
  const saved = process.env.NO_COLOR;
  afterEach(() => {
    if (saved === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = saved;
  });
  it('只有终端才开启', () => {
    delete process.env.NO_COLOR;
    expect(colorEnabled({ isTTY: true })).toBe(true);
    expect(colorEnabled({ isTTY: false })).toBe(false);
    expect(colorEnabled({})).toBe(false);
  });
  it('设了 NO_COLOR 就关掉', () => {
    process.env.NO_COLOR = '1';
    expect(colorEnabled({ isTTY: true })).toBe(false);
  });
});

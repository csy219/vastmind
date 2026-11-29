export interface Style {
  on: boolean;
  bold(s: string): string;
  dim(s: string): string;
  gray(s: string): string;
  cyan(s: string): string;
  green(s: string): string;
  red(s: string): string;
  yellow(s: string): string;
}

export function createStyle(on: boolean): Style {
  const wrap = (open: string, close: string) => (s: string) => (on ? `\x1b[${open}m${s}\x1b[${close}m` : s);
  return {
    on,
    bold: wrap('1', '22'),
    dim: wrap('2', '22'),
    gray: wrap('90', '39'),
    cyan: wrap('36', '39'),
    green: wrap('32', '39'),
    red: wrap('31', '39'),
    yellow: wrap('33', '39'),
  };
}

/** 是终端、并且没有设置 NO_COLOR，才用颜色和动画。 */
export const colorEnabled = (stream: { isTTY?: boolean }): boolean =>
  Boolean(stream.isTTY) && !process.env.NO_COLOR;

export const stripAnsi = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, '');

// 中日韩和全角字符在终端里占 2 列，不处理的话画出来的框会歪
const WIDE =
  /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]/;

export function displayWidth(s: string): number {
  let w = 0;
  for (const ch of stripAnsi(s)) w += WIDE.test(ch) ? 2 : 1;
  return w;
}

function clipToWidth(s: string, max: number): string {
  if (displayWidth(s) <= max) return s;
  let out = '';
  for (const ch of s) {
    if (displayWidth(out + ch) > max - 1) break;
    out += ch;
  }
  return out + '…';
}

/** 圆角框。每行按显示宽度补空格；不带样式的行太长时用省略号截断（带样式的行由调用方保证够短）。 */
export function box(lines: string[], width: number, s: Style): string {
  const inner = width - 4;
  const row = (line: string) => {
    const text = line.includes('\x1b') ? line : clipToWidth(line, inner);
    return `${s.dim('│')} ${text}${' '.repeat(Math.max(0, inner - displayWidth(text)))} ${s.dim('│')}`;
  };
  return [
    s.dim('╭' + '─'.repeat(width - 2) + '╮'),
    ...lines.map(row),
    s.dim('╰' + '─'.repeat(width - 2) + '╯'),
  ].join('\n');
}

import type { Style } from './style.js';

type Kind = 'unknown' | 'plain' | 'bullet' | 'quote' | 'heading' | 'table' | 'fence' | 'code';
const BUFFERED: ReadonlySet<Kind> = new Set<Kind>(['heading', 'table', 'fence', 'code']); // 整行收齐再输出

function closeAt(p: string, s: Style): { len: number; styled: string } | null {
  if (p.startsWith('`')) {
    const i = p.indexOf('`', 1);
    return i < 0 ? null : { len: i + 1, styled: s.cyan(p.slice(1, i)) };
  }
  if (p.startsWith('**')) {
    const i = p.indexOf('**', 2);
    return i < 0 ? null : { len: i + 2, styled: s.bold(p.slice(2, i)) };
  }
  if (p.startsWith('*')) {
    if (p.length === 1) return null; // 还不知道是 * 还是 **
    const i = p.indexOf('*', 1);
    return i < 0 ? null : { len: i + 1, styled: p.slice(1, i) }; // 单星号：去掉标记
  }
  const link = /^\[([^\]]*)\]\(([^)]*)\)/.exec(p);
  if (link) return { len: link[0].length, styled: `${link[1]}（${link[2]}）` };
  if (/^\[[^\]]*$/.test(p) || /^\[[^\]]*\]$/.test(p) || /^\[[^\]]*\]\([^)]*$/.test(p)) return null; // 可能还会闭合
  return { len: 1, styled: p[0]! }; // 不是链接的左括号，原样输出
}

/** 行内渲染。final=false 时，还没闭合的标记留在 rest 里，等后面的字符到了再决定。 */
export function renderInline(text: string, s: Style, final: boolean): { out: string; rest: string } {
  let out = '';
  let p = text;
  for (;;) {
    const m = /[`*\[]/.exec(p);
    if (!m) {
      out += p;
      p = '';
      break;
    }
    out += p.slice(0, m.index);
    p = p.slice(m.index);
    const c = closeAt(p, s);
    if (c) {
      out += c.styled;
      p = p.slice(c.len);
      continue;
    }
    if (final) {
      out += p;
      p = '';
    }
    break;
  }
  return { out, rest: p };
}

/**
 * 边流边渲染的 Markdown：按字符处理，所以怎么切分块结果都一样。
 * 汉字、字母开头的普通行每个字符到了就输出；只有遇到反引号、星号、方括号才会扣住，等它闭合。
 */
export class MarkdownStream {
  private kind: Kind = 'unknown';
  private raw = '';     // 当前这一行至今收到的原文
  private pending = ''; // 已经确定类型、还没输出的正文
  private inFence = false;
  private skipSpaces = false; // 列表和引用的标记后面，多余的空格不输出

  constructor(private readonly s: Style) {}

  write(chunk: string): string {
    let out = '';
    for (const ch of chunk) {
      if (ch === '\r') continue;
      out += ch === '\n' ? this.endLine() : this.push(ch);
    }
    return out;
  }

  /** 流结束：把停在一行中间的内容收尾（补换行）。 */
  end(): string {
    return this.kind === 'unknown' && this.raw === '' ? '' : this.endLine();
  }

  private push(ch: string): string {
    this.raw += ch;
    if (this.kind === 'unknown') return this.classify();
    if (this.skipSpaces) {
      if (ch === ' ' || ch === '	') return '';
      this.skipSpaces = false;
    }
    this.pending += ch;
    return BUFFERED.has(this.kind) ? '' : this.flush(false);
  }

  private become(kind: Kind, body: string, prefix = ''): string {
    this.kind = kind;
    this.pending = body.replace(/^[ 	]+/, '');
    this.skipSpaces = kind === 'bullet' || kind === 'quote';
    return BUFFERED.has(kind) ? '' : prefix + this.flush(false);
  }

  /** 看开头几个字符，判断这一行是什么。字符不够就先等，不输出。 */
  private classify(): string {
    if (this.inFence) {
      this.kind = 'code';
      this.pending = this.raw;
      return '';
    }
    const t = this.raw.trimStart();
    if (t === '') return '';
    if (!'#-*+>|`0123456789'.includes(t[0]!)) return this.become('plain', this.raw); // 汉字、字母：立刻当普通行

    let m: RegExpExecArray | null;
    if ((m = /^#{1,6}\s+/.exec(t))) return this.become('heading', t.slice(m[0].length));
    if (/^#{1,6}$/.test(t)) return '';
    if ((m = /^[-*+]\s+/.exec(t))) return this.become('bullet', t.slice(m[0].length), '  • ');
    if (/^[-*+]$/.test(t)) return '';
    if ((m = /^(\d+)[.)]\s+/.exec(t))) return this.become('bullet', t.slice(m[0].length), `  ${m[1]}. `);
    if (/^\d+[.)]?$/.test(t)) return '';
    if ((m = /^>\s?/.exec(t))) return this.become('quote', t.slice(m[0].length), this.s.dim('  │ '));
    if (t.startsWith('|')) return this.become('table', t);
    if (t.startsWith('```')) return this.become('fence', t);
    if (/^`{1,2}$/.test(t)) return '';
    return this.become('plain', this.raw);
  }

  private flush(final: boolean): string {
    const r = renderInline(this.pending, this.s, final);
    this.pending = r.rest;
    return r.out;
  }

  private table(): string {
    const cells = this.raw.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) return ''; // 分隔行不显示
    return '  ' + cells.map((c) => renderInline(c, this.s, true).out).join(this.s.dim(' │ '));
  }

  private endLine(): string {
    let out = '';
    let newline = true;
    if (this.kind === 'unknown') {
      if (this.inFence) {
        this.kind = 'code';
        this.pending = this.raw;
      } else {
        out += this.become('plain', this.raw);
      }
    }
    switch (this.kind) {
      case 'plain':
      case 'bullet':
      case 'quote':
        out += this.flush(true);
        break;
      case 'heading':
        out += this.s.bold(renderInline(this.pending, this.s, true).out);
        break;
      case 'table':
        out += this.table();
        newline = out !== '';
        break;
      case 'fence':
        this.inFence = true; // 开始围栏：不输出 ``` 那一行
        newline = false;
        break;
      case 'code':
        if (this.raw.trim().startsWith('```')) {
          this.inFence = false;
          newline = false;
        } else {
          out += '  ' + this.s.gray(this.raw);
        }
        break;
      default:
        break;
    }
    this.kind = 'unknown';
    this.raw = '';
    this.pending = '';
    this.skipSpaces = false;
    return newline ? out + '\n' : out;
  }
}

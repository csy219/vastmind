import { describe, expect, it } from 'vitest';
import { MarkdownStream } from '../src/cli/markdown.js';
import { createStyle } from '../src/cli/style.js';

const plain = createStyle(false);
const color = createStyle(true);

const render = (text: string, style = plain) => {
  const m = new MarkdownStream(style);
  return m.write(text) + m.end();
};

describe('MarkdownStream：渲染', () => {
  it('普通文字原样输出', () => {
    expect(render('你好，世界\n')).toBe('你好，世界\n');
  });
  it('行内代码：去掉反引号，加青色', () => {
    expect(render('文件 `a.ts` 里\n')).toBe('文件 a.ts 里\n');
    expect(render('文件 `a.ts` 里\n', color)).toContain('\x1b[36ma.ts\x1b[39m');
  });
  it('粗体', () => {
    expect(render('这是**重点**内容\n')).toBe('这是重点内容\n');
    expect(render('**重点**\n', color)).toContain('\x1b[1m重点\x1b[22m');
  });
  it('没有闭合的星号和反引号，到行尾原样输出，不吞字', () => {
    expect(render('3 * 4 = 12\n')).toBe('3 * 4 = 12\n');
    expect(render('坏了 `没闭合\n')).toBe('坏了 `没闭合\n');
  });
  it('链接', () => {
    expect(render('见 [文档](http://x) 吧\n')).toBe('见 文档（http://x） 吧\n');
    expect(render('数组 a[0] 的值\n')).toBe('数组 a[0] 的值\n');
  });
  it('无序和有序列表', () => {
    expect(render('- 一\n- 二\n')).toBe('  • 一\n  • 二\n');
    expect(render('1. 甲\n2) 乙\n')).toBe('  1. 甲\n  2. 乙\n');
  });
  it('标题去掉井号并加粗', () => {
    expect(render('## 小标题\n')).toBe('小标题\n');
    expect(render('# 标题\n', color)).toContain('\x1b[1m标题\x1b[22m');
  });
  it('引用', () => {
    expect(render('> 注意\n')).toBe('  │ 注意\n');
  });
  it('表格：去掉竖线语法和分隔行', () => {
    expect(render('| a | b |\n|---|---|\n| 1 | 2 |\n')).toBe('  a │ b\n  1 │ 2\n');
  });
  it('代码块：围栏不显示，代码缩进', () => {
    expect(render('说明\n```ts\nconst a = 1;\n```\n结束\n')).toBe('说明\n  const a = 1;\n结束\n');
  });
  it('代码块里的星号和反引号不当作标记', () => {
    expect(render('```\nconst s = `x` * 2;\n```\n')).toBe('  const s = `x` * 2;\n');
  });
  it('不是列表和标题的，不误判', () => {
    expect(render('-5 度\n')).toBe('-5 度\n');
    expect(render('2024年很好\n')).toBe('2024年很好\n');
    expect(render('#标签\n')).toBe('#标签\n');
    expect(render('**粗** 开头\n')).toBe('粗 开头\n');
  });
  it('空行保留', () => {
    expect(render('第一段\n\n第二段\n')).toBe('第一段\n\n第二段\n');
  });
  it('流结束时停在一行中间的内容会收尾并补换行', () => {
    expect(render('没有换行')).toBe('没有换行\n');
    expect(new MarkdownStream(plain).end()).toBe('');
  });
});

describe('MarkdownStream：流式', () => {
  const sample =
    '# 总结\n我看了 `a.ts` 和 **b.ts**，结论：\n- 第一点\n- 第二点 `x`\n1. 甲\n> 引用\n| a | b |\n|---|---|\n| 1 | 2 |\n```js\nlet x = 1 * 2;\n```\n完毕，见 [文档](http://x)。\n';

  it('不管怎么切分，结果和整段输入完全一样', () => {
    const whole = render(sample, color);
    for (const size of [1, 2, 3, 5, 7, 13]) {
      const m = new MarkdownStream(color);
      let out = '';
      for (let i = 0; i < sample.length; i += size) out += m.write(sample.slice(i, i + size));
      expect(out + m.end(), `size=${size}`).toBe(whole);
    }
  });

  it('汉字开头的普通文字，第一个字符到了就输出，不等整行', () => {
    const m = new MarkdownStream(plain);
    expect(m.write('你')).toBe('你');
    expect(m.write('好')).toBe('好');
  });

  it('遇到反引号才扣住，闭合后立刻输出', () => {
    const m = new MarkdownStream(plain);
    expect(m.write('文件 `a.t')).toBe('文件 ');
    expect(m.write('s` 里')).toBe('a.ts 里');
  });

  it('列表行：确认是列表之后，正文也是边到边输出', () => {
    const m = new MarkdownStream(plain);
    expect(m.write('- ')).toBe('  • ');
    expect(m.write('要点')).toBe('要点');
  });
});

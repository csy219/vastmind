import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '../src/core/events.js';
import { createStyle, displayWidth } from '../src/cli/style.js';
import { createFriendlyRenderer, welcome } from '../src/cli/ui.js';

function setup() {
  const out: string[] = [];
  const fr = createFriendlyRenderer({ out: { write: (s) => out.push(s) }, style: createStyle(false), animate: false });
  return { out, fr, text: () => out.join('') };
}

const finished = (over: Partial<Extract<AgentEvent, { type: 'run_finished' }>> = {}): AgentEvent => ({
  type: 'run_finished', status: 'completed', summary: '', changedFiles: [], checks: [],
  usage: { inputTokens: 9544, outputTokens: 458 }, steps: 4, elapsedMs: 8200, ...over,
});

describe('createFriendlyRenderer', () => {
  it('不带动画时没有任何回车覆盖的控制码，纯文字', () => {
    const { fr, text } = setup();
    fr.onEvent({ type: 'run_started', workspaceRoot: '/w', mode: 'default' });
    fr.onEvent({ type: 'thinking' });
    fr.onEvent({ type: 'text_delta', text: '先看看。' });
    fr.onEvent(finished());
    expect(text()).not.toContain('\r');
    expect(text()).not.toContain('\x1b');
  });

  it('正文边到边输出，工具调用单独一行并带 ✓', () => {
    const { fr, text } = setup();
    fr.onEvent({ type: 'text_delta', text: '先读文件' });
    fr.onEvent({ type: 'tool_started', id: 'c1', name: 'read', input: { path: 'src/math.js' } });
    fr.onEvent({ type: 'tool_finished', id: 'c1', name: 'read', result: { ok: true, status: 'ok', summary: '1\tx' } });
    expect(text()).toBe('先读文件\n  ✓ 读取  src/math.js\n');
  });

  it('失败的工具调用带 ✗ 和原因的第一行', () => {
    const { fr, text } = setup();
    fr.onEvent({ type: 'tool_started', id: 'c1', name: 'patch', input: { path: 'a.ts' } });
    fr.onEvent({ type: 'tool_finished', id: 'c1', name: 'patch', result: { ok: false, status: 'error', summary: '未找到 oldText\n更多细节' } });
    expect(text()).toContain('✗ 修改  a.ts  未找到 oldText');
    expect(text()).not.toContain('更多细节');
  });

  it('命令显示命令本身和退出码那一行', () => {
    const { fr, text } = setup();
    fr.onEvent({ type: 'tool_started', id: 'c1', name: 'run', input: { command: 'npm test' } });
    fr.onEvent({ type: 'tool_finished', id: 'c1', name: 'run', result: { ok: true, status: 'ok', summary: 'exit=0\nok', exitCode: 0 } });
    expect(text()).toContain('✓ 运行  npm test  exit=0');
  });

  it('收工汇总：完成时简洁，里面没有会话 ID', () => {
    const { fr, text } = setup();
    fr.onEvent(finished());
    expect(text()).toContain('✓ 完成 · 4 步 · 8.2 秒');
    expect(text()).toContain('输入 9.5k · 输出 458 tokens');
  });

  it('没做完的状态带原因', () => {
    const { fr, text } = setup();
    fr.onEvent(finished({ status: 'blocked', summary: '达到步数上限 40' }));
    expect(text()).toContain('⏸ 已暂停');
    expect(text()).toContain('达到步数上限 40');
  });

  it('压缩提示用人话', () => {
    const { fr, text } = setup();
    fr.onEvent({ type: 'context_compacted', before: 150_000, after: 90_000, folded: 12 });
    expect(text()).toContain('对话较长，已压缩较早的内容（约 150.0k → 90.0k tokens）');
  });

  it('任务清单用圆点表示状态', () => {
    const { fr, text } = setup();
    fr.onEvent({ type: 'todo_updated', items: [{ content: '读代码', status: 'completed' }, { content: '改 bug', status: 'in_progress' }] });
    expect(text()).toContain('● 读代码');
    expect(text()).toContain('◐ 改 bug');
  });

  it('改动摘要：用文件名和加减行数，不是 Git 的英文统计', () => {
    const { fr, text } = setup();
    fr.summary({ status: 'completed', sessionId: 'S1', changes: [{ path: 'a.ts', added: 1, deleted: 1 }, { path: 'img.png', added: null, deleted: null }] });
    expect(text()).toContain('改了 2 个文件：a.ts（+1 −1）、img.png');
    expect(text()).toContain('/diff 查看 · /undo 撤销');
    expect(text()).not.toContain('insertion');
  });

  it('只有没做完的任务才提示怎么接着做', () => {
    const done = setup();
    done.fr.summary({ status: 'completed', sessionId: 'S1' });
    expect(done.text()).not.toContain('resume');
    const blocked = setup();
    blocked.fr.summary({ status: 'blocked', sessionId: 'S1' });
    expect(blocked.text()).toContain('vastmind resume S1');
    const stopped = setup();
    stopped.fr.summary({ status: 'aborted', sessionId: 'S1' });
    expect(stopped.text()).not.toContain('resume');
  });
});

describe('welcome', () => {
  it('显示工作区、模型、权限和提示，框线对齐', () => {
    const w = welcome({ style: createStyle(false), version: '0.0.1', workspace: 'D:\\proj', model: 'deepseek-flash', mode: 'default', width: 60 });
    expect(w).toContain('VastMind');
    expect(w).toContain('D:\\proj');
    expect(w).toContain('deepseek-flash');
    expect(w).toContain('需要确认');
    expect(w).toContain('/help');
    const lines = w.trimEnd().split('\n');
    expect(new Set(lines.map(displayWidth)).size).toBe(1);
  });
  it('三种权限模式各有说明', () => {
    const w = (mode: string) => welcome({ style: createStyle(false), version: '1', workspace: 'w', model: 'm', mode, width: 60 });
    expect(w('plan')).toContain('只读计划');
    expect(w('acceptEdits')).toContain('自动改文件');
  });
});

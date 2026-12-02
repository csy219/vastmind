import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { interactiveCommand, promptFor } from '../src/cli/interactive.js';
import { createStyle } from '../src/cli/style.js';
import { createRedactor } from '../src/storage/redact.js';
import { Store } from '../src/storage/store.js';
import { makeSandbox, ScriptedModel, type Sandbox, type Turn } from './helpers.js';

const hasGit = spawnSync('git', ['--version']).status === 0;
let sb: Sandbox;
let outBuf: string[];
let errBuf: string[];

beforeEach(() => {
  sb = makeSandbox();
  outBuf = [];
  errBuf = [];
  writeFileSync(sb.file('a.ts'), 'const x = 1;\nconst y = 1;\n');
});
afterEach(() => sb.cleanup());

const read = { name: 'read', input: { path: 'a.ts' } };
const patchX = { name: 'patch', input: { path: 'a.ts', oldText: 'x = 1', newText: 'x = 2' } };
const patchY = { name: 'patch', input: { path: 'a.ts', oldText: 'y = 1', newText: 'y = 2' } };
const runOk = { name: 'run', input: { command: 'node -e "process.exit(0)"' } };

async function session(lines: string[], turns: Turn[], opts: { yes?: boolean; allow?: string[]; maxSteps?: number } = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  output.resume();
  output.on('data', (c) => outBuf.push(String(c))); // 提示符和审批选项是 readline 写到 output 的
  const model = new ScriptedModel(turns);
  const done = interactiveCommand(
    { cwd: sb.root, outputFormat: 'text', allow: opts.allow ?? [], deny: [], yes: opts.yes, maxSteps: opts.maxSteps },
    {
      model,
      home: path.join(sb.base, 'home'),
      input,
      output,
      stdout: { write: (s) => outBuf.push(s) },
      stderr: { write: (s) => errBuf.push(s) },
    },
  );
  input.end(lines.join('\n') + '\n');
  const code = await done;
  return { code, model, out: outBuf.join(''), err: errBuf.join('') };
}

const sessionsInDb = () => {
  const s = Store.open(path.join(sb.base, 'home', '.vastmind', 'vastmind.db'), createRedactor());
  const rows = s.listSessions({ workspaceRoot: sb.root, limit: 10 }).reverse();
  s.close();
  return rows;
};

describe('交互模式', () => {
  it('命令指南和不完整命令在本地处理，不请求模型',async()=>{
    const r=await session(['/','?','/help memory','/skill','/mem','/exit'],[]);
    expect(r.code).toBe(0);
    expect(r.model.requests).toHaveLength(0);
    expect(r.out).toContain('/memory add "回答偏好"');
    expect(r.out).toContain('/skill review <id>');
    expect(r.out).toContain('命令尚未输入完整');
  });
  it('没有终端又没有注入输入时拒绝进入', async () => {
    const err: string[] = [];
    const code = await interactiveCommand(
      { cwd: sb.root, outputFormat: 'text', allow: [], deny: [] },
      { stderr: { write: (s) => err.push(s) } },
    );
    expect(code).toBe(2);
    expect(err.join('')).toContain('需要在终端里运行');
  });

  it('两个任务共享对话，各是一条会话记录并用 parent_id 串起来', async () => {
    const r = await session(['第一个任务', '第二个任务', '/exit'], [{ text: '好，第一个做完了' }, { text: '第二个也做完了' }]);
    expect(r.code).toBe(0);
    const second = JSON.stringify(r.model.requests[1]!.messages);
    expect(second).toContain('第一个任务');
    expect(second).toContain('好，第一个做完了');
    const rows = sessionsInDb();
    expect(rows).toHaveLength(2);
    expect(rows[1]!.parent_id).toBe(rows[0]!.id);
  });

  it('/clear 之后的新任务没有前面的对话，也没有 parent', async () => {
    const r = await session(['任务一', '/clear', '任务二', '/exit'], [{ text: '一' }, { text: '二' }]);
    expect(r.model.requests[1]!.messages).toHaveLength(1);
    expect(sessionsInDb()[1]!.parent_id).toBeNull();
  });

  it('审批 a：同类的后续修改不再询问，规则只在这次交互里有效', async () => {
    const r = await session(
      ['改两处', 'a', '/rules', '/exit'],
      [{ calls: [read] }, { calls: [patchX] }, { calls: [patchY] }, { calls: [runOk] }, { text: '好了' }],
      { allow: ['run(node:*)'] },
    );
    expect(sb.text('a.ts')).toBe('const x = 2;\nconst y = 2;\n');
    expect(r.out.match(/本会话内同类都允许/g)).toHaveLength(1); // 第二次补丁没有再问
    expect(r.out).toContain('已放行：patch');
  });

  it('审批 n：文件不变', async () => {
    const r = await session(['改一处', 'n', '/exit'], [{ calls: [read] }, { calls: [patchX] }, { text: '没改成' }]);
    expect(sb.text('a.ts')).toBe('const x = 1;\nconst y = 1;\n');
    expect(r.out).toContain('✗');
  });

  it('审批提示里有补丁预览', async () => {
    const r = await session(['改一处', 'n', '/exit'], [{ calls: [read] }, { calls: [patchX] }, { text: '好' }]);
    expect(r.out).toContain('  - x = 1');
    expect(r.out).toContain('  + x = 2');
  });

  it('/mode plan 之后，写入类工具不再暴露给模型', async () => {
    const r = await session(['/mode plan', '给个方案', '/exit'], [{ text: '方案' }]);
    const names = r.model.requests[0]!.tools.map((t) => t.name);
    expect(names).toContain('read');
    expect(names).not.toContain('write');
  });

  it.skipIf(!hasGit)('/undo 撤销上一个任务，下一个任务的消息里附上说明', async () => {
    const r = await session(
      ['改 x', '/undo', 'y', '再来一个', '/exit'],
      [{ calls: [read] }, { calls: [patchX] }, { calls: [runOk] }, { text: '改好了' }, { text: '收到' }],
      { yes: true },
    );
    expect(sb.text('a.ts')).toBe('const x = 1;\nconst y = 1;\n');
    expect(JSON.stringify(r.model.requests[4]!.messages)).toContain('执行了撤销');
  });

  it.skipIf(!hasGit)('/diff 显示上一个任务的改动', async () => {
    const r = await session(
      ['改 x', '/diff', '/exit'],
      [{ calls: [read] }, { calls: [patchX] }, { calls: [runOk] }, { text: '好' }],
      { yes: true },
    );
    expect(r.out).toContain('+const x = 2;');
  });

  it('未知命令给出提示，输入结束等同于 /exit', async () => {
    const r = await session(['/nope'], []);
    expect(r.out).toContain('未知命令 /nope');
    expect(r.code).toBe(0);
  });
});

describe('交互模式：界面', () => {
  it('进入时显示欢迎页：工作区、权限和怎么用', async () => {
    const r = await session(['/exit'], []);
    expect(r.out).toContain('VastMind');
    expect(r.out).toContain(sb.root);
    expect(r.out).toContain('需要确认');
    expect(r.out).toContain('/help');
  });

  it('做完的任务不显示会话 ID，也不提示 resume', async () => {
    const r = await session(['你好', '/exit'], [{ text: '你好！' }]);
    const id = sessionsInDb()[0]!.id;
    expect(r.out).not.toContain(id);
    expect(r.out).not.toContain('resume');
    expect(r.out).toContain('✓ 完成');
  });

  it('没做完的任务才提示怎么接着做，并带上会话 ID', async () => {
    const r = await session(['读一下', '/exit'], [{ calls: [read] }, { calls: [read] }], { maxSteps: 1 });
    const id = sessionsInDb()[0]!.id;
    expect(r.out).toContain('⏸ 已暂停');
    expect(r.out).toContain('vastmind resume ' + id);
  });

  it.skipIf(!hasGit)('改动摘要是人话，不是 Git 的英文统计', async () => {
    const r = await session(
      ['改 x', '/exit'],
      [{ calls: [read] }, { calls: [patchX] }, { calls: [runOk] }, { text: '好' }],
      { yes: true },
    );
    expect(r.out).toContain('改了 1 个文件：a.ts（+1 −1）');
    expect(r.out).not.toContain('insertion');
    expect(r.out).not.toContain('改动统计');
  });

  it('提示符：默认模式只有箭头，其他模式带标记，续行是省略号', () => {
    const s = createStyle(false);
    expect(promptFor(s, 'default', false)).toBe('❯ ');
    expect(promptFor(s, 'plan', false)).toBe('[计划] ❯ ');
    expect(promptFor(s, 'acceptEdits', false)).toBe('[自动改] ❯ ');
    expect(promptFor(s, 'plan', true)).toBe('… ');
  });
});

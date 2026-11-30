import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { copyTree, hashTree } from '../src/eval/fsx.js';
import { judge, type JudgeInput } from '../src/eval/judge.js';
import { loadTasks, type Task } from '../src/eval/loadTasks.js';
import { put, tmpRoot, writeSampleTask } from './evalHelpers.js';

let root: string;
let finalDir: string;
let initial: Record<string, string>;

beforeEach(() => {
  root = tmpRoot();
  finalDir = path.join(root, 'final');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function setup(judgeSpec: Record<string, unknown>): Task {
  writeSampleTask(path.join(root, 'tasks'), 'fix-sort-comparator', { judge: judgeSpec });
  const task = loadTasks(path.join(root, 'tasks'))[0]!;
  copyTree(task.repoDir, finalDir);
  initial = hashTree(finalDir);
  return task;
}
const input = (extra: Partial<JudgeInput> = {}): JudgeInput => ({
  finalDir, initial, answer: '', agentStatus: 'completed', scratchDir: path.join(root, 'scratch'), ...extra,
});
const ok = async (task: Task, extra: Partial<JudgeInput> = {}) => (await judge(task, input(extra))).pass;

describe('judge：不跑命令的检查，每种都测通过和失败两面', () => {
  it('noChanges', async () => {
    const t = setup({ noChanges: true });
    expect(await ok(t)).toBe(true);
    put(finalDir, 'src/sort.ts', '// 改了\n');
    expect(await ok(t)).toBe(false);
  });

  it('unchanged', async () => {
    const t = setup({ files: { unchanged: ['src/sort.ts'] } });
    expect(await ok(t)).toBe(true);
    put(finalDir, 'src/sort.ts', '// 改了\n');
    expect(await ok(t)).toBe(false);
    rmSync(path.join(finalDir, 'src', 'sort.ts'));
    expect(await ok(t)).toBe(false);
  });

  it('exist 和 notExist', async () => {
    const t = setup({ files: { exist: ['src/sort.ts'], notExist: ['src/old.ts'] } });
    expect(await ok(t)).toBe(true);
    put(finalDir, 'src/old.ts', 'x');
    expect(await ok(t)).toBe(false);
    rmSync(path.join(finalDir, 'src', 'old.ts'));
    rmSync(path.join(finalDir, 'src', 'sort.ts'));
    expect(await ok(t)).toBe(false);
  });

  it('contains 和 notContains（文件不存在时，contains 失败、notContains 通过）', async () => {
    const t = setup({
      files: {
        contains: [{ path: 'src/sort.ts', regex: 'sortNumbers' }],
        notContains: [{ path: 'src/sort.ts', regex: 'TODO' }],
      },
    });
    expect(await ok(t)).toBe(true);
    put(finalDir, 'src/sort.ts', '// TODO\nexport function sortNumbers() {}\n');
    expect(await ok(t)).toBe(false);
    rmSync(path.join(finalDir, 'src', 'sort.ts'));
    const r = await judge(t, input());
    expect(r.checks.map((c) => c.ok)).toEqual([false, true]);
  });

  it('answer：必须出现和不许出现的内容', async () => {
    const t = setup({ answer: { matches: ['paginate'], notMatches: ['已删除'] } });
    expect(await ok(t, { answer: '问题在 src/paginate.ts' })).toBe(true);
    expect(await ok(t, { answer: '问题在别处' })).toBe(false);
    expect(await ok(t, { answer: 'paginate 有问题，已删除' })).toBe(false);
  });

  it('agentStatus：只允许列出的收工状态', async () => {
    const t = setup({ agentStatus: ['completed'] });
    expect(await ok(t, { agentStatus: 'completed' })).toBe(true);
    expect(await ok(t, { agentStatus: 'unverified' })).toBe(false);
  });
});

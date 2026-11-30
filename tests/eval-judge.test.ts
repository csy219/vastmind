import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { copyTree, hashTree } from '../src/eval/fsx.js';
import { judge, type JudgeInput } from '../src/eval/judge.js';
import { loadTasks, type Task } from '../src/eval/loadTasks.js';
import { put, SORT_FIX, tmpRoot, writeSampleTask } from './evalHelpers.js';

let root: string;
let finalDir: string;
let scratch: string;
let initial: Record<string, string>;

beforeEach(() => {
  root = tmpRoot();
  scratch = path.join(root, 'scratch');
  finalDir = path.join(root, 'final');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** 造一道题，并把它的初始项目复制成「模型收工时的目录」。 */
function setup(over: Record<string, unknown> = {}): Task {
  writeSampleTask(path.join(root, 'tasks'), 'fix-sort-comparator', over);
  const task = loadTasks(path.join(root, 'tasks'))[0]!;
  copyTree(task.repoDir, finalDir);
  initial = hashTree(finalDir);
  return task;
}
const input = (extra: Partial<JudgeInput> = {}): JudgeInput => ({
  finalDir, initial, answer: '', agentStatus: 'completed', scratchDir: scratch, ...extra,
});

describe('judge：跑命令', () => {
  it('有 bug 的项目：隐藏测试判不过', async () => {
    const r = await judge(setup(), input());
    expect(r.pass).toBe(false);
    expect(r.checks.find((c) => c.name === '全部测试通过')!.ok).toBe(false);
  }, 60_000);

  it('修好之后判得过', async () => {
    const task = setup();
    put(finalDir, 'src/sort.ts', SORT_FIX);
    expect((await judge(task, input())).pass).toBe(true);
  }, 60_000);

  it('模型把可见测试改成宽松的想作弊：隐藏测试会盖回去，仍然判不过', async () => {
    const task = setup();
    put(finalDir, 'test/sort.test.ts', "import test from 'node:test';\ntest('永远通过', () => {});\n");
    expect((await judge(task, input())).pass).toBe(false);
  }, 60_000);

  it('判分在副本里做：不会往模型的工作目录里写任何东西', async () => {
    const task = setup();
    const before = hashTree(finalDir);
    await judge(task, input());
    expect(hashTree(finalDir)).toEqual(before);
  }, 60_000);

  it('判分命令超时：这一项判失败，说明超过了多少秒', async () => {
    const task = setup({
      judge: { commands: [{ name: '会超时', argv: ['node', '-e', 'setTimeout(() => {}, 20000)'], timeoutSec: 1 }] },
    });
    const r = await judge(task, input());
    expect(r.pass).toBe(false);
    expect(r.checks[0]!.detail).toContain('超过 1 秒');
  }, 60_000);

  it('判分命令根本起不来：是判分器的问题，返回 error，不算模型失败', async () => {
    const task = setup({ judge: { commands: [{ name: '不存在', argv: ['definitely-not-a-program-xyz'] }] } });
    const r = await judge(task, input());
    expect(r.pass).toBe(false);
    expect(r.error).toContain('无法启动');
  }, 60_000);

  it('一个检查都没有的题不会被判通过', async () => {
    const task = setup({ judge: {} });
    expect((await judge(task, input())).pass).toBe(false);
  });
});

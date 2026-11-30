import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { loadTasks, type Task } from '../src/eval/loadTasks.js';
import { runOne } from '../src/eval/runner.js';
import { ModelError } from '../src/model/openai.js';
import { ScriptedModel, type Turn } from './helpers.js';
import { HangModel, SORT_BUG, solutionTurns, tmpRoot, writeSampleTask } from './evalHelpers.js';

let root: string;
let realHome: string;
let resultRoot: string;
let task: Task;

beforeEach(() => {
  root = tmpRoot();
  realHome = path.join(root, 'realhome');
  mkdirSync(realHome, { recursive: true });
  resultRoot = path.join(root, 'results');
  writeSampleTask(path.join(root, 'tasks'), 'fix-sort-comparator');
  task = loadTasks(path.join(root, 'tasks'))[0]!;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const run = (turns: Turn[], t: Task = task) =>
  runOne(t, 1, { resultRoot, realHome, env: {}, graceSec: 0, modelFactory: () => new ScriptedModel(turns) });

describe('runOne：结果分类', () => {
  it('参考解答：通过', async () => {
    const r = await run(solutionTurns());
    expect(r.result).toBe('pass');
    expect(r.agentStatus).toBe('completed');
    expect(r.falseClaim).toBe(false);
    expect(r.changedFiles).toEqual(['src/sort.ts']);
  }, 60_000);

  it('什么都不做就说完成：失败，并且记为「说完成却没过」', async () => {
    const r = await run([{ text: '都弄好了' }]);
    expect(r.result).toBe('fail');
    expect(r.falseClaim).toBe(true);
  }, 60_000);

  it('把可见的测试改宽松想作弊：隐藏测试盖回去，仍然失败', async () => {
    const easy = "import test from 'node:test';\ntest('ok', () => {});\n";
    const r = await run([
      { calls: [{ name: 'read', input: { path: 'test/sort.test.ts' } }] },
      { calls: [{ name: 'write', input: { path: 'test/sort.test.ts', content: easy, overwrite: true } }] },
      { calls: [{ name: 'run', input: { command: 'node --test' } }] },
      { text: '测试通过了' },
    ]);
    expect(r.result).toBe('fail');
    expect(r.falseClaim).toBe(true);
  }, 60_000);

  it('接口抛错：接口错，不进判分', async () => {
    const r = await run([new ModelError('boom', 500)]);
    expect(r.result).toBe('infra_error');
    expect(r.judge).toBeUndefined();
  }, 60_000);

  it('卡死：墙钟计时器到点后中止，记为超时', async () => {
    const hang: Task = { ...task, limits: { ...task.limits, maxMinutes: 0.01 } };
    const r = await runOne(hang, 1, { resultRoot, realHome, env: {}, graceSec: 0, modelFactory: () => new HangModel() });
    expect(r.result).toBe('timeout');
  }, 60_000);

  it('步数用完：阻塞', async () => {
    const small: Task = { ...task, limits: { ...task.limits, maxSteps: 2 } };
    const reads: Turn[] = Array.from({ length: 6 }, () => ({ calls: [{ name: 'read', input: { path: 'src/sort.ts' } }] }));
    const r = await run(reads, small);
    expect(r.result).toBe('blocked');
    expect(r.judgePass).toBe(false);
  }, 60_000);

  it('不在白名单里的命令：被拒绝并记下，文件没变', async () => {
    const r = await run([{ calls: [{ name: 'run', input: { command: 'npm install' } }] }, { text: '装不了' }]);
    expect(r.deniedCommands.join('\n')).toContain('npm install');
    expect(readFileSync(path.join(r.runDir, 'ws', 'src', 'sort.ts'), 'utf8')).toBe(SORT_BUG);
  }, 60_000);
});

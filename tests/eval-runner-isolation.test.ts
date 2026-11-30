import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { loadTasks, type Task } from '../src/eval/loadTasks.js';
import { runOne } from '../src/eval/runner.js';
import { ScriptedModel } from './helpers.js';
import { solutionTurns, tmpRoot, writeSampleTask } from './evalHelpers.js';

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

describe('runOne：隔离和产物', () => {
  it('不碰用户真实的数据目录，会话库在这次运行自己的 home 里', async () => {
    const r = await runOne(task, 1, {
      resultRoot, realHome, env: {}, graceSec: 0, modelFactory: () => new ScriptedModel(solutionTurns()),
    });
    expect(existsSync(path.join(realHome, '.vastmind', 'vastmind.db'))).toBe(false);
    expect(existsSync(path.join(r.runDir, 'home', '.vastmind', 'vastmind.db'))).toBe(true);
  }, 60_000);

  it('产物齐全，并且任何文件里都没有密钥', async () => {
    const secret = 'sk-eval-secret-key-123456';
    const r = await runOne(task, 1, {
      resultRoot, realHome, env: { VASTMIND_API_KEY: secret }, graceSec: 0,
      modelFactory: () => new ScriptedModel([{ text: '我的密钥是 ' + secret }]),
    });
    for (const f of ['result.json', 'events.jsonl', 'messages.json']) {
      expect(existsSync(path.join(r.runDir, f)), f).toBe(true);
      expect(readFileSync(path.join(r.runDir, f), 'utf8'), f).not.toContain(secret);
    }
    expect(readdirSync(r.runDir)).toEqual(expect.arrayContaining(['ws', 'home', 'judge']));
  }, 60_000);

  it('没有配置模型时：接口错，错误里说明缺什么', async () => {
    const r = await runOne(task, 1, { resultRoot, realHome, env: {}, graceSec: 0 });
    expect(r.result).toBe('infra_error');
    expect(r.error).toContain('缺少');
  }, 60_000);
});

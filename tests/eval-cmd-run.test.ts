import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { evalRunCommand } from '../src/cli/evalCmd.js';
import type { Report } from '../src/eval/report.js';
import { makeEnv, type Env } from './evalCmdHelpers.js';

let e: Env;
beforeEach(() => { e = makeEnv(); });
afterEach(() => rmSync(e.root, { recursive: true, force: true }));

const base = { split: 'all', repeat: 2, concurrency: 2 };
const outDir = () => path.join(e.root, 'result');
const readReport = () => JSON.parse(readFileSync(path.join(outDir(), 'report.json'), 'utf8')) as Report;

describe('vastmind eval run', () => {
  it('跑完全部题目，写出 report.json 和 summary.txt，退出码 0', async () => {
    const code = await evalRunCommand({ ...base, out: outDir() }, e.deps);
    expect(code).toBe(0);
    const r = readReport();
    expect(r.runs).toHaveLength(4);
    expect(r.summary.overall.pass).toBe(4);
    expect(existsSync(path.join(outDir(), 'summary.txt'))).toBe(true);
    expect(e.out.join('')).toContain('通过率');
  }, 120_000);

  it('按集合过滤：只跑开发集', async () => {
    await evalRunCommand({ ...base, split: 'dev', out: outDir() }, e.deps);
    expect(readReport().runs.map((x) => x.taskId)).toEqual(['fix-a', 'fix-a']);
  }, 120_000);

  it('按题目 id 过滤', async () => {
    await evalRunCommand({ ...base, tasks: ['fix-b'], out: outDir() }, e.deps);
    expect(new Set(readReport().runs.map((x) => x.taskId))).toEqual(new Set(['fix-b']));
  }, 120_000);

  it('dry-run：只列出计划，不产生任何运行', async () => {
    const code = await evalRunCommand({ ...base, dryRun: true, out: outDir() }, e.deps);
    expect(code).toBe(0);
    expect(existsSync(outDir())).toBe(false);
    expect(e.out.join('')).toContain('fix-a');
  });

  it('总 token 上限到了就不再开始新的运行', async () => {
    await evalRunCommand({ ...base, concurrency: 1, maxTotalTokens: 5000, out: outDir() }, e.deps);
    expect(readReport().runs.length).toBeLessThan(4);
    expect(e.err.join('')).toContain('总上限');
  }, 120_000);

  it('没有模型配置：退出码 2，一次运行都没开始', async () => {
    const deps = { ...e.deps, modelFactory: undefined };
    const code = await evalRunCommand({ ...base, out: outDir() }, deps);
    expect(code).toBe(2);
    expect(existsSync(outDir())).toBe(false);
    expect(e.err.join('')).toContain('缺少');
  });

  it('选保留集时提醒：不要根据它的失败去改提示词', async () => {
    await evalRunCommand({ ...base, split: 'heldout', repeat: 1, out: outDir() }, e.deps);
    expect(e.err.join('')).toContain('保留集只用于版本验收');
  }, 120_000);
});

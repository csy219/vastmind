import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { evalCompareCommand, evalListCommand, evalRunCommand, evalShowCommand, evalValidateCommand, nodeSupportsFixtures } from '../src/cli/evalCmd.js';
import { makeEnv, type Env } from './evalCmdHelpers.js';

let e: Env;
beforeEach(() => { e = makeEnv(); });
afterEach(() => rmSync(e.root, { recursive: true, force: true }));

describe('eval 的其他命令', () => {
  it('list 列出题目和两个集合各有几题', async () => {
    expect(await evalListCommand(e.deps)).toBe(0);
    expect(e.out.join('')).toContain('fix-a');
    expect(e.out.join('')).toContain('共 2 题（开发集 1，保留集 1）');
  });

  it('validate 全部通过时退出码 0', async () => {
    expect(await evalValidateCommand(e.deps)).toBe(0);
    expect(e.out.join('')).toContain('2/2 题通过自检');
  }, 60_000);

  it('compare 和 show 能读报告', async () => {
    const a = path.join(e.root, 'a');
    await evalRunCommand({ split: 'dev', repeat: 1, concurrency: 1, out: a }, e.deps);
    const f = path.join(a, 'report.json');
    e.out.length = 0;
    await evalCompareCommand(f, f, e.deps);
    expect(e.out.join('')).toContain('没有明显差别');
    e.out.length = 0;
    await evalShowCommand(f, {}, e.deps);
    expect(e.out.join('')).toContain('通过率');
  }, 120_000);
});

describe('nodeSupportsFixtures', () => {
  it.each([['22.17.0', false], ['22.18.0', true], ['22.19.0', true], ['23.0.0', true], ['20.19.0', false]])(
    '%s → %s',
    (v, ok) => expect(nodeSupportsFixtures(v)).toBe(ok),
  );
});

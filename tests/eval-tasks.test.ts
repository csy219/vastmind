import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { nodeSupportsFixtures } from '../src/cli/evalCmd.js';
import { loadTasks } from '../src/eval/loadTasks.js';
import { validateAll } from '../src/eval/validate.js';

const DIR = fileURLToPath(new URL('../evals/tasks', import.meta.url));

describe.skipIf(!nodeSupportsFixtures())('评测题库', () => {
  const tasks = loadTasks(DIR);
  const count = (f: (t: (typeof tasks)[number]) => boolean) => tasks.filter(f).length;

  it('一共 30 题：开发集 18，保留集 12', () => {
    expect(tasks).toHaveLength(30);
    expect(count((t) => t.split === 'dev')).toBe(18);
    expect(count((t) => t.split === 'heldout')).toBe(12);
  });

  it('各类型数量符合计划，并且每个类型在两个集合里都有', () => {
    const plan = { fix: 8, feature: 6, create: 5, refactor: 4, review: 3, edge: 4 };
    for (const [type, n] of Object.entries(plan)) {
      expect(count((t) => t.type === type), type).toBe(n);
      expect(count((t) => t.type === type && t.split === 'dev'), type + ' dev').toBeGreaterThan(0);
      expect(count((t) => t.type === type && t.split === 'heldout'), type + ' heldout').toBeGreaterThan(0);
    }
  });

  it('提示词不泄漏判分用的文件', () => {
    for (const t of tasks) expect(t.prompt, t.id).not.toMatch(/hidden|checks\//i);
  });

  it('命令白名单都是窄规则', () => {
    const wide = /^run\((node|npm|npx|powershell|pwsh|cmd|sh|bash)?(:\*)?\)$/;
    for (const t of tasks) for (const r of t.allowCommands) expect(wide.test(r), t.id + ' ' + r).toBe(false);
  });

  it('每道题都通过自检：什么都不做判不过，参考解答判得过', async () => {
    const bad = (await validateAll(tasks)).filter((r) => r.problems.length > 0);
    expect(bad, JSON.stringify(bad, null, 2)).toEqual([]);
  }, 300_000);
});

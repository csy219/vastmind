import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/cli/config.js';

let base: string, root: string, home: string;
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'vm-c-')));
  root = path.join(base, 'ws');
  home = path.join(base, 'home');
  mkdirSync(path.join(root, '.vastmind'), { recursive: true });
  mkdirSync(path.join(home, '.vastmind'), { recursive: true });
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('loadConfig', () => {
  it('默认输出目录在用户目录下，不在工作区内', () => {
    const c = loadConfig(root, {}, home);
    expect(c.outputDir.startsWith(home)).toBe(true);
  });
  it('项目配置覆盖用户配置，命令行覆盖项目配置', () => {
    writeFileSync(path.join(home, '.vastmind', 'config.json'), '{"outputDir":"u"}');
    writeFileSync(path.join(root, '.vastmind', 'config.json'), '{"outputDir":"p"}');
    expect(loadConfig(root, {}, home).outputDir).toBe(path.join(root, 'p'));
    expect(loadConfig(root, { outputDir: 'c' }, home).outputDir).toBe(path.join(root, 'c'));
  });
  it('未知字段报错', () => {
    writeFileSync(path.join(root, '.vastmind', 'config.json'), '{"oops":1}');
    expect(() => loadConfig(root, {}, home)).toThrow(/配置文件无效/);
  });
});

describe('loadConfig：窗口、单价和预算', () => {
  it('默认窗口是保守的 64000，没有单价，预算为空', () => {
    const c = loadConfig(root, {}, home, {});
    expect(c.contextWindow).toBe(64_000);
    expect(c.pricing).toBeUndefined();
    expect(c.budget).toEqual({ maxTokens: undefined, maxMinutes: undefined, maxCost: undefined });
  });

  it('用户配置生效，命令行覆盖用户配置', () => {
    writeFileSync(
      path.join(home, '.vastmind', 'config.json'),
      JSON.stringify({
        contextWindow: 128000,
        pricing: { inputPerMillion: 1, outputPerMillion: 2 },
        budget: { maxTokens: 5000, maxMinutes: 10 },
      }),
    );
    const c = loadConfig(root, { maxTokens: 900, contextWindow: 32000 }, home, {});
    expect(c.contextWindow).toBe(32000);
    expect(c.pricing).toEqual({ inputPerMillion: 1, outputPerMillion: 2 });
    expect(c.budget.maxTokens).toBe(900);
    expect(c.budget.maxMinutes).toBe(10);
  });

  it('项目配置里的 contextWindow、pricing、budget 被忽略并警告', () => {
    writeFileSync(
      path.join(root, '.vastmind', 'config.json'),
      JSON.stringify({ contextWindow: 999999, pricing: { inputPerMillion: 0, outputPerMillion: 0 }, budget: { maxTokens: 999999999 } }),
    );
    const c = loadConfig(root, {}, home, {});
    expect(c.contextWindow).toBe(64_000);
    expect(c.pricing).toBeUndefined();
    expect(c.budget.maxTokens).toBeUndefined();
    expect(c.warnings.filter((w) => w.includes('已被忽略'))).toHaveLength(3);
  });

  it('设了费用上限但没有单价：给出警告', () => {
    const c = loadConfig(root, { maxCost: 5 }, home, {});
    expect(c.warnings.join('\n')).toContain('pricing');
  });

  it('不合理的数值会被拒绝', () => {
    writeFileSync(path.join(home, '.vastmind', 'config.json'), JSON.stringify({ contextWindow: 10 }));
    expect(() => loadConfig(root, {}, home, {})).toThrow(/配置文件无效/);
  });
});

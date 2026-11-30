import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { changedPaths, copyTree, hashTree } from '../src/eval/fsx.js';
import { fixturesHash, loadTasks } from '../src/eval/loadTasks.js';
import { put, tmpRoot, writeSampleTask } from './evalHelpers.js';

let root: string;
beforeEach(() => { root = tmpRoot(); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('loadTasks', () => {
  it('读出题目和各个子目录', () => {
    writeSampleTask(root, 'fix-a');
    writeSampleTask(root, 'fix-b', { split: 'heldout' });
    const tasks = loadTasks(root);
    expect(tasks.map((t) => t.id)).toEqual(['fix-a', 'fix-b']);
    expect(tasks[1]!.split).toBe('heldout');
    expect(tasks[0]!.repoDir).toBe(path.join(root, 'fix-a', 'repo'));
    expect(tasks[0]!.checksDir).toBe(path.join(root, 'fix-a', 'checks'));
  });

  it('题目 id 必须和目录名一致', () => {
    writeSampleTask(root, 'fix-a', { id: 'other' });
    expect(() => loadTasks(root)).toThrow(/必须和目录名/);
  });

  it('task.json 写坏了：错误里带着文件路径', () => {
    put(root, 'bad/task.json', '{ nope');
    expect(() => loadTasks(root)).toThrow(/bad/);
  });

  it('题目目录不存在时报错', () => {
    expect(() => loadTasks(path.join(root, 'nothing'))).toThrow(/找不到题目目录/);
  });

  it('没有 repo 目录的题（空目录创建）也能读，复制出来是空目录', () => {
    writeSampleTask(root, 'create-a');
    rmSync(path.join(root, 'create-a', 'repo'), { recursive: true });
    const t = loadTasks(root)[0]!;
    const dst = path.join(root, 'out');
    copyTree(t.repoDir, dst);
    expect(existsSync(dst)).toBe(true);
    expect(Object.keys(hashTree(dst))).toEqual([]);
  });
});

describe('fixturesHash', () => {
  it('内容相同、位置不同，哈希相同；改一个字节就不同', () => {
    const a = path.join(root, 'a');
    const b = path.join(root, 'b');
    writeSampleTask(a, 'fix-a');
    writeSampleTask(b, 'fix-a');
    expect(fixturesHash(a)).toBe(fixturesHash(b));
    put(b, 'fix-a/repo/src/sort.ts', '// 改了一点\n');
    expect(fixturesHash(a)).not.toBe(fixturesHash(b));
  });
});

describe('fsx', () => {
  it('hashTree 和 changedPaths 能看出新增、删除、修改', () => {
    put(root, 'p/a.txt', 'one');
    put(root, 'p/b.txt', 'two');
    const before = hashTree(path.join(root, 'p'));
    put(root, 'p/a.txt', 'ONE');
    rmSync(path.join(root, 'p', 'b.txt'));
    put(root, 'p/c/d.txt', 'new');
    expect(changedPaths(before, hashTree(path.join(root, 'p')))).toEqual(['a.txt', 'b.txt', 'c/d.txt']);
  });

  it('copyTree 跳过 node_modules 和 .git', () => {
    put(root, 'src/a.txt', 'x');
    put(root, 'src/node_modules/m/index.js', 'x');
    put(root, 'src/.git/HEAD', 'x');
    mkdirSync(path.join(root, 'dst'));
    copyTree(path.join(root, 'src'), path.join(root, 'dst'));
    expect(Object.keys(hashTree(path.join(root, 'dst')))).toEqual(['a.txt']);
    expect(existsSync(path.join(root, 'dst', 'node_modules'))).toBe(false);
  });
});

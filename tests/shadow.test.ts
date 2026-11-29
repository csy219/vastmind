import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Shadow } from '../src/workspace/shadow.js';

const hasGit = spawnSync('git', ['--version']).status === 0;
let base: string, ws: string, home: string, sh: Shadow;

const git = (...a: string[]) => spawnSync('git', a, { cwd: ws, encoding: 'utf8' }).stdout;
const put = (rel: string, s: string) => {
  mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  writeFileSync(path.join(ws, rel), s);
};
const initRepo = () => {
  git('init', '-q');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
};

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'vm-sh-')));
  ws = path.join(base, 'ws');
  home = path.join(base, 'home');
  mkdirSync(ws);
  sh = new Shadow(ws, home);
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe.skipIf(!hasGit)('Shadow', () => {
  it('基线包含你的未提交改动和未跟踪文件，diff 只剩 Agent 的改动', async () => {
    initRepo();
    put('a.txt', 'v1');
    git('add', '-A');
    git('commit', '-qm', 'init');
    put('a.txt', 'user-edit'); // 你开工前改了一半，没提交
    put('u.txt', 'untracked'); // 你新建的，没跟踪

    const start = await sh.snapshot('s1');
    put('a.txt', 'agent-edit'); // Agent 改了 a.txt
    put('f.txt', 'new'); // Agent 新建了 f.txt
    const end = await sh.snapshot('s1');

    expect(await sh.changes(start, end)).toEqual([
      { status: 'M', path: 'a.txt' },
      { status: 'A', path: 'f.txt' },
    ]);
  });

  it('没有 Git 的目录也能快照和比较', async () => {
    put('a.txt', 'one');
    const b = await sh.snapshot('s1');
    put('a.txt', 'two');
    expect(await sh.changes(b, await sh.snapshot('s1'))).toEqual([{ status: 'M', path: 'a.txt' }]);
  });

  it('遵守 .gitignore，也排除 node_modules', async () => {
    put('.gitignore', '*.log\n');
    put('a.txt', '1');
    const b = await sh.snapshot('s1');
    put('debug.log', 'x');
    put('node_modules/m/index.js', 'x');
    put('a.txt', '2');
    expect((await sh.changes(b, await sh.snapshot('s1'))).map((c) => c.path)).toEqual(['a.txt']);
  });

  it('不改动你自己的仓库：状态不变，也没有新增引用', async () => {
    initRepo();
    put('a.txt', 'v1');
    git('add', '-A');
    git('commit', '-qm', 'init');
    put('a.txt', 'dirty');
    put('u.txt', 'x');
    const before = git('status', '--porcelain') + git('for-each-ref');

    await sh.snapshot('s1');
    put('a.txt', 'dirty2');
    await sh.snapshot('s1');

    expect(git('status', '--porcelain') + git('for-each-ref')).toBe(before);
  });

  it('中文文件名和带空格的路径', async () => {
    const b = await sh.snapshot('s1');
    put('文档/说明 文件.md', 'hi');
    expect((await sh.changes(b, await sh.snapshot('s1'))).map((c) => c.path)).toEqual(['文档/说明 文件.md']);
  });
});

describe.skipIf(!hasGit)('numstat', () => {
  it('每个文件加减了几行，二进制文件为 null', async () => {
    put('a.txt', 'one\ntwo\n');
    writeFileSync(path.join(ws, 'bin.dat'), Buffer.from([0, 1, 2]));
    const b = await sh.snapshot('s1');
    put('a.txt', 'one\nTWO\nthree\n');
    writeFileSync(path.join(ws, 'bin.dat'), Buffer.from([0, 9, 9, 9]));
    put('new.txt', 'x\n');
    const by = Object.fromEntries((await sh.numstat(b, await sh.snapshot('s1'))).map((x) => [x.path, x]));
    expect(by['a.txt']).toMatchObject({ added: 2, deleted: 1 });
    expect(by['bin.dat']).toMatchObject({ added: null, deleted: null });
    expect(by['new.txt']).toMatchObject({ added: 1, deleted: 0 });
  });
});

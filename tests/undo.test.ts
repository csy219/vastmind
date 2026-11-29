import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Shadow } from '../src/workspace/shadow.js';
import { applyUndo, planUndo } from '../src/workspace/undo.js';

const hasGit = spawnSync('git', ['--version']).status === 0;
let base: string, ws: string, sh: Shadow;
const put = (rel: string, s: string | Buffer) => {
  mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  writeFileSync(path.join(ws, rel), s);
};
const text = (rel: string) => readFileSync(path.join(ws, rel), 'utf8');

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'vm-un-')));
  ws = path.join(base, 'ws');
  mkdirSync(ws);
  sh = new Shadow(ws, path.join(base, 'home'));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

async function session() {
  put('a.txt', 'orig');
  put('b.txt', 'keep');
  put('bin.dat', Buffer.from([0, 1, 2, 255, 254]));
  const baseline = await sh.snapshot('s');
  put('a.txt', 'agent'); // 改
  put('new/c.txt', 'created'); // 新建（在新目录里）
  rmSync(path.join(ws, 'b.txt')); // 删
  put('bin.dat', Buffer.from([9, 9, 9])); // 改二进制
  return { baseline, end: await sh.snapshot('s') };
}

describe.skipIf(!hasGit)('撤销', () => {
  it('还原改动、删除新建、恢复被删，二进制逐字节一致，空目录一并清掉', async () => {
    const { baseline, end } = await session();
    const plan = await planUndo(sh, ws, baseline, end, false);
    expect(plan.conflicts).toEqual([]);
    expect(plan.items).toHaveLength(4);
    await applyUndo(sh, ws, baseline, plan);

    expect(text('a.txt')).toBe('orig');
    expect(text('b.txt')).toBe('keep');
    expect(existsSync(path.join(ws, 'new'))).toBe(false);
    expect([...readFileSync(path.join(ws, 'bin.dat'))]).toEqual([0, 1, 2, 255, 254]);
  });

  it('结尾的换行也逐字节还原（包括 CRLF 和多个空行）', async () => {
    put('lf.txt', 'a\nb\n');
    put('crlf.txt', 'a\r\nb\r\n');
    put('blank.txt', 'a\n\n\n');
    const baseline = await sh.snapshot('s');
    put('lf.txt', 'changed');
    put('crlf.txt', 'changed');
    put('blank.txt', 'changed');
    const end = await sh.snapshot('s');

    await applyUndo(sh, ws, baseline, await planUndo(sh, ws, baseline, end, false));
    expect(readFileSync(path.join(ws, 'lf.txt'), 'utf8')).toBe('a\nb\n');
    expect(readFileSync(path.join(ws, 'crlf.txt'), 'utf8')).toBe('a\r\nb\r\n');
    expect(readFileSync(path.join(ws, 'blank.txt'), 'utf8')).toBe('a\n\n\n');
  });

  it('会话结束后你又改过的文件被跳过，不覆盖；--force 才强制还原', async () => {
    const { baseline, end } = await session();
    put('a.txt', 'my-later-edit');

    const plan = await planUndo(sh, ws, baseline, end, false);
    expect(plan.conflicts.map((c) => c.path)).toEqual(['a.txt']);
    await applyUndo(sh, ws, baseline, plan);
    expect(text('a.txt')).toBe('my-later-edit');

    const forced = await planUndo(sh, ws, baseline, end, true);
    await applyUndo(sh, ws, baseline, forced);
    expect(text('a.txt')).toBe('orig');
  });

  it('重复撤销：已经还原的文件被忽略，不报冲突', async () => {
    const { baseline, end } = await session();
    await applyUndo(sh, ws, baseline, await planUndo(sh, ws, baseline, end, false));
    const again = await planUndo(sh, ws, baseline, end, false);
    expect(again.items).toEqual([]);
    expect(again.conflicts).toEqual([]);
    expect(again.alreadyReverted).toHaveLength(4);
  });
});

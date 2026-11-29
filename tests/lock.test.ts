import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LockTimeoutError, WorkspaceLock } from '../src/workspace/lock.js';
import { makeSandbox, type Sandbox } from './helpers.js';

let dir: string, file: string;
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'vm-lk-')));
  file = path.join(dir, 'ws.lock');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('WorkspaceLock', () => {
  it('两个持有者互斥：临界区不会重叠', async () => {
    const a = new WorkspaceLock(file, 'a', 5000, 10);
    const b = new WorkspaceLock(file, 'b', 5000, 10);
    let inside = 0;
    let maxInside = 0;
    const work = (l: WorkspaceLock) =>
      l.withLock(async () => {
        inside++;
        maxInside = Math.max(maxInside, inside);
        await sleep(30);
        inside--;
      });
    await Promise.all([work(a), work(b), work(a), work(b)]);
    expect(maxInside).toBe(1);
  });

  it('等待超时时，错误里写明占用者', async () => {
    const holder = new WorkspaceLock(file, 'holder');
    await holder.acquire();
    const waiter = new WorkspaceLock(file, 'waiter', 150, 10);
    const err = await waiter.acquire().catch((e) => e);
    expect(err).toBeInstanceOf(LockTimeoutError);
    expect(err.message).toContain('holder');
    holder.release();
  });

  it('持有者进程已退出时，残留的锁被接管', async () => {
    const dead = spawnSync(process.execPath, ['-e', '']).pid!; // 已经结束的进程
    writeFileSync(file, JSON.stringify({ pid: dead, sessionId: 'crashed', startedAt: new Date().toISOString() }));
    await expect(new WorkspaceLock(file, 'me', 2000, 10).withLock(async () => 'ok')).resolves.toBe('ok');
  });

  it('函数抛错时锁也会释放', async () => {
    const l = new WorkspaceLock(file, 'a');
    await expect(l.withLock(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(existsSync(file)).toBe(false);
  });
});

describe('executeTool 的加锁范围', () => {
  let sb: Sandbox;
  beforeEach(() => { sb = makeSandbox(); });
  afterEach(() => sb.cleanup());

  it('写入类拿锁，读取类不拿', async () => {
    let calls = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    sb.ctx = { ...sb.ctx, lock: { withLock: async (fn: () => Promise<any>) => { calls++; return fn(); } } };
    await sb.call('write', { path: 'a.txt', content: 'x' });
    expect(calls).toBe(1);
    await sb.call('read', { path: 'a.txt' });
    expect(calls).toBe(1);
  });
});

import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface LockInfo {
  pid: number;
  sessionId: string;
  startedAt: string;
}

export class LockTimeoutError extends Error {
  constructor(public readonly holder: LockInfo | null) {
    super(
      holder
        ? `工作区正被另一个会话占用（会话 ${holder.sessionId}，进程 ${holder.pid}），等待超时`
        : '工作区被占用，等待超时',
    );
    this.name = 'LockTimeoutError';
  }
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'; // 进程存在但没权限发信号，也算活着
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class WorkspaceLock {
  constructor(
    private readonly file: string,
    private readonly sessionId: string,
    private readonly timeoutMs = 30_000,
    private readonly pollMs = 100,
  ) {}

  private tryCreate(): boolean {
    try {
      const fd = openSync(this.file, 'wx'); // 文件已存在就失败，这一步是原子的
      const info: LockInfo = { pid: process.pid, sessionId: this.sessionId, startedAt: new Date().toISOString() };
      writeFileSync(fd, JSON.stringify(info));
      closeSync(fd);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw e;
    }
  }

  private read(): { info: LockInfo | null; raw: string } {
    try {
      const raw = readFileSync(this.file, 'utf8');
      try { return { info: JSON.parse(raw) as LockInfo, raw }; } catch { return { info: null, raw }; }
    } catch {
      return { info: null, raw: '' };
    }
  }

  async acquire(): Promise<void> {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      if (this.tryCreate()) return;
      const { info, raw } = this.read();
      if (info && !pidAlive(info.pid)) {
        // 持有者已经退出：清理残留的锁。删之前确认内容没变，缩小两个进程同时清理的窗口。
        try { if (readFileSync(this.file, 'utf8') === raw) unlinkSync(this.file); } catch { /* 别人先清了 */ }
        continue;
      }
      if (Date.now() >= deadline) throw new LockTimeoutError(info);
      await sleep(this.pollMs);
    }
  }

  release(): void {
    const { info } = this.read();
    if (info && info.pid === process.pid && info.sessionId === this.sessionId) {
      try { unlinkSync(this.file); } catch { /* 已被清理 */ }
    }
  }

  async withLock<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}

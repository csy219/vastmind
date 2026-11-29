import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execa } from 'execa';
import { buildEnv } from '../tools/env.js';
import { sha256 } from '../tools/fsutil.js';

const DEFAULT_EXCLUDES = ['node_modules/', '.venv/', '__pycache__/', 'dist/', '.vastmind/'];

// 不做换行转换、不加引号转义、不触发 fsmonitor：快照必须逐字节反映文件原样
const BASE_ARGS = [
  '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false',
  '-c', 'core.quotepath=false', '-c', 'core.fsmonitor=false',
];

export class GitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GitError';
  }
}

export type ChangeStatus = 'A' | 'M' | 'D';
export interface Change {
  status: ChangeStatus;
  path: string; // 相对工作区根，正斜杠
}

/**
 * 影子仓库：放在 ~/.vastmind/shadow 下的独立 Git 仓库，通过环境变量读取工作区的文件。
 * 用户自己的 .git（索引、分支、引用、对象库）完全不会被碰。
 */
export class Shadow {
  readonly dir: string;

  constructor(private readonly root: string, home: string = os.homedir()) {
    this.dir = path.join(home, '.vastmind', 'shadow', sha256(root).slice(0, 12) + '.git');
  }

  private env(sessionId?: string): Record<string, string> {
    return buildEnv({
      GIT_DIR: this.dir,
      GIT_WORK_TREE: this.root,
      ...(sessionId ? { GIT_INDEX_FILE: path.join(this.dir, `index-${sessionId}`) } : {}),
      GIT_OPTIONAL_LOCKS: '0',
      GIT_TERMINAL_PROMPT: '0',
    });
  }

  private async git(args: string[], o: { sessionId?: string; timeoutMs?: number } = {}): Promise<string> {
    const r = await execa('git', [...BASE_ARGS, ...args], {
      cwd: this.root, reject: false, windowsHide: true, timeout: o.timeoutMs ?? 120_000,
      extendEnv: false, env: this.env(o.sessionId),
    });
    if (r.exitCode !== 0) throw new GitError(`git ${args[0]} 失败：${String(r.stderr).slice(0, 300)}`);
    return String(r.stdout);
  }

  private async gitBuf(args: string[]): Promise<Buffer> {
    const r = await execa('git', [...BASE_ARGS, ...args], {
      cwd: this.root, reject: false, windowsHide: true, timeout: 60_000,
      // 文件内容必须逐字节原样：execa 默认会去掉输出末尾的换行，撤销时会把文件结尾的换行弄丢
      extendEnv: false, env: this.env(), encoding: 'buffer', stripFinalNewline: false,
    });
    if (r.exitCode !== 0) {
      throw new GitError(`git ${args[0]} 失败：${Buffer.from(r.stderr).toString().slice(0, 300)}`);
    }
    return Buffer.from(r.stdout);
  }

  async ensure(): Promise<void> {
    if (!existsSync(path.join(this.dir, 'HEAD'))) {
      mkdirSync(path.dirname(this.dir), { recursive: true });
      await execa('git', ['init', '--bare', '-q', this.dir], {
        windowsHide: true, extendEnv: false, env: buildEnv(),
      });
    }
    mkdirSync(path.join(this.dir, 'info'), { recursive: true });
    writeFileSync(path.join(this.dir, 'info', 'exclude'), DEFAULT_EXCLUDES.join('\n') + '\n');
  }

  /** 把工作区当前状态存成一个 tree 并返回哈希。遵守工作区里的 .gitignore；.git 目录自动跳过。 */
  async snapshot(sessionId: string, seedFrom?: string): Promise<string> {
    await this.ensure();
    // 交互模式：新任务的索引从上一个任务的起步，已经记着每个文件的状态，add 时只重算变过的
    const idx = path.join(this.dir, `index-${sessionId}`);
    const seed = seedFrom ? path.join(this.dir, `index-${seedFrom}`) : undefined;
    if (seed && !existsSync(idx) && existsSync(seed)) copyFileSync(seed, idx);
    await this.git(['add', '-A', '--', '.'], { sessionId, timeoutMs: 300_000 });
    return (await this.git(['write-tree'], { sessionId })).trim();
  }

  diff(a: string, b: string): Promise<string> {
    return this.git(['diff', '--no-color', '--no-renames', a, b]);
  }

  /** 每个文件加减了几行；二进制文件的行数为 null。 */
  async numstat(a: string, b: string): Promise<Array<{ path: string; added: number | null; deleted: number | null }>> {
    const out = await this.git(['diff', '--numstat', '--no-renames', '-z', a, b]);
    return out
      .split('\0')
      .filter(Boolean)
      .map((rec) => {
        const [add, del, ...rest] = rec.split('\t');
        return {
          path: rest.join('\t'),
          added: add === '-' ? null : Number(add),
          deleted: del === '-' ? null : Number(del),
        };
      });
  }

  stat(a: string, b: string): Promise<string> {
    return this.git(['diff', '--stat', '--no-color', '--no-renames', a, b]);
  }

  async changes(a: string, b: string): Promise<Change[]> {
    const out = await this.git(['diff', '--name-status', '--no-renames', '-z', a, b]);
    const parts = out.split('\0').filter((s) => s.length > 0);
    const res: Change[] = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const s = parts[i]![0];
      res.push({ status: s === 'A' ? 'A' : s === 'D' ? 'D' : 'M', path: parts[i + 1]! });
    }
    return res;
  }

  /** 某个 tree 里该路径的 blob 哈希；不存在返回 null。 */
  async blobAt(tree: string, relPath: string): Promise<string | null> {
    const out = await this.git(['ls-tree', '-z', '--full-tree', tree, '--', relPath]);
    const m = /^\d+ \w+ ([0-9a-f]{40,64})\t/.exec(out);
    return m ? m[1]! : null;
  }

  /** 磁盘上这个文件现在的 blob 哈希（不写入对象库）；文件不存在返回 null。 */
  async fileOid(abs: string): Promise<string | null> {
    if (!existsSync(abs)) return null;
    return (await this.git(['hash-object', '--no-filters', '--', abs])).trim();
  }

  readBlob(oid: string): Promise<Buffer> {
    return this.gitBuf(['cat-file', 'blob', oid]);
  }
}

/** 用户自己仓库的 HEAD 短哈希，仅用于展示。 */
export async function userHead(root: string): Promise<string | null> {
  const r = await execa('git', ['-c', 'core.fsmonitor=false', 'rev-parse', '--short', 'HEAD'], {
    cwd: root, reject: false, windowsHide: true, timeout: 15_000,
    extendEnv: false, env: buildEnv({ GIT_OPTIONAL_LOCKS: '0' }),
  });
  return r.exitCode === 0 ? String(r.stdout).trim() : null;
}

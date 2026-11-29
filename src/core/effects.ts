import { existsSync, readFileSync } from 'node:fs';
import { sha256 } from '../tools/fsutil.js';
import { applyPatch } from '../tools/patch.js';
import { resolveSafe } from '../workspace/safePath.js';

export interface Effect {
  path?: string;
  pre: string | null;    // 执行前文件内容的哈希；文件不存在为 null
  expect: string | null; // 预期的执行后哈希；算不出来（比如补丁会失败）为 null
}

const read = (abs: string): string | null => {
  try { return readFileSync(abs, 'utf8'); } catch { return null; }
};

export function describeEffect(name: string, input: unknown, root: string): Effect {
  const none: Effect = { pre: null, expect: null };
  if ((name !== 'write' && name !== 'patch') || typeof input !== 'object' || input === null) return none;
  const o = input as Record<string, unknown>;
  if (typeof o.path !== 'string') return none;

  let abs: string;
  try { abs = resolveSafe(root, o.path); } catch { return none; }
  const raw = existsSync(abs) ? read(abs) : null;
  const pre = raw === null ? null : sha256(raw);

  if (name === 'write') {
    return { path: o.path, pre, expect: typeof o.content === 'string' ? sha256(o.content) : null };
  }
  if (raw === null || typeof o.oldText !== 'string' || typeof o.newText !== 'string') {
    return { path: o.path, pre, expect: null };
  }
  const r = applyPatch(raw, o.oldText, o.newText);
  return { path: o.path, pre, expect: r.ok ? sha256(r.out) : null };
}

/** 磁盘上文件现在的内容哈希；不存在为 null。 */
export function hashFile(root: string, rel: string): string | null {
  try {
    const abs = resolveSafe(root, rel);
    if (!existsSync(abs)) return null;
    const raw = read(abs);
    return raw === null ? null : sha256(raw);
  } catch {
    return null;
  }
}

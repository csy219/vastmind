import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const SKIP = new Set(['node_modules', '.git']);

export function copyTree(src: string, dst: string): void {
  mkdirSync(dst, { recursive: true });
  if (!existsSync(src)) return; // 空目录创建类的题没有 repo/
  cpSync(src, dst, { recursive: true, filter: (p) => !SKIP.has(path.basename(p)) });
}

/** 相对路径（正斜杠）→ 文件内容的 sha256。用来判断「文件有没有变」。 */
export function hashTree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (SKIP.has(name)) continue;
      const abs = path.join(dir, name);
      if (statSync(abs).isDirectory()) walk(abs);
      else {
        out[path.relative(root, abs).split(path.sep).join('/')] = createHash('sha256')
          .update(readFileSync(abs))
          .digest('hex');
      }
    }
  };
  if (existsSync(root)) walk(root);
  return out;
}

export function changedPaths(before: Record<string, string>, after: Record<string, string>): string[] {
  const all = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...all].filter((p) => before[p] !== after[p]).sort();
}

/** 目录下所有文件的相对路径（正斜杠，已排序）。 */
export function listFiles(root: string): string[] {
  return Object.keys(hashTree(root)).sort();
}

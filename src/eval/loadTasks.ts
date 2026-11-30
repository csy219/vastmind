import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { TaskSchema, type TaskSpec } from './schema.js';

export interface Task extends TaskSpec {
  dir: string;
  repoDir: string;     // 初始项目；创建类的题没有，等于空目录
  checksDir: string;   // 隐藏的判分文件，模型的工作目录里没有
  solutionDir: string; // 参考解答，只给 validate 用
}

export function loadTasks(root: string): Task[] {
  if (!existsSync(root)) throw new Error(`找不到题目目录：${root}`);
  const tasks: Task[] = [];
  const seen = new Set<string>();
  for (const name of readdirSync(root).sort()) {
    const dir = path.join(root, name);
    const file = path.join(dir, 'task.json');
    if (!statSync(dir).isDirectory() || !existsSync(file)) continue;

    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      throw new Error(`题目无效：${file}：不是合法的 JSON（${e instanceof Error ? e.message : String(e)}）`);
    }
    const parsed = TaskSchema.safeParse(raw);
    if (!parsed.success) {
      const msg = parsed.error.issues
        .map((i: { path: Array<string | number>; message: string }) => `${i.path.join('.') || '(根)'}: ${i.message}`)
        .join('; ');
      throw new Error(`题目无效：${file}：${msg}`);
    }
    const spec = parsed.data;
    if (spec.id !== name) throw new Error(`题目 id（${spec.id}）必须和目录名（${name}）一致：${file}`);
    if (seen.has(spec.id)) throw new Error(`题目 id 重复：${spec.id}`);
    seen.add(spec.id);

    tasks.push({
      ...spec,
      dir,
      repoDir: path.join(dir, 'repo'),
      checksDir: path.join(dir, 'checks'),
      solutionDir: path.join(dir, 'solution'),
    });
  }
  return tasks;
}

/** 所有题目文件内容的哈希。两份报告的哈希不同，说明考的不是同一套题，对比前要先警告。 */
export function fixturesHash(root: string): string {
  const h = createHash('sha256');
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const abs = path.join(dir, name);
      if (statSync(abs).isDirectory()) walk(abs);
      else {
        h.update(path.relative(root, abs).split(path.sep).join('/'))
          .update('\0')
          .update(readFileSync(abs))
          .update('\0');
      }
    }
  };
  if (existsSync(root)) walk(root);
  return h.digest('hex').slice(0, 16);
}

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ModelClient, ModelEvent, ModelRequest } from '../src/model/types.js';
import type { Turn } from './helpers.js';

export function tmpRoot(prefix = 'vm-ev-'): string {
  return realpathSync.native(mkdtempSync(path.join(tmpdir(), prefix)));
}

export function put(root: string, rel: string, content: string): void {
  const f = path.join(root, rel);
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, content);
}

export const SORT_BUG = 'export function sortNumbers(xs: number[]): number[] {\n  return [...xs].sort();\n}\n';
export const SORT_FIX =
  'export function sortNumbers(xs: number[]): number[] {\n  return [...xs].sort((a, b) => a - b);\n}\n';

const VISIBLE_TEST = `import test from 'node:test';
import assert from 'node:assert/strict';
import { sortNumbers } from '../src/sort.ts';

test('空数组', () => assert.deepEqual(sortNumbers([]), []));
test('个位数', () => assert.deepEqual(sortNumbers([3, 1, 2]), [1, 2, 3]));
`;

const HIDDEN_TEST = `import test from 'node:test';
import assert from 'node:assert/strict';
import { sortNumbers } from '../src/sort.ts';

test('多位数按数值排', () => assert.deepEqual(sortNumbers([10, 9, 1]), [1, 9, 10]));
test('不修改传入的数组', () => {
  const xs = [3, 1, 2];
  sortNumbers(xs);
  assert.deepEqual(xs, [3, 1, 2]);
});
`;

/** 在 tasksRoot 下写一道样例题（数字排序），返回题目目录。over 可以覆盖 task.json 里的字段。 */
export function writeSampleTask(tasksRoot: string, id = 'fix-sort-comparator', over: Record<string, unknown> = {}): string {
  const dir = path.join(tasksRoot, id);
  const spec = {
    id,
    title: '数字排序按字典序',
    type: 'fix',
    split: 'dev',
    prompt: 'src/sort.ts 里的 sortNumbers 有 bug：sortNumbers([10, 9, 1]) 应该返回 [1, 9, 10]。请修复，并运行测试确认。',
    allowCommands: ['run(npm test:*)', 'run(node --test:*)'],
    judge: { commands: [{ name: '全部测试通过', argv: ['node', '--test'] }] },
    ...over,
  };
  put(dir, 'task.json', JSON.stringify(spec, null, 2));
  put(dir, 'repo/package.json', '{ "type": "module", "scripts": { "test": "node --test" } }\n');
  put(dir, 'repo/src/sort.ts', SORT_BUG);
  put(dir, 'repo/test/sort.test.ts', VISIBLE_TEST);
  put(dir, 'checks/test/sort.hidden.test.ts', HIDDEN_TEST);
  put(dir, 'solution/src/sort.ts', SORT_FIX);
  return dir;
}

const USAGE = { inputTokens: 1000, outputTokens: 100 };

/** 参考解答对应的模型动作：读文件、整体覆盖修好、跑测试、说完成。每一轮都带用量，方便测 token 上限。 */
export function solutionTurns(): Turn[] {
  return [
    { calls: [{ name: 'read', input: { path: 'src/sort.ts' } }], usage: USAGE },
    { calls: [{ name: 'write', input: { path: 'src/sort.ts', content: SORT_FIX, overwrite: true } }], usage: USAGE },
    { calls: [{ name: 'run', input: { command: 'node --test' } }], usage: USAGE },
    { text: '已修复：数字现在按数值排序，测试通过。', usage: USAGE },
  ];
}

/** 一直挂着，直到收到中止信号：模拟接口卡死。 */
export class HangModel implements ModelClient {
  async *stream(req: ModelRequest): AsyncGenerator<ModelEvent> {
    await new Promise<void>((_, reject) => {
      req.signal?.addEventListener('abort', () => reject(new Error('已中止')));
    });
    yield* [];
  }
}

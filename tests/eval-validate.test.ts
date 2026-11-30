import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { loadTasks } from '../src/eval/loadTasks.js';
import { validateTask } from '../src/eval/validate.js';
import { put, SORT_BUG, tmpRoot, writeSampleTask } from './evalHelpers.js';

let root: string;
beforeEach(() => {
  root = tmpRoot();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const check = async (id = 'fix-sort-comparator') => {
  const task = loadTasks(root).find((t) => t.id === id)!;
  return (await validateTask(task)).join('\n');
};

describe('validateTask', () => {
  it('正常的题通过自检', async () => {
    writeSampleTask(root);
    expect(await check()).toBe('');
  });

  it('参考解答过不了判分', async () => {
    writeSampleTask(root);
    put(root, 'fix-sort-comparator/solution/src/sort.ts', SORT_BUG);
    expect(await check()).toContain('参考解答没有通过判分');
  });

  it('什么都不做也能过：没有区分度', async () => {
    writeSampleTask(root, 'x-nothing', { judge: { files: { notExist: ['nope.txt'] } } });
    expect(await check('x-nothing')).toContain('什么都不做');
  });

  it('隐藏检查文件混进了模型看得到的 repo', async () => {
    writeSampleTask(root);
    put(root, 'fix-sort-comparator/repo/test/sort.hidden.test.ts', '// leaked');
    expect(await check()).toContain('隐藏检查文件');
  });

  it('allowCommands 写法不对', async () => {
    writeSampleTask(root, 'x-allow', { allowCommands: ['npm test'] });
    expect(await check('x-allow')).toContain('写法不对');
  });

  it('缺少参考解答', async () => {
    writeSampleTask(root);
    rmSync(path.join(root, 'fix-sort-comparator', 'solution'), { recursive: true });
    expect(await check()).toContain('缺少 solution/');
  });

  it('参考解答可以用 .delete 删文件、用 answer.txt 给回答', async () => {
    const spec = (id: string, type: string, judge: unknown) =>
      JSON.stringify({ id, title: 't', type, split: 'dev', prompt: 'p', judge });
    put(root, 'rename-x/task.json', spec('rename-x', 'refactor', { files: { exist: ['new.txt'], notExist: ['old.txt'] } }));
    put(root, 'rename-x/repo/old.txt', 'x');
    put(root, 'rename-x/solution/new.txt', 'x');
    put(root, 'rename-x/solution/.delete', 'old.txt\n');
    put(root, 'answer-x/task.json', spec('answer-x', 'review', { noChanges: true, answer: { matches: ['bug'] } }));
    put(root, 'answer-x/repo/a.txt', 'x');
    put(root, 'answer-x/solution/answer.txt', 'there is a bug');
    expect(await check('rename-x')).toBe('');
    expect(await check('answer-x')).toBe('');
  });
});

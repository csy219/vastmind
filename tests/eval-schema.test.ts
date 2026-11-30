import { describe, expect, it } from 'vitest';
import { TaskSchema } from '../src/eval/schema.js';

const base = {
  id: 'fix-a', title: '一道题', type: 'fix', split: 'dev', prompt: '请修复。',
  judge: { commands: [{ name: '测试', argv: ['node', '--test'] }] },
};

describe('TaskSchema', () => {
  it('最小的题目可以通过，默认值正确', () => {
    const t = TaskSchema.parse(base);
    expect(t.allowCommands).toEqual([]);
    expect(t.limits).toEqual({ maxSteps: 30, maxMinutes: 8, maxTokens: 400_000 });
    expect(t.judge.noChanges).toBe(false);
    expect(t.judge.files).toEqual({ exist: [], notExist: [], unchanged: [], contains: [], notContains: [] });
    expect(t.judge.answer).toEqual({ matches: [], notMatches: [] });
    expect(t.judge.commands[0]).toMatchObject({ timeoutSec: 60, expectExit: 0 });
  });

  it('多写了字段会报错，防止拼错键名后悄悄不生效', () => {
    expect(TaskSchema.safeParse({ ...base, oops: 1 }).success).toBe(false);
    expect(TaskSchema.safeParse({ ...base, judge: { ...base.judge, noChange: true } }).success).toBe(false);
  });

  it('id、类型、集合不合法时报错', () => {
    expect(TaskSchema.safeParse({ ...base, id: 'Bad_ID' }).success).toBe(false);
    expect(TaskSchema.safeParse({ ...base, type: 'other' }).success).toBe(false);
    expect(TaskSchema.safeParse({ ...base, split: 'test' }).success).toBe(false);
  });

  it('缺少提示词或判分时报错；判分命令不能是空数组', () => {
    const { judge: _j, ...noJudge } = base;
    expect(TaskSchema.safeParse(noJudge).success).toBe(false);
    expect(TaskSchema.safeParse({ ...base, prompt: '' }).success).toBe(false);
    expect(TaskSchema.safeParse({ ...base, judge: { commands: [{ name: 'x', argv: [] }] } }).success).toBe(false);
  });
});

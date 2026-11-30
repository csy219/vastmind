import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { assistantText, classify, seedHome } from '../src/eval/runner.js';
import type { JudgeResult } from '../src/eval/judge.js';
import { put, tmpRoot } from './evalHelpers.js';

const pass: JudgeResult = { pass: true, checks: [{ name: 'x', ok: true }] };
const fail: JudgeResult = { pass: false, checks: [{ name: 'x', ok: false }] };
const base = { timedOut: false };

describe('classify', () => {
  it('异常、接口失败、被中止：接口错，不计成绩', () => {
    expect(classify({ ...base, exception: 'boom' })).toBe('infra_error');
    expect(classify({ ...base, status: 'error', summary: '模型调用失败' })).toBe('infra_error');
    expect(classify({ ...base, status: 'aborted' })).toBe('infra_error');
  });
  it('计时器先到、或时间预算用完：超时', () => {
    expect(classify({ timedOut: true, status: 'aborted' })).toBe('timeout');
    expect(classify({ ...base, status: 'blocked', summary: '已运行 1.2 分钟，达到上限 1 分钟' })).toBe('timeout');
  });
  it('步数、token、上下文用完：阻塞', () => {
    expect(classify({ ...base, status: 'blocked', summary: '达到步数上限 30' })).toBe('blocked');
  });
  it('判分器出错不算模型失败', () => {
    expect(classify({ ...base, status: 'completed', judge: pass, judgeError: '起不来' })).toBe('judge_error');
  });
  it('正常收工：按判分结果算通过或失败', () => {
    expect(classify({ ...base, status: 'completed', judge: pass })).toBe('pass');
    expect(classify({ ...base, status: 'unverified', judge: fail })).toBe('fail');
  });
});

describe('assistantText', () => {
  it('把整个运行里模型说过的话拼起来，不含工具调用和用户消息', () => {
    const text = assistantText([
      { role: 'user', content: [{ type: 'text', text: '任务' }] },
      { role: 'assistant', content: [{ type: 'text', text: '第一句' }, { type: 'tool_use', id: 'c', name: 'read', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', toolUseId: 'c', content: 'x', isError: false }] },
      { role: 'assistant', content: [{ type: 'text', text: '第二句' }] },
    ]);
    expect(text).toBe('第一句\n第二句');
  });
});

describe('seedHome', () => {
  let root: string;
  beforeEach(() => { root = tmpRoot(); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('只抄模型地址、窗口、单价，不抄权限和预算', () => {
    put(root, 'real/.vastmind/config.json', JSON.stringify({
      model: { baseUrl: 'https://x/v1', name: 'm' }, contextWindow: 100000,
      pricing: { inputPerMillion: 1, outputPerMillion: 2 },
      permissions: { mode: 'acceptEdits', allow: ['run(rm:*)'] }, budget: { maxTokens: 1 },
    }));
    seedHome(path.join(root, 'run'), path.join(root, 'real'));
    const copied = JSON.parse(readFileSync(path.join(root, 'run/.vastmind/config.json'), 'utf8'));
    expect(Object.keys(copied).sort()).toEqual(['contextWindow', 'model', 'pricing']);
  });
});

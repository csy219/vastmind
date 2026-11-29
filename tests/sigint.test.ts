import { describe, expect, it } from 'vitest';
import { createReplSigint, createSigintHandler } from '../src/cli/sigint.js';

describe('createSigintHandler', () => {
  it('第一次优雅停止，第二次及以后强制退出', () => {
    const calls: string[] = [];
    const h = createSigintHandler({ onGraceful: () => calls.push('graceful'), onForce: () => calls.push('force') });
    h();
    h();
    h();
    expect(calls).toEqual(['graceful', 'force', 'force']);
  });
});

describe('createReplSigint', () => {
  const make = () => {
    const calls: string[] = [];
    const h = createReplSigint({
      onIdleFirst: () => calls.push('idle1'),
      onIdleExit: () => calls.push('idleExit'),
      onTaskGraceful: () => calls.push('graceful'),
      onTaskForce: () => calls.push('force'),
    });
    return { h, calls };
  };

  it('空闲：第一次提示，第二次退出', () => {
    const { h, calls } = make();
    h.onSigint();
    h.onSigint();
    expect(calls).toEqual(['idle1', 'idleExit']);
  });
  it('输入了内容后，空闲计数清零', () => {
    const { h, calls } = make();
    h.onSigint();
    h.onInput();
    h.onSigint();
    expect(calls).toEqual(['idle1', 'idle1']);
  });
  it('任务中：第一次优雅停止，第二次强制退出', () => {
    const { h, calls } = make();
    h.startTask();
    h.onSigint();
    h.onSigint();
    expect(calls).toEqual(['graceful', 'force']);
  });
  it('每个新任务重新计数', () => {
    const { h, calls } = make();
    h.startTask();
    h.onSigint();
    h.endTask();
    h.startTask();
    h.onSigint();
    expect(calls).toEqual(['graceful', 'graceful']);
  });
});

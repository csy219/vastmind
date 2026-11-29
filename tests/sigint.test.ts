import { describe, expect, it } from 'vitest';
import { createSigintHandler } from '../src/cli/sigint.js';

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

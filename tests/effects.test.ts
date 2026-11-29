import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { describeEffect, hashFile } from '../src/core/effects.js';
import { sha256 } from '../src/tools/fsutil.js';
import { makeSandbox, type Sandbox } from './helpers.js';

let sb: Sandbox;
beforeEach(() => { sb = makeSandbox(); });
afterEach(() => sb.cleanup());

describe('describeEffect', () => {
  it('patch 的预期哈希，等于真正执行后文件的哈希', async () => {
    writeFileSync(sb.file('a.ts'), 'const x = 1;\n');
    const input = { path: 'a.ts', oldText: 'x = 1', newText: 'x = 2' };
    const eff = describeEffect('patch', input, sb.root);
    expect(eff.pre).toBe(sha256('const x = 1;\n'));

    expect((await sb.call('patch', input)).ok).toBe(true);
    expect(hashFile(sb.root, 'a.ts')).toBe(eff.expect);
  });

  it('CRLF 文件的预期哈希同样一致', async () => {
    writeFileSync(sb.file('a.txt'), 'a\r\nb\r\n');
    const input = { path: 'a.txt', oldText: 'a\nb', newText: 'a\nB' };
    const eff = describeEffect('patch', input, sb.root);
    await sb.call('patch', input);
    expect(hashFile(sb.root, 'a.txt')).toBe(eff.expect);
  });

  it('write：预期哈希是内容哈希；新文件的修改前哈希为 null', () => {
    const eff = describeEffect('write', { path: 'n.txt', content: 'hi' }, sb.root);
    expect(eff).toEqual({ path: 'n.txt', pre: null, expect: sha256('hi') });
  });

  it('会失败的补丁，预期哈希为 null', () => {
    writeFileSync(sb.file('a.ts'), 'abc');
    expect(describeEffect('patch', { path: 'a.ts', oldText: 'zzz', newText: 'y' }, sb.root).expect).toBeNull();
  });

  it('越界路径和非写入类工具没有效果', () => {
    expect(describeEffect('write', { path: '../x', content: 'c' }, sb.root)).toEqual({ pre: null, expect: null });
    expect(describeEffect('read', { path: 'a.ts' }, sb.root)).toEqual({ pre: null, expect: null });
  });
});

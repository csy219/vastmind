import { describe, expect, it } from 'vitest';
import { previewRequest } from '../src/cli/preview.js';

const ctx = { workspaceRoot: 'D:\\proj', shell: 'Windows PowerShell' };

describe('previewRequest', () => {
  it('命令：显示命令、工作目录和运行的壳', () => {
    const p = previewRequest({ tool: 'run', args: { command: 'npm test' } }, ctx);
    expect(p).toContain('执行命令：npm test');
    expect(p).toContain('D:\\proj');
    expect(p).toContain('Windows PowerShell');
  });
  it('补丁：显示删除行和新增行', () => {
    const p = previewRequest({ tool: 'patch', args: { path: 'a.ts', oldText: 'a - b', newText: 'a + b' } }, ctx);
    expect(p).toContain('修改文件：a.ts');
    expect(p).toContain('  - a - b');
    expect(p).toContain('  + a + b');
  });
  it('太长的内容被截断并提示', () => {
    const content = Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n');
    expect(previewRequest({ tool: 'write', args: { path: 'a', content } }, ctx)).toContain('还有 14 行');
  });
  it('覆盖和创建分开说', () => {
    expect(previewRequest({ tool: 'write', args: { path: 'a', content: 'x', overwrite: true } }, ctx)).toContain('覆盖文件');
    expect(previewRequest({ tool: 'write', args: { path: 'a', content: 'x' } }, ctx)).toContain('创建文件');
  });
});

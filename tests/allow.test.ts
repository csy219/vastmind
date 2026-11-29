import { describe, expect, it } from 'vitest';
import { suggestAllowRule } from '../src/cli/allow.js';

const run = (command: string) => suggestAllowRule({ tool: 'run', args: { command } });

describe('suggestAllowRule', () => {
  it('写入类放开整个工具', () => {
    expect(suggestAllowRule({ tool: 'patch', args: {} })).toBe('patch');
    expect(suggestAllowRule({ tool: 'write', args: {} })).toBe('write');
  });
  it('命令取前两个词', () => {
    expect(run('npm test -- auth')).toBe('run(npm test:*)');
    expect(run('npx vitest run')).toBe('run(npx vitest:*)');
    expect(run('ls')).toBe('run(ls:*)');
  });
  it.each([
    'node -e "process.exit(0)"', // 第二个词是开关，范围太宽
    'npm test; rm x', // 串联
    'npm test > out.txt', // 重定向
    'powershell -c "x"',
    'curl https://x',
    'bash run.sh', // 壳和下载器
    '',
  ])('不提供放开选项：%s', (cmd) => expect(run(cmd)).toBeUndefined());
  it('其他工具没有放开选项', () => {
    expect(suggestAllowRule({ tool: 'git', args: {} })).toBeUndefined();
  });
});

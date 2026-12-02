import { describe, it, expect } from 'vitest';
import { commandHelp, commandSuggestions, completeCommand } from '../src/cli/commands.js';

describe('interactive command discovery',()=>{
  it('completes command and action words without replacing prose or paths',()=>{
    expect(completeCommand('/mem')[0]).toEqual(['/memory']);
    expect(completeCommand('/skill re')[0]).toContain('/skill review');
    expect(completeCommand('/mode pl')[0]).toEqual(['/mode plan']);
    expect(completeCommand('/memory add title --co')[0]).toEqual(['/memory add title --content']);
    expect(completeCommand('修复代码')[0]).toEqual([]);
    expect(completeCommand('/skill add "C:\\Docs')[0]).toEqual([]);
    expect(completeCommand('/memory show some-id')[0]).toEqual([]);
  });
  it('explains commands and skill review with copyable examples',()=>{
    expect(commandHelp()).toContain('不消耗模型 tokens');
    expect(commandHelp('memory')).toContain('/memory add "回答偏好"');
    expect(commandHelp('/skill')).toContain('/skill review <id>');
    expect(commandSuggestions('/mem')).toContain('长期记忆');
    expect(commandHelp('missing')).toContain('没有命令');
  });
});

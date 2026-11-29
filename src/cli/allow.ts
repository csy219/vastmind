import type { ApprovalRequest } from '../core/execute.js';

const CHAIN = /[;&|`\r\n<>]|\$\(/;
const NEVER = new Set([
  'powershell', 'pwsh', 'cmd', 'bash', 'sh', 'zsh',
  'curl', 'wget', 'iwr', 'invoke-webrequest', 'iex', 'invoke-expression',
]);

/** 「本会话内同类都允许」对应的规则；不适合放开的命令返回 undefined：只能允许这一次。 */
export function suggestAllowRule(req: ApprovalRequest): string | undefined {
  if (req.tool === 'write' || req.tool === 'patch') return req.tool;
  if (req.tool !== 'run') return undefined;

  const command = String((req.args as { command?: unknown }).command ?? '').trim();
  if (!command || CHAIN.test(command)) return undefined;

  const words = command.split(/\s+/);
  const first = words[0]!;
  if (NEVER.has(first.toLowerCase())) return undefined;
  const second = words[1];
  if (second === undefined) return `run(${first}:*)`; // 只有一个词，比如 ls
  if (second.startsWith('-')) return undefined;        // node -e 这类，第二个词是开关，范围太宽
  return `run(${first} ${second}:*)`;                  // npm test -- auth  →  run(npm test:*)
}

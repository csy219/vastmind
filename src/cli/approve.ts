import readline from 'node:readline/promises';
import type { Approver } from '../core/execute.js';

export interface Writer {
  write(s: string): unknown;
}

export function makeApprover(o: {
  yes: boolean;
  interactive: boolean;
  err: Writer;
  ask?: (q: string) => Promise<string>; // 交互模式里由 REPL 提供，避免再建一个 readline 抢输入
}): Approver {
  if (o.yes) return async () => true; // 内置拒绝清单仍然先于审批生效
  if (!o.interactive) {
    return async (reason) => {
      o.err.write(`未批准（非交互模式；用 --yes 放行，或用 --permission-mode acceptEdits 自动放行写入）：${reason}\n`);
      return false;
    };
  }
  return async (reason) => {
    if (o.ask) return /^y(es)?$/i.test((await o.ask(`${reason}\n允许？[y/N] `)).trim());
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    const answer = await rl.question(`${reason}\n允许？[y/N] `);
    rl.close();
    return /^y(es)?$/i.test(answer.trim());
  };
}

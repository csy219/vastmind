import readline from 'node:readline/promises';
import type { Approver } from '../core/execute.js';
import { KNOWLEDGE_WRITES } from '../knowledge/tools.js';

export interface Writer {
  write(s: string): unknown;
}

export function makeApprover(o: {
  yes: boolean;
  interactive: boolean;
  err: Writer;
  ask?: (q: string) => Promise<string>; // 交互模式里由 REPL 提供，避免再建一个 readline 抢输入
}): Approver {
  if (o.yes) return async (_reason, req) => {
    if (req && KNOWLEDGE_WRITES.has(req.tool)) {
      o.err.write(`知识写入未批准：--yes 不授权长期知识保存；可显式使用 --allow ${req.tool}。\n`);
      return false;
    }
    return true;
  };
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

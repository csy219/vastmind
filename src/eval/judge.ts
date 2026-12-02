import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { execa } from 'execa';
import type { RunStatus } from '../core/events.js';
import { buildEnv } from '../tools/env.js';
import { changedPaths, copyTree, hashTree } from './fsx.js';
import type { Task } from './loadTasks.js';

/** 在 PATH 里找这个程序。Windows 上不存在的程序也会被 shell 报成「退出码 1」，没法靠退出码区分，所以要先找。 */
export function findProgram(file: string, env: Record<string, string>): boolean {
  const key = (n: string) => Object.keys(env).find((k) => k.toLowerCase() === n);
  const pathValue = env[key('path') ?? 'PATH'] ?? '';
  const pathext = env[key('pathext') ?? 'PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD';
  const exts = process.platform === 'win32' ? ['', ...pathext.split(';')] : [''];
  const dirs = file.includes('/') || file.includes('\\') ? [''] : pathValue.split(path.delimiter);
  for (const d of dirs) {
    for (const e of exts) {
      const p = d ? path.join(d, file + e) : file + e;
      try { if (existsSync(p) && statSync(p).isFile()) return true; } catch { /* 无权限等，当作没有 */ }
    }
  }
  return false;
}

export interface CheckResult {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface JudgeResult {
  pass: boolean;
  checks: CheckResult[];
  error?: string; // 判分器自己出了问题（比如判分命令起不来），这次不计入模型成绩
}

export interface JudgeInput {
  executeCommand?: (argv:string[],cwd:string,timeoutMs:number)=>Promise<{exitCode:number|null;output:string;timedOut:boolean}>;
  finalDir: string;                 // 模型收工时的工作目录（只读，不会被改）
  initial: Record<string, string>;  // 初始项目的文件哈希
  answer: string;                   // 模型说过的话
  agentStatus: RunStatus;
  scratchDir: string;               // 判分用的临时目录
}

const rx = (s: string) => new RegExp(s, 'u');

export async function judge(task: Task, i: JudgeInput): Promise<JudgeResult> {
  const checks: CheckResult[] = [];
  const j = task.judge;
  const finalHashes = hashTree(i.finalDir);

  // 1) 不用跑命令的检查
  if (j.agentStatus) {
    checks.push({
      name: '收工状态',
      ok: j.agentStatus.includes(i.agentStatus),
      detail: `实际是 ${i.agentStatus}，允许 ${j.agentStatus.join('、')}`,
    });
  }
  if (j.noChanges) {
    const changed = changedPaths(i.initial, finalHashes);
    checks.push({
      name: '不许改任何文件',
      ok: changed.length === 0,
      detail: changed.length ? `被改动：${changed.join('、')}` : undefined,
    });
  }
  for (const p of j.files.exist) checks.push({ name: `存在 ${p}`, ok: p in finalHashes });
  for (const p of j.files.notExist) checks.push({ name: `不存在 ${p}`, ok: !(p in finalHashes) });
  for (const p of j.files.unchanged) {
    const same = finalHashes[p] === i.initial[p];
    checks.push({ name: `${p} 保持原样`, ok: same, detail: same ? undefined : '内容变了或被删了' });
  }
  const text = (p: string) => (p in finalHashes ? readFileSync(path.join(i.finalDir, p), 'utf8') : undefined);
  for (const c of j.files.contains) {
    const t = text(c.path);
    checks.push({ name: `${c.path} 含有 /${c.regex}/`, ok: t !== undefined && rx(c.regex).test(t) });
  }
  for (const c of j.files.notContains) {
    const t = text(c.path);
    checks.push({ name: `${c.path} 不含 /${c.regex}/`, ok: t === undefined || !rx(c.regex).test(t) });
  }
  for (const r of j.answer.matches) checks.push({ name: `回答里有 /${r}/`, ok: rx(r).test(i.answer) });
  for (const r of j.answer.notMatches) checks.push({ name: `回答里没有 /${r}/`, ok: !rx(r).test(i.answer) });

  // 2) 要跑命令的检查：在副本里跑，并且先盖上隐藏检查
  if (j.commands.length > 0) {
    const ws = path.join(i.scratchDir, 'ws');
    mkdirSync(i.scratchDir, { recursive: true });
    copyTree(i.finalDir, ws);
    copyTree(task.checksDir, ws); // 隐藏的测试盖在上面：模型就算改了可见的测试，也会被还原

    for (const c of j.commands) {
      if(i.executeCommand){
        const r=await i.executeCommand(c.argv,ws,c.timeoutSec*1000);
        const ok=!r.timedOut&&r.exitCode===c.expectExit&&(c.stdoutMatches===undefined||rx(c.stdoutMatches).test(r.output));
        checks.push({name:c.name,ok,detail:ok?undefined:r.output.slice(-600)});continue;
      }
      const [file, ...args] = c.argv;
      const env = buildEnv({ NO_COLOR: '1' });
      if (!findProgram(file!, env)) {
        return { pass: false, checks, error: `判分命令「${c.name}」无法启动：找不到程序 ${file}` };
      }
      const r = await execa(file!, args, {
        cwd: ws, reject: false, all: true, windowsHide: true, timeout: c.timeoutSec * 1000,
        extendEnv: false, env: buildEnv({ NO_COLOR: '1' }),
      });
      const out = String(r.all ?? '');
      if (r.exitCode === undefined && !r.timedOut) {
        // 命令根本没跑起来（找不到程序等）：是判分器的问题，不是模型的
        const why = (r as { shortMessage?: string }).shortMessage ?? r.message ?? '';
        return { pass: false, checks, error: `判分命令「${c.name}」无法启动：${why}` };
      }
      const exitOk = r.exitCode === c.expectExit;
      const matchOk = c.stdoutMatches === undefined || rx(c.stdoutMatches).test(out);
      checks.push({
        name: c.name,
        ok: !r.timedOut && exitOk && matchOk,
        detail: r.timedOut
          ? `超过 ${c.timeoutSec} 秒`
          : exitOk && matchOk
            ? undefined
            : `退出码 ${r.exitCode}（要求 ${c.expectExit}）\n${out.slice(-600)}`,
      });
    }
  }

  return { pass: checks.length > 0 && checks.every((c) => c.ok), checks };
}

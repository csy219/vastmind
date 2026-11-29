#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { executeTool } from '../core/execute.js';
import { TOOLS } from '../tools/registry.js';
import { resolveWorkspace } from '../workspace/resolve.js';
import { makeApprover } from './approve.js';
import { loadConfig } from './config.js';
import { doctorCommand } from './doctor.js';
import { interactiveCommand } from './interactive.js';
import { resumeCommand, runCommand } from './run.js';
import { diffCommand, sessionsCommand, undoCommand } from './session.js';

const collect = (v: string, prev: string[]) => [...prev, v];
const toInt = (v: string) => Number.parseInt(v, 10);

interface RunFlags {
  cwd: string;
  outputFormat: string;
  permissionMode?: string;
  allow: string[];
  deny: string[];
  maxSteps?: number;
  model?: string;
  yes?: boolean;
  contextWindow?: number;
  maxTokens?: number;
  maxMinutes?: number;
  maxCost?: number;
}

const toOpts = (o: RunFlags) => ({
  contextWindow: o.contextWindow,
  maxTokens: o.maxTokens,
  maxMinutes: o.maxMinutes,
  maxCost: o.maxCost,
  cwd: o.cwd,
  outputFormat: o.outputFormat,
  permissionMode: o.permissionMode,
  allow: o.allow,
  deny: o.deny,
  maxSteps: o.maxSteps,
  model: o.model,
  yes: o.yes,
});

const program = new Command();
program.name('vastmind').description('VastMind Coding Agent');

function withRunOptions(cmd: Command): Command {
  return cmd
    .option('--cwd <dir>', '工作目录', process.cwd())
    .option('--output-format <fmt>', 'text | json | stream-json', 'text')
    .option('--permission-mode <mode>', 'default | acceptEdits | plan')
    .option('--allow <rule>', '允许规则，可重复，如 "run(npm test:*)"', collect, [] as string[])
    .option('--deny <rule>', '拒绝规则，可重复', collect, [] as string[])
    .option('--max-steps <n>', '模型调用次数上限', toInt)
    .option('--model <name>', '模型名')
    .option('--context-window <n>', '模型的上下文窗口（token），默认 64000', toInt)
    .option('--max-tokens <n>', '本次最多使用的 token（输入加输出）', toInt)
    .option('--max-minutes <n>', '本次最多运行多少分钟（恢复后累计）', Number.parseFloat)
    .option('--max-cost <n>', '本次最多花费（需要在用户配置里填 pricing）', Number.parseFloat)
    .option('-y, --yes', '自动批准所有询问（内置拒绝清单仍然生效）');
}

withRunOptions(
  program.command('chat', { isDefault: true }).description('交互模式（不带子命令时默认进入）'),
).action(async (o: RunFlags) => {
  process.exitCode = await interactiveCommand(toOpts(o));
});

withRunOptions(program.command('run').description('执行一次开发任务').argument('<task>', '任务描述')).action(
  async (task: string, o: RunFlags) => {
    process.exitCode = await runCommand(task, toOpts(o));
  },
);

withRunOptions(
  program
    .command('resume')
    .description('恢复一次被中断或未完成的会话')
    .argument('<id>', '会话 ID')
    .argument('[message]', '附加说明，默认「继续完成上一个任务」'),
).action(async (id: string, message: string | undefined, o: RunFlags) => {
  process.exitCode = await resumeCommand(id, message, toOpts(o));
});

program
  .command('doctor')
  .description('检查配置，并测试接口是不是真的流式输出')
  .option('--cwd <dir>', '工作目录', process.cwd())
  .option('--model <name>', '模型名')
  .action(async (o: { cwd: string; model?: string }) => {
    process.exitCode = await doctorCommand(o);
  });

program
  .command('sessions')
  .description('列出会话')
  .option('--cwd <dir>', '工作目录', process.cwd())
  .option('--all', '包含其他工作区的会话')
  .option('--limit <n>', '最多列出多少条', toInt)
  .option('--json', '以 JSON 输出')
  .action(async (o) => {
    process.exitCode = await sessionsCommand(o);
  });

program
  .command('diff')
  .description('查看一次会话的改动')
  .argument('[id]', '会话 ID，默认最近一次')
  .option('--cwd <dir>', '工作目录', process.cwd())
  .option('--stat', '只看统计')
  .action(async (id: string | undefined, o) => {
    process.exitCode = await diffCommand(id, o);
  });

program
  .command('undo')
  .description('撤销一次会话的改动')
  .argument('[id]', '会话 ID，默认最近一次')
  .option('--cwd <dir>', '工作目录', process.cwd())
  .option('--dry-run', '只列出会做什么，不修改')
  .option('--force', '强制还原，忽略之后的手动修改')
  .option('-y, --yes', '不再询问确认')
  .action(async (id: string | undefined, o) => {
    process.exitCode = await undoCommand(id, o);
  });

program
  .command('tool')
  .description('调试：不经过模型，直接调用一个工具')
  .argument('<name>', `工具名：${TOOLS.map((t) => t.name).join(' | ')}`)
  .argument('[json]', 'JSON 参数；以 @ 开头表示从文件读取', '{}')
  .option('--cwd <dir>', '工作目录', process.cwd())
  .option('-y, --yes', '自动批准询问（仅调试用，拒绝清单仍然生效）')
  .action(async (name: string, json: string, opts: { cwd: string; yes?: boolean }) => {
    let args: unknown;
    try {
      args = JSON.parse(json.startsWith('@') ? readFileSync(json.slice(1), 'utf8') : json);
    } catch {
      console.error('JSON 参数无法解析');
      process.exitCode = 2;
      return;
    }

    const ws = resolveWorkspace(opts.cwd);
    const cfg = loadConfig(ws.root);

    const approve = makeApprover({
      yes: Boolean(opts.yes),
      interactive: Boolean(process.stdin.isTTY && process.stderr.isTTY),
      err: process.stderr,
    });

    const ac = new AbortController();
    process.once('SIGINT', () => ac.abort()); // 第一次 Ctrl+C 优雅中止，第二次由系统默认处理强制退出

    const r = await executeTool(
      name,
      args,
      { workspaceRoot: ws.root, hasGit: ws.hasGit, outputDir: cfg.outputDir, signal: ac.signal },
      approve,
    );

    console.log(r.summary);
    if (r.outputRef) console.error(`[完整输出] ${r.outputRef}`);
    process.exitCode = r.ok ? 0 : r.status === 'denied' ? 3 : r.status === 'timeout' ? 4 : 1;
  });

await program.parseAsync();

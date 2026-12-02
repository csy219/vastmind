#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { executeTool } from '../core/execute.js';
import { TOOLS } from '../tools/registry.js';
import { resolveWorkspace } from '../workspace/resolve.js';
import { makeApprover } from './approve.js';
import { loadConfig } from './config.js';
import { doctorCommand } from './doctor.js';
import {
  evalCompareCommand, evalListCommand, evalRunCommand, evalShowCommand, evalValidateCommand,
} from './evalCmd.js';
import { interactiveCommand } from './interactive.js';
import { resumeCommand, runCommand } from './run.js';
import { diffCommand, sessionsCommand, undoCommand } from './session.js';
import { knowledgeCommand } from './knowledge.js';
import { Knowledge } from '../knowledge/store.js';
import { sandboxCommand } from './sandbox.js';
import { rsiCommand } from './rsi.js';

const collect = (v: string, prev: string[]) => [...prev, v];
const toInt = (v: string) => Number.parseInt(v, 10);

interface RunFlags {
  sandbox?: string;
  knowledge?: boolean;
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
  sandbox:o.sandbox,
  knowledge: o.knowledge,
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
    .option('--sandbox <backend>', 'host | docker（副本、Linux、断网）')
    .option('--output-format <fmt>', 'text | json | stream-json', 'text')
    .option('--permission-mode <mode>', 'default | acceptEdits | plan')
    .option('--allow <rule>', '允许规则，可重复，如 "run(npm test:*)"', collect, [] as string[])
    .option('--deny <rule>', '拒绝规则，可重复', collect, [] as string[])
    .option('--max-steps <n>', '模型调用次数上限', toInt)
    .option('--model <name>', '模型名')
    .option('--no-knowledge', '本次不加载记忆、技能或知识工具')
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

const ev = program.command('eval').description('评测：用固定的题目考 VastMind，自动判分');

ev.command('run', { isDefault: true })
  .description('跑评测（默认只跑开发集）')
  .option('--split <s>', 'dev | heldout | all', 'dev')
  .option('--type <t>', '只跑某些类型，逗号分隔：fix,feature,create,refactor,review,edge', (v: string) => v.split(','))
  .option('--task <id>', '只跑某些题，逗号分隔', (v: string) => v.split(','))
  .option('--repeat <n>', '每题跑几次', toInt, 3)
  .option('--concurrency <n>', '同时跑几个', toInt, 1)
  .option('--model <name>', '模型名')
  .option('--temperature <t>', '温度，默认 0；off 表示不传')
  .option('--out <dir>', '结果目录')
  .option('--max-total-tokens <n>', '总 token 上限，到了就不再开始新的运行', toInt)
  .option('--dry-run', '只列出会跑什么，不花钱')
  .action(async (o) => {
    process.exitCode = await evalRunCommand({ ...o, types: o.type, tasks: o.task });
  });

ev.command('list').description('列出所有题目').action(async () => {
  process.exitCode = await evalListCommand();
});
ev.command('validate')
  .description('自检所有题目：什么都不做必须判不过，参考解答必须判得过')
  .action(async () => {
    process.exitCode = await evalValidateCommand();
  });
ev.command('show <report>')
  .description('显示一份报告')
  .option('-v, --verbose', '列出每一题')
  .action(async (f: string, o: { verbose?: boolean }) => {
    process.exitCode = await evalShowCommand(f, o);
  });
ev.command('compare <old> <new>')
  .description('对比两份报告')
  .action(async (a: string, b: string) => {
    process.exitCode = await evalCompareCommand(a, b);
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

program.command('knowledge').description('设置当前项目的知识自动使用开关')
  .argument('[mode]', 'on | off | status', 'status')
  .option('--cwd <dir>', '工作目录', process.cwd())
  .action((mode: string, o: {cwd:string}) => {
    let k: Knowledge | undefined;
    try {
      if (!['on','off','status'].includes(mode)) throw new Error('用法：vastmind knowledge on|off|status');
      k = new Knowledge(resolveWorkspace(o.cwd).root);
      if (mode !== 'status') k.setEnabled(mode === 'on');
      console.log(`当前项目知识功能：${k.enabled() ? '开启' : '关闭'}`);
    } catch (e) { console.error(e instanceof Error ? e.message : String(e)); process.exitCode=2; }
    finally {k?.close();}
  });

for (const kind of ['memory', 'skill'] as const) {
  program.command(kind).description(kind === 'memory' ? '管理项目和全局记忆' : '管理技能草稿与人工审核')
    .argument('[args...]').allowUnknownOption().allowExcessArguments()
    .helpOption(false)
    .action(async (args: string[]) => { process.exitCode = await knowledgeCommand(kind, args); });
}

program.command('sandbox').description('管理 Docker 沙箱副本与改动应用').argument('[args...]').allowUnknownOption().allowExcessArguments().helpOption(false)
  .action(async(args:string[])=>{process.exitCode=await sandboxCommand(args);});
program.command('rsi').description('受控 RSI：工作方法候选、沙箱评测、审核、采用与回滚').argument('[args...]').allowUnknownOption().allowExcessArguments().helpOption(false)
  .action(async(args:string[])=>{process.exitCode=await rsiCommand(args);});
await program.parseAsync();

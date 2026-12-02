import { readFileSync } from 'node:fs';
import readline from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { estimateMessages } from '../context/tokens.js';
import type { Approver } from '../core/execute.js';
import type { PermissionMode, PermissionPolicy } from '../core/permission.js';
import type { Message } from '../model/types.js';
import { suggestAllowRule } from './allow.js';
import { previewRequest } from './preview.js';
import { diffCommand, sessionsCommand, undoCommand } from './session.js';
import { createReplSigint } from './sigint.js';
import { colorEnabled, createStyle, type Style } from './style.js';
import { prepareRuntime, runTask, type RunCliOptions, type RunDeps } from './task.js';
import { createFriendlyRenderer, welcome, type FriendlyRenderer } from './ui.js';
import { knowledgeCommand, splitKnowledgeArgs } from './knowledge.js';
import { KNOWLEDGE_WRITES } from '../knowledge/tools.js';
import { commandHelp, commandSuggestions, completeCommand, COMMANDS } from './commands.js';
import { attachCommandMenu } from './commandMenu.js';
import { sandboxCommand } from './sandbox.js';
import { rsiCommand } from './rsi.js';

function packageVersion(): string {
  try {
    const raw = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
    return (JSON.parse(raw) as { version?: string }).version ?? '';
  } catch {
    return '';
  }
}

export interface InteractiveDeps extends RunDeps {
  input?: Readable;   // 测试和脚本注入；不给就用真实终端
  output?: Writable;  // readline 的提示符输出
}

const UNDO_NOTE =
  '（说明：用户刚刚对前面的任务执行了撤销，被撤销的文件已回到那个任务开始之前的样子。请以磁盘上现在的内容为准，需要时重新读取。）';

const MODE_TAG: Record<string, string> = { default: '', acceptEdits: '[自动改] ', plan: '[计划] ' };

/** 输入提示符：不是默认权限模式时，前面带上模式标记。 */
export function promptFor(style: Style, mode: string, continuation: boolean): string {
  if (continuation) return style.dim('… ');
  return `${style.dim(MODE_TAG[mode] ?? '')}${style.bold(style.cyan('❯'))} `;
}

export async function interactiveCommand(opts: RunCliOptions, deps: InteractiveDeps = {}): Promise<number> {
  const err = deps.stderr ?? process.stderr;
  const out = deps.stdout ?? process.stdout;
  if (!deps.input && !(process.stdin.isTTY && process.stdout.isTTY)) {
    err.write('交互模式需要在终端里运行。脚本和管道请用 vastmind run "任务"\n');
    return 2;
  }

  const prepared = await prepareRuntime({ ...opts, outputFormat: 'text' }, deps);
  if (typeof prepared === 'number') return prepared;
  const { rt } = prepared;

  // 终端里才用颜色和动画；管道、测试、NO_COLOR 下都是纯文字
  const tty = colorEnabled(out as { isTTY?: boolean });
  const style = createStyle(tty);
  let fr: FriendlyRenderer | undefined; // 当前任务的渲染器

  // 一份可变的策略：通过 a 放行的规则直接加进它的 allow 里，退出就没了
  const base = rt.cfg.permissions;
  const policy: PermissionPolicy = { mode: base.mode, allow: [...base.allow], deny: [...base.deny] };
  const sessionRules: string[] = [];

  // ---- 状态 ----
  const queue: string[] = [];
  let waiter: ((line: string | null) => void) | null = null;
  let closed = false;
  let running = false;
  let history: Message[] = [];
  let lastSid: string | undefined;
  let currentSid: string | undefined;
  let taskAbort: AbortController | undefined;
  let pendingNote = '';
  let readingTask = false;

  let rl!: readline.Interface;

  const sigint = createReplSigint({
    onIdleFirst: () => {
      err.write('\n（再按一次 Ctrl+C 或输入 /exit 退出）\n');
      rl.prompt();
    },
    onIdleExit: () => rl.close(),
    onTaskGraceful: () => {
      err.write('\n正在停止当前任务…（再按一次 Ctrl+C 强制退出）\n');
      taskAbort?.abort();
      if (waiter) { // 正卡在审批提问上，就当作拒绝
        const w = waiter;
        waiter = null;
        w('n');
      }
    },
    onTaskForce: () => {
      try { if (currentSid) rt.store?.markInterrupted(currentSid); } catch { /* 尽力而为 */ }
      process.exit(130);
    },
  });

  // ---- 输入：只建一个 readline，所有提问都走同一个队列 ----
  rl = readline.createInterface({
    input: deps.input ?? process.stdin,
    output: deps.output ?? process.stdout,
    terminal: deps.input ? false : undefined,
    completer: (line: string) => {
      if (!readingTask || running) return [[],line];
      return completeCommand(line);
    },
  });
  const menu = rl.terminal ? attachCommandMenu(rl,deps.output ?? process.stdout,()=>readingTask && !running) : undefined;
  rl.on('line', (line) => {
    sigint.onInput();
    if (waiter) {
      const w = waiter;
      waiter = null;
      w(line);
    } else if (!rl.terminal || !running) {
      queue.push(line); // 终端里任务运行时敲的字会被忽略；管道输入则全部排队
    }
  });
  rl.on('close', () => {
    closed = true;
    const w = waiter;
    waiter = null;
    w?.(null);
  });
  rl.on('SIGINT', () => sigint.onSigint());

  const nextLine = (prompt: string): Promise<string | null> => {
    if (queue.length) return Promise.resolve(queue.shift()!);
    if (closed) return Promise.resolve(null);
    rl.setPrompt(prompt);
    rl.prompt();
    return new Promise((resolve) => {
      waiter = resolve;
    });
  };
  const ask = async (q: string): Promise<string> => (await nextLine(q)) ?? '';

  // ---- 审批：预览 + 三选一 ----
  const approve: Approver = async (reason, req) => {
    if (opts.yes && (!req || !KNOWLEDGE_WRITES.has(req.tool))) return true;
    fr?.pause(); // 先停掉转圈动画，再显示提问
    const rule = req ? suggestAllowRule(req) : undefined;
    const choices = rule ? '[y] 允许这一次  [a] 本会话内同类都允许  [n] 拒绝' : '[y] 允许这一次  [n] 拒绝';
    // 预览和选项都写到 out，提示符只留一个「> 」：管道输入已排队时不会写提示符，选项也不能丢
    out.write(
      (req ? previewRequest(req, { workspaceRoot: rt.ws.root, shell: rt.shell }) : reason) +
        `\n${choices}（默认 n）\n`,
    );
    const answer = ((await nextLine('> ')) ?? 'n').trim().toLowerCase();
    let allowed = answer === 'y' || answer === 'yes';
    if (answer === 'a' && rule) {
      policy.allow.push(rule);
      sessionRules.push(rule);
      out.write(`已放行：${rule}（只在这次交互里有效）\n`);
      allowed = true;
    }
    fr?.resume();
    return allowed;
  };

  const sessionDeps = { ...deps, home: rt.home, stdout: out, stderr: err, interactive: true, ask };

  const runOne = async (task: string): Promise<void> => {
    taskAbort = new AbortController();
    running = true;
    sigint.startTask();
    try {
      const text = pendingNote ? `${pendingNote}\n\n${task}` : task;
      pendingNote = '';
      const friendly = createFriendlyRenderer({ out, style, animate: tty });
      fr = friendly;
      const r = await runTask(rt, {
        task: text,
        // Continue on the same sandbox volume; a fresh copy would lose prior edits.
        session: rt.sandboxMode && lastSid ? rt.store?.getSession(lastSid) : undefined,
        parentId: rt.sandboxMode ? undefined : lastSid,
        history,
        policy,
        signal: taskAbort.signal,
        approve,
        renderer: { onEvent: friendly.onEvent, finalize: () => {} },
        friendly,
        onSession: (s) => { currentSid = s; },
      });
      if (r.outcome) history = r.outcome.messages;
      if (r.sessionId) lastSid = r.sessionId;
    } finally {
      fr?.stop();
      fr = undefined;
      running = false;
      sigint.endTask();
      taskAbort = undefined;
      currentSid = undefined;
    }
  };

  // 读一条输入（支持行尾 \ 续行）
  const readTask = async (): Promise<string | null> => {
    let text = '';
    for (;;) {
      const prompt = promptFor(style, policy.mode, Boolean(text));
      readingTask = !text;
      let line: string | null;
      try {line = await nextLine(prompt);} finally {readingTask = false;}
      if (line === null) return text || null;
      if (line.endsWith('\\')) {
        text += line.slice(0, -1) + '\n';
        continue;
      }
      return text + line;
    }
  };

  // 进入交互：终端里先清屏并设置窗口标题，再画欢迎页，一眼就知道进来了
  if (tty) out.write('\x1b[2J\x1b[H\x1b]0;VastMind\x07');
  const showWelcome = () => {
    const columns = (out as { columns?: number }).columns ?? 80;
    out.write(
    welcome({
      style,
      version: packageVersion(),
      workspace: rt.ws.root,
      model: rt.cfg.model.name ?? '(未设置)',
      mode: policy.mode,
      sandbox:rt.sandboxMode,
      width: Math.min(Math.max(columns - 2, 50), 72),
    }) + '\n',
    );
  };
  showWelcome();

  try {
    for (;;) {
      const line = await readTask();
      if (line === null) break;
      const text = line.trim();
      if (!text) continue;
      if (text === '/' || text === '?') { out.write(commandHelp()); continue; }
      if (text === '/memory' || text === '/skill') { out.write(commandHelp(text)); continue; }

      if (!text.startsWith('/')) {
        await runOne(text);
        continue;
      }

      if (/^\/(memory|skill|sandbox|rsi)(\s|$)/.test(text)) {
        try {
          const [kind, ...args] = splitKnowledgeArgs(text.slice(1));
          if(kind==='rsi')await rsiCommand(args,sessionDeps);
          else if(kind==='sandbox')await sandboxCommand(args,sessionDeps);
          else await knowledgeCommand(kind as 'memory'|'skill', args, {...sessionDeps,cwd:rt.ws.root});
        } catch (e) { out.write(`知识命令：${e instanceof Error ? e.message : String(e)}\n`); }
        continue;
      }

      const [cmd, ...rest] = text.slice(1).split(/\s+/);
      const flags = rest.filter((x) => x.startsWith('--'));
      const id = rest.find((x) => !x.startsWith('--')) ?? lastSid;
      switch (cmd) {
        case 'knowledge': {
          if (rest[0] === 'used') { out.write(JSON.stringify(rt.knowledgeUsed ?? [],null,2)+'\n'); break; }
          if (rest[0] !== 'on' && rest[0] !== 'off') { out.write('用法：/knowledge on|off|used\n'); break; }
          rt.knowledgeEnabled = rest[0] === 'on';
          out.write(`本会话知识功能已${rt.knowledgeEnabled ? '开启' : '关闭'}。关闭不会清除历史中已读取的内容，需要隔离请 /clear。\n`);
          break;
        }
        case 'exit':
        case 'quit':
          rl.close();
          break;
        case 'help':
          out.write(commandHelp(rest[0]));
          break;
        case 'mode': {
          const m = rest[0];
          if (!m) { out.write(`当前权限模式：${policy.mode}\n`); break; }
          if (m !== 'default' && m !== 'acceptEdits' && m !== 'plan') {
            out.write('模式只能是 default、acceptEdits、plan\n');
            break;
          }
          policy.mode = m as PermissionMode;
          out.write(`已切换到 ${m}\n`);
          break;
        }
        case 'diff':
          if (!id) { out.write('还没有任务\n'); break; }
          await diffCommand(id, { cwd: rt.ws.root, stat: flags.includes('--stat') }, sessionDeps);
          break;
        case 'undo': {
          if (!id) { out.write('还没有任务\n'); break; }
          const dry = flags.includes('--dry-run');
          const code = await undoCommand(
            id,
            { cwd: rt.ws.root, dryRun: dry, force: flags.includes('--force') },
            sessionDeps,
          );
          if (code === 0 && !dry) pendingNote = UNDO_NOTE;
          break;
        }
        case 'sessions':
          await sessionsCommand({ cwd: rt.ws.root, limit: 10 }, sessionDeps);
          break;
        case 'rules':
          out.write(sessionRules.length ? sessionRules.join('\n') + '\n' : '没有通过 a 放行的规则\n');
          break;
        case 'status':
          out.write(
            `模式：${policy.mode}\n` +
              `执行：${rt.shell}\n`+
              `对话长度：约 ${estimateMessages(history)} tokens（窗口 ${rt.cfg.contextWindow}）\n` +
              (lastSid ? `上一个任务：${style.dim(lastSid)}\n` : '还没有任务\n'),
          );
          break;
        case 'clear':
          history = [];
          lastSid = undefined;
          pendingNote = '';
          menu?.clear();
          if (rl.terminal) (deps.output ?? process.stdout).write('\x1b[2J\x1b[H\x1b[3J');
          showWelcome();
          out.write('已清空当前对话与屏幕；历史任务仍可在 /sessions 查看。\n');
          break;
        default:
          if (cmd && COMMANDS.some(c=>c.name.startsWith(cmd))) out.write(`命令尚未输入完整，可用 Tab 补全：\n${commandSuggestions('/'+cmd)}`);
          else out.write(`未知命令 /${cmd}，输入 / 或 ? 查看用法\n`);
      }
    }
  } finally {
    menu?.dispose();
    rl.close();
    rt.store?.close();
  }
  out.write('再见\n');
  return 0;
}

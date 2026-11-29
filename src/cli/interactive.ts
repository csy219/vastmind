import readline from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { Approver } from '../core/execute.js';
import type { PermissionMode, PermissionPolicy } from '../core/permission.js';
import type { Message } from '../model/types.js';
import { suggestAllowRule } from './allow.js';
import { previewRequest } from './preview.js';
import { createRenderer } from './render.js';
import { diffCommand, sessionsCommand, undoCommand } from './session.js';
import { createReplSigint } from './sigint.js';
import { prepareRuntime, runTask, type RunCliOptions, type RunDeps } from './task.js';

export interface InteractiveDeps extends RunDeps {
  input?: Readable;   // 测试和脚本注入；不给就用真实终端
  output?: Writable;  // readline 的提示符输出
}

const HELP = `命令：
  /help                 显示这段帮助
  /mode [模式]          查看或切换权限模式：default | acceptEdits | plan
  /diff [id] [--stat]   查看一个任务的改动，默认是上一个任务
  /undo [id] [--dry-run] [--force]   撤销一个任务的改动，默认是上一个任务
  /sessions             列出这个工作区最近的任务
  /rules                查看本次交互里通过 a 放行的规则
  /status               查看当前模式、上一个任务和对话长度
  /clear                清空对话，下一个任务从头开始
  /exit                 退出（空闲时连按两次 Ctrl+C 也可以）
直接输入文字就是一个新任务。行尾加 \\ 可以换行继续写。任务运行时按 Ctrl+C 停止它。`;

const UNDO_NOTE =
  '（说明：用户刚刚对前面的任务执行了撤销，被撤销的文件已回到那个任务开始之前的样子。请以磁盘上现在的内容为准，需要时重新读取。）';

const roughTokens = (ms: Message[]): number => Math.round(JSON.stringify(ms).length / 3);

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
  });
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
    if (opts.yes) return true;
    const rule = req ? suggestAllowRule(req) : undefined;
    const choices = rule ? '[y] 允许这一次  [a] 本会话内同类都允许  [n] 拒绝' : '[y] 允许这一次  [n] 拒绝';
    // 预览和选项都写到 out，提示符只留一个「> 」：管道输入已排队时不会写提示符，选项也不能丢
    out.write(
      (req ? previewRequest(req, { workspaceRoot: rt.ws.root, shell: rt.shell }) : reason) +
        `\n${choices}（默认 n）\n`,
    );
    const answer = ((await nextLine('> ')) ?? 'n').trim().toLowerCase();
    if (answer === 'a' && rule) {
      policy.allow.push(rule);
      sessionRules.push(rule);
      out.write(`已放行：${rule}（只在这次交互里有效）\n`);
      return true;
    }
    return answer === 'y' || answer === 'yes';
  };

  const sessionDeps = { ...deps, home: rt.home, stdout: out, stderr: err, interactive: true, ask };

  const runOne = async (task: string): Promise<void> => {
    taskAbort = new AbortController();
    running = true;
    sigint.startTask();
    try {
      const text = pendingNote ? `${pendingNote}\n\n${task}` : task;
      pendingNote = '';
      const r = await runTask(rt, {
        task: text,
        parentId: lastSid,
        history,
        policy,
        signal: taskAbort.signal,
        approve,
        renderer: createRenderer('text', out, err),
        onSession: (s) => { currentSid = s; },
      });
      if (r.outcome) history = r.outcome.messages;
      if (r.sessionId) lastSid = r.sessionId;
    } finally {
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
      const line = await nextLine(text ? '… ' : 'vastmind> ');
      if (line === null) return text || null;
      if (line.endsWith('\\')) {
        text += line.slice(0, -1) + '\n';
        continue;
      }
      return text + line;
    }
  };

  out.write(
    `VastMind 交互模式\n工作区：${rt.ws.root}\n权限模式：${policy.mode}　模型：${rt.cfg.model.name ?? '(未设置)'}\n` +
      '输入任务后回车；/help 查看命令；任务运行时按 Ctrl+C 停止。\n',
  );

  try {
    for (;;) {
      const line = await readTask();
      if (line === null) break;
      const text = line.trim();
      if (!text) continue;

      if (!text.startsWith('/')) {
        await runOne(text);
        continue;
      }

      const [cmd, ...rest] = text.slice(1).split(/\s+/);
      const flags = rest.filter((x) => x.startsWith('--'));
      const id = rest.find((x) => !x.startsWith('--')) ?? lastSid;
      switch (cmd) {
        case 'exit':
        case 'quit':
          rl.close();
          break;
        case 'help':
          out.write(HELP + '\n');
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
          out.write(`模式：${policy.mode}\n上一个任务：${lastSid ?? '无'}\n对话长度：约 ${roughTokens(history)} tokens\n`);
          break;
        case 'clear':
          history = [];
          lastSid = undefined;
          pendingNote = '';
          out.write('已清空对话\n');
          break;
        default:
          out.write(`未知命令 /${cmd}，输入 /help 查看\n`);
      }
    }
  } finally {
    rl.close();
    rt.store?.close();
  }
  out.write('再见\n');
  return 0;
}

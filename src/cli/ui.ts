import type { AgentEvent, RunStatus } from '../core/events.js';
import type { Writer } from './approve.js';
import { MarkdownStream } from './markdown.js';
import { box, type Style } from './style.js';

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const VERB: Record<string, string> = {
  read: '读取', search: '搜索', write: '创建', patch: '修改', run: '运行', git: 'Git', todo: '更新清单',
};
const MODE_TEXT: Record<string, string> = {
  default: '需要确认（写入和命令会先问你）',
  acceptEdits: '自动改文件（命令仍会问你）',
  plan: '只读计划（不改文件、不跑命令）',
};

export function welcome(o: {
  style: Style; version: string; workspace: string; model: string; mode: string; width: number; sandbox?:boolean;
}): string {
  const s = o.style;
  const lines = [
    `${s.cyan('✻')} ${s.bold('VastMind')}  ${s.dim('v' + o.version)}`,
    '',
    `${s.dim('工作区')}  ${o.workspace}`,
    `${s.dim('模型  ')}  ${o.model}`,
    `${s.dim('权限  ')}  ${MODE_TEXT[o.mode] ?? o.mode}`,
    ...(o.sandbox?['执行    Docker Linux · 断网副本 · 2CPU/2GiB']:[]),
    '',
    '直接输入你要做的事，回车开始',
    s.dim('输入 / 弹出命令菜单  ·  ? 使用指南'),
    s.dim('Ctrl+C 停止任务  ·  /exit 退出'),
  ];
  return box(lines, o.width, s) + '\n';
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s);

function target(name: string, input: unknown): string {
  const o = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  if (name === 'run') return clip(str(o.command), 80);
  if (name === 'search') return clip(str(o.pattern) || str(o.glob) || '**/*', 60);
  if (name === 'git') return str(o.subcommand);
  if (name === 'todo') return '';
  return str(o.path);
}

const firstLine = (s: string) => clip((s.split(/\r?\n/)[0] ?? '').trim(), 100);
const tokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export interface TaskSummaryInput {
  status: RunStatus;
  sessionId?: string;
  changes?: Array<{ path: string; added: number | null; deleted: number | null }>;
}

export interface FriendlyRenderer {
  onEvent(e: AgentEvent): void;
  /** 暂停动画并把停在一行中间的正文收尾：要向用户提问之前调用。 */
  pause(): void;
  /** 提问结束后恢复动画。 */
  resume(): void;
  /** 任务收工之后调用：改动摘要和「接着做」的提示。 */
  summary(i: TaskSummaryInput): void;
  stop(): void;
}

export function createFriendlyRenderer(o: { out: Writer; style: Style; animate: boolean }): FriendlyRenderer {
  const { out, style: s } = o;
  const md = new MarkdownStream(s);
  const targets = new Map<string, string>();
  let timer: NodeJS.Timeout | undefined;
  let label = '';
  let startedAt = 0;
  let frame = 0;

  const draw = () => {
    const secs = Math.floor((Date.now() - startedAt) / 1000);
    out.write(`\r\x1b[2K  ${s.cyan(FRAMES[frame++ % FRAMES.length]!)} ${s.dim(label + (secs >= 2 ? ` ${secs} 秒` : ''))}`);
  };
  const stopSpin = () => {
    if (timer) {
      clearInterval(timer);
      timer = undefined;
      out.write('\r\x1b[2K');
    }
  };
  const startSpin = (text: string) => {
    stopSpin();
    label = text;
    if (!o.animate) return;
    startedAt = Date.now();
    frame = 0;
    draw();
    timer = setInterval(draw, 100);
    timer.unref?.();
  };
  const endText = () => {
    const r = md.end();
    if (r) out.write(r);
  };

  const onEvent = (e: AgentEvent): void => {
    switch (e.type) {
      case 'run_started':
        out.write('\n');
        startSpin('思考中…');
        break;
      case 'thinking':
        if (!timer) startSpin('思考中…');
        break;
      case 'text_delta': {
        stopSpin();
        const r = md.write(e.text);
        if (r) out.write(r);
        break;
      }
      case 'tool_started': {
        stopSpin();
        endText();
        const t = target(e.name, e.input);
        targets.set(e.id, t);
        startSpin(`${VERB[e.name] ?? e.name} ${t}…`);
        break;
      }
      case 'tool_finished': {
        stopSpin();
        const v = VERB[e.name] ?? e.name;
        const t = targets.get(e.id) ?? '';
        const detail = e.name === 'run' ? `  ${s.dim(firstLine(e.result.summary))}` : '';
        out.write(
          e.result.ok
            ? `  ${s.green('✓')} ${v}  ${t}${detail}\n`
            : `  ${s.red('✗')} ${v}  ${t}  ${s.red(firstLine(e.result.summary))}\n`,
        );
        startSpin('思考中…');
        break;
      }
      case 'todo_updated': {
        stopSpin();
        endText();
        const mark = { pending: '○', in_progress: '◐', completed: '●' } as const;
        out.write(e.items.map((i) => `  ${mark[i.status]} ${i.content}`).join('\n') + '\n');
        break;
      }
      case 'gate_blocked':
        stopSpin();
        endText();
        out.write(`  ${s.yellow('⚠')} ${e.reason}\n`);
        break;
      case 'context_compacted':
        stopSpin();
        endText();
        out.write(s.dim(`  ℹ 对话较长，已压缩较早的内容（约 ${tokens(e.before)} → ${tokens(e.after)} tokens）\n`));
        break;
      case 'run_finished': {
        stopSpin();
        endText();
        const secs = e.elapsedMs !== undefined ? ` · ${(e.elapsedMs / 1000).toFixed(1)} 秒` : '';
        const head: Record<RunStatus, string> = {
          completed: s.green('✓ 完成'),
          unverified: s.yellow('⚠ 改了文件但没有验证'),
          blocked: s.yellow('⏸ 已暂停'),
          error: s.red('✗ 出错'),
          aborted: s.gray('■ 已停止'),
        };
        out.write(`\n  ${head[e.status]} · ${e.steps} 步${secs}\n`);
        if (e.status !== 'completed') out.write(`  ${e.summary}\n`);
        out.write(
          s.dim(
            `  输入 ${tokens(e.usage.inputTokens)} · 输出 ${tokens(e.usage.outputTokens)} tokens` +
              (e.cost !== undefined ? ` · 费用约 ${e.cost.toFixed(4)}` : '') +
              '\n',
          ),
        );
        break;
      }
      default:
        break;
    }
  };

  return {
    onEvent,
    pause: () => {
      stopSpin();
      endText();
    },
    resume: () => {
      if (label) startSpin(label);
    },
    stop: () => {
      stopSpin();
      endText();
    },
    summary: ({ status, sessionId, changes }) => {
      if (changes && changes.length > 0) {
        const parts = changes
          .slice(0, 5)
          .map((c) => (c.added === null ? c.path : `${c.path}（+${c.added} −${c.deleted ?? 0}）`));
        const more = changes.length > 5 ? ` 等 ${changes.length} 个` : '';
        out.write(`  改了 ${changes.length} 个文件：${parts.join('、')}${more}\n`);
        out.write(s.dim('  /diff 查看 · /undo 撤销\n'));
      }
      if (status !== 'completed' && status !== 'aborted' && sessionId) {
        out.write(s.dim(`  想接着做：vastmind resume ${sessionId}\n`));
      }
      out.write('\n');
    },
  };
}

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { executeTool, type Approver } from '../src/core/execute.js';
import type { ContentBlock, ModelClient, ModelEvent, ModelRequest, Usage } from '../src/model/types.js';
import type { ToolContext } from '../src/tools/types.js';

export interface Sandbox {
  base: string;
  root: string;
  ctx: ToolContext;
  file: (name: string) => string;
  text: (name: string) => string;
  call: (name: string, args: unknown, approve?: Approver) => ReturnType<typeof executeTool>;
  cleanup: () => void;
}

export const yes: Approver = async () => true;

export function makeSandbox(): Sandbox {
  const base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'vm-t-')));
  const root = path.join(base, 'ws');
  mkdirSync(root);
  const sb: Sandbox = {
    base,
    root,
    ctx: { workspaceRoot: root, hasGit: false, outputDir: path.join(base, 'out') },
    file: (name) => path.join(root, name),
    text: (name) => readFileSync(path.join(root, name), 'utf8'),
    call: (name, args, approve = yes) => executeTool(name, args, sb.ctx, approve),
    cleanup: () => rmSync(base, { recursive: true, force: true }),
  };
  return sb;
}

export type Turn =
  | { text?: string; calls?: Array<{ name: string; input: unknown }>; usage?: Usage }
  | Error
  | 'max_tokens';

export class ScriptedModel implements ModelClient {
  requests: ModelRequest[] = [];
  private i = 0;
  constructor(private turns: Turn[]) {}

  async *stream(req: ModelRequest): AsyncGenerator<ModelEvent> {
    this.requests.push({ ...req, messages: JSON.parse(JSON.stringify(req.messages)) });
    const t = this.turns[this.i++] ?? { text: '（脚本结束）' };
    if (t instanceof Error) throw t;
    if (t === 'max_tokens') {
      yield {
        type: 'message_done',
        message: { role: 'assistant', content: [{ type: 'text', text: '半截' }] },
        stopReason: 'max_tokens',
      };
      return;
    }
    const content: ContentBlock[] = [];
    if (t.text) {
      content.push({ type: 'text', text: t.text });
      yield { type: 'text_delta', text: t.text };
    }
    (t.calls ?? []).forEach((c, k) =>
      content.push({ type: 'tool_use', id: `c${this.i}-${k}`, name: c.name, input: c.input }),
    );
    yield {
      type: 'message_done',
      message: { role: 'assistant', content },
      stopReason: t.calls?.length ? 'tool_use' : 'end_turn',
      usage: t.usage,
    };
  }
}

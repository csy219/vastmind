import type { Store } from '../storage/store.js';
import type { ToolResult } from '../tools/types.js';
import type { Shadow } from '../workspace/shadow.js';

export interface ActionHooks {
  start(i: { callId: string; tool: string; input: unknown; preHash: string | null; expectHash: string | null }): string;
  setPid(id: string, pid: number): void;
  finish(
    id: string,
    r: ToolResult,
    extra: {
      postHash: string | null;
      receipt?: { command: string; fingerprintBefore: string; fingerprint: string };
    },
  ): void;
}

export interface FingerprintSource {
  current(): Promise<string>;
  fresh(): Promise<string>;
  invalidate(): void;
}

export function createActionHooks(store: Store, sessionId: string): ActionHooks {
  return {
    start: (i) => store.startAction({ sessionId, ...i }),
    setPid: (id, pid) => store.setActionPid(id, pid),
    finish: (id, r, extra) =>
      store.finishAction(id, {
        status: r.status,
        summary: r.summary,
        outputRef: r.outputRef,
        exitCode: r.exitCode,
        postHash: extra.postHash,
        receipt: extra.receipt,
      }),
  };
}

/** 工作区指纹 = 影子快照的 tree 哈希。检查前后各取一次；没有写入时复用上一次的，省一次快照。 */
export class Fingerprinter implements FingerprintSource {
  private cached: string | undefined;

  constructor(private readonly shadow: Shadow, private readonly sessionId: string) {}

  async current(): Promise<string> {
    return (this.cached ??= await this.shadow.snapshot(this.sessionId));
  }

  async fresh(): Promise<string> {
    this.cached = await this.shadow.snapshot(this.sessionId);
    return this.cached;
  }

  invalidate(): void {
    this.cached = undefined;
  }
}

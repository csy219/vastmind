import { z } from 'zod';

export interface ToolResult {
  fileHash?: string;
  ok: boolean;
  status: 'ok' | 'error' | 'denied' | 'timeout';
  summary: string;            // 给模型和用户看的限长文本
  outputRef?: string;         // 输出被截断时，完整内容所在的文件
  exitCode?: number | null;   // 仅命令类工具有意义
}

export interface WorkspaceLockLike {
  withLock<T>(fn: () => Promise<T>): Promise<T>;
}

export interface ToolContext {
  sandbox?: import('../sandbox/docker.js').DockerSandbox;
  workspaceRoot: string;      // 已是真实路径
  hasGit: boolean;
  outputDir: string;          // 完整输出的落盘目录
  signal?: AbortSignal;       // 用于 Ctrl+C 中止
  redact?: (s: string) => string;       // 完整输出落盘前脱敏
  lock?: WorkspaceLockLike;             // 写入类和命令类工具执行期间持有的工作区锁
  onSpawn?: (pid: number) => void;      // 命令工具启动子进程后回报进程号，供恢复时核对
  knowledge?: import('../knowledge/store.js').Knowledge;
  sessionId?: string;
  operationKey?: string;
}

export type SideEffect = 'none' | 'write' | 'exec';

export interface Tool<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  description: string;
  schema: S;
  sideEffect: SideEffect;
  run(args: z.infer<S>, ctx: ToolContext): Promise<ToolResult>;
}

export function defineTool<S extends z.ZodTypeAny>(tool: Tool<S>): Tool<S> {
  return tool;
}

import { z } from 'zod';

export const TASK_TYPES = ['fix', 'feature', 'create', 'refactor', 'review', 'edge'] as const;

const Command = z.object({
  name: z.string(),
  argv: z.array(z.string()).min(1), // 不经过 shell，Windows 和 Linux 行为一致
  timeoutSec: z.number().int().min(1).max(300).default(60),
  expectExit: z.number().int().default(0),
  stdoutMatches: z.string().optional(), // 正则
});

const Pattern = z.object({ path: z.string(), regex: z.string() });

export const JudgeSchema = z
  .object({
    commands: z.array(Command).default([]),
    files: z
      .object({
        exist: z.array(z.string()).default([]),
        notExist: z.array(z.string()).default([]),
        unchanged: z.array(z.string()).default([]), // 必须和初始状态逐字节一样
        contains: z.array(Pattern).default([]),
        notContains: z.array(Pattern).default([]),
      })
      .default({}),
    noChanges: z.boolean().default(false), // 整个项目一个字节都不许变
    answer: z
      .object({
        matches: z.array(z.string()).default([]),
        notMatches: z.array(z.string()).default([]),
      })
      .default({}),
    agentStatus: z.array(z.enum(['completed', 'unverified', 'blocked', 'error', 'aborted'])).optional(),
  })
  .strict();

export const TaskSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    title: z.string().min(1),
    type: z.enum(TASK_TYPES),
    split: z.enum(['dev', 'heldout']),
    prompt: z.string().min(1),
    allowCommands: z.array(z.string()).default([]), // 形如 'run(npm test:*)'，评测里只有这些命令能跑
    limits: z
      .object({
        maxSteps: z.number().int().default(30),
        maxMinutes: z.number().default(8),
        maxTokens: z.number().int().default(400_000),
      })
      .default({}),
    judge: JudgeSchema,
  })
  .strict();

export type TaskSpec = z.infer<typeof TaskSchema>;
export type JudgeSpec = z.infer<typeof JudgeSchema>;

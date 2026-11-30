import { summarize, type Report } from '../src/eval/report.js';
import type { RunRecord, RunResult } from '../src/eval/runner.js';

export const rec = (
  taskId: string,
  repeat: number,
  result: RunResult,
  over: Partial<RunRecord> = {},
): RunRecord => ({
  taskId,
  type: 'fix',
  split: 'dev',
  repeat,
  result,
  falseClaim: false,
  summary: '',
  steps: 5,
  usage: { inputTokens: 1000, outputTokens: 100 },
  elapsedMs: 1000,
  changedFiles: [],
  checks: [],
  deniedCommands: [],
  runDir: '',
  ...over,
});

export const mk = (runs: RunRecord[], over: Partial<Report> = {}): Report => ({
  schema: 1,
  runId: 'r1',
  createdAt: '2026-12-01T00:00:00.000Z',
  interrupted: false,
  environment: {
    model: 'm',
    endpointHost: 'h',
    temperature: 0,
    contextWindow: 200000,
    systemPromptHash: 'p1',
    toolsHash: 't1',
    fixturesHash: 'f1',
    node: '22.19.0',
    platform: 'win32',
  },
  filter: { split: 'dev', types: [], tasks: [], repeat: 3 },
  runs,
  summary: summarize(runs),
  ...over,
});

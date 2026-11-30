import path from 'node:path';
import type { EvalDeps } from '../src/cli/evalCmd.js';
import { ScriptedModel } from './helpers.js';
import { solutionTurns, tmpRoot, writeSampleTask } from './evalHelpers.js';

export interface Env {
  root: string;
  tasksDir: string;
  out: string[];
  err: string[];
  deps: EvalDeps;
}

/** 两道一样的样例题：一道开发集，一道保留集。 */
export function makeEnv(): Env {
  const root = tmpRoot();
  const tasksDir = path.join(root, 'tasks');
  writeSampleTask(tasksDir, 'fix-a');
  writeSampleTask(tasksDir, 'fix-b', { split: 'heldout' });
  const out: string[] = [];
  const err: string[] = [];
  const deps: EvalDeps = {
    env: {},
    home: path.join(root, 'home'),
    tasksDir,
    graceSec: 0,
    stdout: { write: (s: string) => void out.push(s) },
    stderr: { write: (s: string) => void err.push(s) },
    modelFactory: () => new ScriptedModel(solutionTurns()),
  };
  return { root, tasksDir, out, err, deps };
}

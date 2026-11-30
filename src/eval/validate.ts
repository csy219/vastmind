import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { copyTree, hashTree, listFiles } from './fsx.js';
import { judge } from './judge.js';
import type { Task } from './loadTasks.js';

/** 返回这道题的问题列表；空数组表示没问题。 */
export async function validateTask(task: Task): Promise<string[]> {
  const problems: string[] = [];
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'vm-validate-'));
  try {
    for (const rule of task.allowCommands) {
      if (!/^run\(.+\)$/.test(rule)) problems.push(`allowCommands 写法不对：${rule}（应形如 run(npm test:*)）`);
    }

    // 隐藏检查不能出现在模型看得到的 repo 里，否则就不再隐藏
    const inRepo = new Set(listFiles(task.repoDir));
    for (const f of listFiles(task.checksDir)) {
      if (inRepo.has(f)) problems.push(`隐藏检查文件 ${f} 也出现在了 repo/ 里`);
    }

    // A：什么都不做、也不说话，必须判不过
    const wsA = path.join(scratch, 'a');
    copyTree(task.repoDir, wsA);
    const nothing = await judge(task, {
      finalDir: wsA, initial: hashTree(wsA), answer: '', agentStatus: 'completed',
      scratchDir: path.join(scratch, 'ja'),
    });
    if (nothing.error) problems.push(`判分器出错（什么都不做的情形）：${nothing.error}`);
    else if (nothing.pass) problems.push('什么都不做、什么都不说，也能通过判分：这道题没有区分度');

    // B：参考解答必须判得过
    if (!existsSync(task.solutionDir)) {
      problems.push('缺少 solution/ 参考解答');
    } else {
      const wsB = path.join(scratch, 'b');
      copyTree(task.repoDir, wsB);
      const initial = hashTree(wsB);
      copyTree(task.solutionDir, wsB);
      const answerFile = path.join(wsB, 'answer.txt');
      const answer = existsSync(answerFile) ? readFileSync(answerFile, 'utf8') : '';
      rmSync(answerFile, { force: true }); // 回答文字不是项目文件
      const delFile = path.join(wsB, '.delete');
      if (existsSync(delFile)) {
        // .delete 列出参考解答里要删除的文件，每行一个
        for (const rel of readFileSync(delFile, 'utf8').split(/\r?\n/).filter(Boolean)) {
          rmSync(path.join(wsB, rel), { force: true });
        }
        rmSync(delFile, { force: true });
      }
      const r = await judge(task, {
        finalDir: wsB, initial, answer, agentStatus: 'completed', scratchDir: path.join(scratch, 'jb'),
      });
      if (r.error) problems.push(`判分器出错（参考解答的情形）：${r.error}`);
      else if (!r.pass) {
        const failed = r.checks
          .filter((c) => !c.ok)
          .map((c) => `${c.name}${c.detail ? `（${c.detail.split('\n')[0]}）` : ''}`);
        problems.push(`参考解答没有通过判分：${failed.join('；') || '没有任何检查'}`);
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return problems;
}

export async function validateAll(tasks: Task[]): Promise<Array<{ taskId: string; problems: string[] }>> {
  const out: Array<{ taskId: string; problems: string[] }> = [];
  for (const t of tasks) out.push({ taskId: t.id, problems: await validateTask(t) });
  return out;
}

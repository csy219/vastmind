import type { ApprovalRequest } from '../core/execute.js';

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s);

function lines(s: string, max: number): string[] {
  const all = s.split(/\r?\n/);
  const shown = all.slice(0, max).map((l) => clip(l, 120));
  if (all.length > max) shown.push(`… 还有 ${all.length - max} 行`);
  return shown;
}

export function previewRequest(req: ApprovalRequest, ctx: { workspaceRoot: string; shell: string }): string {
  const a = (typeof req.args === 'object' && req.args !== null ? req.args : {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  switch (req.tool) {
    case 'memory_manage':case 'skill_manage':
      return `${a.action==='remove'?'删除':a.action==='disable'?'停用':'启用'}${req.tool==='memory_manage'?'记忆':'技能'}：${s(a.title)}\n范围：${a.scope==='global'?'所有项目':'当前项目'}\n内容：${s(a.content)}`;
    case 'memory_save':
    case 'skill_propose':
      return `保存${req.tool === 'memory_save' ? '记忆' : '技能草稿'}（${s(a.scope) || 'project'}）\n${JSON.stringify(a,null,2)}`;
    case 'run':
      return [
        `执行命令：${clip(s(a.command), 300)}`,
        `工作目录：${s(a.cwd) || (ctx.shell.includes('Docker')?'/workspace（副本）':ctx.workspaceRoot)}`,
        `运行于：${ctx.shell}`,
      ].join('\n');
    case 'patch':
      return [
        `修改文件：${s(a.path)}`,
        ...lines(s(a.oldText), 6).map((l) => `  - ${l}`),
        ...lines(s(a.newText), 6).map((l) => `  + ${l}`),
      ].join('\n');
    case 'write':
      return [
        `${a.overwrite === true ? '覆盖' : '创建'}文件：${s(a.path)}（${Buffer.byteLength(s(a.content), 'utf8')} 字节）`,
        ...lines(s(a.content), 6).map((l) => `  + ${l}`),
      ].join('\n');
    default:
      return `调用 ${req.tool}`;
  }
}

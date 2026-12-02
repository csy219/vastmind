import { getTool } from '../tools/registry.js';
import type { ToolContext, ToolResult } from '../tools/types.js';
import { checkPermission, DEFAULT_POLICY, type PermissionPolicy } from './permission.js';
import { KNOWLEDGE_NAMES } from '../knowledge/tools.js';
import { PROJECT_TOOLS } from '../sandbox/docker.js';

export interface ApprovalRequest {
  tool: string;
  args: unknown;
}

// 第二个参数可选：交互模式用它显示预览，并判断能不能给出「本会话同类都允许」的选项
export type Approver = (reason: string, req?: ApprovalRequest) => Promise<boolean>;

const denied = (summary: string): ToolResult => ({ ok: false, status: 'denied', summary });

export async function executeTool(
  name: string,
  rawArgs: unknown,
  ctx: ToolContext,
  approve: Approver,
  policy: PermissionPolicy = DEFAULT_POLICY,
): Promise<ToolResult> {
  const tool = getTool(name);
  if (KNOWLEDGE_NAMES.has(name) && !ctx.knowledge) return denied('知识功能未开启');
  if (!tool) return { ok: false, status: 'error', summary: `未知工具：${name}` };

  const parsed = tool.schema.safeParse(rawArgs);
  if (!parsed.success) {
    const msg = parsed.error.issues
      .map((i: { path: Array<string | number>; message: string }) => `${i.path.join('.') || '(根)'}: ${i.message}`)
      .join('; ');
    return { ok: false, status: 'error', summary: `参数无效：${msg}` };
  }

  const decision = checkPermission({ tool: tool.name, sideEffect: tool.sideEffect, args: parsed.data }, policy);
  if (decision.kind === 'deny') return denied(`已拒绝：${decision.reason}`);
  let approvalArgs:unknown=parsed.data;
  if(name==='memory_manage'||name==='skill_manage'){
    try{
      const e=ctx.knowledge!.get((parsed.data as {id:string}).id,name==='memory_manage'?'memory':'skill');
      approvalArgs={...parsed.data,title:e.title,content:e.content,scope:e.scope};
    }catch(e){return {ok:false,status:'error',summary:e instanceof Error?e.message:String(e)};}
  }
  if (decision.kind === 'ask' && !(await approve(decision.reason+'\n'+(approvalArgs!==parsed.data?JSON.stringify(approvalArgs,null,2):''), { tool: tool.name, args: approvalArgs }))) {
    return denied('用户未批准');
  }

  try {
    const exec = () => ctx.sandbox && PROJECT_TOOLS.has(name) ? ctx.sandbox.tool(name,parsed.data,ctx) : tool.run(parsed.data, ctx);
    // 写入类和命令类工具只在执行期间持有工作区锁，读和搜索不拿锁
    return tool.sideEffect === 'none' || KNOWLEDGE_NAMES.has(name) || !ctx.lock ? await exec() : await ctx.lock.withLock(exec);
  } catch (e) {
    return { ok: false, status: 'error', summary: `工具异常：${e instanceof Error ? e.message : String(e)}` };
  }
}

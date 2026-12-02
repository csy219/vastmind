import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Knowledge } from '../src/knowledge/store.js';
import { knowledgeCommand, splitKnowledgeArgs } from '../src/cli/knowledge.js';
import { checkPermission } from '../src/core/permission.js';
import { executeTool } from '../src/core/execute.js';
import { makeApprover } from '../src/cli/approve.js';
import { Store } from '../src/storage/store.js';
import { planResume } from '../src/core/resume.js';
import { runCommand } from '../src/cli/run.js';
import { ScriptedModel } from './helpers.js';

async function sandbox(fn: (root:string,home:string,k:Knowledge)=>Promise<void>) {
  const base = mkdtempSync(path.join(os.tmpdir(),'vm-knowledge-'));
  const root = path.join(base,'project'); const home = path.join(base,'home');
  mkdirSync(root); mkdirSync(home);
  const k = new Knowledge(root,home);
  try { await fn(root,home,k); } finally {k.close();rmSync(base,{recursive:true,force:true});}
}

describe('knowledge', () => {
  it('walks through add and update and permits model removal with readable approval',async()=>sandbox(async(root,home,k)=>{
    const sink={write(_s:string){}};const answers=['代号','蓝鲸731'];
    const deps={cwd:root,home,stdout:sink,stderr:sink,ask:async()=>answers.shift()??''};
    expect(await knowledgeCommand('memory',['add'],deps)).toBe(0);
    const e=k.list('memory')[0]!;
    answers.push('1','蓝鲸732');expect(await knowledgeCommand('memory',['update'],deps)).toBe(0);
    expect(k.get(e.id).content).toBe('蓝鲸732');
    let preview='';const input={id:e.id,revision:k.get(e.id).revision,action:'remove'};
    const ctx={workspaceRoot:root,hasGit:false,outputDir:home,knowledge:k,operationKey:'remove-once'};
    const r=await executeTool('memory_manage',input,ctx,async(_reason,req)=>{preview=JSON.stringify(req?.args);return true;});
    expect(r.ok).toBe(true);expect(preview).toContain('蓝鲸732');expect(k.get(e.id).status).toBe('deleted');
    expect((await executeTool('memory_manage',input,ctx,async()=>true)).ok).toBe(true);
  }));
  it('guides missing entry arguments and allows an explicit numbered choice or exact title',async()=>sandbox(async(root,home,k)=>{
    const e=k.save('memory',{title:'测试代号',content:'蓝鲸731'},'user');let output='';
    const deps={cwd:root,home,stdout:{write(s:string){output+=s;}},stderr:{write(s:string){output+=s;}}};
    expect(await knowledgeCommand('memory',['remove'],deps)).toBe(0);
    expect(output).toContain('测试代号');expect(output).toContain('蓝鲸731');expect(k.get(e.id).status).toBe('active');
    expect(await knowledgeCommand('memory',['show','测试代号'],deps)).toBe(0);
    let n=0;expect(await knowledgeCommand('memory',['remove'],{...deps,ask:async()=> ++n===1?'1':'y'})).toBe(0);
    expect(k.get(e.id).status).toBe('deleted');
  }));
  it('injects relevant context and dynamically exposes tools only when enabled',async()=>sandbox(async(root,home,k)=>{
    k.save('memory',{title:'构建',content:'这个项目使用 pnpm'},'user');
    const model=new ScriptedModel([{calls:[{name:'memory_save',input:{title:'测试框架',content:'使用 Vitest'}}]},{text:'已保存'}]);
    const sink={write(_s:string){}};
    const options={cwd:root,outputFormat:'text',allow:['memory_save'],deny:[]};
    expect(await runCommand('记住测试框架并说明构建',options,{home,model,stdout:sink,stderr:sink})).toBe(0);
    expect(JSON.stringify(model.requests[0]?.messages)).toContain('这个项目使用 pnpm');
    expect(model.requests[0]?.tools.some(t=>t.name==='memory_save')).toBe(true);
    expect(k.list('memory')).toHaveLength(2);
    const off=new ScriptedModel([{text:'普通任务'}]);
    expect(await runCommand('构建',{...options,knowledge:false},{home,model:off,stdout:sink,stderr:sink})).toBe(0);
    expect(off.requests[0]?.tools.some(t=>t.name==='memory_save')).toBe(false);
    expect(JSON.stringify(off.requests[0]?.messages)).not.toContain('这个项目使用 pnpm');
  }));
  it('isolates projects, shares global entries, and searches Chinese text', async()=>sandbox(async(root,home,k)=>{
    k.save('memory',{title:'构建约定',content:'使用 pnpm 构建'},'user');
    k.save('memory',{title:'回答偏好',content:'使用简短中文',scope:'global'},'user');
    expect(k.search('memory','怎么构建项目')[0]?.entry.title).toBe('构建约定');
    const other = path.join(home,'other');mkdirSync(other);const second = new Knowledge(other,home);
    try {expect(second.list().map(e=>e.title)).toEqual(['回答偏好']);} finally {second.close();}
    expect(k.context('构建',64000)).toContain('pnpm');
  }));
  it('requires review of the current skill revision and rejects stale updates',async()=>sandbox(async(root,home,k)=>{
    let e=k.save('skill',{title:'新增命令',content:'先读现有注册入口'},'agent:test');
    expect(k.search('skill','命令')).toHaveLength(0);
    e=k.change(e.id,'review',e.revision)!;
    expect(k.readAvailable(e.id,'skill').content).toContain('注册');
    e=k.change(e.id,'disable',e.revision)!;e=k.change(e.id,'enable',e.revision)!;
    e=k.save('skill',{title:e.title,content:'读取后再修改'},'user',{id:e.id,revision:e.revision});
    expect(()=>k.change(e.id,'enable')).toThrow('审核');
    expect(()=>k.save('skill',{title:e.title,content:'旧写入'},'user',{id:e.id,revision:1})).toThrow('版本冲突');
  }));
  it('deduplicates operation keys, preserves history, and purges content',async()=>sandbox(async(root,home,k)=>{
    const input={title:'项目约定',content:'稳定事实'};
    const a=k.save('memory',input,'agent',{key:'session:call'});
    expect(k.save('memory',input,'agent',{key:'session:call'}).id).toBe(a.id);
    expect(k.list()).toHaveLength(1);
    k.change(a.id,'remove');expect(k.search('memory','')).toHaveLength(0);
    expect(k.history(a.id)).toHaveLength(2);
    k.change(a.id,'purge');expect(k.operation('session:call')).toBeUndefined();
    expect(k.list()).toHaveLength(0);
  }));
  it('does not bypass knowledge permission with acceptEdits or yes',async()=>{
    expect(checkPermission({tool:'memory_save',sideEffect:'write',args:{content:'x'}},{mode:'acceptEdits',allow:[],deny:[]}).kind).toBe('ask');
    expect(checkPermission({tool:'memory_save',sideEffect:'write',args:{}},{mode:'default',allow:['memory_save'],deny:[]}).kind).toBe('allow');
    expect(await makeApprover({yes:true,interactive:false,err:{write(){}}})('save',{tool:'memory_save',args:{}})).toBe(false);
  });
  it('manages Markdown export/import and revision-bound interactive review',async()=>sandbox(async(root,home,k)=>{
    let output='';const deps={cwd:root,home,stdout:{write(s:string){output+=s;}},stderr:{write(s:string){output+=s;}}};
    expect(await knowledgeCommand('memory',['add','包管理器','--content','使用 pnpm'],deps)).toBe(0);
    const id=k.list('memory')[0]!.id;const file=path.join(home,'export.md');
    expect(await knowledgeCommand('memory',['export',id,'--out',file],deps)).toBe(0);
    expect(readFileSync(file,'utf8')).toContain('使用 pnpm');
    k.change(id,'remove');expect(await knowledgeCommand('memory',['import',file],deps)).toBe(0);
    expect(k.list('memory').find(e=>e.status!=='deleted')?.status).toBe('disabled');
    const skill=k.save('skill',{title:'构建',content:'执行构建'},'user');
    expect(await knowledgeCommand('skill',['review',skill.id],{...deps,ask:async()=> 'y'})).toBe(0);
    expect(k.get(skill.id).status).toBe('active');
    expect(splitKnowledgeArgs('add "带 空格" --file "C:\\My Docs\\a.md"')).toEqual(['add','带 空格','--file','C:\\My Docs\\a.md']);
  }));
  it('reconciles knowledge committed before the action receipt was saved',async()=>sandbox(async(root,home,k)=>{
    const store=Store.open(path.join(home,'session.db'),s=>s);
    try {
      const sid=store.createSession({workspaceRoot:root,task:'记住约定',mode:'default'});
      const input={title:'约定',content:'稳定约定'};
      store.appendMessage(sid,{role:'assistant',content:[{type:'tool_use',id:'call',name:'memory_save',input}]});
      store.startAction({sessionId:sid,callId:'call',tool:'memory_save',input,preHash:null,expectHash:null});
      const r=await executeTool('memory_save',input,{workspaceRoot:root,hasGit:false,outputDir:home,knowledge:k,sessionId:sid,operationKey:`${sid}:call`},async()=>true);
      expect(r.ok).toBe(true);
      const plan=await planResume(store,store.getSession(sid)!,root,null,k);
      expect(plan.blockers).toEqual([]);expect(store.actionsOf(sid)[0]?.state).toBe('done');expect(k.list()).toHaveLength(1);
      expect(plan.changed).toEqual([]);
    } finally {store.close();}
  }));
});

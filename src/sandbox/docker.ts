import { execa } from 'execa';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readdirSync, lstatSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import { z } from 'zod';
import { sha256, atomicWrite } from '../tools/fsutil.js';
import { resolveSafe } from '../workspace/safePath.js';
import { WorkspaceLock } from '../workspace/lock.js';
import type { ToolContext, ToolResult } from '../tools/types.js';
import type { Store } from '../storage/store.js';

export const IMAGE = 'vastmind-sandbox:v1';
export const PROJECT_TOOLS = new Set(['read','write','patch','search','run','git']);
export const cleanText = (text:string) => text.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|$))|[\x00-\x08\x0b-\x1f\x7f]/g,'');
const fileSchema=z.object({path:z.string().max(1024),hash:z.string().regex(/^[a-f0-9]{64}$/),size:z.number().int().min(0).max(20*1024*1024),content:z.string().optional()});
export type FileEntry=z.infer<typeof fileSchema>;
export interface SandboxRow {session_id:string; volume:string; image:string; origin:string; data:string; state:string}
export interface Manifest {baseline:FileEntry[]; createdAt:string; applied?:{at:string; files:FileEntry[]}; operation?:{state:'applying'|'applied'|'undone'; files:FileEntry[]; before:Record<string,string|null>; after:Record<string,string|null>}}

export async function docker(args:string[],input?:string,timeout=30000) {
  return execa('docker',args,{input,timeout,reject:false,windowsHide:true,maxBuffer:300*1024*1024,env:{DOCKER_CLI_HINTS:'false'}});
}
export async function doctor():Promise<string> {
  const r=await docker(['info','--format','{{.OSType}}']);
  if(r.exitCode!==0||r.stdout.trim()!=='linux')throw Error('Docker Linux 引擎不可用，请启动 Docker Desktop；不会退回本机执行。');
  return 'Docker Linux 引擎可用';
}
export async function prepareImage():Promise<string> {
  await doctor();
  const dir=fileURLToPath(new URL('../../sandbox/',import.meta.url));
  const r=await docker(['build','--tag',IMAGE,dir],undefined,600000);
  if(r.exitCode!==0)throw Error(cleanText(r.stderr).slice(-6000));
  const inspect=await docker(['image','inspect',IMAGE,'--format','{{.Id}}']);
  if(inspect.exitCode!==0)throw Error('镜像构建后无法核对摘要');
  return inspect.stdout.trim();
}
export function validatePath(p:string):void {
  if(!p||p.length>1024||p.includes('\\')||p.startsWith('/')||p.split('/').some(s=>!s||s==='.'||s==='..'||/[<>:"|?*\x00-\x1f]/.test(s)||/[ .]$/.test(s)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)))throw Error('不安全或 Windows 不兼容的输出路径：'+p);
}
const excluded=new Set(['.git','node_modules','.vastmind','dist','build','.venv','__pycache__']);
const secret=(n:string)=>/^\.env(?:\.|$)/i.test(n)||/^(?:\.npmrc|\.netrc|id_rsa|id_ed25519|credentials)$/i.test(n)||/\.(pem|key|p12|pfx)$/i.test(n);
export function inputFiles(root:string):FileEntry[] {
  const out:FileEntry[]=[];let bytes=0;
  function walk(dir:string){for(const n of readdirSync(dir)){
    if(excluded.has(n.toLowerCase())||secret(n))continue;
    const abs=path.join(dir,n),st=lstatSync(abs),rel=path.relative(root,abs).split(path.sep).join('/');
    validatePath(rel);
    if(st.isSymbolicLink()||(!st.isFile()&&!st.isDirectory()))throw Error('不支持输入链接或特殊文件：'+rel);
    if(st.isDirectory())walk(abs);else{
      bytes+=st.size;if(st.size>20*1024*1024||bytes>200*1024*1024||out.length>=50000)throw Error('项目输入超过限额（200MiB / 5万文件 / 单文件20MiB）');
      const b=readFileSync(abs);out.push({path:rel,hash:sha256(b),size:b.length,content:b.toString('base64')});
    }
  }}walk(root);return out;
}
export function validateFiles(raw:unknown,content=false):FileEntry[]{
  const fs=z.array(fileSchema).max(50000).parse(raw);const seen=new Set<string>();let bytes=0;
  for(const f of fs){validatePath(f.path);const key=f.path.toLowerCase();
    if(seen.has(key))throw Error('输出有重复或大小写冲突：'+f.path);seen.add(key);bytes+=f.size;
    if(f.path.split('/').some(n=>excluded.has(n.toLowerCase())||secret(n)))throw Error('输出包含禁止路径');
    if(bytes>200*1024*1024)throw Error('输出超过总限额');
    if(content){if(f.content===undefined)throw Error('输出缺少内容');const b=Buffer.from(f.content,'base64');if(b.length!==f.size||sha256(b)!==f.hash)throw Error('输出内容校验失败');}
  }
  return fs;
}
const metadata=(files:FileEntry[])=>files.map(({content,...f})=>f);

export class DockerSandbox {
  constructor(readonly store:Store,readonly row:SandboxRow,readonly home=os.homedir()){}
  static find(store:Store,id:string,home?:string):DockerSandbox|undefined {
    const r=store.db.prepare('SELECT * FROM sandboxes WHERE session_id=?').get(id) as SandboxRow|undefined;
    return r?new DockerSandbox(store,r,home):undefined;
  }
  get manifest():Manifest{return JSON.parse(this.row.data);}
  update(m:Manifest,state=this.row.state){this.row.data=JSON.stringify(m);this.row.state=state;this.store.db.prepare('UPDATE sandboxes SET data=?,state=? WHERE session_id=?').run(this.row.data,state,this.row.session_id);}
  static async create(store:Store,id:string,root:string,home?:string):Promise<DockerSandbox>{
    await doctor();const inspect=await docker(['image','inspect',IMAGE,'--format','{{.Id}}']);
    if(inspect.exitCode!==0)throw Error('沙箱镜像未准备，请先执行 vastmind sandbox prepare');
    const files=inputFiles(root);const volume='vastmind-'+randomUUID();
    const row:SandboxRow={session_id:id,volume,image:inspect.stdout.trim(),origin:root,state:'initializing',data:JSON.stringify({baseline:metadata(files),createdAt:new Date().toISOString()})};
    store.db.prepare('INSERT INTO sandboxes VALUES (?,?,?,?,?,?)').run(id,volume,row.image,root,row.data,row.state);
    const sb=new DockerSandbox(store,row,home);
    const v=await docker(['volume','create','--label','vastmind.owner=cli','--label',`vastmind.session=${id}`,volume]);
    if(v.exitCode!==0)throw Error('不能创建沙箱工作卷：'+v.stderr);
    // Only this trusted initialization helper runs as root, with no host mounts.
    const init=await docker(['run','--rm','--network','none','--cap-drop','ALL','--cap-add','CHOWN','--security-opt','no-new-privileges','--read-only','--user','0:0','--mount',`type=volume,src=${volume},dst=/workspace`,'--entrypoint','chown',row.image,'1000:1000','/workspace']);
    if(init.exitCode!==0)throw Error('工作卷权限初始化失败');
    await sb.rpc({op:'import',files},undefined,120000);
    sb.update(sb.manifest,'ready');return sb;
  }
  async check():Promise<void>{
    const owner=this.store.getSession(this.row.session_id);
    if(owner?.owner_pid && owner.owner_pid!==process.pid){const {pidAlive}=await import('../workspace/lock.js');if(pidAlive(owner.owner_pid))throw Error('沙箱仍由另一个进程使用');}
    if(this.row.state==='cleaned')throw Error('沙箱已清理，不能恢复');
    if(this.row.state==='initializing')throw Error('沙箱初始化未完成，请清理后新建任务');
    await doctor();
    const r=await docker(['volume','inspect',this.row.volume,'--format','{{index .Labels "vastmind.session"}}']);
    if(r.exitCode!==0||r.stdout.trim()!==this.row.session_id)throw Error('工作卷丢失或归属不符，不能恢复');
  }
  async containers():Promise<string[]>{
    const r=await docker(['ps','-aq','--filter','label=vastmind.owner=cli','--filter',`label=vastmind.session=${this.row.session_id}`]);
    if(r.exitCode!==0)throw Error('无法查询沙箱容器');return r.stdout.split(/\s+/).filter(Boolean);
  }
  async stop():Promise<void>{for(const id of await this.containers())await docker(['kill',id]);}
  async clean():Promise<void>{
    const inspect=await docker(['volume','inspect',this.row.volume,'--format','{{index .Labels "vastmind.session"}}']);
    if(inspect.exitCode!==0||inspect.stdout.trim()!==this.row.session_id)throw Error('卷缺失或归属不符，拒绝删除');
    await this.stop();for(const id of await this.containers())await docker(['rm','-f',id]);const r=await docker(['volume','rm',this.row.volume]);if(r.exitCode!==0)throw Error(r.stderr);this.update(this.manifest,'cleaned');
  }
  async execute(command:string[],request:unknown,signal?:AbortSignal,timeout=120000,network='none',key?:string):Promise<{stdout:string;stderr:string;code:number;oom:boolean;timedOut:boolean}>{
    if(signal?.aborted)throw Error('已中止');
    const name='vm-'+randomUUID();
    this.store.db.prepare('INSERT INTO sandbox_ops(op_key,session_id,container,state) VALUES (?,?,?,?)').run(key??randomUUID(),this.row.session_id,name,'creating');
    const created=await docker(['create','--name',name,'--label','vastmind.owner=cli','--label',`vastmind.session=${this.row.session_id}`,
      '--network',network,'--cpus','2','--memory','2g','--memory-swap','2g','--pids-limit','256','--cap-drop','ALL','--security-opt','no-new-privileges',
      '--read-only','--user','1000:1000','--tmpfs','/tmp:rw,nosuid,nodev,size=268435456,mode=1777','--mount',`type=volume,src=${this.row.volume},dst=/workspace`,
      '--workdir','/workspace','--env','HOME=/tmp','--log-opt','max-size=10m','--log-opt','max-file=1','-i',...command.slice(0,2),this.row.image,...command.slice(2)]);
    if(created.exitCode!==0)throw Error('创建受限容器失败：'+created.stderr);
    let timedOut=false;
    const kill=()=>{void docker(['kill',name]).catch(()=>{});};
    signal?.addEventListener('abort',kill,{once:true});
    if(signal?.aborted){await docker(['rm','-f',name]);throw Error('已中止');}
    const timer=setTimeout(()=>{timedOut=true;kill();},timeout);
    try {
      this.store.db.prepare('UPDATE sandbox_ops SET state=? WHERE container=?').run('running',name);
      const r=await docker(['start','-ai',name],request===undefined?undefined:JSON.stringify(request),timeout+15000);
      const state=await docker(['inspect',name,'--format','{{json .State}}']);
      if(state.exitCode!==0)throw Error('无法核对容器执行结果');
      const s=JSON.parse(state.stdout);
      if(s.Running){await docker(['kill',name]);throw Error('容器未正常退出，已终止');}
      const out={stdout:r.stdout,stderr:r.stderr,code:s.ExitCode as number,oom:!!s.OOMKilled,timedOut};
      const {createRedactor}=await import('../storage/redact.js');const redact=createRedactor([process.env.VASTMIND_API_KEY]);
      this.store.db.prepare('UPDATE sandbox_ops SET state=?,data=? WHERE container=?').run('done',JSON.stringify({...out,stdout:redact(cleanText(out.stdout).slice(0,1000000)),stderr:redact(cleanText(out.stderr).slice(0,100000))}),name);
      return out;
    } catch(e){await docker(['kill',name]).catch(()=>{});throw e;}
    finally {clearTimeout(timer);signal?.removeEventListener('abort',kill);}
  }
  async rpc(q:unknown,signal?:AbortSignal,timeout=30000):Promise<any>{
    const r=await this.execute(['--entrypoint','node','/opt/vastmind/worker.mjs'],q,signal,timeout);
    if(r.oom||r.timedOut)throw Error(r.oom?'容器内存耗尽':'容器操作超时');
    let result;try{result=JSON.parse(r.stdout);}catch{throw Error('沙箱返回无效协议结果：'+cleanText(r.stderr).slice(0,1000));}
    if(!result.ok)throw Error(cleanText(result.summary??'沙箱操作失败'));return result;
  }
  async manifestFiles(){return validateFiles((await this.rpc({op:'manifest'})).files);}
  async enforceSize():Promise<void>{
    const r=await this.execute(['--entrypoint','du','-sk','/workspace'],undefined,undefined,10000);
    const kb=Number(r.stdout.split(/\s+/)[0]);
    if(r.code!==0||!Number.isFinite(kb))throw Error('无法核对工作卷大小');
    if(kb>1024*1024)throw Error('工作卷超过 1GiB，停止后续执行；可查看或清理，不是硬磁盘配额');
  }
  async hash(p:string):Promise<string|null>{return (await this.rpc({op:'hash',path:p})).hash;}
  async fingerprint():Promise<string>{return sha256(JSON.stringify(await this.manifestFiles()));}
  async tool(name:string,args:unknown,ctx:ToolContext):Promise<ToolResult>{
    if(name==='run'){
      const a=args as {command:string;cwd?:string;timeoutMs:number};
      const cwd=a.cwd??'.';if(cwd!=='.')validatePath(cwd);
      const script='cd "$1" || exit 1\n'+a.command;
      const r=await this.execute(['--entrypoint','/bin/sh','-c',script,'vastmind',cwd],undefined,ctx.signal,a.timeoutMs,'none',ctx.operationKey);
      await this.enforceSize();
      return {ok:r.code===0&&!r.oom&&!r.timedOut&&!ctx.signal?.aborted,status:r.timedOut?'timeout':r.code===0&&!r.oom&&!ctx.signal?.aborted?'ok':'error',exitCode:r.code,
        summary:cleanText(`${r.oom?'OOM 内存耗尽':r.timedOut?'超时，容器已终止':ctx.signal?.aborted?'已停止':`exit=${r.code}`}\n${r.stdout}\n${r.stderr}`).slice(0,30000)};
    }
    const r=await this.rpc({op:'tool',name,args},ctx.signal);
    return {ok:r.ok!==false,status:r.ok===false?'error':'ok',summary:cleanText(String(r.summary)).slice(0,30000),fileHash:r.fileHash};
  }
  async diff():Promise<string>{return cleanText((await this.rpc({op:'tool',name:'git',args:{subcommand:'diff',args:[]}})).summary).slice(0,100000);}
  async changes():Promise<{before:FileEntry|undefined;after:FileEntry|undefined;path:string}[]>{
    const before=new Map(this.manifest.baseline.map(f=>[f.path,f])),after=new Map((await this.manifestFiles()).map(f=>[f.path,f]));
    return [...new Set([...before.keys(),...after.keys()])].sort().filter(p=>before.get(p)?.hash!==after.get(p)?.hash).map(p=>({path:p,before:before.get(p),after:after.get(p)}));
  }
  async dependencies():Promise<string>{
    await this.check();
    // Explicit user command only. Ignore project npmrc and installation scripts.
    const r=await this.execute(['--entrypoint','/bin/sh','-c',
      'test -f package-lock.json || { echo "需要 package-lock.json"; exit 2; }; test ! -e .npmrc || { echo "拒绝项目 npmrc"; exit 2; }; touch /tmp/user-npmrc /tmp/global-npmrc; npm ci --ignore-scripts --userconfig=/tmp/user-npmrc --globalconfig=/tmp/global-npmrc --registry=https://registry.npmjs.org'],undefined,undefined,600000,'bridge');
    if(r.code!==0)throw Error(cleanText(r.stderr+'\n'+r.stdout).slice(-8000));return cleanText(r.stdout).slice(-8000);
  }
  async apply(undo=false,expectedFingerprint?:string):Promise<string>{
    await this.check();
    return new WorkspaceLock(path.join(this.home,'.vastmind','locks',sha256(this.row.origin).slice(0,12)+'.lock'),'sandbox-apply-'+this.row.session_id).withLock(async()=>{
      const m=this.manifest;
      if(undo){
        const op=m.operation;if(!op||op.state!=='applied')throw Error('没有已应用的改动可撤销');
        for(const p of Object.keys(op.after)){const abs=resolveSafe(this.row.origin,p);const hash=existsSync(abs)?sha256(readFileSync(abs)):null;if(hash!==op.after[p])throw Error('应用后文件已变化，不能撤销：'+p);}
        for(const [p,content] of Object.entries(op.before)){const abs=resolveSafe(this.row.origin,p);if(content===null){if(existsSync(abs))unlinkSync(abs);}else{mkdirSync(path.dirname(abs),{recursive:true});atomicWrite(abs,Buffer.from(content,'base64'));}}
        op.state='undone';this.update(m);return '已撤销本次应用';
      }
      if(m.operation?.state==='applied')throw Error('已经应用过，请先撤销或另建任务');
      if(m.operation?.state==='applying')throw Error('上次应用中断，请使用 sandbox recover 恢复原文件后重试');
      const exported=validateFiles((await this.rpc({op:'export'})).files,true);const final=new Map(exported.map(f=>[f.path,f]));
      if(expectedFingerprint && sha256(JSON.stringify(metadata(exported)))!==expectedFingerprint)throw Error('副本在确认后发生变化，请重新查看 diff 再应用');
      const original=new Map(m.baseline.map(f=>[f.path,f]));
      const changes=[...new Set([...original.keys(),...final.keys()])].sort().filter(p=>original.get(p)?.hash!==final.get(p)?.hash).map(p=>({path:p,before:original.get(p),after:final.get(p)}));
      const before:Record<string,string|null>={},after:Record<string,string|null>={};
      for(const c of changes){const abs=resolveSafe(this.row.origin,c.path);const b=existsSync(abs)?readFileSync(abs):null;if((b?sha256(b):undefined)!==c.before?.hash)throw Error('原项目存在冲突，未应用任何改动：'+c.path);before[c.path]=b?.toString('base64')??null;after[c.path]=final.get(c.path)?.hash??null;}
      m.operation={state:'applying',files:metadata(exported),before,after};this.update(m);
      for(const c of changes){const abs=resolveSafe(this.row.origin,c.path);const f=final.get(c.path);if(f){mkdirSync(path.dirname(abs),{recursive:true});atomicWrite(abs,Buffer.from(f.content!,'base64'));}else unlinkSync(abs);}
      m.operation.state='applied';this.update(m);return `已应用 ${changes.length} 个文件；可用 sandbox undo 撤销`;
    });
  }
  async recoverApply():Promise<string>{
    const m=this.manifest,op=m.operation;if(op?.state!=='applying')throw Error('没有中断的应用');
    return new WorkspaceLock(path.join(this.home,'.vastmind','locks',sha256(this.row.origin).slice(0,12)+'.lock'),'sandbox-recover').withLock(async()=>{
      for(const [p,b]of Object.entries(op.before)){const abs=resolveSafe(this.row.origin,p),cur=existsSync(abs)?sha256(readFileSync(abs)):null;const old=b===null?null:sha256(Buffer.from(b,'base64'));if(cur!==old&&cur!==op.after[p])throw Error('恢复发生冲突：'+p);}
      for(const [p,b]of Object.entries(op.before)){const abs=resolveSafe(this.row.origin,p);if(b===null){if(existsSync(abs))unlinkSync(abs);}else{mkdirSync(path.dirname(abs),{recursive:true});atomicWrite(abs,Buffer.from(b,'base64'));}}
      op.state='undone';this.update(m);return '已恢复应用前文件';
    });
  }
}

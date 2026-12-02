import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {execa} from 'execa';
import {randomUUID} from 'node:crypto';
import {Store} from '../storage/store.js';
import {createRedactor} from '../storage/redact.js';
import {DockerSandbox,docker,inputFiles,validateFiles,validatePath,type FileEntry} from '../sandbox/docker.js';
import {sha256,atomicWrite} from '../tools/fsutil.js';
import {runAgent} from '../core/loop.js';
import {OpenAIClient} from '../model/openai.js';
import type {ModelClient,ModelRequest} from '../model/types.js';
import {loadConfig} from '../cli/config.js';
import {modelProblems} from '../cli/task.js';
import {judge} from '../eval/judge.js';
import {hashTree} from '../eval/fsx.js';
import type {Task} from '../eval/loadTasks.js';
import type {RunRecord} from '../eval/runner.js';
import type {Candidate,RsiStore} from './store.js';
import {resolveSafe} from '../workspace/safePath.js';
import {buildArtifactHash} from './release.js';

const root=process.env.VASTMIND_CONTROLLER_ROOT??fileURLToPath(new URL('../..',import.meta.url));
export const allowedSource=(p:string)=>/^src\/(?:context\/(?!instructions)|tools\/(?:read|search|patch|write|todo)|core\/(?:loop|readTracker))[^/]*\.ts$/.test(p);
const codeFiles=(files:FileEntry[])=>files.filter(f=>f.path.startsWith('src/')||['package.json','package-lock.json','tsconfig.json'].includes(f.path));
export const codeHash=(files:FileEntry[])=>sha256(JSON.stringify(codeFiles(files).map(({path,hash})=>({path,hash})).sort((a,b)=>a.path.localeCompare(b.path))));
export function validateSourceChanges(base:FileEntry[],next:FileEntry[]):string[]{
  const a=new Map(codeFiles(base).map(f=>[f.path,f.hash])),b=new Map(next.map(f=>[f.path,f.hash]));
  const changed=[...new Set([...a.keys(),...b.keys()])].filter(p=>a.get(p)!==b.get(p));
  for(const p of changed)if(!allowedSource(p))throw Error('候选修改了保护文件：'+p);
  if(!changed.length)throw Error('候选没有源码改动');return changed;
}
function writeFiles(dir:string,files:FileEntry[]){fs.mkdirSync(dir,{recursive:true});for(const f of files){validatePath(f.path);if(f.content===undefined)throw Error('缺少文件内容');const b=Buffer.from(f.content,'base64');if(sha256(b)!==f.hash)throw Error('文件校验失败');const dest=resolveSafe(dir,f.path);fs.mkdirSync(path.dirname(dest),{recursive:true});atomicWrite(dest,b);}}
export function snapshotSource(dir:string,from=root){const files=codeFiles(inputFiles(from));writeFiles(dir,files);return files;}
export function sourceModel(home:string):ModelClient{
  const cfg=loadConfig(root,{},home),errors=modelProblems(cfg,process.env);if(errors.length)throw Error(errors.join('\n'));
  return new OpenAIClient({baseUrl:cfg.model.baseUrl!,model:cfg.model.name!,apiKey:process.env.VASTMIND_API_KEY!,temperature:0,maxRetries:0});
}
function sandboxDb(rs:RsiStore,c:Candidate){return Store.open(path.join(rs.path(c.id),'source-sandbox.db'),createRedactor());}
export async function sourceBuild(rs:RsiStore,c:Candidate,model:ModelClient|undefined,signal:AbortSignal,out:(s:string)=>void,manual?:string){
  const dir=rs.path(c.id),baseline=path.join(dir,'baseline'),candidate=path.join(dir,'candidate');
  if(!fs.existsSync(baseline))snapshotSource(baseline);
  const base=inputFiles(baseline);if(c.baseCodeHash&&c.baseCodeHash!==codeHash(base))throw Error('基线副本变化');c.baseCodeHash=codeHash(base);
  const db=sandboxDb(rs,c);let sb:DockerSandbox|undefined;
  try{
    if(c.codeSession){sb=DockerSandbox.find(db,c.codeSession,rs.home);if(!sb)throw Error('源码沙箱记录丢失');await sb.check();await sb.stop();}
    else {const sid=db.createSession({workspaceRoot:baseline,task:c.goal,mode:'acceptEdits'});c.codeSession=sid;rs.save(c);sb=await DockerSandbox.create(db,sid,baseline,rs.home);}
    if(sb.row.image!==c.image)throw Error('镜像版本变化');
    if(manual){
      const files=codeFiles(inputFiles(manual));validateSourceChanges(base,files);
      const present=new Set(files.map(f=>f.path));if(base.some(f=>!present.has(f.path)))throw Error('手动候选暂不支持删除基线文件');
      for(const f of files.filter(f=>base.find(b=>b.path===f.path)?.hash!==f.hash))await sb.tool('write',{path:f.path,content:Buffer.from(f.content!,'base64').toString('utf8'),overwrite:true},{workspaceRoot:baseline,hasGit:true,outputDir:dir,signal});
    }else{
      if(!model)throw Error('需要模型配置');
      const result=await runAgent({model,systemPrompt:'你正在修改 VastMind 自身 TypeScript 源码。目标由用户指定。工作区是 Linux Docker 副本，使用相对路径。先读后改，只修改允许范围，不读取评测题目。不要运行 npm install，也不要改权限、判分、RSI、依赖和数据库。允许范围：src/context（除 instructions.ts），src/tools/read.ts/search.ts/patch.ts/write.ts/todo.ts，src/core/loop.ts/readTracker.ts。完成后说明改动，由控制器编译与评测。',
        task:c.goal,ctx:{workspaceRoot:baseline,hasGit:true,outputDir:dir,sandbox:sb,signal,sessionId:c.id},policy:{mode:'acceptEdits',allow:[],deny:['run']},approve:async()=>false,maxSteps:30,budget:{maxTokens:200000,maxMinutes:15},
        onEvent:e=>{if(e.type==='text_delta')out(e.text);if(e.type==='tool_started')out(`\n源码工具：${e.name}\n`);}});
      if(['error','aborted','blocked'].includes(result.status))throw Error(result.summary);
    }
    const files=validateFiles((await sb.rpc({op:'export'},signal)).files,true);
    const changes=validateSourceChanges(base,files);c.candidateHash=codeHash(files);rs.save(c);
    out('\n源码改动：\n'+changes.join('\n')+'\n');
    atomicWrite(path.join(dir,'changes.patch'),await sb.diff());writeFiles(candidate,codeFiles(files));
    out('安装锁定依赖（公开 npm，忽略安装脚本），随后断网编译…\n');await sb.dependencies();
    const build=await sb.execute(['--entrypoint','/bin/sh','-c','npm run build'],undefined,signal,120000);
    if(build.code!==0)throw Error('候选编译失败：'+build.stdout+'\n'+build.stderr);
    if(codeHash(validateFiles((await sb.rpc({op:'export'},signal)).files,true))!==c.candidateHash)throw Error('编译后源码变化');
    const artifacts=(await sb.rpc({op:'artifacts'},signal)).files as FileEntry[];
    for(const f of artifacts)if(!f.path.startsWith('dist/')||f.path.includes('..'))throw Error('非法编译产物');
    writeFiles(candidate,artifacts);c.buildHash=buildArtifactHash(candidate);
    // Compile baseline with the same locked dependencies in another isolated volume.
    const bid=db.createSession({workspaceRoot:baseline,task:'RSI baseline compile',mode:'default'});const bs=await DockerSandbox.create(db,bid,baseline,rs.home);
    try{await bs.dependencies();const r=await bs.execute(['--entrypoint','/bin/sh','-c','npm run build'],undefined,signal,120000);if(r.code!==0)throw Error('基线编译失败：'+r.stderr+r.stdout);writeFiles(baseline,(await bs.rpc({op:'artifacts'},signal)).files);c.baseBuildHash=buildArtifactHash(baseline);}finally{await bs.clean();}
    c.state='checked';rs.save(c);out('基线和候选已在 Linux 沙箱编译。下一步 evaluate --dry-run。\n');
  }finally{db.close();}
}

// Candidate receives no credentials. Model requests cross this framed stdin/stdout bridge;
// the trusted host bounds requests, forwards them and counts API usage itself.
const bridge=`import {createInterface} from 'node:readline';
import {runAgent} from '/workspace/dist/core/loop.js';
import {buildSystemPrompt} from '/workspace/dist/context/prompt.js';
const lines=createInterface({input:process.stdin});let wake;let queue=[];
lines.on('line',l=>{const q=JSON.parse(l);if(wake){const w=wake;wake=null;w(q);}else queue.push(q);});
const next=()=>queue.length?Promise.resolve(queue.shift()):new Promise(r=>wake=r);
const job=await next();
const model={async *stream(req){const {signal,...data}=req;console.log(JSON.stringify({type:'request',data}));for(;;){const event=await next();if(event.type==='bridge_error')throw Error(event.message);yield event;if(event.type==='message_done')break;}}};
const result=await runAgent({model,systemPrompt:buildSystemPrompt({workspaceRoot:'/workspace/task',hasGit:false,platform:'linux',mode:'acceptEdits',instructions:{sources:[],text:'',warnings:[]}}),task:job.prompt,ctx:{workspaceRoot:'/workspace/task',hasGit:false,outputDir:'/tmp/output'},policy:{mode:'acceptEdits',allow:job.allow,deny:[]},approve:async()=>false,maxSteps:job.maxSteps,budget:{maxTokens:job.maxTokens,maxMinutes:job.maxMinutes}});
console.log(JSON.stringify({type:'result',data:{status:result.status,summary:result.summary,steps:result.steps,changedFiles:result.changedFiles,checks:result.checks,messages:result.messages}}));process.exit(0);
`;

export async function sourceRun(task:Task,repeat:number,rs:RsiStore,c:Candidate,side:'base'|'candidate',model:ModelClient,signal:AbortSignal):Promise<RunRecord>{
  const local=new AbortController();signal=AbortSignal.any([signal,local.signal]);
  const dir=path.join(rs.path(c.id),task.split,side,`${task.id}-${repeat}`);fs.mkdirSync(dir,{recursive:true});
  const codeDir=path.join(rs.path(c.id),side==='base'?'baseline':'candidate');
  const db=Store.open(path.join(dir,'sandbox.db'),createRedactor());let sb:DockerSandbox|undefined;
  const usage={inputTokens:0,outputTokens:0};const started=Date.now();
  try{
    const sid=db.createSession({workspaceRoot:codeDir,task:task.prompt,mode:'default'});sb=await DockerSandbox.create(db,sid,codeDir,rs.home);
    await sb.dependencies();
    const scripts=fs.readdirSync(path.join(codeDir,'dist'),{recursive:true}).filter(p=>typeof p==='string'&&p.endsWith('.js')) as string[];
    await sb.rpc({op:'artifactBatch',files:scripts.map(p=>{const content=fs.readFileSync(path.join(codeDir,'dist',p));return{path:'dist/'+p.replace(/\\/g,'/'),content:content.toString('base64'),hash:sha256(content)};})},signal);
    await sb.rpc({op:'artifactWrite',path:'rsi-bridge.mjs',content:bridge},signal);
    const initialFiles=fs.existsSync(task.repoDir)?inputFiles(task.repoDir):[];
    await sb.rpc({op:'taskImport',files:initialFiles},signal);
    const name='vm-rsi-'+randomUUID();
    const created=await docker(['create','--name',name,'--label','vastmind.owner=cli','--label',`vastmind.session=${sid}`,'--network','none','--cpus','2','--memory','2g','--memory-swap','2g','--pids-limit','256','--cap-drop','ALL','--security-opt','no-new-privileges','--read-only','--user','1000:1000','--tmpfs','/tmp:rw,nosuid,nodev,size=268435456,mode=1777','--mount',`type=volume,src=${sb.row.volume},dst=/workspace`,'--env','HOME=/tmp','-i','--entrypoint','node',c.image,'/workspace/rsi-bridge.mjs']);
    if(created.exitCode!==0)throw Error(created.stderr);
    const child=execa('docker',['start','-ai',name],{stdin:'pipe',stdout:'pipe',stderr:'pipe',reject:false,windowsHide:true,maxBuffer:1024*1024});
    child.stderr?.resume();
    let final:any;let requests=0;let error:string|undefined;
    const stop=()=>{void docker(['kill',name]).catch(()=>{});};signal.addEventListener('abort',stop,{once:true});
    if(signal.aborted)stop();
    const timer=setTimeout(()=>local.abort(),(task.limits.maxMinutes*60+60)*1000);
    const reader=createInterface({input:child.stdout!});
    child.stdin!.write(JSON.stringify({prompt:task.prompt,allow:task.allowCommands,...task.limits})+'\n');
    try{
      for await(const line of reader){
        if(line.length>2*1024*1024)throw Error('候选协议行过长');const event=JSON.parse(line);
        if(event.type==='request'){
          if(++requests>task.limits.maxSteps||usage.inputTokens+usage.outputTokens>=task.limits.maxTokens)throw Error('可信控制器预算已耗尽');
          const req=event.data as ModelRequest;if(typeof req.system!=='string'||!Array.isArray(req.messages)||!Array.isArray(req.tools))throw Error('候选模型请求格式错误');
          for await(const e of model.stream({...req,signal})){
            if(e.type==='message_done'&&e.usage){usage.inputTokens+=e.usage.inputTokens;usage.outputTokens+=e.usage.outputTokens;}
            child.stdin!.write(JSON.stringify(e)+'\n');
          }
        }else if(event.type==='result'){if(final)throw Error('重复候选结果');final=event.data;}
        else throw Error('未知候选协议消息');
      }
      await child;
    }catch(e){error=e instanceof Error?e.message:String(e);stop();await child;}finally{clearTimeout(timer);signal.removeEventListener('abort',stop);}
    if(error)throw Error(error);if(!final)throw Error('候选进程没有完整结果');
    const files=validateFiles((await sb.rpc({op:'taskExport'},signal)).files,true);const work=path.join(dir,'final');writeFiles(work,files);
    const initial=Object.fromEntries(initialFiles.map(f=>[f.path,f.hash]));
    const jr=await judge(task,{finalDir:work,initial,answer:JSON.stringify(final.messages??final.summary),agentStatus:final.status,scratchDir:path.join(dir,'judge'),executeCommand:async(argv,cwd,timeoutMs)=>{
      const jid=db.createSession({workspaceRoot:cwd,task:'外部可信判分',mode:'default'});const js=await DockerSandbox.create(db,jid,cwd,rs.home);
      try{const quote=(s:string)=>"'"+s.replace(/'/g,"'\\''")+"'";const r=await js.tool('run',{command:argv.map(quote).join(' '),timeoutMs},{workspaceRoot:cwd,hasGit:false,outputDir:dir,signal});return{exitCode:r.exitCode??null,output:r.summary,timedOut:r.status==='timeout'};}finally{await js.clean();}
    }});
    const hashes=hashTree(work);
    const record:RunRecord={taskId:task.id,type:task.type,split:task.split,repeat,result:jr.error?'judge_error':jr.pass?'pass':'fail',falseClaim:final.status==='completed'&&!jr.pass,summary:String(final.summary).slice(0,2000),steps:requests,usage,elapsedMs:Date.now()-started,changedFiles:[...new Set([...Object.keys(initial),...Object.keys(hashes)])].filter(p=>initial[p]!==hashes[p]),checks:[],deniedCommands:[],runDir:dir,judge:jr,judgePass:jr.pass,agentStatus:final.status};
    const redact=createRedactor([process.env.VASTMIND_API_KEY]);atomicWrite(path.join(dir,'result.json'),redact(JSON.stringify(record,null,2)));return record;
  }finally{if(sb)await sb.clean();db.close();}
}

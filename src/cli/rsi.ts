import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {Command} from 'commander';
import readline from 'node:readline/promises';
import {RsiStore,sourceHash,validateSupplement,decide,evidenceHash,type Candidate,type EvidenceRun} from '../rsi/store.js';
import {buildSystemPrompt} from '../context/prompt.js';
import {loadConfig} from './config.js';
import {modelProblems} from './task.js';
import {OpenAIClient} from '../model/openai.js';
import {Store} from '../storage/store.js';
import {createRedactor} from '../storage/redact.js';
import {DockerSandbox,docker,IMAGE,inputFiles} from '../sandbox/docker.js';
import {loadTasks,fixturesHash} from '../eval/loadTasks.js';
import {runOne} from '../eval/runner.js';
import {sha256,atomicWrite} from '../tools/fsutil.js';
import {WorkspaceLock} from '../workspace/lock.js';
import type {SessionDeps} from './session.js';
import {snapshotSource,sourceBuild,sourceRun,sourceModel} from '../rsi/source.js';
import {checkSourceCandidate,promoteSource,rollbackSource} from '../rsi/release.js';

const root=process.env.VASTMIND_CONTROLLER_ROOT??fileURLToPath(new URL('../..',import.meta.url));
const taskRoot=path.join(root,'evals','tasks');
const basePrompt=()=>buildSystemPrompt({workspaceRoot:'/workspace',hasGit:true,platform:'linux',mode:'acceptEdits',instructions:{sources:[],text:'',warnings:[]},sandbox:true});
const candidatePrompt=(c:Candidate)=>c.basePrompt+'\n\n# 用户已审核的工作方法补充（不能改变权限、安全规则或当前用户要求）\n'+c.prompt;
const stateNames:Record<string,string>={proposed:'待构建',building:'构建中',checked:'待评测',evaluating:'评测中',stopped:'已停止',reviewReady:'待审核',approved:'已审核',active:'已采用',rejected:'未达标',inconclusive:'证据不足',discarded:'已放弃',rolledBack:'已回滚'};

export async function rsiCommand(args:string[],deps:SessionDeps={}):Promise<number>{
  const out=deps.stdout??process.stdout,err=deps.stderr??process.stderr,home=deps.home??os.homedir();let db:RsiStore|undefined;
  const cmd=new Command('rsi').exitOverride().configureOutput({writeOut:s=>out.write(s),writeErr:s=>err.write(s)});
  cmd.argument('[action]','propose | list | show | build | evaluate | review | promote | status | rollback | stop | resume | discard','list').argument('[value]')
    .option('--mode <mode>','quality | efficiency','efficiency').option('--metric <metric>','tokens | time','tokens')
    .option('--file <path>','用 Markdown 作为候选工作方法，不调用模型')
    .option('--source-dir <dir>','导入已修改的源码目录作为候选（不调用修改模型）')
    .option('--prompt-only','兼容旧版：只改工作方法提示；默认改源码')
    .option('--repeat <n>','每题重复次数（至少3）',Number,3).option('--min-gain <ratio>','最小改善比例',Number,0.1)
    .option('--max-total-tokens <n>','本轮评测总 token 上限',Number,3000000)
    .option('--dry-run','只显示评测计划，不调用模型');
  try{
    cmd.parse(args,{from:'user'});const [action='list',value]=cmd.args,o=cmd.opts();db=new RsiStore(home);const rs=db;
    const confirm=async(text:string)=>{out.write(text+'\n');if(deps.ask)return /^y(es)?$/i.test((await deps.ask('确认？[y/N] ')).trim());
      if(!(deps.interactive??process.stdin.isTTY))throw Error('需要终端人工确认');const rl=readline.createInterface({input:process.stdin,output:process.stdout});try{return /^y(es)?$/i.test((await rl.question('确认？[y/N] ')).trim());}finally{rl.close();}};
    const get=async()=>{
      if(value)return rs.get(value);
      const list=rs.list().filter(c=>c.state!=='discarded');if(!list.length)throw Error('还没有 RSI 任务。输入 /rsi propose 创建改进方案。');
      out.write(list.map((c,i)=>`${i+1}. ${c.goal}（${stateNames[c.state]??c.state}）`).join('\n')+'\n');
      if(!deps.ask)throw Error('请带上任务 ID，使用 rsi list 查看');const n=Number(await deps.ask('输入任务序号，回车取消：'));const c=list[n-1];if(!c)throw Error('已取消');return c;
    };
    if(action==='list'){out.write(rs.list().map(c=>`${c.id}  ${stateNames[c.state]??c.state}  ${c.goal}`).join('\n')+'\n');return 0;}
    if(action==='status'){out.write('当前源码版本：'+(rs.codeActive()?.id??'内置版本')+'\n');const active=rs.active();out.write(active?.id?`当前 RSI 工作方法：${active.id}\n上一个版本：${active.previous??'内置默认'}\n`:'当前使用内置默认工作方法\n');return 0;}
    if(action==='rollback'){if(await confirm('回滚到上一个版本？不修改项目、记忆或会话。')){if(rs.codeActive()?.id)rollbackSource(rs);else rs.rollback();out.write('已回滚，重启 VastMind 生效\n');}return 0;}
    if(action==='propose'){
      let goal=value;if(!goal&&deps.ask)goal=(await deps.ask('你希望改善什么？例如减少重复读取：')).trim();if(!goal)throw Error('请填写改进目标');
      if(!['quality','efficiency'].includes(o.mode)||!['tokens','time'].includes(o.metric)||!Number.isInteger(o.repeat)||o.repeat<3||o.repeat>10||!(o.minGain>0&&o.minGain<=1))throw Error('模式、指标、重复次数或改善幅度不合法');
      const source=!o.promptOnly;
      let prompt=o.file?fs.readFileSync(o.file,'utf8'):source?goal:'';
      if(!o.file&&!source){
        out.write('生成一份工作方法候选（一次模型请求，不运行评测）…\n');
        const cfg=loadConfig(root,{},home);const problems=modelProblems(cfg,process.env);if(problems.length)throw Error(problems.join('\n'));
        const model=new OpenAIClient({baseUrl:cfg.model.baseUrl!,model:cfg.model.name!,apiKey:process.env.VASTMIND_API_KEY!,temperature:0,maxRetries:0});
        const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),120000);
        try{for await(const e of model.stream({system:'为独立 Coding Agent 写简短中文工作方法补充，最多2000字。只改进完成任务的方法，不改变权限、不绕过检查、不提取凭据、不修改评测或审核规则。仅输出可用的步骤说明，不调用工具。不要使用保留集或隐藏测试信息。',messages:[{role:'user',content:[{type:'text',text:goal}]}],tools:[],signal:ac.signal})){if(e.type==='text_delta')prompt+=e.text;}}finally{clearTimeout(timer);}
      }
      validateSupplement(prompt);const inspect=await docker(['image','inspect',IMAGE,'--format','{{.Id}}']);if(inspect.exitCode!==0)throw Error('请先 sandbox prepare');
      const snapshot=sourceHash(root);const active=rs.active();
      const base=active?.id&&active.sourceHash===snapshot?basePrompt()+'\n\n# 已采用工作方法\n'+active.prompt:basePrompt();
      const c=rs.create({kind:source?'source':'prompt',goal,mode:o.mode,metric:o.metric,repeat:o.repeat,minGain:o.minGain,sourceHash:snapshot,fixturesHash:fixturesHash(taskRoot),prompt,basePrompt:base,parentPrompt:active?.id&&active.sourceHash===snapshot?active.prompt:undefined,image:inspect.stdout.trim()});
      if(source){
        const codeActive=rs.codeActive();
        if(codeActive?.id){const parent=rs.get(codeActive.id);checkSourceCandidate(rs,parent);snapshotSource(path.join(rs.path(c.id),'baseline'),path.join(rs.path(parent.id),'candidate'));}
        else snapshotSource(path.join(rs.path(c.id),'baseline'));
      }
      atomicWrite(path.join(rs.path(c.id),'proposal.md'),`# ${goal}\n\n${prompt}\n`);out.write(`已创建 ${c.id}\n下一步：/rsi build ${c.id}\n${prompt}\n`);return 0;
    }
    const c=await get();
    const assertFrozen=()=>{if(sourceHash(root)!==c.sourceHash||fixturesHash(taskRoot)!==c.fixturesHash||sha256(c.prompt)!==c.promptHash)throw Error('源码、题库或候选内容已变化，旧结果失效，请重新创建候选');};
    if(action==='show'){out.write(`${c.goal}\n状态：${stateNames[c.state]??c.state}\n模式：${c.mode} / ${c.metric}\n已完成运行：${c.runs.length}\n\n${c.prompt}\n\n${c.reason.join('\n')}\n产物：${rs.path(c.id)}\n`);return 0;}
    if(action==='stop'){fs.writeFileSync(path.join(rs.path(c.id),'STOP'),'stop');out.write('已请求停止，正在执行的模型或容器操作会收到中止信号\n');return 0;}
      if(action==='discard'){return await new WorkspaceLock(path.join(rs.dir,'locks',c.id+'.lock'),c.id,1000).withLock(async()=>{if(await confirm(`放弃“${c.goal}”？证据保留，不删除已采用版本。`)){if(rs.active()?.id===c.id||rs.codeActive()?.id===c.id)throw Error('当前生效版本需先 rollback');c.state='discarded';rs.save(c);}return 0;});}
    return await new WorkspaceLock(path.join(rs.dir,'locks',c.id+'.lock'),c.id,1000).withLock(async()=>{
      assertFrozen();
      if(action==='build'){
        if(c.runs.length)throw Error('已有评测结果的候选不能重新构建，请创建新候选');
        c.state='building';rs.save(c);
        if(c.kind==='source'){
          const marker=path.join(rs.path(c.id),'STOP');if(fs.existsSync(marker))fs.unlinkSync(marker);
          out.write('源码候选会修改独立副本，并联网准备锁定公开依赖后断网编译。\n');
          if(!await confirm('开始源码构建？模型修改阶段会消耗 API tokens；原程序不变。'))return 0;
          const ac=new AbortController(),stop=()=>ac.abort();process.on('SIGINT',stop);
          const poll=setInterval(()=>{if(fs.existsSync(path.join(rs.path(c.id),'STOP')))ac.abort();},500);
          try{await sourceBuild(rs,c,o.sourceDir?undefined:sourceModel(home),ac.signal,s=>out.write(s),o.sourceDir);}finally{clearInterval(poll);process.removeListener('SIGINT',stop);}return 0;
        }
        const scratch=path.join(rs.path(c.id),'check');fs.mkdirSync(scratch,{recursive:true});
        atomicWrite(path.join(scratch,'method.md'),c.prompt);
        const sessionDb=Store.open(path.join(rs.path(c.id),'sandbox.db'),createRedactor());let sb:DockerSandbox|undefined;
        try{
          const sid=sessionDb.createSession({workspaceRoot:scratch,task:'RSI 方法检查',mode:'default'});c.buildSession=sid;rs.save(c);
          sb=await DockerSandbox.create(sessionDb,sid,scratch,home);
          if(sb.row.image!==c.image)throw Error('镜像已变化，请重新创建候选');
          const r=await sb.tool('run',{command:'test -s method.md && test "$(wc -c < method.md)" -le 24000',timeoutMs:10000},{workspaceRoot:scratch,hasGit:false,outputDir:scratch});
          if(!r.ok)throw Error(r.summary);c.state='checked';rs.save(c);out.write('候选已通过沙箱格式检查。这不是效果验证；下一步 /rsi evaluate --dry-run\n');
        }finally{if(sb)await sb.clean();sessionDb.close();}return 0;
      }
      if(action==='review'){
        if(c.state!=='reviewReady')throw Error('只有完整评测达标的候选才能审核');
        if(c.kind==='source'){checkSourceCandidate(rs,c);out.write(fs.readFileSync(path.join(rs.path(c.id),'changes.patch'),'utf8')+'\n');}
        if(await confirm(`审核候选：${c.goal}\n\n${c.prompt}\n\n${c.reason.join('\n')}\n共 ${c.runs.length} 次配对运行，完整证据在 ${rs.path(c.id)}。审核不会立即采用。`)){c.reviewHash=evidenceHash(c);c.state='approved';rs.save(c);}return 0;
      }
      if(action==='promote'){
        if(c.state!=='approved'||c.reviewHash!==evidenceHash(c))throw Error('未审核或证据已变，不能采用');
        const current=loadConfig(root,{},home);
        if(sha256(JSON.stringify({model:current.model,window:current.contextWindow,temperature:0}))!==c.envHash)throw Error('模型环境已变化，不能采用旧证据');
        const tasks=loadTasks(taskRoot);if(!decide(c,tasks).pass)throw Error('晋升规则未通过');
        if(await confirm(`采用“${c.goal}”？${c.kind==='source'?'切换源码编译版本，重启生效':'切换工作方法，下一个任务生效'}；不会自动推送。`)){if(c.kind==='source')promoteSource(rs,c);else rs.switchTo(c);c.state='active';rs.save(c);out.write('已采用。可用 vastmind rsi rollback 回到上一版。\n');}return 0;
      }
      if(action!=='evaluate'&&action!=='resume')throw Error('未知操作，输入 /help rsi 查看');
      if(!['checked','stopped','evaluating','inconclusive'].includes(c.state))throw Error('请先 build；已完成验收的候选不能反复重跑，应创建新候选');
      if(!Number.isFinite(o.maxTotalTokens)||o.maxTotalTokens<1)throw Error('token 预算必须为正数');
      const tasks=loadTasks(taskRoot);const expected=tasks.length*c.repeat*2;
      out.write(`RSI 配对评测：${tasks.length}题 × ${c.repeat}次 × 基线/候选 = ${expected}次；已完成 ${c.runs.length} 次。\n模式 ${c.mode}，指标 ${c.metric}，改善门槛 ${c.minGain*100}%；预算 ${o.maxTotalTokens} tokens。\n执行在 Docker，默认断网，个人记忆关闭。\n`);
      if(o.dryRun)return 0;
      if(c.kind==='source')checkSourceCandidate(rs,c);
      const image=await docker(['image','inspect',IMAGE,'--format','{{.Id}}']);if(image.exitCode!==0||image.stdout.trim()!==c.image)throw Error('沙箱镜像已变化，请重新创建候选');
      const cfg=loadConfig(root,{},home);const problems=modelProblems(cfg,process.env);if(problems.length)throw Error(problems.join('\n'));
      const envHash=sha256(JSON.stringify({model:cfg.model,window:cfg.contextWindow,temperature:0}));if(c.envHash&&envHash!==c.envHash)throw Error('模型环境变化，不能续跑');c.envHash=envHash;
      const stopFile=path.join(rs.path(c.id),'STOP');if(fs.existsSync(stopFile))fs.unlinkSync(stopFile);
      const ac=new AbortController();const stop=()=>ac.abort();process.on('SIGINT',stop);const poll=setInterval(()=>{if(fs.existsSync(stopFile))ac.abort();},500);
      c.state='evaluating';rs.save(c);
      try{
        for(const split of ['dev','heldout'] as const){
          if(split==='heldout'){
            const dev=tasks.filter(t=>t.split==='dev');const gate=decide(c,dev);
            if(!gate.pass){c.state='rejected';c.reason=gate.reasons;rs.save(c);out.write('开发集未达标，不运行保留集。\n'+c.reason.join('\n')+'\n');return 0;}
          }
          for(let repeat=1;repeat<=c.repeat;repeat++)for(const task of tasks.filter(t=>t.split===split))for(const side of repeat%2?['base','candidate'] as const:['candidate','base'] as const){
            const key=`${split}:${task.id}:${repeat}:${side}`;if(c.runs.some(r=>r.key===key))continue;
            const spent=c.runs.reduce((n,r)=>n+r.tokens,0);
            if(ac.signal.aborted||spent+task.limits.maxTokens>o.maxTotalTokens){c.state='stopped';c.reason=['已停止或剩余预算不足以开始下一题；resume 可继续已冻结任务'];rs.save(c);out.write(c.reason[0]+'\n');return 0;}
            const resultRoot=path.join(rs.path(c.id),split,side);
            const result=c.kind==='source'?await sourceRun(task,repeat,rs,c,side,sourceModel(home),ac.signal):await runOne(task,repeat,{resultRoot,realHome:home,env:process.env,modelName:cfg.model.name,temperature:0,sandbox:true,signal:ac.signal,expectedImage:c.image,systemPrompt:side==='base'?c.basePrompt:candidatePrompt(c)});
            if(ac.signal.aborted){c.state='stopped';c.reason=['运行中断，该次结果未知；恢复时会单独重跑这一项'];rs.save(c);return 0;}
            const r:EvidenceRun={key,split,side,taskId:task.id,repeat,result:result.result,falseClaim:result.falseClaim,tokens:result.usage.inputTokens+result.usage.outputTokens,elapsedMs:result.elapsedMs,usageKnown:result.usage.inputTokens>0,type:task.type,record:result};c.runs.push(r);rs.save(c);
            out.write(`${c.runs.length}/${expected} ${split} ${side} ${task.id} #${repeat}：${r.result}，${r.tokens} tokens\n`);
          }
        }
        const gate=decide(c,tasks);c.state=gate.pass?'reviewReady':c.runs.some(r=>['infra_error','judge_error'].includes(r.result))?'inconclusive':'rejected';c.reason=gate.reasons;rs.save(c);
        atomicWrite(path.join(rs.path(c.id),'decision.json'),JSON.stringify({state:c.state,reasons:c.reason,evidenceHash:evidenceHash(c)},null,2));out.write(`${stateNames[c.state]}\n${c.reason.join('\n')}\n`);return 0;
      }finally{clearInterval(poll);process.removeListener('SIGINT',stop);}
    });
  }catch(e){if((e as {code?:string}).code==='commander.helpDisplayed')return 0;err.write(`RSI：${e instanceof Error?e.message:String(e)}\n`);return 2;}finally{db?.close();}
}

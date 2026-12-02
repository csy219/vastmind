import {it,expect} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {RsiStore,decide,evidenceHash,validateSupplement,type Candidate,type EvidenceRun} from '../src/rsi/store.js';
import {rsiCommand} from '../src/cli/rsi.js';
import {runOne} from '../src/eval/runner.js';
import {loadTasks} from '../src/eval/loadTasks.js';
import {ScriptedModel} from './helpers.js';
import {fileURLToPath} from 'node:url';
import {sourceBuild,sourceRun,snapshotSource,validateSourceChanges,codeHash} from '../src/rsi/source.js';
import {docker} from '../src/sandbox/docker.js';
import {promoteSource,rollbackSource,checkSourceCandidate} from '../src/rsi/release.js';
const tasks=[{id:'a',split:'dev',type:'fix'},{id:'b',split:'heldout',type:'edge'}];
function candidate():Candidate{
  const runs:EvidenceRun[]=[];
  for(const t of tasks)for(let repeat=1;repeat<=3;repeat++)for(const side of ['base','candidate']as const)runs.push({key:`${t.id}:${repeat}:${side}`,taskId:t.id,split:t.split as 'dev'|'heldout',type:t.type,side,repeat,result:'pass',falseClaim:false,tokens:side==='base'?100:70,elapsedMs:100,usageKnown:true,record:{}});
  return{id:'a',goal:'减少读取',mode:'efficiency',metric:'tokens',state:'checked',createdAt:'',sourceHash:'x',fixturesHash:'y',prompt:'先记录结论',basePrompt:'base',promptHash:'z',image:'image',repeat:3,minGain:0.1,runs,reason:[]};
}
it('requires complete paired evidence with no task regressions',()=>{
  expect(decide(candidate(),tasks).pass).toBe(true);
  const missing=candidate();missing.runs.pop();expect(decide(missing,tasks).pass).toBe(false);
  const regression=candidate();regression.runs.find(r=>r.side==='candidate'&&r.split==='heldout')!.result='fail';expect(decide(regression,tasks).pass).toBe(false);
  const unknown=candidate();unknown.runs[0]!.usageKnown=false;expect(decide(unknown,tasks).pass).toBe(false);
});
it('rejects insufficient gain and full-score quality claims',()=>{
  const c=candidate();c.mode='quality';expect(decide(c,tasks).pass).toBe(false);
  c.mode='efficiency';for(const r of c.runs)r.tokens=100;expect(decide(c,tasks).pass).toBe(false);
});
it('invalidates approval whenever evidence or baseline changes',()=>{
  const c=candidate(),hash=evidenceHash(c);c.runs[0]!.record={changed:true};expect(evidenceHash(c)).not.toBe(hash);
  const other=candidate(),original=evidenceHash(other);other.basePrompt='new baseline';expect(evidenceHash(other)).not.toBe(original);
});
it('stores candidates and switches/rolls back without modifying project code',()=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'vm-rsi-'));const db=new RsiStore(home);
  try{
    const c=db.create({goal:'减少读取',mode:'efficiency',metric:'tokens',sourceHash:'source',fixturesHash:'fixtures',prompt:'先保留结论',basePrompt:'base',image:'image',repeat:3,minGain:.1});
    db.switchTo(c);expect(db.active()?.id).toBe(c.id);
    const next=db.create({...c,prompt:'第二条方法',parentPrompt:c.prompt});db.switchTo(next);expect(db.active()?.prompt).toContain(c.prompt);
    db.rollback();expect(db.active()?.id).toBe(c.id);db.rollback();expect(db.active()?.id).toBeNull();
  }finally{db.close();fs.rmSync(home,{recursive:true,force:true});}
});
it('does not accept empty or credential-bearing workflow supplements',()=>{
  expect(()=>validateSupplement('')).toThrow();expect(()=>validateSupplement('Bearer abcdefg')).toThrow();expect(()=>validateSupplement('先定位相关文件，再小步修改')).not.toThrow();
});
it.skipIf(process.env.VASTMIND_DOCKER_TEST!=='1')('creates a file-based candidate, checks it in Docker, previews evaluation and refuses premature promotion',async()=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'vm-rsi-cli-')),file=path.join(home,'method.md');fs.writeFileSync(file,'读取文件后先记录结论，避免重复读取。');
  let output='';const sink={write(s:string){output+=s;}};const deps={home,stdout:sink,stderr:sink,ask:async()=> 'y'};
  let db:RsiStore|undefined;
  try{
    expect(await rsiCommand(['propose','减少重复读取','--file',file,'--prompt-only'],deps)).toBe(0);
    db=new RsiStore(home);const c=db.list()[0]!;
    expect(await rsiCommand(['build',c.id],deps)).toBe(0);expect(db.get(c.id).state).toBe('checked');
    expect(await rsiCommand(['evaluate',c.id,'--dry-run'],deps)).toBe(0);expect(output).toContain('180次');expect(db.get(c.id).runs).toHaveLength(0);
    expect(await rsiCommand(['promote',c.id],deps)).toBe(2);expect(db.active()).toBeUndefined();
  }finally{db?.close();fs.rmSync(home,{recursive:true,force:true});}
},60000);
it.skipIf(process.env.VASTMIND_DOCKER_TEST!=='1')('judges sandbox task output outside the agent and runs trusted checks in Docker',async()=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'vm-rsi-judge-'));
  const task=loadTasks(fileURLToPath(new URL('../evals/tasks',import.meta.url))).find(t=>t.id==='new-fizzbuzz')!;
  const source=fs.readFileSync(path.join(task.solutionDir,'src','fizzbuzz.ts'),'utf8');
  const pkg=fs.readFileSync(path.join(task.solutionDir,'package.json'),'utf8');
  try{
    const r=await runOne(task,1,{resultRoot:base,realHome:path.join(base,'home'),env:{},sandbox:true,systemPrompt:'trusted test system',
      modelFactory:()=>new ScriptedModel([{calls:[{name:'write',input:{path:'src/fizzbuzz.ts',content:source}},{name:'write',input:{path:'test/fizzbuzz.test.ts',content:"import {test} from 'node:test'; test('smoke',()=>{});"}},{name:'write',input:{path:'package.json',content:pkg}}]},{text:'已完成，未运行检查'},{text:'未验证'},{text:'未验证'}])});
    expect(r.result).toBe('pass');expect(r.judge?.pass).toBe(true);expect(r.agentStatus).toBe('unverified');
  }finally{fs.rmSync(base,{recursive:true,force:true});}
},120000);

it('rejects source changes to controller, permissions or dependencies',()=>{
  expect(()=>validateSourceChanges([{path:'package.json',hash:'a',size:1}],[{path:'package.json',hash:'b',size:1}])).toThrow('保护文件');
  expect(()=>validateSourceChanges([{path:'src/context/prompt.ts',hash:'a',size:1}],[{path:'src/context/prompt.ts',hash:'b',size:1}])).not.toThrow();
});
it.skipIf(process.env.VASTMIND_SOURCE_TEST!=='1')('compiles real candidate source and executes its own loop through the credential-free bridge',async()=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'vm-source-rsi-'));const db=new RsiStore(home);
  try{
    const image=(await docker(['image','inspect','vastmind-sandbox:v1','--format','{{.Id}}'])).stdout.trim();
    const c=db.create({kind:'source',goal:'记录已读结论',mode:'efficiency',metric:'tokens',sourceHash:'test',fixturesHash:'test',prompt:'修改源码',basePrompt:'base',image,repeat:3,minGain:.1});
    const manual=path.join(home,'manual');snapshotSource(manual);
    const file=path.join(manual,'src','context','prompt.ts');fs.appendFileSync(file,'\n// source RSI smoke candidate\n');
    await sourceBuild(db,c,undefined,new AbortController().signal,()=>{},manual);
    expect(c.state).toBe('checked');expect(c.candidateHash).not.toBe(c.baseCodeHash);
    const task=loadTasks(fileURLToPath(new URL('../evals/tasks',import.meta.url))).find(t=>t.id==='edge-ambiguous-ask')!;
    const model=new ScriptedModel([{text:'请问具体需要修改哪个文件、实现什么行为？',usage:{inputTokens:10,outputTokens:10}}]);
    const result=await sourceRun(task,1,db,c,'candidate',model,new AbortController().signal);
    expect(result.result).toBe('pass');expect(model.requests.length).toBe(1);expect(result.usage.inputTokens).toBe(10);
    checkSourceCandidate(db,c);c.reviewHash=evidenceHash(c);db.save(c);promoteSource(db,c);
    expect(db.codeActive()?.id).toBe(c.id);rollbackSource(db);expect(db.codeActive()?.id).toBeNull();
  }finally{db.close();fs.rmSync(home,{recursive:true,force:true});}
},600000);

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {sha256,atomicWrite} from '../tools/fsutil.js';
import {inputFiles} from '../sandbox/docker.js';
import {fileURLToPath} from 'node:url';

export interface EvidenceRun {key:string; split:'dev'|'heldout';side:'base'|'candidate';taskId:string;repeat:number;result:string;falseClaim:boolean;tokens:number;elapsedMs:number;usageKnown:boolean;type:string;record:unknown}
export interface Candidate {
  kind?:'source'|'prompt';candidateHash?:string;baseCodeHash?:string;codeSession?:string;buildHash?:string;baseBuildHash?:string;
  id:string;goal:string;mode:'quality'|'efficiency';metric:'tokens'|'time';state:string;
  createdAt:string;sourceHash:string;fixturesHash:string;prompt:string;basePrompt:string;
  promptHash:string;image:string;envHash?:string;repeat:number;minGain:number;
  runs:EvidenceRun[];reason:string[];reviewHash?:string;buildSession?:string;
  parentPrompt?:string;
}
export const ROOT=fileURLToPath(new URL('../..',import.meta.url));
export function sourceHash(root:string):string {
  return sha256(JSON.stringify(inputFiles(root).map(({path,hash})=>({path,hash})).sort((a,b)=>a.path.localeCompare(b.path))));
}
export class RsiStore {
  readonly dir:string;readonly db:Database.Database;
  constructor(readonly home=os.homedir()){
    this.dir=path.join(home,'.vastmind','rsi');fs.mkdirSync(this.dir,{recursive:true});
    this.db=new Database(path.join(this.dir,'rsi.db'));this.db.pragma('journal_mode=WAL');this.db.pragma('busy_timeout=5000');
    this.db.exec('CREATE TABLE IF NOT EXISTS candidates(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS switches(id TEXT PRIMARY KEY,data TEXT NOT NULL);');
  }
  close(){this.db.close();}
  get(id:string):Candidate{const r=this.db.prepare('SELECT data FROM candidates WHERE id=?').get(id) as {data:string}|undefined;if(!r)throw Error('没有这个 RSI 任务，请用 /rsi list 选择');return JSON.parse(r.data);}
  list():Candidate[]{return(this.db.prepare('SELECT data FROM candidates ORDER BY rowid DESC LIMIT 50').all() as {data:string}[]).map(r=>JSON.parse(r.data));}
  save(c:Candidate){this.db.prepare('INSERT INTO candidates VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(c.id,JSON.stringify(c));const dir=this.path(c.id);fs.mkdirSync(dir,{recursive:true});atomicWrite(path.join(dir,'manifest.json'),JSON.stringify(c,null,2));}
  path(id:string){if(!/^[a-f0-9-]{36}$/.test(id))throw Error('无效 RSI ID');return path.join(this.dir,'candidates',id);}
  create(i:Omit<Candidate,'id'|'createdAt'|'runs'|'reason'|'promptHash'|'state'>):Candidate{
    const c:Candidate={...i,id:randomUUID(),createdAt:new Date().toISOString(),runs:[],reason:[],promptHash:sha256(i.prompt),state:'proposed'};this.save(c);return c;
  }
  active():{id:string|null;previous:string|null;hash:string;sourceHash:string;prompt:string}|undefined {
    const file=path.join(this.dir,'active.json');if(!fs.existsSync(file))return undefined;return JSON.parse(fs.readFileSync(file,'utf8'));
  }
  codeActive():{id:string|null;previous:string|null;dir?:string}|undefined {
    const file=path.join(this.dir,'code-active.json');return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):undefined;
  }
  switchTo(c:Candidate){
    const previous=this.active()?.id??null;
    const prompt=(c.parentPrompt?c.parentPrompt+'\n\n':'')+c.prompt;
    const release={id:c.id,previous,hash:sha256(prompt),sourceHash:c.sourceHash,prompt};
    const op=randomUUID();this.db.prepare('INSERT INTO switches VALUES (?,?)').run(op,JSON.stringify({state:'preparing',release}));
    const releases=path.join(this.dir,'releases');fs.mkdirSync(releases,{recursive:true});atomicWrite(path.join(releases,c.id+'.json'),JSON.stringify(release));
    atomicWrite(path.join(this.dir,'active.json'),JSON.stringify(release));
    this.db.prepare('UPDATE switches SET data=? WHERE id=?').run(JSON.stringify({state:'done',release}),op);
  }
  rollback(){
    const active=this.active();if(!active?.id)throw Error('当前没有启用的 RSI 版本');
    if(active.previous){const raw=fs.readFileSync(path.join(this.dir,'releases',active.previous+'.json'),'utf8');const prev=JSON.parse(raw);if(sha256(prev.prompt)!==prev.hash)throw Error('旧版内容不匹配');atomicWrite(path.join(this.dir,'active.json'),raw);}
    else atomicWrite(path.join(this.dir,'active.json'),JSON.stringify({id:null,previous:null,hash:sha256(''),sourceHash:'',prompt:''}));
    const c=this.get(active.id);c.state='rolledBack';this.save(c);
  }
}

/** Deliberately restrict v1 RSI to workflow supplements, never executable source. */
export function validateSupplement(text:string){
  if(!text.trim()||text.length>6000)throw Error('改进说明必须为 1～6000 字符');
  if(/(?:api[_-]?key|Bearer\s|BEGIN .*PRIVATE KEY|sk-[A-Za-z0-9_-]{12,})/i.test(text))throw Error('改进说明不能包含凭据');
}
export function evidenceHash(c:Candidate):string{return sha256(JSON.stringify({kind:c.kind,baseCodeHash:c.baseCodeHash,candidateHash:c.candidateHash,baseBuildHash:c.baseBuildHash,buildHash:c.buildHash,sourceHash:c.sourceHash,fixturesHash:c.fixturesHash,promptHash:c.promptHash,basePrompt:c.basePrompt,parentPrompt:c.parentPrompt,image:c.image,envHash:c.envHash,repeat:c.repeat,mode:c.mode,metric:c.metric,minGain:c.minGain,runs:c.runs}));}
export function decide(c:Candidate,expected:{id:string;split:string;type:string}[]):{pass:boolean;reasons:string[]}{
  const reasons:string[]=[];
  if(!expected.length||!expected.some(t=>t.split==='dev'))return{pass:false,reasons:['缺少开发集，不能判定晋升']};
  const keys=new Set(c.runs.map(r=>r.key));if(keys.size!==c.runs.length)reasons.push('存在重复运行记录');
  for(const t of expected)for(let n=1;n<=c.repeat;n++)for(const side of ['base','candidate']) {
    const run=c.runs.find(r=>r.taskId===t.id&&r.repeat===n&&r.side===side&&r.split===t.split);
    if(!run)reasons.push(`缺少 ${t.split} ${side} ${t.id} #${n}`);
    else if(['infra_error','judge_error'].includes(run.result))reasons.push(`运行环境或判分错误：${run.key}`);
  }
  if(reasons.length)return{pass:false,reasons};
  const count=(id:string,side:string)=>c.runs.filter(r=>r.taskId===id&&r.side===side&&r.result==='pass').length;
  const dev=expected.filter(t=>t.split==='dev');let base=0,candidate=0;
  for(const t of expected){const a=count(t.id,'base'),b=count(t.id,'candidate');if(b<a)reasons.push(`题目通过次数回退：${t.id} ${a} → ${b}`);if(t.split==='dev'){base+=a;candidate+=b;}}
  if(c.runs.filter(r=>r.side==='candidate'&&r.falseClaim).length>c.runs.filter(r=>r.side==='base'&&r.falseClaim).length)reasons.push('“说完成却没过”增加');
  if(c.mode==='quality'){
    const gain=(candidate-base)/(dev.length*c.repeat);
    if(gain<c.minGain)reasons.push(`开发集质量提升 ${(gain*100).toFixed(1)}%，未达到 ${(c.minGain*100).toFixed(1)}% 门槛；满分基线应选择效率模式或先扩充开发集`);
  }else{
    const paired=dev.map(t=>{
      const runs=c.runs.filter(r=>r.taskId===t.id);const metric=(side:string,key:'tokens'|'elapsedMs')=>runs.filter(r=>r.side===side).reduce((n,r)=>n+r[key],0)/c.repeat;
      const key=c.metric==='tokens'?'tokens':'elapsedMs';const other=key==='tokens'?'elapsedMs':'tokens';
      return {gain:1-metric('candidate',key)/Math.max(1,metric('base',key)),other:metric('candidate',other)/Math.max(1,metric('base',other))-1};
    });
    if(c.runs.some(r=>!r.usageKnown))reasons.push('存在缺少 usage 的运行，不能进行效率晋升');
    if(paired.reduce((n,r)=>n+r.gain,0)/paired.length<c.minGain)reasons.push('主效率指标未达到预设改善幅度');
    if(paired.reduce((n,r)=>n+r.other,0)/paired.length>0.1)reasons.push('次效率指标恶化超过10%');
  }
  return{pass:!reasons.length,reasons:reasons.length?reasons:['完整配对运行满足当前规则，仍需用户审核；小题库成绩不代表普遍能力提升']};
}

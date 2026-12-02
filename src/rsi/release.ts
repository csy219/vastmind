import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {RsiStore,evidenceHash,type Candidate} from './store.js';
import {codeHash,validateSourceChanges} from './source.js';
import {inputFiles} from '../sandbox/docker.js';
import {sha256,atomicWrite} from '../tools/fsutil.js';

const root=process.env.VASTMIND_CONTROLLER_ROOT??fileURLToPath(new URL('../..',import.meta.url));
export function buildArtifactHash(dir:string):string{
  const rows:{path:string;hash:string}[]=[];
  function walk(at:string){for(const e of fs.readdirSync(at,{withFileTypes:true})){const full=path.join(at,e.name);if(e.isSymbolicLink())throw Error('构建产物不允许链接');if(e.isDirectory())walk(full);else if(e.isFile())rows.push({path:path.relative(dir,full).replace(/\\/g,'/'),hash:sha256(fs.readFileSync(full))});}}
  walk(path.join(dir,'dist'));return sha256(JSON.stringify(rows.sort((a,b)=>a.path.localeCompare(b.path))));
}
export function checkSourceCandidate(rs:RsiStore,c:Candidate){
  const dir=rs.path(c.id),base=inputFiles(path.join(dir,'baseline')),next=inputFiles(path.join(dir,'candidate'));
  if(codeHash(base)!==c.baseCodeHash||codeHash(next)!==c.candidateHash)throw Error('基线或候选源码变化，证据失效');
  validateSourceChanges(base,next);
  if(buildArtifactHash(path.join(dir,'candidate'))!==c.buildHash)throw Error('编译产物发生变化，证据失效');
  if(buildArtifactHash(path.join(dir,'baseline'))!==c.baseBuildHash)throw Error('基线编译产物发生变化，证据失效');
}
export function promoteSource(rs:RsiStore,c:Candidate){
  checkSourceCandidate(rs,c);if(c.reviewHash!==evidenceHash(c))throw Error('审核证据不匹配');
  const dir=path.join(rs.dir,'code-releases',c.id);if(fs.existsSync(dir))throw Error('发布目录已存在，请核对前一次采用是否完成');
  fs.mkdirSync(dir,{recursive:true});
  fs.cpSync(path.join(rs.path(c.id),'candidate','dist'),path.join(dir,'dist'),{recursive:true});
  fs.cpSync(path.join(rs.path(c.id),'candidate','src'),path.join(dir,'src'),{recursive:true});
  fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({type:'module'}));
  // Runtime dependencies are locked and unchanged; use the installed platform's
  // native modules, not Linux node_modules copied out of the build container.
  fs.symlinkSync(path.join(root,'node_modules'),path.join(dir,'node_modules'),process.platform==='win32'?'junction':'dir');
  const pointer={id:c.id,previous:rs.codeActive()?.id??null,dir,buildHash:c.buildHash,sourceHash:c.sourceHash,nodeMajor:process.versions.node.split('.')[0],dependencyHash:sha256(fs.readFileSync(path.join(root,'package-lock.json')))};
  atomicWrite(path.join(dir,'release.json'),JSON.stringify(pointer));
  atomicWrite(path.join(rs.dir,'code-active.json'),JSON.stringify(pointer));
}
export function rollbackSource(rs:RsiStore){
  const current=rs.codeActive();if(!current?.id)throw Error('没有启用的源码候选');
  if(current.previous){const prev=fs.readFileSync(path.join(rs.dir,'code-releases',current.previous,'release.json'),'utf8');atomicWrite(path.join(rs.dir,'code-active.json'),prev);}
  else atomicWrite(path.join(rs.dir,'code-active.json'),JSON.stringify({id:null,previous:null}));
  const c=rs.get(current.id);c.state='rolledBack';rs.save(c);
}

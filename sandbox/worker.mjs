// Runs inside the immutable image. This process receives only a bounded JSON request.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
const root='/workspace';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const excluded=new Set(['.git','node_modules','.vastmind','dist','build','.venv','__pycache__']);
const secret=n=>/^\.env(?:\.|$)/i.test(n)||/^(?:\.npmrc|\.netrc|id_rsa|id_ed25519|credentials)$/i.test(n)||/\.(pem|key|p12|pfx)$/i.test(n);
function safe(p='.') {
  if(typeof p!=='string'||p.includes('\\')||path.isAbsolute(p)||p.split('/').includes('..')) throw Error('只接受工作区内相对路径');
  const abs=path.resolve(root,p);
  if(abs!==root&&!abs.startsWith(root+'/'))throw Error('路径越界');
  let cur=root;
  for(const part of path.relative(root,abs).split('/').filter(Boolean)) {
    if(excluded.has(part.toLowerCase())||secret(part))throw Error('此路径不允许通过文件工具访问');
    cur=path.join(cur,part);if(fs.existsSync(cur)&&fs.lstatSync(cur).isSymbolicLink())throw Error('不支持符号链接');
  }
  return abs;
}
function files() {
  const result=[];let total=0;
  function walk(dir) {
    for(const d of fs.readdirSync(dir,{withFileTypes:true})) {
      if(excluded.has(d.name.toLowerCase())||secret(d.name))continue;
      const full=path.join(dir,d.name);const rel=path.relative(root,full);
      if(d.isSymbolicLink()||(!d.isFile()&&!d.isDirectory()))throw Error('不支持特殊文件：'+rel);
      if(d.isDirectory())walk(full);else {
        const s=fs.lstatSync(full);total+=s.size;
        if(s.size>20*1024*1024||total>200*1024*1024||result.length>=50000)throw Error('项目输出超过限额');
        result.push({path:rel,hash:sha(fs.readFileSync(full)),size:s.size});
      }
    }
  }
  walk(root);return result.sort((a,b)=>a.path.localeCompare(b.path));
}
function write(p,content){const abs=safe(p);fs.mkdirSync(path.dirname(abs),{recursive:true});const tmp=abs+'.vm-'+crypto.randomUUID();fs.writeFileSync(tmp,content);fs.renameSync(tmp,abs);}
function tool(name,a) {
  if(name==='read') {
    const b=fs.readFileSync(safe(a.path));if(b.length>2*1024*1024||b.subarray(0,8000).includes(0))throw Error('文件过大或为二进制');
    const lines=b.toString('utf8').split(/\r?\n/);const start=a.startLine??1,end=Math.min(a.endLine??lines.length,lines.length);
    if(start>lines.length)throw Error('起始行超出文件范围');
    return {summary:lines.slice(start-1,end).map((l,i)=>`${start+i}\t${l}`).join('\n'),fileHash:sha(b)};
  }
  if(name==='write'||name==='patch') {
    const abs=safe(a.path),exists=fs.existsSync(abs),before=exists?fs.readFileSync(abs):null;
    if(a.expectedFileHash&&(!before||sha(before)!==a.expectedFileHash))throw Error('文件已变化，请重新读取');
    let content=a.content;
    if(name==='write'&&exists&&!a.overwrite)throw Error('文件已存在，需要 overwrite');
    if(name==='patch') {
      if(!before)throw Error('文件不存在');
      const raw=before.toString('utf8'),crlf=raw.includes('\r\n'),text=raw.replace(/\r\n/g,'\n'),old=a.oldText.replace(/\r\n/g,'\n'),next=a.newText.replace(/\r\n/g,'\n');
      const i=text.indexOf(old);if(i<0||text.indexOf(old,i+1)>=0)throw Error('oldText 未找到或不唯一');
      content=text.slice(0,i)+next+text.slice(i+old.length);if(crlf)content=content.replace(/\n/g,'\r\n');
    }
    if(Buffer.byteLength(content)>20*1024*1024)throw Error('文件超过限额');
    write(a.path,content);return {summary:'已保存 '+a.path,fileHash:sha(Buffer.from(content))};
  }
  if(name==='search') {
    const glob=a.glob??'**/*';if(glob.startsWith('/')||glob.includes('..')||glob.includes('\\'))throw Error('glob 越界');
    // ripgrep supplies glob semantics and bounded file traversal. Disable repo config.
    const args=['--files','--hidden','--no-ignore','-g',glob,...[...excluded].map(n=>['-g','!'+n+'/**']).flat()];
    const scan=spawnSync('rg',args,{cwd:root,encoding:'utf8',maxBuffer:4*1024*1024,timeout:10000});
    if(scan.error)throw scan.error;
    const names=(scan.stdout??'').split('\n').filter(Boolean).sort();const output=[];const re=a.pattern===undefined?null:new RegExp(a.pattern);
    for(const p of names) {
      if(output.length>=(a.maxResults??200))break;
      let abs;try{abs=safe(p);}catch{continue;}
      if(!re){output.push(p);continue;}
      if(fs.statSync(abs).size>1024*1024)continue;
      const b=fs.readFileSync(abs);if(b.subarray(0,8000).includes(0))continue;
      b.toString('utf8').split('\n').forEach((line,i)=>{if(output.length<(a.maxResults??200)&&re.test(line))output.push(`${p}:${i+1}:${line.trim().slice(0,300)}`);});
    }
    return {summary:output.join('\n')||'（无匹配）'};
  }
  if(name==='git') {
    // A private repository created from the filtered input, never the host .git.
    const allowed={status:/^(-s|--short|-b|--branch|--porcelain(=v?\d)?)$/,diff:/^(--stat|--name-only|--name-status|--cached|--staged|--no-color|-U\d+)$/,log:/^(--oneline|--stat|--name-only|--no-color|-n?\d+)$/,show:/^(--stat|--name-only|--no-color|--oneline)$/};
    if(!allowed[a.subcommand]||(a.args??[]).some(v=>v.startsWith('-')&&v!=='--'&&!allowed[a.subcommand].test(v)))throw Error('不允许的 Git 参数');
    const r=spawnSync('git',['--no-pager','-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false',a.subcommand,...(a.args??[])],{cwd:root,encoding:'utf8',timeout:20000,maxBuffer:1024*1024});
    return {ok:r.status===0,summary:(r.stdout??'')+(r.stderr??'')};
  }
  throw Error('未知远程工具');
}
let input='';for await(const chunk of process.stdin){input+=chunk;if(Buffer.byteLength(input)>300*1024*1024)throw Error('请求超过限额');}
try {
  const q=JSON.parse(input);let result;
  if(q.op==='import'){
    for(const f of q.files)write(f.path,Buffer.from(f.content,'base64'));
    for(const args of [['init'],['add','-A'],['-c','user.name=VastMind','-c','user.email=sandbox@localhost','-c','core.hooksPath=/dev/null','commit','--allow-empty','-m','sandbox baseline']]) {
      const r=spawnSync('git',args,{cwd:root,encoding:'utf8',timeout:30000});if(r.status!==0)throw Error('沙箱基线初始化失败：'+r.stderr);
    }
    result={summary:'副本已建立'};
  } else if(q.op==='artifactBatch') {
    for(const f of q.files){if(!/^dist\/[a-zA-Z0-9_./-]+\.js$/.test(f.path)||f.path.includes('..'))throw Error('非法构建产物路径');const b=Buffer.from(f.content,'base64');if(sha(b)!==f.hash)throw Error('构建产物校验失败');const dest=path.join(root,f.path);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,b);}result={summary:'产物写入完成'};
  } else if(q.op==='artifactWrite') {
    if(typeof q.path!=='string'||(!/^dist\/[a-zA-Z0-9_./-]+\.js$/.test(q.path)&&q.path!=='rsi-bridge.mjs')||q.path.includes('..'))throw Error('非法构建产物路径');
    const dest=path.join(root,q.path);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,q.content);result={summary:'产物写入完成'};
  } else if(q.op==='taskImport') {
    fs.mkdirSync(path.join(root,'task'),{recursive:true});
    for(const f of q.files){if(f.path.includes('..')||path.isAbsolute(f.path)||f.path.includes('\\'))throw Error('任务路径越界');const dest=path.join(root,'task',f.path);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,Buffer.from(f.content,'base64'));}result={summary:'任务副本就绪'};
  } else if(q.op==='taskExport') {
    const output=[];let size=0;const task=path.join(root,'task');
    function walk(dir){for(const d of fs.readdirSync(dir,{withFileTypes:true})){
      if(excluded.has(d.name.toLowerCase())||secret(d.name))continue;
      const full=path.join(dir,d.name);if(!d.isFile()&&!d.isDirectory())throw Error('任务输出不支持链接');
      if(d.isDirectory())walk(full);else{const b=fs.readFileSync(full);size+=b.length;if(b.length>20*1024*1024||size>200*1024*1024||output.length>=50000)throw Error('任务输出过大');output.push({path:path.relative(task,full),hash:sha(b),size:b.length,content:b.toString('base64')});}
    }}walk(task);result={files:output};
  } else if(q.op==='artifacts') {
    const output=[];let size=0;
    function walk(dir){for(const d of fs.readdirSync(dir,{withFileTypes:true})){
      const full=path.join(dir,d.name);if(!d.isFile()&&!d.isDirectory())throw Error('构建产物不允许链接');
      if(d.isDirectory())walk(full);else{const b=fs.readFileSync(full);size+=b.length;if(size>40*1024*1024||output.length>5000)throw Error('构建产物过大');output.push({path:path.relative(root,full),hash:sha(b),size:b.length,content:b.toString('base64')});}
    }}walk(path.join(root,'dist'));result={files:output};
  } else if(q.op==='manifest')result={files:files()};
  else if(q.op==='export') result={files:files().map(f=>({...f,content:fs.readFileSync(safe(f.path)).toString('base64')}))};
  else if(q.op==='hash'){const abs=safe(q.path);result={hash:fs.existsSync(abs)?sha(fs.readFileSync(abs)):null};}
  else if(q.op==='tool')result=tool(q.name,q.args);
  else throw Error('未知协议操作');
  process.stdout.write(JSON.stringify({ok:true,...result}));
}catch(e){process.stdout.write(JSON.stringify({ok:false,summary:String(e.message??e)}));process.exitCode=1;}

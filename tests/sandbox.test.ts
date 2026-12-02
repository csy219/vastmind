import {it,expect,describe} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Store} from '../src/storage/store.js';
import {DockerSandbox,inputFiles,validateFiles,validatePath,docker} from '../src/sandbox/docker.js';
import {runCommand,resumeCommand} from '../src/cli/run.js';
import {ScriptedModel} from './helpers.js';

describe('sandbox file boundaries',()=>{
  it('rejects traversal, Windows special names and case collisions',()=>{
    for(const p of ['../x','/tmp/x','a\\b','CON','a/file.','a:stream'])expect(()=>validatePath(p)).toThrow();
    expect(()=>validateFiles([{path:'A',hash:'a'.repeat(64),size:0},{path:'a',hash:'b'.repeat(64),size:0}])).toThrow('冲突');
    expect(()=>validateFiles([{path:'.GIT/config',hash:'a'.repeat(64),size:0}])).toThrow('禁止路径');
  });
  it('filters credentials and dependency folders from project copies',()=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'vm-input-'));
    try{fs.writeFileSync(path.join(root,'.env'),'secret');fs.writeFileSync(path.join(root,'a.ts'),'code');fs.mkdirSync(path.join(root,'node_modules'));expect(inputFiles(root).map(f=>f.path)).toEqual(['a.ts']);}
    finally{fs.rmSync(root,{recursive:true,force:true});}
  });
});

it.skipIf(process.env.VASTMIND_DOCKER_TEST!=='1')('real Docker: isolate files/network, apply safely, undo, timeout and resume',async()=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'vm-docker-'));const root=path.join(base,'project');fs.mkdirSync(root);
  fs.writeFileSync(path.join(root,'a.txt'),'original\n');fs.writeFileSync(path.join(root,'.env'),'not copied');
  const store=Store.open(path.join(base,'test.db'),s=>s);
  let sb:DockerSandbox|undefined;
  try{
    const sid=store.createSession({workspaceRoot:root,task:'sandbox integration',mode:'default'});
    sb=await DockerSandbox.create(store,sid,root,base);
    const ctx={workspaceRoot:root,hasGit:false,outputDir:base};
    const read=await sb.tool('read',{path:'a.txt'},ctx);expect(read.summary).toContain('original');
    await expect(sb.tool('read',{path:'.env'},ctx)).rejects.toThrow();
    expect((await sb.tool('write',{path:'a.txt',content:'changed\n',overwrite:true,expectedFileHash:read.fileHash},ctx)).ok).toBe(true);
    expect(fs.readFileSync(path.join(root,'a.txt'),'utf8')).toBe('original\n');
    const command=await sb.tool('run',{command:'id -u; test ! -e /var/run/docker.sock; test ! -e /workspace/.env; node -e "fetch(\'https://example.com\').then(()=>process.exit(1)).catch(()=>console.log(\'offline\'))"',timeoutMs:10000},ctx);
    expect(command.ok).toBe(true);expect(command.summary).toContain('1000');expect(command.summary).toContain('offline');
    expect(await sb.changes()).toHaveLength(1);
    fs.writeFileSync(path.join(root,'a.txt'),'user changed');await expect(sb.apply()).rejects.toThrow('冲突');
    fs.writeFileSync(path.join(root,'a.txt'),'original\n');await sb.apply();expect(fs.readFileSync(path.join(root,'a.txt'),'utf8')).toBe('changed\n');
    await sb.apply(true);expect(fs.readFileSync(path.join(root,'a.txt'),'utf8')).toBe('original\n');
    const timed=await sb.tool('run',{command:'sleep 30',timeoutMs:1000},ctx);expect(timed.status).toBe('timeout');
    const resumed=DockerSandbox.find(store,sid,base)!;await resumed.check();expect((await resumed.tool('read',{path:'a.txt'},ctx)).summary).toContain('changed');
    const ids=await sb.containers();const inspect=await docker(['inspect',ids.at(-1)!,'--format','{{json .HostConfig}}']);const config=JSON.parse(inspect.stdout);
    expect(config.NetworkMode).toBe('none');expect(config.ReadonlyRootfs).toBe(true);expect(config.Memory).toBe(2*1024**3);expect(config.CapDrop).toContain('ALL');
  }finally{
    if(!sb){const rows=store.db.prepare('SELECT session_id FROM sandboxes').all() as {session_id:string}[];for(const row of rows)await DockerSandbox.find(store,row.session_id,base)?.clean();}
    if(sb)await sb.clean();store.close();
    fs.rmSync(base,{recursive:true,force:true});
  }
},120000);

it.skipIf(process.env.VASTMIND_DOCKER_TEST!=='1')('runs the actual CLI task loop against a copy and resumes the same volume',async()=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'vm-docker-loop-')),root=path.join(base,'project');fs.mkdirSync(root);fs.writeFileSync(path.join(root,'a.txt'),'before\n');
  const home=path.join(base,'home');const sink={write(_s:string){}};
  const options={cwd:root,outputFormat:'text',sandbox:'docker',allow:['patch','run'],deny:[]};
  const model=new ScriptedModel([{calls:[{name:'read',input:{path:'a.txt'}}]},{calls:[{name:'patch',input:{path:'a.txt',oldText:'before',newText:'after'}}]},{calls:[{name:'run',input:{command:'test "$(cat a.txt)" = after'}}]},{text:'副本已更新'}]);
  let store:Store|undefined;
  try{
    expect(await runCommand('改为 after',options,{home,model,stdout:sink,stderr:sink})).toBe(0);
    expect(fs.readFileSync(path.join(root,'a.txt'),'utf8')).toBe('before\n');
    expect(model.requests[0]?.system).toContain('Docker Linux');
    store=Store.open(path.join(home,'.vastmind','vastmind.db'),s=>s);const sid=store.listSessions()[0]!.id;
    const next=new ScriptedModel([{calls:[{name:'read',input:{path:'a.txt'}}]},{text:'已经是 after'}]);
    expect(await resumeCommand(sid,'继续检查副本',options,{home,model:next,stdout:sink,stderr:sink})).toBe(0);
    expect(JSON.stringify(next.requests.at(-1)?.messages)).toContain('after');
  }finally{
    if(!store&&fs.existsSync(path.join(home,'.vastmind','vastmind.db')))store=Store.open(path.join(home,'.vastmind','vastmind.db'),s=>s);
    if(store){for(const s of store.listSessions())await DockerSandbox.find(store,s.id,home)?.clean();store.close();}
    fs.rmSync(base,{recursive:true,force:true});
  }
},120000);

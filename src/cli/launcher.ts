#!/usr/bin/env node
// Stable entrypoint; RSI management always uses the installed trusted controller.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {buildArtifactHash} from '../rsi/release.js';
const root=fileURLToPath(new URL('../..',import.meta.url));
const args=process.argv.slice(2);
if(args[0]==='rsi'||process.env.VASTMIND_BASELINE==='1')await import('./index.js');
else{
  const file=path.join(os.homedir(),'.vastmind','rsi','code-active.json');let entry=path.join(root,'dist','cli','index.js');
  if(fs.existsSync(file)){
    const p=JSON.parse(fs.readFileSync(file,'utf8'));
    if(p.id){
      const expected=path.join(os.homedir(),'.vastmind','rsi','code-releases',p.id);
      if(p.dir!==expected||!fs.existsSync(path.join(expected,'dist','cli','index.js')))throw Error('RSI 版本目录失效；运行 vastmind rsi rollback 恢复');
      if(createHash('sha256').update(fs.readFileSync(path.join(root,'package-lock.json'))).digest('hex')!==p.dependencyHash||process.versions.node.split('.')[0]!==p.nodeMajor)throw Error('RSI 运行依赖已变化；运行 vastmind rsi rollback');
      if(buildArtifactHash(expected)!==p.buildHash)throw Error('RSI 编译产物已变化；运行 vastmind rsi rollback');
      entry=path.join(expected,'dist','cli','index.js');
    }
  }
  const child=spawn(process.execPath,[entry,...args],{stdio:'inherit',env:{...process.env,VASTMIND_CONTROLLER_ROOT:root}});
  child.on('error',e=>{console.error(e.message+'；可运行 vastmind rsi rollback');process.exitCode=1;});
  child.on('exit',(code)=>{process.exitCode=code??1;});
}

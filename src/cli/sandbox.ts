import os from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { doctor, prepareImage, DockerSandbox, type SandboxRow } from '../sandbox/docker.js';
import { Store } from '../storage/store.js';
import { createRedactor } from '../storage/redact.js';
import type { SessionDeps } from './session.js';
import readline from 'node:readline/promises';

export async function sandboxCommand(args:string[],deps:SessionDeps={}):Promise<number>{
  const out=deps.stdout??process.stdout,err=deps.stderr??process.stderr;
  const cmd=new Command('sandbox').exitOverride().configureOutput({writeOut:s=>out.write(s),writeErr:s=>err.write(s)});
  cmd.argument('[action]','doctor | prepare | list | show | diff | deps | apply | undo | recover | stop | clean','list').argument('[id]').allowExcessArguments(false);
  let store:Store|undefined;
  try{
    cmd.parse(args,{from:'user'});const [action,id]=cmd.args;
    if(action==='doctor'){out.write(await doctor()+'\n');return 0;}
    if(action==='prepare'){out.write('准备沙箱镜像（需要网络，可能耗时数分钟）…\n');out.write(await prepareImage()+'\n');return 0;}
    const home=deps.home??os.homedir();store=Store.open(path.join(home,'.vastmind','vastmind.db'),createRedactor());
    if(action==='list'){
      const rows=store.db.prepare('SELECT * FROM sandboxes ORDER BY rowid DESC LIMIT 30').all() as SandboxRow[];
      out.write(rows.map(r=>`${r.session_id}  ${r.state}  ${r.origin}`).join('\n')+'\n');return 0;
    }
    if(!id)throw Error('需要沙箱会话 ID，请用 sandbox list 查看');
    const sb=DockerSandbox.find(store,id,home);if(!sb)throw Error('找不到沙箱会话');
    const session=store.getSession(id);
    if(['apply','undo','recover','deps','clean'].includes(action??'') && session?.owner_pid){
      const {pidAlive}=await import('../workspace/lock.js');if(pidAlive(session.owner_pid))throw Error('任务进程仍在运行，先停止任务并退出会话后再操作');
    }
    const confirm=async(text:string)=>{
      out.write(text+'\n');
      if(deps.ask)return /^y(es)?$/i.test((await deps.ask('确认？[y/N] ')).trim());
      if(!(deps.interactive??process.stdin.isTTY))throw Error('此操作需要终端交互确认，不能用 --yes 跳过');
      const rl=readline.createInterface({input:process.stdin,output:process.stdout});try{return /^y(es)?$/i.test((await rl.question('确认？[y/N] ')).trim());}finally{rl.close();}
    };
    switch(action){
      case 'show':out.write(JSON.stringify({...sb.row,data:sb.manifest},null,2)+'\n');break;
      case 'diff':await sb.check();out.write(await sb.diff()+'\n');out.write(JSON.stringify(await sb.changes(),null,2)+'\n');break;
      case 'apply': {
        await sb.check();const fingerprint=await sb.fingerprint();const changes=await sb.changes();out.write(await sb.diff()+'\n');
        if(await confirm('应用以下文件到原项目 '+sb.row.origin+'：\n'+changes.map(c=>`${!c.after?'删除':!c.before?'新增':'修改'} ${c.path}`).join('\n')))out.write(await sb.apply(false,fingerprint)+'\n');break;
      }
      case 'undo':if(await confirm('撤销该沙箱已经应用到原项目的改动？'))out.write(await sb.apply(true)+'\n');break;
      case 'recover':if(await confirm('恢复中断应用之前的原项目文件？'))out.write(await sb.recoverApply()+'\n');break;
      case 'deps':if(await confirm('依赖准备阶段允许出网（可能访问局域网），仅公开 npm 包，忽略安装脚本；随后执行仍断网。'))out.write(await sb.dependencies()+'\n');break;
      case 'stop':await sb.stop();out.write('已停止该任务容器，工作卷保留\n');break;
      case 'clean':if(await confirm('永久删除该任务所有容器和工作卷（包含可能未应用的改动）：'+sb.row.volume)){await sb.clean();out.write('已清理沙箱资源，记录保留\n');}break;
      default:throw Error('未知沙箱操作');
    }
    return 0;
  }catch(e){if((e as {code?:string}).code==='commander.helpDisplayed')return 0;err.write(`沙箱：${e instanceof Error?e.message:String(e)}\n`);return 2;}finally{store?.close();}
}

import { readFileSync, writeFileSync } from 'node:fs';
import { Command } from 'commander';
import readline from 'node:readline/promises';
import { z } from 'zod';
import { EntryInput, Knowledge, type Kind, type Entry } from '../knowledge/store.js';
import { resolveWorkspace } from '../workspace/resolve.js';
import type { Writer } from './approve.js';

export interface KnowledgeDeps {
  home?: string; stdout?: Writer; stderr?: Writer; cwd?: string;
  ask?: (text: string) => Promise<string>; interactive?: boolean;
}

/** Small shell-style tokenizer for REPL arguments; backslashes in Windows paths remain literal. */
export function splitKnowledgeArgs(text: string): string[] {
  const tokens: string[] = []; let word = ''; let quote = ''; let started = false;
  for (const ch of text) {
    if (quote) { if (ch === quote) quote = ''; else word += ch; started = true; }
    else if (ch === '"' || ch === "'") { quote = ch; started = true; }
    else if (/\s/.test(ch)) { if (started) { tokens.push(word); word = ''; started = false; } }
    else { word += ch; started = true; }
  }
  if (quote) throw new Error('引号未闭合');
  if (started) tokens.push(word);
  return tokens;
}

export async function knowledgeCommand(kind: Kind, args: string[], deps: KnowledgeDeps = {}): Promise<number> {
  const out = deps.stdout ?? process.stdout;
  const err = deps.stderr ?? process.stderr;
  let knowledge: Knowledge | undefined;
  const command = new Command(kind).exitOverride().configureOutput({writeOut:s=>out.write(s),writeErr:s=>err.write(s)});
  command.argument('[action]', 'list | search | show | add | update | review | enable | disable | remove | restore | purge | history | import | export', 'list')
    .argument('[value]').allowExcessArguments(false)
    .option('--cwd <dir>', '工作区', deps.cwd ?? process.cwd())
    .option('--scope <scope>', 'project | global')
    .option('--content <text>', '正文').option('--file <path>', '从 Markdown 读取正文')
    .option('--summary <text>', '简短说明').option('--tags <tags>', '逗号分隔的标签')
    .option('--revision <n>', '更新时读取到的版本号', Number)
    .option('--expires-at <iso>', '过期时间 ISO 8601')
    .option('--out <path>', '导出路径');
  command.option('--json','输出原始 JSON，供脚本使用');
  try {
    command.parse(args, {from:'user'});
    const [action = 'list'] = command.args;
    let value=command.args[1];
    const o = command.opts();
    knowledge = new Knowledge(resolveWorkspace(o.cwd).root, deps.home);
    const k = knowledge;
    const noun=kind==='memory'?'记忆':'技能';
    const ask=deps.ask;
    const states={active:'已启用',draft:'待审核',disabled:'已停用',deleted:'已删除'};
    const required = () => { if (!value) throw new Error('缺少条目 ID 或内容参数'); return value; };
    const confirm = async (text: string) => {
      if (deps.ask) return /^(y|yes)$/i.test((await deps.ask(text+'\n确认？[y/N] ')).trim());
      if (!(deps.interactive ?? (process.stdin.isTTY && process.stdout.isTTY))) throw new Error('此操作需要交互确认，请在终端或交互会话中执行');
      const rl = readline.createInterface({input:process.stdin,output:process.stdout});
      try { return /^(y|yes)$/i.test((await rl.question(text+'\n确认？[y/N] ')).trim()); } finally {rl.close();}
    };
    const print = (v:unknown) => {
      if(o.json){out.write(JSON.stringify(v,null,2)+'\n');return;}
      if(typeof v==='string'){out.write(v+'\n');return;}
      const format=(e:Entry)=>`${e.title}（${e.scope==='global'?'所有项目':'当前项目'} · ${states[e.status]} · 第${e.revision}版）\n${e.content}\n编号：${e.id}`;
      if(Array.isArray(v)) {
        const entries=v as Entry[];
        out.write(entries.length?entries.map((e,i)=>`${i+1}. ${format(e)}`).join('\n\n')+'\n':`当前项目没有可显示的${noun}。\n`);return;
      }
      out.write(format(v as Entry)+'\n');
    };
    const resolveEntry = async () => {
      const all=k.list(kind);
      const rows=all.filter(e=>action==='restore'||action==='purge'?e.status==='deleted':action==='history'||action==='show'?true:e.status!=='deleted');
      const query=value?.toLowerCase();
      const exact=query?rows.filter(e=>e.id===value||e.title.toLowerCase()===query):[];
      if(exact.length===1)return exact[0]!;
      const matches=exact.length?exact:query?rows.filter(e=>e.id.startsWith(query)||e.title.toLowerCase().includes(query)||e.content.toLowerCase().includes(query)):rows;
      if(!matches.length){
        out.write(`没有${query?'找到你指定的':'可以操作的'}${noun}。\n当前项目：${resolveWorkspace(o.cwd).root}\n`);
        if(all.some(e=>e.status==='deleted'))out.write(`有 ${all.filter(e=>e.status==='deleted').length} 条已经删除，可输入 /${kind} restore 选择恢复。\n`);
        if(!all.length)out.write(`这里还没有保存过${noun}。输入 /${kind} add，按提示新增。其他项目的${noun}不会显示在这里。\n`);
        else if(query)out.write(`输入 /${kind} list 查看现有${noun}。\n`);
        return undefined;
      }
      const verbs:Record<string,string>={remove:'删除',show:'查看',update:'修改',enable:'启用',disable:'停用',restore:'恢复',purge:'永久清除',review:'审核',history:'查看历史',export:'导出'};
      out.write(`你要${verbs[action]??action}哪条${noun}？\n`+matches.slice(0,30).map((e,i)=>`  ${i+1}. ${e.title}（${e.scope==='global'?'所有项目':'当前项目'} · ${states[e.status]}）\n     ${e.content.replace(/\s+/g,' ').slice(0,100)}`).join('\n')+'\n');
      if(!deps.ask){out.write('请复制上面的标题或 ID 重新执行。\n');return undefined;}
      const answer=(await deps.ask('输入序号选择，回车取消：')).trim();
      if(!/^\d+$/.test(answer))return undefined;
      const index=Number(answer)-1;
      return index>=0&&index<Math.min(matches.length,30)?matches[index]:undefined;
    };
    const entryActions=['show','history','update','review','enable','disable','remove','restore','purge','export'];
    const selected=entryActions.includes(action)?await resolveEntry():undefined;
    if(entryActions.includes(action)&&!selected)return 0;
    switch (action) {
      case 'list': print(k.list(kind).filter(e=>e.status!=='deleted')); break;
      case 'search': {
        if(!value&&ask)value=(await ask(`你要查找什么${noun}？输入关键词，回车取消：`)).trim();
        if(!value){print(`请输入关键词，例如：/${kind} search "构建"`);break;}
        const found=k.search(kind,value,false).slice(0,30).map(r=>r.entry);
        if(!found.length)print(`没有找到包含“${value}”的${noun}。输入 /${kind} list 查看已有内容。`);else print(found);break;
      }
      case 'show': print(selected!); break;
      case 'history': print(k.history(selected!.id)); break;
      case 'add': case 'update': {
        const old = action === 'update' ? selected! : undefined;
        if(!old&&!value&&ask)value=(await ask(`给这条${noun}起个名字（回车取消）：`)).trim();
        if(!old&&!value){print(`输入 /${kind} add "标题" --content "内容"，或在交互会话输入 /${kind} add 按提示填写。`);break;}
        if (old && !Number.isInteger(o.revision)) {
          if(ask)o.revision=old.revision;
          else throw new Error(`请提供版本：/${kind} update "${old.title}" --content "新内容" --revision ${old.revision}`);
        }
        if (o.file && o.content !== undefined) throw new Error('--file 和 --content 只能选一个');
        let content = o.file ? readBounded(o.file) : o.content;
        if(content===undefined&&ask){if(old)out.write('现在的内容：\n'+old.content+'\n');content=(await ask(`输入${old?'修改后的':'要保存的'}内容（单行，回车取消）：`)).trim();if(!content){print('已取消');break;}}
        if (!content) throw new Error(`请提供正文。示例：/${kind} add "标题" --content "要保存的内容"；也可用 --file "文件路径"`);
        const entry = k.save(kind,{title:old?.title ?? required(),content,
          scope:o.scope ?? old?.scope ?? 'project',summary:o.summary ?? old?.summary ?? '',
          tags:o.tags?.split(',').filter(Boolean) ?? old?.tags ?? [],expiresAt:o.expiresAt ?? old?.expiresAt,
        },'user',{id:old?.id,revision:o.revision});
        print(entry);if(kind==='skill')print('已保存为草稿。输入 /skill review，选择后审核才能使用。');break;
      }
      case 'review': {
        const e = selected!;
        if (kind !== 'skill') throw new Error('memory 不需要技能审核');
        if (await confirm(`审核技能 ${e.id} v${e.revision}\n作用域：${e.scope}\n来源：${e.source}\n${e.title}\n${e.summary}\n\n${e.content}`)) print(k.change(e.id,'review',e.revision));
        else print('未审核，保持原状态');
        break;
      }
      case 'enable':case 'disable':case 'remove':case 'restore':case 'purge': {
        const e = selected!;
        if ((action === 'purge'||(action==='remove'&&ask)) && !await confirm(action==='purge'?`永久清除“${e.title}”及其历史版本？`:`删除“${e.title}”？\n内容：${e.content}`)) {print('已取消');break;}
        print(k.change(e.id,action,e.revision) ?? '已永久清除');break;
      }
      case 'export': {
        const e = selected!;
        if(!o.out&&ask)o.out=(await ask('导出到哪个文件？例如 D:\\记忆.md（回车取消）：')).trim();
        if (!o.out){print(`请指定文件位置：/${kind} export "${e.title}" --out "./${kind}.md"`);break;}
        const meta = {format:'vastmind-knowledge',version:1,kind:e.kind,title:e.title,summary:e.summary,tags:e.tags,scope:e.scope,expiresAt:e.expiresAt};
        writeFileSync(o.out,'```vastmind-knowledge\n'+JSON.stringify(meta,null,2)+'\n```\n\n'+e.content+'\n',{encoding:'utf8',flag:'wx'});
        print('已导出：'+o.out);break;
      }
      case 'import': {
        if(!value&&ask)value=(await ask('要导入哪个 Markdown 文件？输入完整路径，回车取消：')).trim();
        if(!value){print(`请输入文件路径，例如：/${kind} import "D:\\${noun}.md"`);break;}
        const raw = readBounded(required(),64000);
        const match = /^```vastmind-knowledge\r?\n([\s\S]*?)\r?\n```\r?\n\r?\n([\s\S]*)$/.exec(raw);
        if (!match) throw new Error('需要 VastMind 导出的 Markdown 格式');
        const meta = z.object({format:z.literal('vastmind-knowledge'),version:z.literal(1),kind:z.enum(['memory','skill']),title:z.string(),summary:z.string(),tags:z.array(z.string()),scope:z.enum(['global','project']),expiresAt:z.string().optional()}).strict().parse(JSON.parse(match[1]!));
        if (meta.kind !== kind) throw new Error('导入类型不匹配');
        const input = EntryInput.parse({title:meta.title,summary:meta.summary,tags:meta.tags,scope:o.scope ?? meta.scope,expiresAt:meta.expiresAt,content:match[2]!.trim()});
        print(k.save(kind,input,'import',{imported:true}));break;
      }
      default: throw new Error('未知操作：'+action);
    }
    return 0;
  } catch (e) {
    if ((e as {code?:string}).code === 'commander.helpDisplayed') return 0;
    err.write(`知识管理：${e instanceof Error ? e.message : String(e)}\n`);return 2;
  } finally {knowledge?.close();}
}

function readBounded(file: string, max = 48000): string {
  const data = readFileSync(file);
  if (data.length > max) throw new Error(`文件过大，最多 ${max} 字节`);
  return data.toString('utf8');
}

import { readFileSync, writeFileSync } from 'node:fs';
import { Command } from 'commander';
import readline from 'node:readline/promises';
import { z } from 'zod';
import { EntryInput, Knowledge, type Kind } from '../knowledge/store.js';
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
  try {
    command.parse(args, {from:'user'});
    const [action = 'list',value] = command.args;
    const o = command.opts();
    knowledge = new Knowledge(resolveWorkspace(o.cwd).root, deps.home);
    const k = knowledge;
    const required = () => { if (!value) throw new Error('缺少条目 ID 或内容参数'); return value; };
    const confirm = async (text: string) => {
      if (deps.ask) return /^(y|yes)$/i.test((await deps.ask(text+'\n确认？[y/N] ')).trim());
      if (!(deps.interactive ?? (process.stdin.isTTY && process.stdout.isTTY))) throw new Error('此操作需要交互确认，请在终端或交互会话中执行');
      const rl = readline.createInterface({input:process.stdin,output:process.stdout});
      try { return /^(y|yes)$/i.test((await rl.question(text+'\n确认？[y/N] ')).trim()); } finally {rl.close();}
    };
    const print = (v:unknown) => out.write(typeof v === 'string' ? v+'\n' : JSON.stringify(v,null,2)+'\n');
    switch (action) {
      case 'list': print(k.list(kind).map(({content,...e})=>e)); break;
      case 'search': print(k.search(kind,value ?? '',false).slice(0,30).map(({entry:{content,...e},score})=>({...e,score}))); break;
      case 'show': print(k.get(required(),kind)); break;
      case 'history': k.get(required(),kind); print(k.history(value!)); break;
      case 'add': case 'update': {
        const old = action === 'update' ? k.get(required(),kind) : undefined;
        if (old && !Number.isInteger(o.revision)) throw new Error('更新需要 --revision <当前版本>');
        if (o.file && o.content !== undefined) throw new Error('--file 和 --content 只能选一个');
        const content = o.file ? readBounded(o.file) : o.content ?? old?.content;
        if (!content) throw new Error('需要 --content 或 --file');
        const entry = k.save(kind,{title:old?.title ?? required(),content,
          scope:o.scope ?? old?.scope ?? 'project',summary:o.summary ?? old?.summary ?? '',
          tags:o.tags?.split(',').filter(Boolean) ?? old?.tags ?? [],expiresAt:o.expiresAt ?? old?.expiresAt,
        },'user',{id:old?.id,revision:o.revision});
        print(entry); break;
      }
      case 'review': {
        const e = k.get(required(),kind);
        if (kind !== 'skill') throw new Error('memory 不需要技能审核');
        if (await confirm(`审核技能 ${e.id} v${e.revision}\n作用域：${e.scope}\n来源：${e.source}\n${e.title}\n${e.summary}\n\n${e.content}`)) print(k.change(e.id,'review',e.revision));
        else print('未审核，保持原状态');
        break;
      }
      case 'enable':case 'disable':case 'remove':case 'restore':case 'purge': {
        const e = k.get(required(),kind);
        if (action === 'purge' && !await confirm(`永久清除 ${e.title} 的知识正文和版本历史；旧会话和导出文件不受影响。`)) {print('已取消');break;}
        print(k.change(e.id,action,e.revision) ?? '已永久清除');break;
      }
      case 'export': {
        const e = k.get(required(),kind);
        if (!o.out) throw new Error('需要 --out <文件>');
        const meta = {format:'vastmind-knowledge',version:1,kind:e.kind,title:e.title,summary:e.summary,tags:e.tags,scope:e.scope,expiresAt:e.expiresAt};
        writeFileSync(o.out,'```vastmind-knowledge\n'+JSON.stringify(meta,null,2)+'\n```\n\n'+e.content+'\n',{encoding:'utf8',flag:'wx'});
        print('已导出：'+o.out);break;
      }
      case 'import': {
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

/** One catalog for help, discovery and readline completion. No model requests. */
export const COMMANDS = [
  {name:'rsi',usage:'/rsi <操作> [任务ID]',description:'修改自身源码、沙箱编译评测、审核切换与回滚',example:'/rsi propose "减少重复读取"'},
  {name:'sandbox',usage:'/sandbox <操作> [id]',description:'Docker 沙箱：环境、工作副本、diff、应用和清理',example:'/sandbox doctor'},
  {name:'help',usage:'/help [命令]',description:'查看全部命令或某个命令的示例',example:'/help memory'},
  {name:'memory',usage:'/memory <操作>',description:'管理长期记忆：保存偏好和项目约定',example:'/memory add "包管理器" --content "使用 pnpm"'},
  {name:'skill',usage:'/skill <操作>',description:'管理可复用技能，审核后才生效',example:'/skill add "新增命令" --file "C:\\Docs\\skill.md"'},
  {name:'knowledge',usage:'/knowledge on|off|used',description:'开关记忆与技能，查看本次使用记录',example:'/knowledge used'},
  {name:'mode',usage:'/mode [default|acceptEdits|plan]',description:'查看或切换权限模式',example:'/mode plan'},
  {name:'diff',usage:'/diff [id] [--stat]',description:'查看改动，默认上一个任务',example:'/diff --stat'},
  {name:'undo',usage:'/undo [id] [--dry-run] [--force]',description:'撤销改动，默认上一个任务',example:'/undo --dry-run'},
  {name:'sessions',usage:'/sessions',description:'列出当前项目最近的任务',example:'/sessions'},
  {name:'rules',usage:'/rules',description:'查看本会话批准的权限规则',example:'/rules'},
  {name:'status',usage:'/status',description:'查看模式、任务和对话长度',example:'/status'},
  {name:'clear',usage:'/clear',description:'清空当前对话，长期记忆保留',example:'/clear'},
  {name:'exit',usage:'/exit',description:'退出 VastMind',example:'/exit'},
] as const;

const ACTIONS = [
  ['list','列出条目'],['search','按关键词查找'],['show','查看完整内容和版本'],
  ['add','创建条目'],['update','按版本更新正文'],['history','查看历史版本'],
  ['enable','启用'],['disable','停用'],['remove','标记删除'],['restore','恢复已删除条目'],
  ['purge','永久清除（需确认）'],['export','导出 Markdown'],['import','导入 Markdown'],
] as const;

export function argumentHint(line:string):string {
  const m=/^\/(memory|skill)\s+(\w+)(?:\s|$)/.exec(line);
  if(!m)return '';
  const [,kind,action]=m;
  const noun=kind==='memory'?'记忆':'技能';
  if(['show','remove','disable','enable','restore','purge','review','history'].includes(action!))return `直接按回车 → 显示${noun}列表 → 输入序号选择。不用填写编号。`;
  if(action==='add')return `直接按回车 → 填写${noun}名称 → 填写内容。`;
  if(action==='update')return `直接按回车 → 选择要修改的${noun} → 填写新内容。`;
  if(action==='export')return `直接按回车 → 选择${noun} → 填写保存文件的位置。`;
  if(action==='import')return '直接按回车 → 输入要导入的 Markdown 文件位置。';
  if(action==='search')return '直接按回车 → 输入要查找的关键词。';
  return '';
}

export function commandHelp(topic = ''): string {
  const name = topic.trim().replace(/^\//,'');
  const entry = COMMANDS.find(c => c.name === name);
  if (!name) return '命令指南（本地操作，不消耗模型 tokens）\n\n' +
    COMMANDS.map(c => `  ${c.usage}\n    ${c.description}`).join('\n') +
    '\n\n输入 / 自动弹出菜单；继续输入字母筛选，↑↓ 选择，Tab 补全，Enter 确认，Esc 收起。\n'+
    '输入 /help memory 或 /help skill 查看例子；? 也能打开本指南。\n'+
    '普通文字 = 交给模型处理的任务。行尾加 \\ 可续行，Ctrl+C 停止当前任务。\n';
  if (!entry) return `没有命令 /${name}。输入 / 或 ? 查看指南。\n`;
  let text = `${entry.usage}\n${entry.description}\n\n示例：\n  ${entry.example}\n`;
  if(name==='rsi')text+='\n/rsi propose    按提示填写源码改进目标\n/rsi list       查看候选\n/rsi build      沙箱修改源码并编译（模型及依赖联网需确认）\n/rsi evaluate   配对评测（调用模型、消耗 tokens）\n/rsi review     审核已达标的代码差异与证据\n/rsi promote    切换已审核的程序版本，重启生效\n/rsi rollback   回到上一个程序版本\n/rsi stop       停止评测\n/rsi resume     继续未完成的评测\n/rsi status     查看当前版本\n默认源码级；--prompt-only 兼容旧的提示改进。\n';
  if(name==='sandbox') text+='\n/sandbox prepare      准备镜像（联网）\n/sandbox list         查看副本会话 ID\n/sandbox diff <id>    查看副本改动\n/sandbox deps <id>    依赖准备（需出网确认）\n/sandbox apply <id>   确认后应用到原项目\n/sandbox undo <id>    撤销已应用改动\n/sandbox stop <id>    停止容器，保留工作卷\n/sandbox clean <id>   清理该任务资源（需确认）\n\n在终端启动：vastmind --sandbox docker\n';
  if (name === 'memory' || name === 'skill') {
    const actions: ReadonlyArray<readonly [string,string]> = name === 'skill' ? [...ACTIONS,['review','查看全文并审核当前版本']] : ACTIONS;
    text += '\n操作：\n'+actions.map(([a,d])=>`  /${name} ${a.padEnd(8)} ${d}`).join('\n')+'\n';
    text += `\n常用示例：\n  /${name} list\n  /${name} search "关键词"\n  /${name} show <id>\n`;
    if (name === 'memory') text += '  /memory add "回答偏好" --content "简短中文回答" --scope global\n';
    else text += '  /skill review <id>\n（技能先成为草稿，用户审核后才能使用。）\n';
    text += `  /${name} update <id> --file "C:\\Docs\\note.md" --revision <当前版本>\n  /${name} --help 查看全部参数\n`;
  }
  return text;
}

/** Only complete known command words/options, never replace IDs, prose or file paths. */
export function completeCommand(line: string): [string[], string] {
  if (!line.startsWith('/')) return [[],line];
  const match = /^\/(\w+)\s+(.*)$/.exec(line);
  let candidates: string[];
  if (!match) candidates = COMMANDS.map(c=>'/'+c.name);
  else {
    const name=match[1]!;const rest=match[2]!;
    const words = rest.split(/\s+/);
    if (words.length === 1) {
      const values = name === 'help' ? COMMANDS.map(c=>c.name)
        : name === 'rsi' ? ['propose','list','show','build','evaluate','review','promote','status','rollback','stop','resume','discard']
        : name === 'sandbox' ? ['doctor','prepare','list','show','diff','deps','apply','undo','recover','stop','clean']
        : name === 'mode' ? ['default','acceptEdits','plan']
        : name === 'knowledge' ? ['on','off','used']
        : name === 'memory' || name === 'skill' ? [...ACTIONS.map(a=>a[0]),...(name==='skill'?['review']:[])] : [];
      candidates=values.map(v=>`/${name} ${v}`);
    } else {
      const last=words.at(-1)!;
      if (!last.startsWith('--')) return [[],line];
      const options=name==='memory'||name==='skill' ? ['--content','--file','--summary','--tags','--scope','--revision','--expires-at','--out','--help']
        : name==='undo' ? ['--dry-run','--force'] : name==='diff' ? ['--stat'] : [];
      const prefix=line.slice(0,line.length-last.length);
      candidates=options.map(o=>prefix+o);
    }
  }
  return [candidates.filter(c=>c.startsWith(line)),line];
}

export function commandSuggestions(line: string): string {
  const [matches]=completeCommand(line);
  if (!matches.length) return `没有匹配 ${line} 的命令，输入 / 查看全部。\n`;
  return matches.map(m=>{
    const [name,action]=m.slice(1).split(/\s+/);
    const description=action ? (ACTIONS.find(a=>a[0]===action)?.[1] ?? (action==='review'?'查看全文并审核当前版本':'')) : COMMANDS.find(c=>c.name===name)?.description;
    return `  ${m}${description?'  '+description:''}`;
  }).join('\n')+'\n';
}

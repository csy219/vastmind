import type readline from 'node:readline';
import type { Writable } from 'node:stream';
import { completeCommand, commandSuggestions, argumentHint } from './commands.js';
import { displayWidth } from './style.js';

/** Overlay beneath readline's editable line. Never writes suggestions to input/history. */
export function attachCommandMenu(rl: readline.Interface, output: Writable,
  enabled: () => boolean): {clear():void; dispose():void} {
  // Node readline routes decoded keys through this hook. Preserve its editor for
  // everything except menu selection, and restore the hook when closing.
  type Editor = readline.Interface & {
    _ttyWrite(s: string, key: {name?:string;ctrl?:boolean;meta?:boolean;shift?:boolean}): void;
  };
  const editor = rl as Editor;
  const original = editor._ttyWrite;
  let visible = false; let selected = 0; let previous = ''; let dismissed = '';
  const clear = () => {
    if (!visible) return;
    output.write('\x1b7\x1b[1B\r\x1b[J\x1b8');
    visible = false;
  };
  const draw = () => {
    if (!enabled() || !rl.line.startsWith('/') || dismissed === rl.line) return;
    const columns = (output as {columns?:number}).columns ?? 80;
    if (rl.cursor !== rl.line.length || rl.getCursorPos().rows > 0) return;
    const [matches] = completeCommand(rl.line);
    const hint=argumentHint(rl.line);
    if (!matches.length && !hint) return;
    if (rl.line !== previous) selected = 0;
    previous = rl.line;
    selected = Math.max(0,Math.min(selected,matches.length-1));
    const start = Math.max(0,selected-5);
    const rows = matches.slice(start,start+6).map((match,i) => {
      const description=commandSuggestions(match).trim();
      let text=`${start+i===selected?'❯':' '} ${description}`;
      while(displayWidth(text)>columns-2) text=text.slice(0,-1);
      return start+i===selected ? `\x1b[7m${text}\x1b[27m` : text;
    });
    rows.push(matches.length?'  ↑↓ 选择 · Tab 补全 · Enter 确认 · Esc 收起':'  按 Enter，跟着提问操作；Esc 收起提示');
    if(hint){let short=hint;while(displayWidth(short)>columns-2)short=short.slice(0,-1);rows.push(short);}
    // Reserve physical rows first so a menu at the bottom scrolls correctly.
    const cursorColumn=rl.getCursorPos().cols;
    output.write('\n'.repeat(rows.length)+`\x1b[${rows.length}A\r`+(cursorColumn?`\x1b[${cursorColumn}C`:''));
    output.write('\x1b7\x1b[1B\r'+rows.join('\r\n')+'\x1b8');
    visible=true;
  };
  editor._ttyWrite = function(s,key = {}) {
    const active=visible && enabled();
    const [matches]=completeCommand(rl.line);
    clear();
    if (active && matches.length && (key.name==='up'||key.name==='down')) {
      selected=(selected+(key.name==='up'?-1:1)+matches.length)%matches.length;
      draw();return;
    }
    if (active && key.name==='escape') {dismissed=rl.line;return;}
    if (active && (key.name==='tab'||key.name==='return') && matches[selected]) {
      const match=matches[selected]!;
      if (key.name==='tab'||rl.line!==match) {
        const editable = rl as unknown as {line:string;cursor:number};
        editable.line = match;
        editable.cursor = match.length;
        rl.prompt(true);
        dismissed=match;
        return;
      }
    }
    if (key.name!=='escape') dismissed='';
    original.call(editor,s,key);
    if (key.name!=='return' && key.name!=='enter') draw();
  };
  return {clear,dispose(){clear();editor._ttyWrite=original;}};
}

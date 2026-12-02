import {it,expect} from 'vitest';
import readline from 'node:readline';
import {PassThrough} from 'node:stream';
import {attachCommandMenu} from '../src/cli/commandMenu.js';

it('shows and filters on typing, selects without submitting, and clears before submission',()=>{
  const input=new PassThrough();const output=new PassThrough();let text='';
  output.on('data',chunk=>text+=chunk.toString());
  const rl=readline.createInterface({input,output,terminal:true});
  let enabled=true;const menu=attachCommandMenu(rl,output,()=>enabled);
  const lines:string[]=[];rl.on('line',line=>lines.push(line));
  try {
    rl.setPrompt('❯ ');rl.prompt();rl.write('/');
    expect(text).toContain('/memory');expect(lines).toEqual([]);
    text='';rl.write('m');expect(text).toContain('/memory');expect(text).not.toContain('/skill');
    rl.write(null,{name:'tab'});expect(rl.line).toBe('/memory');expect(lines).toEqual([]);
    rl.write(null,{name:'return'});expect(lines).toEqual(['/memory']);
    enabled=false;text='';rl.write('/');expect(text).not.toContain('选择');
  } finally {menu.dispose();rl.close();input.destroy();output.destroy();}
});

import {RsiStore,sourceHash,validateSupplement} from './store.js';
import {fileURLToPath} from 'node:url';
import {sha256} from '../tools/fsutil.js';
import fs from 'node:fs';
import path from 'node:path';
export function activeSupplement(home:string):string{
  if(!fs.existsSync(path.join(home,'.vastmind','rsi','active.json')))return '';
  const db=new RsiStore(home);try{
    const a=db.active();if(!a?.id)return '';
    if(sha256(a.prompt)!==a.hash)throw Error('RSI 当前版本内容损坏');
    if(sourceHash(fileURLToPath(new URL('../..',import.meta.url)))!==a.sourceHash)throw Error('VastMind 源码已变化，RSI 旧证据失效，请重新建立候选');
    validateSupplement(a.prompt);return a.prompt;
  }finally{db.close();}
}

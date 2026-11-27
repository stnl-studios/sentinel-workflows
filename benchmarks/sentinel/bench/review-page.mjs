import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {confined,sha256} from './core.mjs';

const PAGE_BYTES=4096;
const quote=value=>"'"+value.replaceAll("'","'\\''")+"'";
/** Read one already-authorized text artifact, never a concatenated bundle. */
export function reviewPage(root,relative,offset=0,expectedHash=null){
 if(typeof relative!=='string'||!relative||path.isAbsolute(relative)||path.normalize(relative)!==relative||
    relative.split(path.sep).some(part=>part==='..'||part==='.git'||part==='tmp'))
  throw Error('REVIEW_PAGE_PATH');
 const file=confined(root,relative);
 if(!fs.lstatSync(file).isFile())throw Error('REVIEW_PAGE_NOT_FILE');
 const bytes=fs.readFileSync(file),hash=sha256(bytes);
 if(!Number.isSafeInteger(offset)||offset<0||offset>bytes.length||offset>0&&expectedHash!==hash||
    offset<bytes.length&&(bytes[offset]&0xc0)===0x80)throw Error('REVIEW_PAGE_CURSOR');
 let end=Math.min(offset+PAGE_BYTES,bytes.length);
 while(end<bytes.length&&(bytes[end]&0xc0)===0x80)end--;
 const body=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes.subarray(offset,end));
 return {body,offset,end,bytes:bytes.length,sha256:hash,next:end===bytes.length?null:end};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 const [file,offset,hash,...extra]=process.argv.slice(2);
 if(extra.length||offset!==undefined&&!/^(?:0|[1-9][0-9]*)$/u.test(offset))throw Error('REVIEW_PAGE_ARGS');
 const {body,...cursor}=reviewPage(process.cwd(),file,offset===undefined?0:Number(offset),hash??null);
 // Emit the exact next invocation so a reader never has to transcribe or
 // omit the byte identity. This grants no new paths and changes no checks.
 const nextCommand=cursor.next===null?null:
  [process.execPath,process.argv[1],file,String(cursor.next),cursor.sha256].map(quote).join(' ');
 process.stdout.write(JSON.stringify({...cursor,nextCommand})+'\n'+body+'\n');
}

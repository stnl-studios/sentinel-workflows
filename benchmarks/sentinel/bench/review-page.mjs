import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {confined,sha256} from './core.mjs';

const PAGE_BYTES=4096;
const quote=value=>"'"+value.replaceAll("'","'\\''")+"'";
export function boundedReviewReadInstruction(engineRoot){
 const page=path.join(engineRoot,'review-page.mjs');
 return "Para ler conteúdo de um snapshot aprovado (approved-preparation.json) ou outro documento autorizado grande, não expanda o snapshot e vários artefatos em uma só chamada. Leia um campo ou artefato aplicável por vez com seleção limitada. Para JSON de uma linha ou se o campo inteiro for grande, a partir da raiz use "+quote(process.execPath)+" "+quote(page)+" CAMINHO_RELATIVO para ler o arquivo autorizado em páginas de até 4096 bytes. Execute o nextCommand literal até completar as partes exigidas, ou, ao ler o arquivo completo, até next=null. Se qualquer leitura truncar, continue na mesma fonte em páginas menores antes de concluir, mesmo que verify-native já tenha retornado; não repita a receita nem o despacho. Só reporte BLOCKED por leitura quando encontrar impedimento concreto ou atingir o prazo fixo. Preserve autenticação, escopo e independência. Não use o paginador para contrato ou controles origin/request/capture em tmp/sentinel.";
}
/** Read one already-authorized text artifact, never a concatenated bundle. */
export function reviewPage(root,relative,offset=0,expectedHash=null){
 if(typeof relative!=='string'||!relative||path.isAbsolute(relative)||path.normalize(relative)!==relative||
    relative.split(path.sep).some(part=>part==='..'||part==='.git'||part==='tmp'))
  throw Error('REVIEW_PAGE_PATH');
 const file=confined(root,relative);
 if(!fs.lstatSync(file).isFile())throw Error('REVIEW_PAGE_NOT_FILE');
 return pageTextBytes(fs.readFileSync(file),offset,expectedHash);
}
export function pageTextBytes(bytes,offset=0,expectedHash=null,pageBytes=PAGE_BYTES){
 const hash=sha256(bytes);
 if(!Number.isSafeInteger(offset)||offset<0||offset>bytes.length||offset>0&&expectedHash!==hash||
    offset<bytes.length&&(bytes[offset]&0xc0)===0x80)throw Error('REVIEW_PAGE_CURSOR');
 let end=Math.min(offset+pageBytes,bytes.length);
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

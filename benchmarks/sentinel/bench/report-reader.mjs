import fs from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {confined,digest,validateProfile} from './core.mjs';
import {resolveCaseProfile} from './case-profile.mjs';
import {renderReport} from './report.mjs';

const knownCases=new Set(['rename','query','import']);
const terminal=new Set(['PASS','FAIL','BLOCKED','TIMEOUT','INTERRUPTED','PREPARATION_FAILED','HARNESS_FAILED']);
const validReceipt=row=>terminal.has(row?.status)&&Object.hasOwn(row,'oracle')&&Object.hasOwn(row,'closed')&&
 (row.oracle===null||['PASS','FAIL'].includes(row.oracle))&&typeof row.closed==='boolean'&&
 (row.status!=='PASS'||(row.oracle==='PASS'&&row.closed&&row.complete===true))&&
 (row.status!=='FAIL'||row.oracle==='FAIL');
const unavailable='Visão após retomada indisponível: evidência ausente ou incompatível. Relatório original abaixo.\n\n';
function read(dir,relative){
 const file=confined(dir,relative),stat=fs.lstatSync(file);
 if(!stat.isFile()||stat.size>128*1024*1024)throw Error('REPORT_EVIDENCE_INVALID');
 return fs.readFileSync(file,'utf8');
}
const json=(dir,relative)=>JSON.parse(read(dir,relative));
function safeOriginalRows(rows){
 return Array.isArray(rows)&&rows.every(row=>row&&typeof row==='object'&&!Array.isArray(row));
}
function boundObservations(root,summary){
 const campaign=json(root,'campaign.json'),{caseIds,repetitions,planned,profile}=campaign;
 validateProfile(profile);
 if(campaign.id!==summary.id||!isDeepStrictEqual(campaign.identity,summary.identity)||
  digest(profile)!==campaign.identity?.profile||!isDeepStrictEqual(profile,summary.profile)||
  !Array.isArray(caseIds)||!caseIds.length||new Set(caseIds).size!==caseIds.length||
  caseIds.some(id=>!knownCases.has(id))||!Number.isSafeInteger(repetitions)||repetitions<1||
  planned!==caseIds.length*repetitions||summary.planned!==planned||summary.repetitions!==repetitions||
  !isDeepStrictEqual(summary.caseIds,caseIds)||!safeOriginalRows(summary.results)||summary.mode!==campaign.mode||
  !isDeepStrictEqual(summary.caseProfiles,campaign.caseProfiles)||summary.startedAt!==campaign.startedAt)throw Error('REPORT_CAMPAIGN_BINDING');
 const keyOf=row=>caseIds.includes(row?.caseId)&&Number.isSafeInteger(row.repetition)&&
  row.repetition>=1&&row.repetition<=repetitions?`${row.caseId}-${row.repetition}`:null;
 const originals=new Map();
 for(const row of summary.results){
  const cell=keyOf(row);
  if(!cell||originals.has(cell))throw Error('REPORT_ORIGINAL_CELL_INVALID');
  originals.set(cell,row);
 }
 const cells=new Set(originals.keys());
 for(const entry of fs.readdirSync(root,{withFileTypes:true})){
  const match=/^(rename|query|import)-([1-9][0-9]*)$/.exec(entry.name);
  if(match&&entry.isDirectory()&&keyOf({caseId:match[1],repetition:Number(match[2])})===entry.name)cells.add(entry.name);
 }
 for(const cell of cells){
  const row=originals.get(cell);
  if(row&&['PREPARATION_FAILED','HARNESS_FAILED'].includes(row.status)){
   // Pool/setup terminal outcome supersedes an optional partial case receipt.
   originals.set(cell,{caseId:row.caseId,repetition:row.repetition,status:row.status,
    error:row.error,measurement:'diagnostic'});
   continue;
  }
  let receipt;
  try{receipt=json(root,`${cell}/result.json`);}
  catch(error){if(error.code!=='ENOENT')throw error;}
  if(!receipt){
   if(row)throw Error('REPORT_ORIGINAL_RECEIPT_MISSING');
   continue;
  }
  const {usage,measurement,...saved}=receipt;
  if(keyOf(saved)!==cell||!validReceipt(saved))throw Error('REPORT_ORIGINAL_RECEIPT_BINDING');
  if(row){
   for(const [key,value]of Object.entries(saved))if(!isDeepStrictEqual(row[key],value))throw Error('REPORT_ORIGINAL_RECEIPT_BINDING');
  }
  let admission;
  try{admission=json(root,`${cell}/measurement-admission.json`);}
  catch(error){if(error.code!=='ENOENT')throw error;}
  if(admission&&(!['official','diagnostic'].includes(admission.measurement)||
   !isDeepStrictEqual(admission.identityAtStart,campaign.identity)||
   !isDeepStrictEqual(admission.identityAtEnd,campaign.identity)||
   (admission.measurement==='official'&&admission.harnessValid!==true)))
   throw Error('REPORT_ORIGINAL_ADMISSION_MISMATCH');
  const attribution={measurement:admission?.measurement??'diagnostic',harnessValid:admission?.harnessValid??null};
  if(row&&(row.measurement!==attribution.measurement||
   (admission&&(row.harnessValid??null)!==attribution.harnessValid)))throw Error('REPORT_ORIGINAL_ADMISSION_MISMATCH');
  originals.set(cell,{...saved,...attribution});
 }
 const lastUsed=new Map(),receipts=new Map();
 for(const cell of cells){
  const dir=confined(root,cell);
  if(!fs.existsSync(dir))continue;
  const numbered=fs.readdirSync(dir).flatMap(name=>{
   const match=/^recovery-([1-9][0-9]*)-result\.json$/.exec(name);
   return match&&Number.isSafeInteger(Number(match[1]))?[[Number(match[1]),name]]:[];
  }).sort(([a],[b])=>a-b);
  if(numbered.length)receipts.set(cell,numbered);
 }
 const recoveries=summary.recoveries.map(({cell,result})=>{
  if(!validReceipt(result)||!caseIds.includes(result.caseId)||!Number.isSafeInteger(result.repetition)||
   result.repetition<1||result.repetition>repetitions||cell!==`${result.caseId}-${result.repetition}`||
   result.measurement!=='diagnostic'||result.usageScope!=='reported-responses-only'||
   result.effectiveProfileDigest!==digest(resolveCaseProfile(profile,result.caseId))||
   (result.status==='PASS'&&!(result.closed===true&&result.oracle==='PASS'&&result.complete===true)))throw Error('REPORT_RECOVERY_BINDING');
  const dir=confined(root,cell);
  const last=lastUsed.get(cell)??0;
  const found=receipts.get(cell)?.find(([index,name])=>{
   if(index<=last)return false;
   const {usage,...saved}=json(dir,name);
   return isDeepStrictEqual(saved,result);
  });
  if(!found)throw Error('REPORT_RECOVERY_RECEIPT_MISSING');
  lastUsed.set(cell,found[0]);
  return {cell,result};
 });
 for(const [cell,numbered]of receipts)if(numbered.at(-1)[0]!==lastUsed.get(cell))
  throw Error('REPORT_RECOVERY_RECEIPT_NOT_LATEST');
 return {results:[...originals.values()],recoveries};
}

/** Read-only reporting view. A bad overlay never hides the saved original. */
export function readCampaignReport(root,id){
 let summary;
 try{summary=json(root,'summary.json');}
 catch(error){return (error.code==='ENOENT'?'':unavailable)+read(root,'report.md');}
 if(summary?.id!==id)return unavailable+read(root,'report.md');
 if(!Array.isArray(summary.recoveries)||summary.recoveries.length===0)
  return (summary.recoveries!=null&&!Array.isArray(summary.recoveries)?unavailable:'')+read(root,'report.md');
 try{
  const bound=boundObservations(root,summary);
  return 'Visualização diagnóstica dos resultados de retomada vinculados aos registros locais (relatório original preservado).\n\n'+renderReport({...summary,...bound});
 }catch{return unavailable+read(root,'report.md');}
}

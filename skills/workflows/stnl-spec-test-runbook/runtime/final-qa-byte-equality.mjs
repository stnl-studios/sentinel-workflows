// A data-only built-in. It never dispatches a command; it observes exactly
// two approved regular files, then reuses only after one authenticated repair.
import path from 'node:path';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {readBoundedOwnedFile} from './execution-publication.mjs';
import {parseCurrentJson} from './execution-current.mjs';
import {currentEvidenceValueSha256 as digest} from './current-evidence-state.mjs';
import {deriveRepairSuccessor} from './final-qa-successor.mjs';
import {BYTE_EQUALITY_V1} from './final-qa-selectors.mjs';

const format='stnl-final-qa-byte-equality-v1';
const sha=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
const sha256=/^sha256:[a-f0-9]{64}$/u;
const key=(work,delivery)=>work?.[0]?.inputs?.find(([id])=>id===delivery)?.[1];
const fields=['activationId','format','manifest','outcome','selector','testedWork'];
export const byteQaFilename=scenario=>scenario+'.bytes.json';

function operandRows(selector,manifest){
  if(!Array.isArray(manifest?.entries))return null;
  const rows=selector.files.map(name=>{
    const found=manifest.entries.filter(entry=>entry.path===name);
    const [row]=found;
    if(found.length!==1||row.kind!=='file'||!sha256.test(row.sha256??'')
      ||!Number.isInteger(row.mode)||row.mode<0||row.mode>0o777)return null;
    return {path:row.path,kind:row.kind,sha256:row.sha256,mode:row.mode};
  });
  return rows.every(Boolean)?rows:null;
}

export function byteQaSelector({item,member}){
  return {scenario:item.scenario,criterion:item.criterion,deliveryId:member.deliveryId,
    builtin:item.builtin,files:item.files};
}

function admitted({image,activation,work,selector}){
  if(image.inspection.state!=='COMPLETE'||activation.activeAttempt!==null||work.length!==1
    ||work[0].repository!==image.context.productRoot||work[0].approvedWork!==activation.normativeSha256
    ||selector.builtin!==BYTE_EQUALITY_V1)return null;
  const manifest=image.observedByDelivery.get(selector.deliveryId)?.manifest;
  const operands=operandRows(selector,manifest);
  if(!operands||digest(manifest)!==key(work,selector.deliveryId))return null;
  return {manifest,operands};
}

// The comparator's only inputs are the exact buffers matching the admitted
// manifest. Reopening a completed record never executes this observer.
export async function observeByteQa(args){
  const current=admitted(args);
  if(!current)return null;
  const {image,activation,work,selector}=args;
  const values=[];
  for(const row of current.operands){
    const source=await readBoundedOwnedFile(path.join(image.context.productRoot,...row.path.split('/')),1024*1024);
    if(source.mode!==row.mode||sha(source.bytes)!==row.sha256
      ||values.some(value=>equal(value.identity,source.identity)))return null;
    values.push(source);
  }
  return {format,selector,activationId:activation.activationId,testedWork:work,manifest:current.manifest,
    outcome:values[0].bytes.equals(values[1].bytes)?'equal':'different'};
}

// This projection accepts only a producer-owned original and recognises
// no model-supplied receipt or reuse assertion.
export async function readByteQa(args,repairSources=[]){
  const {directory,image,activation,work,selector}=args;
  const unavailable=(reason='FINAL_QA_RECEIPT_UNRESOLVED')=>({status:'pending',reason});
  try{
    const current=admitted(args);
    if(!current)return unavailable('FINAL_QA_BYTE_INPUT_UNPROVEN');
    const filename=path.join(directory,byteQaFilename(selector.scenario));
    let bytes;
    try{({bytes}=await readBoundedOwnedFile(filename,4*1024*1024));}
    catch(error){if(error.code==='ENOENT')return unavailable('FINAL_QA_NOT_RUN');throw error;}
    const original=parseCurrentJson(bytes.toString('utf8'));
    if(!bytes.equals(Buffer.from(JSON.stringify(original)+'\n'))||!equal(Object.keys(original).sort(),fields)||original.format!==format||!equal(original.selector,selector)
      ||!Array.isArray(original.testedWork)||original.testedWork.length!==1
      ||!['equal','different'].includes(original.outcome)
      ||digest(original.manifest)!==key(original.testedWork,selector.deliveryId))return unavailable();
    const originalRows=operandRows(selector,original.manifest);
    if(!originalRows||!equal(current.operands,originalRows)
      ||(originalRows[0].sha256===originalRows[1].sha256)!==(original.outcome==='equal'))return unavailable();
    const originalSha256=sha(bytes);
    if(equal(original.testedWork,work)&&original.activationId===activation.activationId)
      return {status:original.outcome==='equal'?'observed':'failed',exit:original.outcome==='equal'?0:1,
        receipt:filename,receiptSha256:originalSha256};
    if(original.outcome!=='equal')return unavailable();
    let repaired=null;
    for(const source of repairSources){
      const match=await deriveRepairSuccessor({directory,image,activation,scenario:source.scenario,criterion:source.criterion,work});
      if(!match||!source.repairFiles.includes(match.changedFile)
        ||!equal(match.priorBinding.testedWork,original.testedWork)
        ||match.source.activationId!==original.activationId||selector.files.includes(match.changedFile))continue;
      if(repaired)return unavailable();
      repaired=match;
    }
    if(!repaired)return unavailable();
    const proof={format:'stnl-final-qa-byte-reuse-v1',originalSha256,selector,testedWork:work,activationId:activation.activationId,
      repairCandidateSha256:repaired.candidate,repairSourceReceiptSha256:repaired.priorSha};
    return {status:'reused',exit:0,receipt:filename,receiptSha256:digest(proof),sourceReceiptSha256:originalSha256};
  }catch{return unavailable();}
}

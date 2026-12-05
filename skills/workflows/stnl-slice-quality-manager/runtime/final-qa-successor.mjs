// Derive the successor file from owned prior evidence and a completed,
// narrowly bound repair. No caller-supplied path or retry count is used.
import path from 'node:path';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {readOwnedFile} from './execution-publication.mjs';
import {parseCurrentJson} from './execution-current.mjs';
import {currentEvidenceValueSha256} from './current-evidence-state.mjs';

const sha=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
const isSha=value=>typeof value==='string'&&/^sha256:[0-9a-f]{64}$/u.test(value);
const read=async filename=>{
  const before=await fs.lstat(filename);
  if(!before.isFile()||before.size>4*1024*1024)throw new Error('oversized or non-regular final QA authority');
  const owned=await readOwnedFile(filename);
  if(owned.bytes.length>4*1024*1024)throw new Error('oversized final QA authority');
  return {bytes:owned.bytes,value:parseCurrentJson(owned.bytes.toString('utf8'))};
};

async function deriveRepairSuccessor({directory,image,activation,scenario,criterion,work}) {
  if(!/^TR-[0-9]{3,}$/u.test(scenario)||image.inspection.state!=='COMPLETE'
    ||activation.activeAttempt!==null||!Array.isArray(work)||work.length!==1)return null;
  try {
    const priorFile=path.join(directory,scenario+'.json');
    const {value:prior}=await read(priorFile);
    const binding=prior.executionContext?.invocation?.binding;
    if(prior.format!=='stnl-runner-execution-v2'||prior.status!=='completed'
      ||binding?.purpose!=='approved-final-qa'||binding.scenario!==scenario||binding.criterion!==criterion
      ||prior.executionContext.invocation.outputFile!==priorFile||prior.checks?.length!==1
      ||!Number.isSafeInteger(prior.checks[0].exit)||prior.checks[0].exit===0)return null;
    const priorSha=currentEvidenceValueSha256(prior),key=priorSha.slice(7);
    const namespace=path.dirname(directory);
    const {value:publication}=await read(path.join(namespace,'final-qa-repair-applied-'+key+'.json'));
    const {bytes:intentBytes,value:intent}=await read(path.join(namespace,'final-qa-repair-intent-'+key+'.json'));
    const candidate=publication.candidateSha256;
    if(!isSha(candidate)||publication.format!=='stnl-final-qa-repair-applied-v1'
      ||intent.format!=='stnl-final-qa-repair-intent-v2'||intent.candidateSha256!==candidate
      ||sha(intentBytes)!==publication.intentSha256||!equal(publication.source,intent.source)
      ||intent.review?.format!=='stnl-final-qa-repair-review-v2'||!isSha(intent.reviewReceiptSha256)||intent.review.decision!=='approved'
      ||intent.review.candidateSha256!==candidate||intent.review.failureReceiptSha256!==priorSha)return null;
    const reviewBase=path.join(namespace,'final-qa-review-'+candidate.slice(7));
    const {bytes:reviewBytes,value:review}=await read(reviewBase+'.receipt.json');
    if(sha(reviewBytes)!==intent.reviewReceiptSha256||review.format!=='stnl-final-qa-repair-review-receipt-v1'
      ||!equal(review.review,intent.review)||review.tool?.status!=='completed')return null;
    const {bytes:packetBytes,value:packet}=await read(path.join(namespace,'final-qa-repair-'+candidate.slice(7)+'.json'));
    const source=publication.source,action=publication.nextAction;
    const change=packet.changes?.[0];
    if(sha(packetBytes)!==candidate||packet.format!=='stnl-final-qa-repair-candidate-v1'||packet.changes.length!==1
      ||!equal(packet.source,source)||packet.specPath!==image.context.logicalAuthorityPath
      ||source.scenario!==scenario||source.criterion!==criterion||source.receiptSha256!==priorSha
      ||source.exit!==prior.checks[0].exit||!equal(source.testedWork,binding.testedWork)
      ||source.activationId!==intent.review.activationId||source.activationId===activation.activationId
      ||!Number.isSafeInteger(intent.sourceSequence)||publication.sourceSequence!==intent.sourceSequence
      ||activation.sequence!==intent.sourceSequence+3
      ||action?.operation!=='VALIDATE_SLICE'||action.slice!==intent.slice||action.deliveryId!==source.deliveryId
      ||activation.lastAttempt?.operation!=='VALIDATE_SLICE'||activation.lastAttempt.deliveryId!==source.deliveryId
      ||activation.lastAttempt.slice!==action.slice||activation.lastAttempt.outcome!=='recorded'
      ||!image.inspection.deliveries.some(item=>item.deliveryId===source.deliveryId&&item.formalStatus==='PASS'
        &&item.observedValidation==='current')
      ||change.path!==intent.file||change.path!==publication.file
      ||change.beforeSha256!==intent.beforeSha256||change.beforeSha256!==publication.beforeSha256
      ||change.afterSha256!==intent.afterSha256||change.afterSha256!==publication.afterSha256
      ||!equal(work,publication.changedWork))return null;
    const operationId=activation.lastAttempt.operationRef?.operationId;
    if(typeof operationId!=='string'||!(/^[0-9a-f-]{36}$/u).test(operationId))return null;
    const {value:base}=await read(path.join(namespace,operationId,'base.activation.json'));
    if(base.activationId!==source.activationId||base.sequence!==intent.sourceSequence
      ||base.activeAttempt!==null||base.normativeSha256!==activation.normativeSha256)return null;
    const entry=image.observedByDelivery.get(source.deliveryId)?.manifest.entries
      .find(entry=>entry.path===change.path);
    if(entry?.kind!=='file'||entry.sha256!==change.afterSha256||entry.mode!==intent.mode)return null;
    return {priorSha,priorFile,prior,priorBinding:binding,receipt:path.join(directory,scenario+'.from-'+key+'.json')};
  } catch {
    // An absent, interrupted or uncertain lineage does not permit a replay.
    return null;
  }
}

// Do not carry forward a PASS just because a different slice was repaired.
// A previously settled passing check whose whole-work identity changed may
// run once at the exact authenticated repair boundary; its old receipt stays
// immutable. An interrupted, unrelated stale, or failed receipt cannot use
// this path.
export async function deriveFinalQaSuccessor(args, approvedRepairSources = []) {
  const direct=await deriveRepairSuccessor(args);
  if(direct)return direct;
  const {directory,scenario,criterion,work}=args;
  if(!/^TR-[0-9]{3,}$/u.test(scenario)||!Array.isArray(work)||work.length!==1)return null;
  try {
    const priorFile=path.join(directory,scenario+'.json');
    const {value:prior}=await read(priorFile);
    const invocation=prior.executionContext?.invocation,priorBinding=invocation?.binding;
    if(prior.format!=='stnl-runner-execution-v2'||prior.status!=='completed'
      ||priorBinding?.purpose!=='approved-final-qa'||priorBinding.scenario!==scenario
      ||priorBinding.criterion!==criterion||invocation.outputFile!==priorFile
      ||prior.checks?.length!==1||prior.checks[0].exit!==0
      ||equal(priorBinding.testedWork,work))return null;
    let repair=null;
    for(const source of approvedRepairSources) {
      if(source.scenario===scenario)continue;
      const candidate=await deriveRepairSuccessor({...args,scenario:source.scenario,criterion:source.criterion});
      if(!candidate||!equal(candidate.priorBinding.testedWork,priorBinding.testedWork))continue;
      if(repair)return null;
      repair={...candidate,source};
    }
    if(!repair)return null;
    // Key the new slot only on the authenticated repair, so a sibling
    // receipt rewrite cannot allocate another attempt.
    const priorSha=currentEvidenceValueSha256(prior);
    return {priorSha,priorFile,prior,priorBinding,repair,
      receipt:path.join(directory,scenario+'.after-'+repair.priorSha.slice(7)+'.json')};
  } catch {
    return null;
  }
}

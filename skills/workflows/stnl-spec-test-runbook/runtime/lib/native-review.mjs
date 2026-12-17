// Exact-target review coordination. Callers supply an authoritative current
// read and a native host adapter, never a verdict from the browser or manifest.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readOwnedFile, syncLockParent, writeNew } from '../execution-publication.mjs';
import { readRunbookReviewEvidence } from '../generate-runbook.mjs';

const sha = bytes => 'sha256:'+createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value)+'\n');
const digest = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/u.test(value);
const revision = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value);
const identity = value => typeof value === 'string' && value.length>0 && value.length<=512 && !/[\x00-\x1f\x7f]/u.test(value);
const schema = (value,keys) => value && typeof value==='object' && !Array.isArray(value)
  && Object.keys(value).sort().join('\0')===[...keys].sort().join('\0');
const owned = async file => {
  try {
    const info=await fs.lstat(file);
    if(!info.isFile()||info.size>64*1024)throw new Error('review record is not bounded');
    const {bytes}=await readOwnedFile(file);
    if(bytes.length>64*1024)throw new Error('review record is not bounded');
    const value=JSON.parse(bytes);
    if(!bytes.equals(json(value)))throw new Error('review record is not canonical');
    return {bytes,value};
  } catch(error) { if(error.code==='ENOENT')return null; throw error; }
};

function checkedTargets(input) {
  if(!input || input.finalQa!=='passed' || !digest(input.approvedScopeSha256)
    ||!digest(input.runbookSha256) || !Array.isArray(input.repositories)
    ||!input.repositories.length || input.repositories.length>32)return null;
  const ids=new Set();
  const result=[];
  for(const entry of input.repositories){
    if(!schema(entry,['repositoryId','base','head','diffSha256','instructionsSha256'])
      ||!identity(entry.repositoryId)||ids.has(entry.repositoryId)
      ||!revision(entry.base)||!revision(entry.head)
      ||!(entry.diffSha256===null||digest(entry.diffSha256))||!digest(entry.instructionsSha256))return null;
    ids.add(entry.repositoryId);
    if(entry.diffSha256!==null){
      const {repositoryId,base,head,diffSha256,instructionsSha256}=entry;
      const binding={format:'stnl-native-review-target-v1',approvedScopeSha256:input.approvedScopeSha256,
        repositoryId,base,head,diffSha256,instructionsSha256};
      result.push({binding,targetSha256:sha(json(binding))});
    }
  }
  return {runbookSha256:input.runbookSha256,targets:result.sort((a,b)=>a.binding.repositoryId<b.binding.repositoryId?-1:1)};
}

function asCompleted(proof, targetSha256) {
  const fields=['targetSha256','host','invocationId','terminal','verdict','outputSha256'];
  const detailed=schema(proof,[...fields,'summary','findings']);
  if(!(schema(proof,fields)||detailed)
    ||proof.targetSha256!==targetSha256||!['codex','claude-code'].includes(proof.host)
    ||!identity(proof.invocationId)||proof.terminal!=='completed'
    ||!['clean','findings'].includes(proof.verdict)||!digest(proof.outputSha256))return null;
  if(detailed && (!identity(proof.summary)||!Array.isArray(proof.findings)||proof.findings.length>32
    ||(proof.verdict==='clean')!==(proof.findings.length===0)
    ||proof.findings.some(f=>!schema(f,['path','line','message'])||!identity(f.path)
      ||!Number.isSafeInteger(f.line)||f.line<1||!identity(f.message))))return null;
  const {host,invocationId,terminal,verdict,outputSha256}=proof;
  return {targetSha256,host,invocationId,terminal,verdict,outputSha256,
    ...(detailed?{summary:proof.summary,findings:proof.findings}:{})};
}

export async function coordinateNativeReview({directory, readCurrent, adapter, prepareOnly = false, expectedDispatch = null}) {
  const blocked=(reason,reviews=[])=>({state:'NATIVE_REVIEW_PENDING',reason,reviews});
  const initial=checkedTargets(await readCurrent());
  if(!initial)return blocked('CURRENT_RUNBOOK_PASS_REQUIRED');
  const dispatchSha256=sha(json(initial));
  if(expectedDispatch!==null&&expectedDispatch!==dispatchSha256)return blocked('REVIEW_DISPATCH_STALE');
  const root=await fs.realpath(directory);
  const physical=await fs.lstat(root);
  if(root!==directory||!physical.isDirectory())return blocked('REVIEW_DIRECTORY_UNPROVEN');
  const statuses=[], remaining=[];
  const currentMatches=async()=>{
    const now=checkedTargets(await readCurrent());
    const metadata=await fs.lstat(root);
    return metadata.isDirectory()&&metadata.dev===physical.dev&&metadata.ino===physical.ino
      &&await fs.realpath(root)===root&&now&&json(now).equals(json(initial));
  };
  for(const {binding,targetSha256} of initial.targets){
    if(!await currentMatches())return blocked('REVIEW_TARGET_CHANGED',statuses);
    const key=targetSha256.slice(7);
    const intentPath=path.join(root,key+'.started.json');
    const settlementPath=path.join(root,key+'.completed.json');
    const intent={format:'stnl-native-review-start-v1',binding,targetSha256};
    const settled=await owned(settlementPath);
    if(settled){
      const started=await owned(intentPath);
      const saved=asCompleted(settled.value?.native,targetSha256);
      if(!started?.bytes.equals(json(intent))||!saved
        ||settled.value?.format!=='stnl-native-review-completed-v1'
        ||settled.value?.intentSha256!==sha(started.bytes))return blocked('REVIEW_RECEIPT_UNPROVEN',statuses);
      statuses.push({repositoryId:binding.repositoryId,...saved,reused:true});
      continue;
    }
    if(await owned(intentPath))return blocked('REVIEW_ALREADY_STARTED',statuses);
    if(prepareOnly){
      remaining.push(targetSha256);
      continue;
    }
    if(typeof adapter?.available!=='function'||typeof adapter.review!=='function'||!await adapter.available())
      return blocked('NATIVE_REVIEW_UNAVAILABLE',statuses);
    if(!await currentMatches())return blocked('REVIEW_TARGET_CHANGED',statuses);
    try{await writeNew(intentPath,json(intent));await syncLockParent(root);}
    catch(error){if(error.code==='EEXIST')return blocked('REVIEW_ALREADY_STARTED',statuses);throw error;}
    // The host adapter is the only authority on the native transport. Once
    // reserved, unknown dispatch/conclusion cannot be replayed as a new review.
    let proof;
    try{proof=await adapter.review({binding,targetSha256});}
    catch(error){
      const reason=error?.code==='NATIVE_REVIEW_HOST_ROUTING_FAILED'
        ? 'NATIVE_REVIEW_HOST_ROUTING_FAILED' : 'NATIVE_REVIEW_INTERRUPTED';
      return blocked(reason,statuses);
    }
    if(!await currentMatches())return blocked('REVIEW_TARGET_CHANGED',statuses);
    const native=asCompleted(proof,targetSha256);
    if(!native)return blocked('NATIVE_REVIEW_CONCLUSION_UNPROVEN',statuses);
    const completed={format:'stnl-native-review-completed-v1',intentSha256:sha(json(intent)),native};
    await writeNew(settlementPath,json(completed));
    await syncLockParent(root);
    statuses.push({repositoryId:binding.repositoryId,...native,reused:false});
  }
  if(!await currentMatches())return blocked('REVIEW_TARGET_CHANGED',statuses);
  if(statuses.some(review=>review.verdict==='findings'))return {...blocked('NATIVE_REVIEW_FINDINGS',statuses),runbookSha256:initial.runbookSha256};
  if(remaining.length)return {state:'NATIVE_REVIEW_DISPATCH_REQUIRED',dispatchSha256,
    targetSha256s:remaining,runbookSha256:initial.runbookSha256,reviews:statuses};
  return {state:'AWAITING_HUMAN_CLOSE',runbookSha256:initial.runbookSha256,reviews:statuses};
}

// Accept only the primary repository and explicitly authorized companions
// whose exact evidence was rechecked by final QA.
// The host still has to supply exact scope/origin evidence for the diff;
// a caller-provided green summary cannot enter this route.
export async function reviewCurrentRunbook({
  specPath, manifestPath, options = {}, finalReportPath, directory, describe, adapter, prepareOnly, expectedDispatch,
}) {
  const first=await readRunbookReviewEvidence(specPath, manifestPath, options, finalReportPath);
  if(!first)return {state:'NATIVE_REVIEW_PENDING',reason:'CURRENT_RUNBOOK_PASS_REQUIRED',reviews:[]};
  const location=typeof directory==='function'?await directory(first):directory;
  return coordinateNativeReview({
    directory:location, adapter, prepareOnly, expectedDispatch,
    readCurrent: async () => {
      const qa = await readRunbookReviewEvidence(specPath, manifestPath, options, finalReportPath);
      if (!qa || !Array.isArray(qa.testedWork) || !qa.testedWork.length || !Array.isArray(qa.reviewWitness)) return null;
      const primary=qa.testedWork[0];
      const companions=qa.companionReviews??[];
      if(companions.length!==qa.testedWork.length-1)return null;
      const repositories=[];
      for(const [index,work] of qa.testedWork.entries()){
        const {repository,revision,approvedWork}=work;
        const companion=index===0?null:companions[index-1];
        if(approvedWork!==primary.approvedWork||index>0
          &&(companion.repository!==repository||companion.base!==work.reviewBase||!Array.isArray(companion.changes)))return null;
        const changes=companion?.changes??qa.reviewWitness;
        const descriptor=await describe({repository,revision,approvedWork,changes,reviewMaterialRoot:qa.reviewMaterialRoot,
          ...(companion?{approvedBase:companion.base}:{})});
        if(descriptor?.repositoryId!==repository||descriptor?.head!==revision
          ||(companion&&descriptor.base!==companion.base)
          ||(descriptor.diffSha256!==null)!==(changes.length>0))return null;
        repositories.push(descriptor);
      }
      return { finalQa:qa.finalQa,runbookSha256:qa.runbookSha256,
        approvedScopeSha256:primary.approvedWork,repositories };
    },
  });
}

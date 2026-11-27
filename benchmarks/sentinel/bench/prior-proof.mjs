import {pathToFileURL} from 'node:url';
import {confined,sha256} from './core.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
const proofHash=bytes=>'sha256:'+sha256(bytes);
function refuse(reason){throw Object.assign(Error(reason),{code:'PRIOR_PROOF_REFUSED'});}
function readJson(bytes){
 if(!bytes)refuse('Authenticated image is missing a required file');
 return JSON.parse(Buffer.from(bytes).toString('utf8'));
}

async function stockCapture(manifest,specPath){
 const file=confined(manifest.home,'.codex/skills/stnl-slice-executor/runtime/execution-current-reader.mjs');
 const {captureCurrentExecution}=await import(pathToFileURL(file).href);
 return captureCurrentExecution(specPath);
}

/** Prior formal proof is evidence, never authority to operate on another delivery. */
export async function readPriorProof({manifest,authority,capture=stockCapture}){
 const current=authority?.current?.output, handoff=current?.normalHandoff;
 if(authority?.current?.exitCode!==0||!uuid.test(current?.activationId??'')||
  !uuid.test(handoff?.deliveryId??'')||!handoff?.slice||!handoff?.operation)
  refuse('No exact current handoff for prior proof');
 const spec=confined(manifest.workspace,authority.specPath);
 if(spec!==authority.specPath)refuse('Prior proof spec differs from current handoff');
 const image=await capture(manifest,spec); // Stock quiet capture authenticates the complete image.
 const actual=image?.inspection, observed=actual?.normalHandoff;
 const activation=readJson(image?.activationBytes);
 if(actual?.activationId!==current.activationId||activation.activationId!==current.activationId||
  activation.activeAttempt!==null||actual.state!==current.state||observed?.operation!==handoff.operation||
  observed.slice!==handoff.slice||observed.deliveryId!==handoff.deliveryId)
  refuse('Quiet activation or handoff changed before prior proof read');

 const preparation=readJson(image.files.get('approved-preparation.json'));
 const ids=preparation.normativeProjection?.deliveries
  ?.find(leaf=>leaf.deliveryId===handoff.deliveryId)?.dependencies;
 if(!Array.isArray(ids)||ids.some(id=>!uuid.test(id)||id===handoff.deliveryId)||new Set(ids).size!==ids.length)
  refuse('Prepared handoff has invalid predecessor identities');
 if(!ids.length)return null;
 const members=[...(actual.deliveries??[]),...(actual.completed??[])];
 let proofBytes=0;
 const dependencies=ids.map(deliveryId=>{
  const previous=members.find(row=>row.deliveryId===deliveryId);
  if(previous?.formalStatus!=='PASS'||previous.persistedValidation!=='current')
   refuse('Required predecessor does not have formal PASS');
  const bytes=image.files.get('evidence/'+deliveryId+'.json');
  if(!bytes||proofHash(bytes)!==previous.evidenceSha256)
   refuse('Prior proof bytes differ from authenticated inspection');
  const carrier=readJson(bytes),record=carrier.validation;
  if(carrier.deliveryId!==deliveryId||carrier.slice!==previous.slice||
   record?.kind!=='validation'||record.origin?.deliveryId!==deliveryId||record.origin?.slice!==previous.slice||
   record.origin?.operation!=='VALIDATE_SLICE'||typeof record.id!=='string'||!record.id||
   typeof record.recordUtf8!=='string'||!record.recordUtf8.trim())
   refuse('Required predecessor has no bound formal validation record');
  proofBytes+=Buffer.byteLength(record.recordUtf8);
  if(proofBytes>128*1024)refuse('Prior formal records exceed the review packet limit');
  return {slice:previous.slice,deliveryId,evidenceSha256:previous.evidenceSha256,
   formalStatus:'PASS',recordId:record.id,recordSha256:proofHash(record.recordUtf8),recordUtf8:record.recordUtf8};
 });
 return {activationId:current.activationId,slice:handoff.slice,deliveryId:handoff.deliveryId,dependencies};
}

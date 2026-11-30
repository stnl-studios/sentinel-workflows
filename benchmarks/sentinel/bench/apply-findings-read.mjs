import fs from 'node:fs';
import path from 'node:path';
import {confined,sha256} from './core.mjs';

const hash=/^sha256:[a-f0-9]{64}$/u;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
const maxEvidenceBytes=16*1024*1024;

function refuse(reason){throw Object.assign(new Error(reason),{code:'APPLY_FINDINGS_READ_REFUSED'});}

/**
 * Read findings before opening APPLY. Stock inspect-evidence authenticates the
 * entire carrier but exposes only its index; read exactly the indexed bytes.
 * This is input to a correction, not permission to perform one.
 */
export function readApplyFindings({workspace,specPath=undefined,authority,inspectEvidence}){
 const current=authority?.current?.output, h=current?.normalHandoff;
 const {activationId}=current??{}, {slice,deliveryId}=h??{};
 const delivery=current?.deliveries?.find(row=>row?.deliveryId===deliveryId);
 if(authority?.current?.exitCode!==0||current?.state!=='VALIDATION_NEEDS_FIX'||
  h?.operation!=='APPLY_FINDINGS'||!uuid.test(activationId??'')||!uuid.test(deliveryId??'')||
  !/^slice-[0-9]{2,}$/u.test(slice??'')||delivery?.slice!==slice||
  delivery.formalStatus!=='NEEDS_FIX'||!hash.test(delivery.evidenceSha256??''))
  refuse('No active APPLY delivery with sealed formal findings');
 const spec=confined(workspace,specPath??authority.specPath);
 if(spec!==authority.specPath)refuse('Findings spec differs from current handoff');
 const relative=`evidence/${deliveryId}.json`;
 const index=inspectEvidence(spec,deliveryId);
 if(index?.format!=='stnl-evidence-inspection-v1'||index.selection!=='index'||
  index.inspectionState!==current.state||index.deliveryInspection?.formalStatus!=='NEEDS_FIX'||
  index.activationId!==activationId||index.deliveryId!==deliveryId||index.slice!==slice||
  index.evidencePath!==relative||index.evidenceSha256!==delivery.evidenceSha256)
  refuse('Authenticated evidence index differs from current APPLY handoff');
 const file=confined(spec,`execution/${relative}`);
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
 try{
  const before=fs.fstatSync(fd);
  if(!before.isFile()||before.nlink!==1||before.size===0||before.size>maxEvidenceBytes)
   refuse('Unsupported evidence carrier file');
  const bytes=Buffer.alloc(before.size+1);let read=0;
  while(read<bytes.length){
   const n=fs.readSync(fd,bytes,read,bytes.length-read,null);if(n===0)break;read+=n;
  }
  const after=fs.fstatSync(fd), live=fs.lstatSync(file);
  if(read!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs||
   after.ctimeMs!==before.ctimeMs||live.isSymbolicLink()||live.ino!==before.ino||
   live.dev!==before.dev||live.nlink!==1||confined(workspace,file)!==file)
   refuse('Evidence carrier changed during read');
  const exact=bytes.subarray(0,read);
  if(`sha256:${sha256(exact)}`!==index.evidenceSha256)refuse('Evidence bytes differ from authenticated index');
  const bundle=JSON.parse(exact.toString('utf8'));
  if(bundle.format!=='stnl-current-evidence-v1'||bundle.deliveryId!==deliveryId||bundle.slice!==slice||
   !Array.isArray(bundle.openFindings)||!bundle.openFindings.some(f=>f.severity==='blocking'))
   refuse('Authenticated carrier has no blocking findings for this delivery');
  return {activationId,slice,deliveryId,evidenceSha256:index.evidenceSha256,findings:bundle.openFindings};
 }finally{fs.closeSync(fd);}
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {sha256} from '../core.mjs';
import {readApplyFindings} from '../apply-findings-read.mjs';

const repo=fileURLToPath(new URL('../../../../',import.meta.url));
const scratch=path.join(repo,'benchmark-temp');
const activationId='d1b24f91-d037-4552-b6c4-0a997762bff3';
const deliveryId='513d89e1-649c-49c8-9c81-792cd85b2a9d';
const slice='slice-03';
const findings=[
 {id:'finding-07',severity:'blocking',originAttempt:'attempt-12',problem:'Missing assertion',
  evidence:'Case returns the right value but never checks state',impact:'Regression would pass',
  relatedAuthority:'AC-009',expectedCorrection:'Assert state remains unchanged'},
 {id:'finding-12',severity:'advisory',originAttempt:'attempt-08',problem:'Weak diagnostic',
  evidence:'Error lacks context',impact:'Slow diagnosis',relatedAuthority:'AC-010',
  expectedCorrection:'Include operation name'},
];

function fixture(t){
 fs.mkdirSync(scratch,{recursive:true});
 const workspace=fs.mkdtempSync(path.join(scratch,'apply-findings-reader-test.'));
 t.after(()=>fs.rmSync(workspace,{recursive:true,force:true}));
 const specPath=path.join(workspace,'specs','example'), relative=`evidence/${deliveryId}.json`;
 const file=path.join(specPath,'execution',relative);
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const bytes=JSON.stringify({format:'stnl-current-evidence-v1',deliveryId,slice,openFindings:findings,objects:[]});
 fs.writeFileSync(file,bytes);
 const evidenceSha256=`sha256:${sha256(bytes)}`;
 const authority={specPath,current:{exitCode:0,output:{activationId,state:'VALIDATION_NEEDS_FIX',
  normalHandoff:{operation:'APPLY_FINDINGS',slice,deliveryId},
  deliveries:[{deliveryId,slice,formalStatus:'NEEDS_FIX',evidenceSha256}]}}};
 const index={format:'stnl-evidence-inspection-v1',selection:'index',activationId,slice,deliveryId,
  evidencePath:relative,evidenceSha256,inspectionState:'VALIDATION_NEEDS_FIX',
  deliveryInspection:{formalStatus:'NEEDS_FIX'}};
 const args={workspace,authority,inspectEvidence:(actualSpec,actualDelivery)=>{
  assert.equal(actualSpec,specPath);assert.equal(actualDelivery,deliveryId);return index;
 }};
 return {args,authority,index,file,bytes};
}

test('cold APPLY reads the exact published carrier and retains all active finding context',t=>{
 const {args,index,bytes,file}=fixture(t);
 assert.deepEqual(readApplyFindings(args),{activationId,slice,deliveryId,evidenceSha256:index.evidenceSha256,findings});
 assert.equal(fs.readFileSync(file,'utf8'),bytes);
});

test('stale digest, activation, different delivery and non-APPLY status fail closed',t=>{
 const {args,authority,index}=fixture(t);
 for(const override of [{activationId:deliveryId},{deliveryId:activationId},
  {evidenceSha256:'sha256:'+'a'.repeat(64)},{evidencePath:'../../other.json'}]){
  assert.throws(()=>readApplyFindings({...args,inspectEvidence:()=>({...index,...override})}),/index differs/);
 }
 authority.current.output.normalHandoff.operation='VALIDATE_SLICE';
 assert.throws(()=>readApplyFindings(args),/No active APPLY/);
});

test('replaced bytes, symbolic link, and aliased carrier are not consumed',t=>{
 const {args,file,bytes}=fixture(t);
 fs.writeFileSync(file,bytes.replace('Missing assertion','Substituted finding'));
 assert.throws(()=>readApplyFindings(args),/Evidence bytes differ/);
 fs.unlinkSync(file);
 const replacement=file+'.replacement';fs.writeFileSync(replacement,bytes);
 fs.symlinkSync(replacement,file);
 assert.throws(()=>readApplyFindings(args),/symlink/);
 fs.unlinkSync(file);fs.linkSync(replacement,file);
 assert.throws(()=>readApplyFindings(args),/Unsupported evidence carrier/);
});

test('temporarily missing index is read-only and can be retried on the original identity',t=>{
 const {args,index}=fixture(t);let calls=0;
 const same={...args,inspectEvidence:()=>++calls===1?undefined:index};
 assert.throws(()=>readApplyFindings(same),/index differs/);
 assert.deepEqual(readApplyFindings(same).findings,findings);
 assert.equal(calls,2);
});

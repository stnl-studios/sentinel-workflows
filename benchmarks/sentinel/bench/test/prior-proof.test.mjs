import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {sha256} from '../core.mjs';
import {readPriorProof} from '../prior-proof.mjs';

const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const raw=x=>Buffer.from(JSON.stringify(x),'utf8');
const digest=x=>'sha256:'+sha256(x);
function setup({dependencies=[id(2)],completed=false}={}){
 const workspace=fs.realpathSync(process.cwd()),specPath=path.join(workspace,'specs','feature');
 const handoff={operation:'EXECUTE_SLICE',slice:'slice-03',deliveryId:id(3)};
 const activation={activationId:id(4),activeAttempt:null};
 const predecessor={slice:'slice-02',deliveryId:id(2),formalStatus:'PASS',persistedValidation:'current'};
 const bundle={deliveryId:id(2),slice:'slice-02',validation:{kind:'validation',id:'attempt-02',
  origin:{operation:'VALIDATE_SLICE',deliveryId:id(2),slice:'slice-02'},recordUtf8:'# Prova íntegra\n\nPASS: ação válida.\n'}};
 const other={slice:'slice-01',deliveryId:id(1),formalStatus:'BLOCKED'};
 const snapshot={normativeProjection:{deliveries:[{deliveryId:id(3),dependencies}]}};
 const image={activationBytes:raw(activation),inspection:{activationId:id(4),state:'MATERIALIZED_PRISTINE',
  normalHandoff:{...handoff},deliveries:completed?[other]:[other,predecessor],completed:completed?[predecessor]:[]},
  files:new Map([['approved-preparation.json',raw(snapshot)],['evidence/'+id(2)+'.json',raw(bundle)]])};
 predecessor.evidenceSha256=digest(image.files.get('evidence/'+id(2)+'.json'));
 const manifest={workspace},authority={specPath,current:{exitCode:0,output:{activationId:id(4),
  state:'MATERIALIZED_PRISTINE',normalHandoff:handoff}}};
 async function capture(actualManifest,actualSpec){assert.equal(actualManifest,manifest);assert.equal(actualSpec,specPath);return image;}
 return {manifest,authority,capture,image,predecessor,bundle};
}

test('quiet prior proof forwards only declared current formal PASS, preserving literal bytes',async ()=>{
 const {manifest,authority,capture,bundle,predecessor}=setup({completed:true});
 const proof=await readPriorProof({manifest,authority,capture});
 assert.deepEqual(proof,{activationId:id(4),slice:'slice-03',deliveryId:id(3),dependencies:[{
  slice:'slice-02',deliveryId:id(2),formalStatus:'PASS',evidenceSha256:predecessor.evidenceSha256,
  recordId:'attempt-02',recordSha256:digest(bundle.validation.recordUtf8),recordUtf8:bundle.validation.recordUtf8,
 }]});
});

test('no dependency produces no packet; unsigned siblings never become inputs',async ()=>{
 const fixture=setup({dependencies:[]});
 assert.equal(await readPriorProof(fixture),null);
});

for(const [label,alter] of [
 ['active owner',f=>{f.image.activationBytes=raw({activationId:id(4),activeAttempt:{deliveryId:id(3)}});}],
 ['activation drift',f=>{f.image.inspection.activationId=id(5);}],
 ['handoff drift',f=>{f.image.inspection.normalHandoff.deliveryId=id(8);}],
 ['missing prerequisite',f=>{f.image.inspection.deliveries.pop();}],
 ['non-PASS prerequisite',f=>{f.predecessor.formalStatus='NEEDS_FIX';}],
 ['obsolete prerequisite',f=>{f.predecessor.persistedValidation='unvalidated';}],
 ['tampered proof bytes',f=>{f.image.files.set('evidence/'+id(2)+'.json',raw({...f.bundle,slice:'slice-04'}));}],
 ['wrong formal origin',f=>{
  f.bundle.validation.origin.deliveryId=id(9);const bytes=raw(f.bundle);
  f.image.files.set('evidence/'+id(2)+'.json',bytes);f.predecessor.evidenceSha256=digest(bytes);
 }],
])test('prior proof refuses '+label,async ()=>{
 const fixture=setup();alter(fixture);
 await assert.rejects(readPriorProof(fixture),{code:'PRIOR_PROOF_REFUSED'});
});

test('active-stage proof cannot override the official quiet capture refusal',async ()=>{
 const fixture=setup();
 fixture.capture=async()=>{throw Object.assign(Error('owner already active'),{code:'OWNER_UNCERTAIN'});};
 await assert.rejects(readPriorProof(fixture),{code:'OWNER_UNCERTAIN'});
});

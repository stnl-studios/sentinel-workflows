import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {syncBuiltinESMExports} from 'node:module';
import {publishCandidate,recoverIncompletePublication,TEST_ONLY_ACK,TEST_ONLY_ACK_ENV,TEST_ONLY_CRASH_ENV} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/publisher.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {resolveExecutionFilesystemRoots,createLifecycleCloseArchive} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/execution-publication.mjs';
import {deriveCloseExecutionDisposition,validateCloseTransition,validateWorkspace} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/lifecycle.mjs';
import {temporaryDirectory,READY_FIXTURE,PUBLISHER_CLI,copyTree,snapshot} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/test/publisher-fixtures.mjs';
import {completedNativeCase} from './fixtures/current-completed-native.mjs';
import {normalizedFormal} from './fixtures/current-native-normalization.mjs';
import {captureCurrentExecution} from '../skills/workflows/stnl-slice-executor/runtime/execution-current-reader.mjs';

import {createHash,randomUUID} from 'node:crypto';
import {currentOperationBindingSha256,validateCurrentImage} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/execution-current.mjs';
import {captureLifecycleRetirementRoles,measureLifecycleCloseArchive,verifyLifecycleCloseArchive} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/execution-publication.mjs';
import {begin,reserveDispatch,bindNative,verifyNative,captureNative,publish} from '../skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs';
import {inspectCurrentExecution,observeCurrentDeliveryWork} from '../skills/workflows/stnl-slice-executor/runtime/execution-current-reader.mjs';
import {projectInitialPreparation,approveInitialPreparation,validateCurrentPreparation} from '../skills/workflows/stnl-execution-planner/runtime/execution-preparation-current.mjs';
import {resolveCurrentExecutionContext} from '../skills/workflows/stnl-execution-planner/runtime/execution-workspace.mjs';
import {currentImage} from './fixtures/current-native-seed.mjs';
import {writeImage} from './fixtures/current-quiet-reader.mjs';
import {payload} from './fixtures/current-initial-evidence.mjs';
import {applyPayload} from './fixtures/current-findings-evidence.mjs';

const sourceLimit=8*1024*1024,archiveLimit=64*1024*1024;
const run=promisify(execFile);
const sha=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
const json=value=>Buffer.from(JSON.stringify(value)+'\n');
const transaction=()=>randomUUID().replaceAll('-','');
const order=([a],[b])=>a<b?-1:a>b?1:0;
const kernelPaths=['spec-lifecycle-manager','execution-planner','plan-reviewer','slice-executor',
  'slice-quality-manager','spec-roadmap','spec-test-runbook'].map(name=>new URL(
    '../skills/workflows/stnl-'+name+'/runtime/'+(name==='spec-lifecycle-manager'?'lib/':'')+'execution-publication.mjs',import.meta.url));

async function checkReadyTree(){
  const expected=['feature_spec.md','shared',...['acceptance-criteria','constraints','decisions','questions','requirements','risks'].map(name=>'shared/'+name+'.md')];
  assert.deepEqual((await fs.readdir(READY_FIXTURE,{recursive:true})).sort(),expected.sort());
  for(const name of expected){
    const st=await fs.lstat(path.join(READY_FIXTURE,name));
    assert.ok(name==='shared'?st.isDirectory():st.isFile()&&st.nlink===1,name);
  }
}
test.before(checkReadyTree);

async function fixture(t){const root=await temporaryDirectory('lifecycle-close-current-');t.after(()=>fs.rm(root,{recursive:true,force:true}));const target=path.join(root,'target');await copyTree(READY_FIXTURE,target);return {root,target};}

test('normal CLOSE renders directly into its single existing owned stage and preserves externals',async t=>{
 const f=await fixture(t);await fs.mkdir(path.join(f.target,'assets'));await fs.writeFile(path.join(f.target,'assets','bytes.bin'),Buffer.from([0,1,255]));
 const mkdir=fs.mkdir;let stages=0;
 fs.mkdir=async function(file,...args){if(String(file).includes('.lifecycle-stage-'))stages++;return mkdir.call(this,file,...args);};
 syncBuiltinESMExports();
 try{assert.deepEqual(await deriveCloseExecutionDisposition(f.target),{kind:'absent'});await publishCandidate('CLOSE',f.target,null);}
 finally{fs.mkdir=mkdir;syncBuiltinESMExports();}
 assert.equal(stages,1);assert.equal(validateWorkspace(f.target).closed,true);assert.deepEqual(await fs.readFile(path.join(f.target,'assets','bytes.bin')),Buffer.from([0,1,255]));
 assert.equal(await fs.stat(path.join(f.target,'execution')).catch(()=>null),null);
});

test('external CLOSE candidate is refused before any allocation or source mutation',async t=>{
 const f=await fixture(t),input=path.join(f.root,'external');await copyTree(READY_FIXTURE,input);const before=snapshot(f.target),names=await fs.readdir(f.root);
 await assert.rejects(publishCandidate('CLOSE',f.target,input),/does not accept an external candidate/u);
 assert.equal(snapshot(f.target),before);assert.deepEqual(await fs.readdir(f.root),names);
});

test('opaque, unknown or foreign execution cannot authorize CLOSE and is preserved before allocation',async t=>{
 const f=await fixture(t);await fs.mkdir(path.join(f.target,'execution'));await fs.writeFile(path.join(f.target,'execution','foreign.txt'),'preserve me');const before=snapshot(f.target),names=await fs.readdir(f.root);
 await assert.rejects(publishCandidate('CLOSE',f.target,null),/cannot discard execution/u);
 assert.equal(snapshot(f.target),before);assert.deepEqual(await fs.readdir(f.root),names);
});

test('CLOSE admission blocks unresolved current drift even with textual runbook PASS',async t=>{
 const f=await completedNativeCase(t,{documentarySource:READY_FIXTURE,drift:true});
 const target=path.dirname(f.specPath);assert.equal(validateWorkspace(target).status,'ready');
 await fs.mkdir(path.join(target,'runbook'));
 await fs.writeFile(path.join(target,'runbook','results.json'),JSON.stringify({status:'PASS',criteria:'all',source:'manual checklist'}));
 const local=await captureCurrentExecution(f.specPath);assert.notEqual(local.inspection.state,'COMPLETE');
 await assert.rejects(deriveCloseExecutionDisposition(target),/requires current integral COMPLETE/u);
 await normalizedFormal(f,{terminal:true,responseVariant:'stnl-current-native-judgment-v1'});
 const complete=await captureCurrentExecution(f.specPath);assert.equal(complete.inspection.state,'COMPLETE');
 const {closedDocumentFixture}=await import('../skills/workflows/stnl-spec-lifecycle-manager/runtime/test/helpers.mjs');
 const staged=closedDocumentFixture(target,path.join(f.root,'documentary-closed-stage'));
 const validation=await validateCloseTransition(target,staged);assert.equal(validation.sourceExecutionDisposition.kind,'discard-current-complete');
 const disposition=await deriveCloseExecutionDisposition(target);assert.equal(disposition.kind,'discard-current-complete');assert.equal(disposition.activationId,complete.inspection.activationId);assert.equal(disposition.requirementsAuthority,complete.requirementsAuthority);
 await fs.appendFile(path.join(f.root,f.productFile),'// current product drift\n');
 await assert.rejects(deriveCloseExecutionDisposition(target),/COMPLETE|cannot discard execution/u);
});


test('CLOSE reuses authenticated historical coverage without a new terminal judgment',async t=>{
 const f=await completedNativeCase(t,{documentarySource:READY_FIXTURE,drift:false});
 const target=path.dirname(f.specPath),before=await captureCurrentExecution(f.specPath);
 assert.equal(before.inspection.state,'COMPLETE');
 const book=JSON.parse(Buffer.from(before.files.get('continuity.json')));
 for(const item of [...book.deliveries,...book.completed]) {
  const bundle=JSON.parse(Buffer.from(before.files.get(item.evidence.path)));
  assert.equal(bundle.validation.contract.terminal,null);
 }
 const disposition=await deriveCloseExecutionDisposition(target);
 assert.equal(disposition.kind,'discard-current-complete');
 assert.equal(disposition.activationId,before.inspection.activationId);
 // Admission is read-only: it reuses proofs instead of minting another validation.
 const after=await captureCurrentExecution(f.specPath);
 assert.deepEqual(after.activationBytes,before.activationBytes);
 assert.deepEqual(after.files,before.files);
 const result=await publishCandidate('CLOSE',target,null);
 assert.equal(result.cleanup,'complete');assert.ok(result.historicalArchive);
 const archive=JSON.parse(await fs.readFile(result.historicalArchive));
 const retained=new Map(archive.executionSnapshot.files.map(row=>[row.path,Buffer.from(row.bytesBase64,'base64')]));
 assert.equal(archive.executionSnapshot.activationId,before.inspection.activationId);
 assert.deepEqual(retained.get('activation.json'),Buffer.from(before.activationBytes));
 for(const [name,bytes] of before.files)assert.deepEqual(retained.get(name),Buffer.from(bytes),name);
 assert.equal(await fs.stat(path.join(target,'execution')).catch(()=>null),null);
 assert.equal(await recoverIncompletePublication(target),false);
});

// Recovery must preserve the source until the sealed historical image is intact.
test('CLOSE snapshot corruption blocks recovery before retirement and retry retains exact history',async t=>{
 const f=await completedNativeCase(t,{documentarySource:READY_FIXTURE,drift:false});
 const target=path.dirname(f.specPath);
 await assert.rejects(promisify(execFile)(process.execPath,[PUBLISHER_CLI,'CLOSE',target],{
  timeout:120000,env:{...process.env,[TEST_ONLY_ACK_ENV]:TEST_ONLY_ACK,[TEST_ONLY_CRASH_ENV]:'TERMINAL_WITNESS_DURABLE'}
 }),error=>error.signal==='SIGKILL');
 const roots=await resolveExecutionFilesystemRoots({specRoot:target,executionRoot:path.join(target,'execution')});
 const witness=JSON.parse(await fs.readFile(roots.lockPath)).terminalRetirement;
 const binding=witness.closeBinding.historicalArchive,original=await fs.readFile(binding.path);
 const backup=witness.roles.find(row=>row.identity.ino===witness.closeBinding.sourceIdentity.ino);
 const backupPath=path.join(roots.materialRoot,backup.path),identity=(await fs.stat(backupPath)).ino;
 await fs.appendFile(binding.path,'changed');
 await assert.rejects(recoverIncompletePublication(target),/archive|owned file/u);
 assert.equal((await fs.stat(backupPath)).ino,identity);
 await fs.writeFile(binding.path,original);
 const result=await recoverIncompletePublication(target);
 assert.equal(result.cleanup,'complete');assert.equal(result.historicalArchive,binding.path);
 assert.deepEqual(await fs.readFile(binding.path),original);
 assert.equal(await recoverIncompletePublication(target),false);
});


test('historical execution snapshot rejects traversal, duplicate paths and altered payload before allocation',async t=>{
 await assert.rejects(createLifecycleCloseArchive(null,null,[],[],{requirementsAuthority:null,activationId:null,files:[]}),/historical execution authority invalid/u);
 const row={path:'activation.json',bytesBase64:Buffer.from('{}').toString('base64'),sha256:'sha256:'+'0'.repeat(64)};
 for(const name of ['../outside','/absolute','a/../b','a\\b','a//b']){
  await assert.rejects(createLifecycleCloseArchive(null,null,[],[],{requirementsAuthority:'sha256:'+'a'.repeat(64),activationId:'12345678-1234-1234-1234-123456789abc',files:[{...row,path:name}]}),/historical execution paths invalid/u);
 }
 const {createHash}=await import('node:crypto');
 const valid={...row,sha256:'sha256:'+createHash('sha256').update('{}').digest('hex')};
 await assert.rejects(createLifecycleCloseArchive(null,null,[],[],{requirementsAuthority:'sha256:'+'a'.repeat(64),activationId:'12345678-1234-1234-1234-123456789abc',files:[valid,valid]}),/historical execution paths invalid/u);
 await assert.rejects(createLifecycleCloseArchive(await archiveRoots(t),transaction(),[],[],{requirementsAuthority:'sha256:'+'a'.repeat(64),activationId:'12345678-1234-1234-1234-123456789abc',files:[row]}),/historical execution bytes differ/u);
});

async function physical(file){
  const {dev,ino}=await fs.lstat(file,{bigint:true});
  return {dev:String(dev),ino:String(ino)};
}
async function archiveRoots(t){
  const home=await fs.realpath(await temporaryDirectory('close-history-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true}));
  const specRoot=path.join(home,'Ω "history"'),materialRoot=path.join(home,'material');
  await fs.mkdir(materialRoot);
  return {specRoot,executionRoot:path.join(specRoot,'execution'),leaseParent:home,materialRoot,
    materialRootIdentity:await physical(materialRoot),leaseParentIdentity:await physical(home),specKey:'a'.repeat(64)};
}
const location=(roots,id)=>path.join(roots.leaseParent,roots.specKey+'.close-history-'+id+'.json');
const absent=async file=>assert.rejects(fs.lstat(file),{code:'ENOENT'});
const snapshotOf=files=>{
  const {requirementsAuthority,activationId}=JSON.parse(files.get('activation.json'));
  return {requirementsAuthority,activationId,files:[...files].sort(order).map(([path,bytes])=>({path,sha256:sha(bytes),bytes}))};
};
const sizesOf=image=>({...image,files:image.files.map(({path,sha256,bytes})=>({path,sha256,size:bytes.length}))});
async function smallCase(t){
  const f=await completedNativeCase(t,{documentarySource:READY_FIXTURE,drift:false,retire:false});
  const current=await captureCurrentExecution(f.specPath);
  assert.equal(current.inspection.state,'COMPLETE');
  const files=new Map([...current.files,['activation.json',current.activationBytes]].map(([name,bytes])=>[name,Buffer.from(bytes)]));
  const roots=await resolveExecutionFilesystemRoots({specRoot:path.dirname(f.specPath),executionRoot:f.image.f.execution});
  return {files,roots,f,disposition:await deriveCloseExecutionDisposition(roots.specRoot),
    evidence:[...files.keys()].filter(name=>name.startsWith('evidence/')).sort()};
}
// Low-level archive samples only. Rebind the outer digests to force internal
// validation. No mutation is ever installed into the live synthetic lineage.
function sample(original,changes,editActivation=a=>a){
  const files=new Map([...original,...changes]),book=JSON.parse(files.get('continuity.json'));
  for(const d of [...book.deliveries,...book.completed]){
    if(d.evidence&&changes.has(d.evidence.path))d.evidence.sha256=sha(files.get(d.evidence.path));
  }
  if(!changes.has('continuity.json'))files.set('continuity.json',json(book));
  const a=JSON.parse(files.get('activation.json'));
  a.artifacts=[...files].filter(([name])=>name!=='activation.json').sort(order).map(([path,b])=>({path,sha256:sha(b)}));
  a.approvedSnapshotSha256=sha(files.get('approved-preparation.json'));
  files.set('activation.json',json(editActivation(a)));
  return snapshotOf(files);
}
function pad(bytes,length){
  assert.ok(bytes.length<=length);
  const result=Buffer.alloc(length,32);
  bytes.copy(result);
  return result;
}
function encoded(image){
  return {...image,files:image.files.map(({path,sha256,bytes})=>({path,sha256,bytesBase64:bytes.toString('base64')}))};
}
// Independent v1 writer for compatibility and corrupt-but-externally-rehashed samples.
async function historic(roots,inventory,names,image,mutate=x=>x,serialize=json){
  const transactionId=transaction(),entries=[];
  for(const role of inventory)entries.push({role,bytesBase64:role.kind==='directory'?null:
    (await fs.readFile(path.join(roots.materialRoot,role.path))).toString('base64')});
  const value=mutate({format:'stnl-close-history-v1',specRoot:roots.specRoot,executionRoot:roots.executionRoot,
    transactionId,materialRootIdentity:roots.materialRootIdentity,names,entries,...(image?{executionSnapshot:encoded(image)}:{})});
  const file=location(roots,transactionId),bytes=serialize(value);
  await fs.writeFile(file,bytes,{flag:'wx',mode:0o600});
  return [roots,transactionId,{format:'stnl-close-history-binding-v1',path:file,identity:await physical(file),
    sha256:sha(bytes),size:bytes.length,names},inventory];
}

test('AC-001 exact decoded limit for material, ordinary execution and authentic evidence',async t=>{
  const {files,evidence:[name]}=await smallCase(t),roots=await archiveRoots(t);
  await fs.mkdir(path.join(roots.materialRoot,'evidence'));
  const material=path.join(roots.materialRoot,name);
  for(const length of [sourceLimit-1,sourceLimit,sourceLimit+1]){
    const bytes=pad(files.get(name),length),image=sample(files,new Map([[name,bytes]]));
    const id=transaction(),binding=await createLifecycleCloseArchive(roots,id,[],[],image);
    const read=await verifyLifecycleCloseArchive(roots,id,binding,[]);
    assert.ok(Buffer.from(read.executionSnapshot.files.find(row=>row.path===name).bytesBase64,'base64').equals(bytes));
    await fs.writeFile(material,bytes);
    const inventory=await captureLifecycleRetirementRoles(roots.materialRoot);
    const plan=sample(files,new Map([['plan.md',pad(files.get('plan.md'),length)]]));
    for(const [roles,snapshot] of [[inventory,snapshotOf(files)],[[],plan]]){
      const tx=transaction(),write=createLifecycleCloseArchive(roots,tx,[],roles,snapshot);
      if(length>sourceLimit){
        await assert.rejects(write,/source size/u);
        await absent(location(roots,tx));
        await assert.rejects(verifyLifecycleCloseArchive(...await historic(roots,roles,[],snapshot)),/source size/u);
      }else{
        const result=await verifyLifecycleCloseArchive(roots,tx,await write,roles);
        const row=roles.length?result.entries.find(r=>r.role.path===name):result.executionSnapshot.files.find(r=>r.path==='plan.md');
        assert.equal(Buffer.from(row.bytesBase64,'base64').length,length);
      }
    }
    t.diagnostic('decoded bytes '+length+' across three roles');
  }
  const excess=Buffer.alloc(sourceLimit+1,32);
  for(const other of ['activation.json','approved-preparation.json','continuity.json','tasks.md','tasks/slice-01.md','plans/slice-01.md',
    name+'.copy','prefix/'+name,name.toUpperCase(),'evidence/other.json','evidence/../'+name]){
    const row={path:other,sha256:sha(excess),bytes:excess};
    await assert.rejects(createLifecycleCloseArchive(roots,transaction(),[],[],{...snapshotOf(files),files:[row]}),/source size|paths invalid/u);
  }
  const fake=sample(files,new Map([[name,pad(Buffer.from('{"format":"other"}'),sourceLimit+1)]]));
  await assert.rejects(createLifecycleCloseArchive(roots,transaction(),[],[],fake),/format|evidence/iu);
  await assert.rejects(verifyLifecycleCloseArchive(...await historic(roots,[],[],fake)),/format|evidence/iu);
});

// This oracle serializes independent, real v1 bytes. Two authenticated bundles
// share the same budget with four physical files, directories and escaped text.
async function boundary(roots,files,evidence,target){
  const changes=new Map(evidence.map((name,i)=>[name,pad(files.get(name),9*1024*1024+i)]));
  const image=sample(files,changes),id=transaction();
  const nested=path.join(roots.materialRoot,'é "quoted"\n');
  await fs.mkdir(nested);
  const fixed=[sourceLimit-2,sourceLimit-1,sourceLimit];
  for(const [i,n] of fixed.entries())await fs.writeFile(path.join(nested,String(i)),Buffer.alloc(n,i));
  let leaf=path.join(nested,'last');
  await fs.writeFile(leaf,'');
  const oracle=async()=>{
    const entries=[];
    for(const role of await captureLifecycleRetirementRoles(roots.materialRoot)){
      entries.push({role,bytesBase64:role.kind==='file'?(await fs.readFile(path.join(roots.materialRoot,role.path))).toString('base64'):null});
    }
    const text=JSON.stringify({format:'stnl-close-history-v1',specRoot:roots.specRoot,executionRoot:roots.executionRoot,
      transactionId:id,materialRootIdentity:roots.materialRootIdentity,names:[],entries,executionSnapshot:encoded(image)})+'\n';
    return Buffer.byteLength(text,'utf8');
  };
  const delta=target-await oracle(),suffix='x'.repeat(delta%4);
  if(suffix){await fs.rename(leaf,leaf+suffix);leaf+=suffix;}
  const fill=3*Math.floor(delta/4);
  assert.ok(fill>0&&fill<=sourceLimit);
  await fs.writeFile(leaf,Buffer.alloc(fill,7));
  assert.equal(await oracle(),target);
  return {id,image,inventory:await captureLifecycleRetirementRoles(roots.materialRoot),sizes:[null,...fixed,fill]};
}
test('AC-002 shared 64 MiB inclusive, independent UTF-8 oracle and early refusal',async t=>{
  const {files,evidence}=await smallCase(t);
  assert.equal(evidence.length,2);
  for(const target of [archiveLimit-1,archiveLimit,archiveLimit+1]){
    const roots=await archiveRoots(t),{id,image,inventory,sizes}=await boundary(roots,files,evidence,target);
    const measure=()=>measureLifecycleCloseArchive(roots,id,[],inventory,sizes,sizesOf(image));
    if(target<=archiveLimit){
      assert.equal(measure(),target);
      const binding=await createLifecycleCloseArchive(roots,id,[],inventory,image);
      assert.equal(binding.size,target);
      assert.equal((await fs.stat(binding.path)).size,target);
      assert.equal((await verifyLifecycleCloseArchive(roots,id,binding,inventory)).entries.length,5);
    }else{
      assert.throws(measure,/bounded size/u);
      const open=fs.open,encode=Buffer.prototype.toString;
      let opens=0,expansions=0;
      fs.open=async function(...args){opens++;return open.apply(this,args);};
      Buffer.prototype.toString=function(...args){if(args[0]==='base64')expansions++;return encode.apply(this,args);};
      try{await assert.rejects(createLifecycleCloseArchive(roots,id,[],inventory,image),/bounded size/u);}
      finally{fs.open=open;Buffer.prototype.toString=encode;}
      assert.deepEqual({opens,expansions},{opens:0,expansions:0});
      await absent(location(roots,id));
      const bad=await historic(roots,inventory,[],image);
      assert.equal(bad[2].size,target);
      await assert.rejects(verifyLifecycleCloseArchive(...bad),/binding/u);
    }
    t.diagnostic('serialized bytes including LF '+target);
  }
  const roots=await archiveRoots(t),metadata=sizesOf(snapshotOf(files));
  for(const invalid of [-1,-0,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER+1,null,'12']){
    const invalidMeta=structuredClone(metadata);
    invalidMeta.files.find(row=>row.path===evidence[0]).size=invalid;
    assert.throws(()=>measureLifecycleCloseArchive(roots,transaction(),[],[],[],invalidMeta),/size/u);
  }
});

async function checkActiveAttempt(roots,files){
  const artifacts=new Map(files),base=JSON.parse(artifacts.get('activation.json'));
  artifacts.delete('activation.json');
  const [delivery]=JSON.parse(artifacts.get('continuity.json')).deliveries;
  const owner={operationAttemptId:randomUUID(),ownershipToken:randomUUID(),deliveryId:delivery.deliveryId,
    slice:delivery.slice,operation:'VALIDATE_SLICE',preparationRevision:base.preparationRevision,
    localRevision:delivery.localRevision,normativeSha256:base.preparationRevision===1?base.normativeSha256:delivery.authoritySha256,
    originActivationId:base.activationId};
  const operationId=randomUUID();
  const activeAttempt={...owner,operationRef:{operationId,
    allocationSha256:currentOperationBindingSha256({operationId,owner,baseActivationId:base.activationId})}};
  // Hold every other field and every artifact byte fixed across the three images.
  const next={...base,activationId:randomUUID(),sequence:base.sequence+1,previousActivationId:base.activationId};
  const image=attempt=>snapshotOf(new Map([...artifacts,['activation.json',json({...next,activeAttempt:attempt})]]));
  const active=image(activeAttempt);
  const activationBytes=active.files.find(row=>row.path==='activation.json').bytes;
  assert.deepEqual(validateCurrentImage({activationBytes,files:artifacts}).activation.activeAttempt,activeAttempt);

  const inactive=image(null),id=transaction();
  const binding=await createLifecycleCloseArchive(roots,id,[],[],inactive);
  assert.deepEqual((await verifyLifecycleCloseArchive(roots,id,binding,[])).executionSnapshot,encoded(inactive));

  for(const [snapshot,error] of [
    [image({operation:'EXECUTE_SLICE'}),{code:'INVALID_CURRENT_IMAGE',message:'activeAttempt: unknown or missing field'}],
    [active,{code:'EXECUTION_PUBLICATION_BLOCKED',message:'execution publication: historical execution manifest differs'}]
  ]){
    const tx=transaction();
    await assert.rejects(createLifecycleCloseArchive(roots,tx,[],[],snapshot),error);
    await absent(location(roots,tx));
    await assert.rejects(verifyLifecycleCloseArchive(...await historic(roots,[],[],snapshot)),error);
  }
}

test('AC-003 rehashed v1 cannot hide foreign identity, ambiguous manifests or lost objects',async t=>{
  const {files,evidence:[key],disposition}=await smallCase(t),roots=await archiveRoots(t);
  await checkActiveAttempt(roots,files);
  const original=snapshotOf(files);
  const different='sha256:'+'9'.repeat(64);
  const mutate=(name,change)=>{
    const value=JSON.parse(files.get(name));
    change(value);
    return sample(files,new Map([[name,json(value)]]));
  };
  const corrupt=[
    ['authority', {...original,requirementsAuthority:different}],
    ['activation id',{...original,activationId:randomUUID()}],
    ['missing row',{...original,files:original.files.slice(1)}],
    ['traversal',{...original,files:[{...original.files[0],path:'../activation.json'},...original.files.slice(1)]}],
    ['alias',{...original,files:[{...original.files[0],path:'Activation.json'},...original.files.slice(1)]}],
    ['changed raw hash',{...original,files:original.files.map(r=>r.path===key?{...r,sha256:different}:r)}],
    ['duplicate row',{...original,files:[original.files[0],...original.files]}],
    ['duplicate key',sample(files,new Map([[key,Buffer.from('{"slice":"slice-01",'+files.get(key).toString().slice(1))]]))],
    ['missing manifest role',sample(files,new Map(),a=>({...a,artifacts:a.artifacts.slice(1)}))],
    ['duplicate manifest role',sample(files,new Map(),a=>({...a,artifacts:[a.artifacts[0],...a.artifacts]}))],
    ['preparation',mutate('approved-preparation.json',a=>{a.requirementsAuthority=different;})],
    ['continuity',mutate('continuity.json',a=>{a.deliveries[0].evidence.sha256=different;})],
    ['repeated delivery',mutate('continuity.json',a=>{a.deliveries.push(a.deliveries[0]);})],
    ['wrong role',mutate('continuity.json',a=>{a.deliveries[0].evidence.path='evidence/'+randomUUID()+'.json';})],
    ['wrong UUID',mutate(key,b=>{b.deliveryId=randomUUID();})],
    ['wrong slice',mutate(key,b=>{b.slice='slice-99';b.logicalTaskPath='tasks/slice-99.md';})],
    ['wrong format',mutate(key,b=>{b.format='stnl-current-evidence-v2';})],
    ['wrong authority',mutate(key,b=>{b.currentAuthoritySha256=different;})],
    ['duplicate object',mutate(key,b=>{b.objects.push(b.objects[0]);})],
    ['missing object',mutate(key,b=>{b.objects.pop();})],
    ['orphan object',mutate(key,b=>{
      b.objects.push({id:sha('orphan'),bytesBase64:Buffer.from('orphan').toString('base64')});
      b.objects.sort((a,b)=>a.id<b.id?-1:1);
    })],
    ['bad hash',mutate(key,b=>{b.objects[0].bytesBase64='YQ==';})],
    ['bad padding',mutate(key,b=>{b.objects[0].bytesBase64='YR==';})]
  ];
  for(const [label,image] of corrupt){
    const id=transaction();
    await assert.rejects(createLifecycleCloseArchive(roots,id,[],[],image),label);
    await absent(location(roots,id));
    await assert.rejects(verifyLifecycleCloseArchive(...await historic(roots,[],[],image)),label);
  }
  for(const invalid of ['a','YQ==\n','YQ==AAAA','YR==','YWJ=','!A==']){
    const input=encoded(original);
    input.files[0].bytesBase64=invalid;
    await assert.rejects(createLifecycleCloseArchive(roots,transaction(),[],[],input),/base64/u);
    const args=await historic(roots,[],[],original,v=>({...v,executionSnapshot:input}));
    await assert.rejects(verifyLifecycleCloseArchive(...args),/base64/u);
  }
  const missingRole=await historic(roots,[],[],original);
  await assert.rejects(verifyLifecycleCloseArchive(...missingRole.slice(0,3),[{}]),/inventory/u);
  const wrong={...disposition,artifactManifestSha256:different};
  await assert.rejects(createLifecycleCloseArchive(roots,transaction(),[],[],original,wrong),/disposition/u);
  await assert.rejects(verifyLifecycleCloseArchive(...await historic(roots,[],[],original),wrong),/disposition/u);
  await assert.rejects(verifyLifecycleCloseArchive(...await historic(roots,[],[],original,
    v=>({...v,specRoot:v.specRoot+'-foreign'}))),/context/u);
  await assert.rejects(verifyLifecycleCloseArchive(...await historic(roots,[],[],original,
    v=>v,v=>Buffer.from('{"format":"other",'+json(v).toString().slice(1)))),/duplicate/u);
  t.diagnostic('Writer and reader rejected the malformed and valid active attempts for distinct reasons, accepted the inactive control and rejected '+corrupt.length+' other resealed images');
});

test('AC-004 byte parity, cross-read and pre-existing v1 with and without execution',async t=>{
  const {roots,files,evidence:[key]}=await smallCase(t);
  const names=(await fs.readdir(roots.materialRoot)).filter(name=>/^[a-f0-9-]{36}$/u.test(name)).sort();
  assert.ok(names.length);
  const inventory=await captureLifecycleRetirementRoles(roots.materialRoot);
  const old=await historic(roots,inventory,names,null);
  const withImage=await historic(roots,inventory,names,snapshotOf(files));
  const bytes=await fs.readFile(kernelPaths[0]);
  const larger=sample(files,new Map([[key,pad(files.get(key),sourceLimit+1)]]));
  const largeId=transaction(),large=await createLifecycleCloseArchive(roots,largeId,[],[],larger);
  for(const url of kernelPaths){
    assert.ok(bytes.equals(await fs.readFile(url)),url.pathname);
    const api=await import(url);
    assert.equal(Object.hasOwn(await api.verifyLifecycleCloseArchive(...old),'executionSnapshot'),false);
    assert.deepEqual((await api.verifyLifecycleCloseArchive(...withImage)).executionSnapshot,encoded(snapshotOf(files)));
    const read=await api.verifyLifecycleCloseArchive(roots,largeId,large,[]);
    assert.equal(read.executionSnapshot.activationId,larger.activationId);
    const id=transaction(),written=await api.createLifecycleCloseArchive(roots,id,[],[],snapshotOf(files));
    assert.equal((await verifyLifecycleCloseArchive(roots,id,written,[])).executionSnapshot.activationId,larger.activationId);
    await assert.rejects(api.createLifecycleCloseArchive(roots,transaction(),[],[],{...larger,activationId:randomUUID()}),/manifest/u);
    const invalid=sizesOf(larger);
    invalid.files.find(r=>r.path==='plan.md').size=sourceLimit+1;
    assert.throws(()=>api.measureLifecycleCloseArchive(roots,id,[],[],[],invalid),/source size/u);
    t.diagnostic('v1 compatibility and current policy '+url.pathname.split('/workflows/')[1]);
  }
});

test('AC-003/005 source substitution, links, failed copy, both syncs and readback preserve originals',async t=>{
  const {files}=await smallCase(t),image=snapshotOf(files);
  for(const fault of ['hardlink','symlink','replacement','rewrite','copy','sync','parent','readback','emission']){
    const roots=await archiveRoots(t),id=transaction(),file=location(roots,id);
    const source=path.join(roots.materialRoot,'record'),other=path.join(roots.leaseParent,'detached');
    await fs.writeFile(source,'source');
    const roles=await captureLifecycleRetirementRoles(roots.materialRoot);
    if(fault==='hardlink')await fs.link(source,other);
    if(fault==='symlink'){await fs.rename(source,other);await fs.symlink(other,source);}
    if(fault==='replacement'){await fs.rename(source,other);await fs.writeFile(source,'source');}
    if(fault==='rewrite')await fs.writeFile(source,'change');
    const before=await physical(source),open=fs.open,stringify=JSON.stringify;
    let writes=0,hit=false;
    const injected=()=>{hit=true;throw new Error('archive fault '+fault);};
    fs.open=async function(name,...args){
      if(name===file&&writes&&fault==='readback')injected();
      const handle=await open.call(this,name,...args);
      if(name===file&&!writes++){
        if(fault==='copy')handle.writeFile=async()=>{await handle.write('partial');injected();};
        if(fault==='sync')handle.sync=injected;
      }
      if(name===roots.leaseParent&&fault==='parent')handle.sync=injected;
      return handle;
    };
    if(fault==='emission')JSON.stringify=function(value,...args){
      const output=stringify(value,...args);
      if(value?.format==='stnl-close-history-v1'&&value.entries[0].bytesBase64){hit=true;return output+' ';}
      return output;
    };
    try{
      await assert.rejects(createLifecycleCloseArchive(roots,id,[],roles,image),
        /archive fault|source changed|symlink ancestry|refuses links|serialized size/u,fault);
    }finally{fs.open=open;JSON.stringify=stringify;}
    assert.deepEqual(await physical(source),before);
    assert.equal(await fs.readFile(source,'utf8'),fault==='rewrite'?'change':'source');
    if(['copy','sync','parent','readback'].includes(fault)){
      assert.ok(hit,fault);
      const partial=await fs.readFile(file);
      assert.ok(partial.length);
      await assert.rejects(createLifecycleCloseArchive(roots,id,[],roles,image),{code:'EEXIST'});
      assert.ok(partial.equals(await fs.readFile(file)));
    }else{
      if(fault==='emission')assert.ok(hit);
      await absent(file);
    }
  }
});


async function interruptClose(f,checkpoint){
  await assert.rejects(run(process.execPath,[PUBLISHER_CLI,'CLOSE',path.dirname(f.specPath)],{
    cwd:f.root,timeout:3600000,env:{...process.env,[TEST_ONLY_ACK_ENV]:TEST_ONLY_ACK,[TEST_ONLY_CRASH_ENV]:checkpoint}
  }),error=>error.signal==='SIGKILL');
}
test('AC-004 missing proof cannot be replaced by the archive or a written status',async t=>{
  const {f,roots,evidence:[key],files}=await smallCase(t);
  const binding=await createLifecycleCloseArchive(roots,transaction(),[],[],snapshotOf(files));
  const original=path.join(roots.executionRoot,key),held=path.join(f.root,'held-bundle');
  await fs.rename(original,held);
  await assert.rejects(deriveCloseExecutionDisposition(roots.specRoot));
  await assert.rejects(publishCandidate('CLOSE',roots.specRoot,null));
  assert.equal(sha(await fs.readFile(binding.path)),binding.sha256);
  assert.ok(files.get(key).equals(await fs.readFile(held)));
  await absent(original);
});

test('AC-005 interrupted before journal leaves the exact source and unbound history',async t=>{
  const {f,roots,files}=await smallCase(t);
  const inventory=await captureLifecycleRetirementRoles(roots.materialRoot);
  await interruptClose(f,'CLOSE_HISTORY_DURABLE');
  await absent(roots.lifecycleJournal);
  const archives=(await fs.readdir(roots.leaseParent)).filter(name=>name.startsWith(roots.specKey+'.close-history-'));
  assert.equal(archives.length,1);
  const unbound=path.join(roots.leaseParent,archives[0]),bytes=await fs.readFile(unbound);
  assert.equal(JSON.parse(bytes).executionSnapshot.activationId,snapshotOf(files).activationId);
  for(const [name,expected] of files)assert.ok(expected.equals(await fs.readFile(path.join(roots.executionRoot,name))));
  for(const r of inventory.filter(r=>r.kind==='file'))assert.equal(sha(await fs.readFile(path.join(roots.materialRoot,r.path))),r.sha256);
  assert.ok(bytes.equals(await fs.readFile(unbound)));
});

test('AC-005 terminal recovery rejects replacements, loss, rewrites and links before the next removal',async t=>{
  const {f,roots}=await smallCase(t);
  await interruptClose(f,'TERMINAL_WITNESS_DURABLE');
  const witness=JSON.parse(await fs.readFile(roots.lockPath)).terminalRetirement;
  const binding=witness.closeBinding.historicalArchive;
  const sources=witness.closeBinding.operationalInventory.filter(r=>r.kind==='file');
  const survivor=path.join(roots.materialRoot,sources[1].path);
  const sameSurvivor=async()=>{
    assert.deepEqual(await physical(survivor),sources[1].identity);
    assert.equal(sha(await fs.readFile(survivor)),sources[1].sha256);
  };
  // Even a recomputed outer hash fails the image check. Recovery must use
  // the original journal and lock, which stay in place throughout this fault.
  const held=path.join(f.root,'hold');
  const originalArchive=await fs.readFile(binding.path);
  const corrupt=JSON.parse(originalArchive);
  corrupt.executionSnapshot.activationId=randomUUID();
  const rehashed=json(corrupt);
  await fs.writeFile(binding.path,rehashed);
  await assert.rejects(verifyLifecycleCloseArchive(roots,witness.transactionId,
    {...binding,sha256:sha(rehashed),size:rehashed.length},witness.closeBinding.operationalInventory,
    witness.closeBinding.sourceExecutionDisposition),/manifest/u);
  await assert.rejects(recoverIncompletePublication(roots.specRoot));
  await sameSurvivor();
  await fs.writeFile(binding.path,originalArchive);
  for(const file of [binding.path,path.join(roots.materialRoot,sources[0].path)]){
    const before=await fs.readFile(file),original=await physical(file),mode=(await fs.stat(file)).mode&0o777;
    for(const fault of ['rewrite','truncate','missing','replace','link','symlink']){
      if(fault==='link')await fs.link(file,held);
      else if(fault==='rewrite'||fault==='truncate'){
        const corrupt=Buffer.from(before);
        corrupt[0]^=1;
        await fs.writeFile(file,fault==='rewrite'?corrupt:corrupt.subarray(1));
      }else{
        await fs.rename(file,held);
        if(fault==='replace')await fs.writeFile(file,before,{mode});
        if(fault==='symlink')await fs.symlink(held,file);
      }
      await assert.rejects(recoverIncompletePublication(roots.specRoot),undefined,fault);
      await sameSurvivor();
      if(fault==='link')await fs.unlink(held);
      else if(fault==='rewrite'||fault==='truncate')await fs.writeFile(file,before);
      else{
        if(fault!=='missing')await fs.unlink(file);
        await fs.rename(held,file);
      }
      assert.deepEqual(await physical(file),original);
    }
  }
  const result=await recoverIncompletePublication(roots.specRoot);
  assert.equal(result.publication,'confirmed');
  assert.equal(result.cleanup,'complete');
  assert.equal(result.historicalArchive,binding.path);
  assert.equal(await recoverIncompletePublication(roots.specRoot),false);
});

test('AC-005 archive mutation between removals stops confirmed publication at cleanup pending',async t=>{
  const {f,roots}=await smallCase(t);
  const unlink=fs.unlink;
  let interrupted=false,removed=0,survivor;
  fs.unlink=async function(file,...args){
    const result=await unlink.call(this,file,...args);
    if(String(file).startsWith(roots.materialRoot+'/')&&String(file).endsWith('/activation.json')){
      const {terminalRetirement:witness}=JSON.parse(await fs.readFile(roots.lockPath));
      if(witness&&!interrupted){
        const binding=witness.closeBinding.historicalArchive;
        survivor=path.join(roots.materialRoot,'registry.json');
        await fs.appendFile(binding.path,'!');
        interrupted=true;
      }
    }else if(interrupted&&String(file).startsWith(roots.materialRoot+'/'))removed++;
    return result;
  };
  try{
    const result=await publishCandidate('CLOSE',path.dirname(f.specPath),null);
    assert.equal(result.publication,'confirmed');
    assert.equal(result.cleanup,'pending');
    assert.ok(interrupted);
    assert.equal(removed,0);
    assert.ok((await fs.stat(survivor)).isFile());
    assert.match(result.cleanupDiagnostics.join(' '),/archive|bounded regular owned file/u);
  }finally{fs.unlink=unlink;}
});


// Construct only a pristine synthetic preparation. The runner, compositor,
// publisher and reader below own every subsequent counter, capture and digest.
async function representativeSeed(t){
  const seed=await currentImage(t,{kind:'s0',behaviorCheck:true,documentarySource:READY_FIXTURE});
  const root=seed.f.root,target=path.join(root,'representative'),specPath=path.join(target,'feature_spec.md');
  await copyTree(READY_FIXTURE,target);
  const {context}=await resolveCurrentExecutionContext(specPath);
  const execution=context.logicalExecutionRoot;
  const {requirementsAuthority}=await inspectCurrentExecution(specPath);
  const protectedFiles=new Map();
  for(const [i,url] of kernelPaths.slice(1).entries()){
    const name='protected/'+i+'/execution-publication.mjs',file=path.join(root,name);
    await fs.mkdir(path.dirname(file),{recursive:true});
    // Inert target copies. The CLI is loaded exclusively from outside this Git root.
    const bytes=Buffer.concat([Buffer.from('// Synthetic protected input '+i+'\n'),await fs.readFile(url)]);
    await fs.writeFile(file,bytes);
    protectedFiles.set(name,{bytes,identity:await physical(file),mode:(await fs.stat(file)).mode&0o777});
  }
  const inputs=[...protectedFiles.keys()].map(name=>({kind:'input',path:'../../../'+name}));
  const recipe={format:'stnl-verification-recipe-v1',base:'workspace',cwd:'.',checks:[{
    id:'verification-01',executable:{literal:process.execPath},
    args:[{file:{kind:'product',path:'../../../src/greeting.test.mjs'}}],inputs
  }],dependencyReview:'The prepared Node check reads seven case files and the greeting. Keep the six distributed inputs unchanged.'};
  const artifacts=new Map();
  for(const [name,bytes] of seed.candidate.files){
    if(!name.endsWith('.md'))continue;
    // Only reuse the seed's pristine Markdown templates. The converted
    // revision has no initial EXECUTE handoff on a single empty delivery.
    let text=bytes.toString().replaceAll(seed.activation.requirementsAuthority,requirementsAuthority)
      .replaceAll('- Plan revision: 2','- Plan revision: 1');
    if(name.includes('/')){
      text=text.replace('## Existing Inputs\n\n- none','## Existing Inputs\n\n'+inputs.map(x=>'- '+String.fromCharCode(96)+x.path+String.fromCharCode(96)).join('\n'))
        .replace(/^- Recipe: .+$/mu,()=>'- Recipe: '+JSON.stringify(recipe))
        .replace(/^- node --test .+$/mu,'- Run the prepared greeting check and retain the complete case report.');
    }
    if(name.startsWith('plans/'))text=text.replace('The greeting export must be observable by the prepared test.', 'The greeting and four named variants must be observable by the prepared test and export inspection.');
    artifacts.set(name,Buffer.from(text));
  }
  // Representative case output is captured by each inner producer only.
  // No checked-in transcript, manual proof edits or repeated outer command.
  for(let i=0;i<7;i++){
    const cases=Array.from({length:1050},(_,j)=>({id:i*1050+j,expected:'hello'}));
    await fs.writeFile(path.join(root,'src','cases-'+i+'.json'),json(cases));
  }
  await fs.writeFile(path.join(root,'src/greeting.test.mjs'),[
    'import fs from "node:fs";',
    'import {greeting} from "./greeting.mjs";',
    'let errors=0;',
    'for(let i=0;i<7;i++){',
    ' const cases=JSON.parse(fs.readFileSync(new URL("./cases-"+i+".json",import.meta.url)));',
    ' for(const item of cases){',
    '  if(item.expected!==greeting)errors++;',
    '  process.stdout.write(JSON.stringify({id:item.id,actual:greeting,expected:item.expected})+"\\n");',
    ' }',
    '}',
    'process.exitCode=errors?1:0;'
  ].join('\n'));
  const authority=projectInitialPreparation({context,requirementsAuthority,artifacts});
  const [delivery]=authority.deliveries;
  const member={slice:delivery.slice,deliveryId:delivery.deliveryId,localRevision:1,authoritySha256:delivery.authoritySha256,
    validation:'unvalidated',evidence:null,counters:{implementationChecks:0,findingsChecks:0,validationAttempts:0,findings:0},
    baseline:{format:'stnl-current-work-v1',entries:[]},normalization:null,lastDiagnostic:null};
  const book={format:'stnl-delivery-continuity-v2',nextSliceOrdinal:2,deliveries:[member],completed:[]};
  const decision=(scope,authoritySha256)=>({scope,decision:'approved',authoritySha256,
    examinedArtifactHashes:authority.artifactHashes.filter(item=>item.path.includes('/')===(scope==='slice')),
    evidenceDecisions:[],summary:'Synthetic test preparation with observed product and protected inputs.'});
  const review={globalReview:decision('set',authority.globalReviewAuthoritySha256),
    deliveries:[{deliveryId:member.deliveryId,review:decision('slice',member.authoritySha256)}]};
  const approved=approveInitialPreparation({context,requirementsAuthority,artifacts,review});
  assert.equal(approved.snapshot.preparationRevision,1);
  const prepared=validateCurrentPreparation({context,requirementsAuthority,snapshotBytes:approved.bytes,artifacts,profile:'initial'});
  member.baseline=(await observeCurrentDeliveryWork({context,delivery:approved.snapshot.normativeProjection.deliveries[0],
    sections:prepared.currentArtifacts.deliveries[0].sections,current:member,bundle:null,initial:true})).manifest;
  for(const name of protectedFiles.keys()){
    const entry=member.baseline.entries.find(row=>row.path===name);
    assert.equal(entry?.sha256,sha(protectedFiles.get(name).bytes),name);
    assert.ok(member.baseline.entries.some(row=>row.path===path.dirname(name)&&row.kind==='directory'),name);
  }
  const files=new Map([...artifacts,['approved-preparation.json',approved.bytes],['continuity.json',json(book)]]);
  const activation={format:'stnl-execution-activation-v2',activationId:randomUUID(),sequence:1,previousActivationId:null,
    preparationRevision:approved.snapshot.preparationRevision,requirementsAuthority,normativeSha256:approved.snapshot.normativeSha256,
    approvedSnapshotSha256:sha(approved.bytes),artifacts:[...files].sort(order).map(([path,b])=>({path,sha256:sha(b)})),
    activeAttempt:null,lastAttempt:null};
  await writeImage({execution,activation,files});
  return {root,specPath,target,execution,protectedFiles};
}

const variant='stnl-current-native-judgment-v1';
async function syntheticAdmission(f,operation){
  const state=await inspectCurrentExecution(f.specPath);
  assert.equal(state.normalHandoff?.operation,operation,JSON.stringify({state:state.state,diagnostics:state.diagnostics}));
  if(operation==='EXECUTE_SLICE')assert.equal(state.state,'MATERIALIZED_PRISTINE');
  return (await begin({specPath:f.specPath,slice:'slice-01',operation,expectedActivationId:state.activationId})).handle;
}
async function syntheticRound(f,handle,label,judge){
  const dispatch=await reserveDispatch(handle,{responseVariant:variant});
  const agentId='mechanical-archive-'+label;
  await bindNative(handle,agentId);
  const measured=await verifyNative(dispatch.originFile);
  assert.equal(measured.status,'completed');
  const request=JSON.parse(await fs.readFile(dispatch.requestFile));
  const envelope=judge(request,measured.commands);
  const tool=path.join(f.root,'mechanical-'+label+'.json');
  await fs.writeFile(tool,json({agentId,status:'completed',finalResponse:JSON.stringify(envelope)}),{flag:'wx'});
  const captured=await captureNative(handle,tool);
  assert.equal(captured.status,envelope.result.status,label+' '+(captured.diagnostic??captured.captureClass));
  if(captured.nextAction==='publish'){
    const published=await publish(handle);
    assert.equal(published.publication,'confirmed');
    assert.equal(published.cleanup,'complete');
  }else assert.equal(captured.nextAction,'reserve-dispatch');
  return captured.nextAction;
}
function syntheticCheck(request,commands,cycle){
  const round=request.round,exit=commands[0].exit;
  assert.deepEqual(commands.map(c=>c.exit),[cycle===0&&round<3?1:0]);
  const status=exit?'TESTS_FAIL':'TESTS_PASS';
  const result=cycle?applyPayload(round,status,exit,request.base.openFindings.map(item=>item.id)):payload(round,status,exit);
  delete result.head;
  Object.assign(result,{automaticCheckRound:round+'/5',commands,resultOfEachCommandAndExitCode:commands[0].command+' exit '+exit,
    discoverySources:'Approved synthetic greeting plan and task.',discoveryActions:'Read the case files and greeting module.',
    coverage:'Compared all 7350 synthetic greeting cases.',failures:exit?'Greeting differs from hello.':'none',
    affectedFilesOrBehaviors:'src/greeting.mjs',evidenceOrFailureSummary:'Synthetic case report for cycle '+cycle+' round '+round});
  if(cycle)Object.assign(result,{correctionsCovered:'Added greeting variant '+cycle,
    selectionRationale:'Exercise the original greeting for every case after adding an export.',
    regressionsSelected:'All prepared greeting cases.'});
  else if(round>1)Object.assign(result,{priorRoundFailure:'The previous greeting differed from hello.',
    correctionApplied:'Updated the exported greeting.',inSliceRationale:'The greeting module is inside the src area.'});
  return {format:variant,result};
}
async function buildLineage(f){
  const initial=await syntheticAdmission(f,'EXECUTE_SLICE'),product=path.join(f.root,'src/greeting.mjs');
  for(const [index,greeting] of ['hi','helo','hello'].entries()){
    await fs.writeFile(product,'export const greeting='+JSON.stringify(greeting)+'; // measured case\n');
    const action=await syntheticRound(f,initial,'initial-'+index,(request,commands)=>syntheticCheck(request,commands,0));
    assert.equal(action,index===2?'publish':'reserve-dispatch');
  }
  for(let cycle=1;cycle<=5;cycle++){
    const formal=await syntheticAdmission(f,'VALIDATE_SLICE');
    const code=await fs.readFile(product,'utf8');
    for(let i=1;i<cycle;i++)assert.ok(code.includes('variant'+i+'=greeting'));
    const missing=cycle<=4&&!code.includes('variant'+cycle+'=greeting');
    await syntheticRound(f,formal,'formal-'+cycle,(request,commands)=>{
      assert.deepEqual(commands.map(c=>c.exit),[0]);
      const prior=request.base.openFindings.map(item=>item.id);
      const newFindings=missing?[{id:'finding-0'+cycle,severity:'blocking',originAttempt:request.attemptId,
        problem:'Missing greeting variant '+cycle,evidence:'No variant '+cycle+' export in src/greeting.mjs.',
        impact:'The requested case is unavailable.',relatedAuthority:'AC-001',expectedCorrection:'Export greeting variant '+cycle+'.'}]:[];
      const refs=[...prior,...newFindings.map(item=>item.id)];
      return {format:variant,result:{status:missing?'NEEDS_FIX':'PASS',commands,
        evidence:'Synthetic greeting case report and variant inspection '+cycle+'.',
        findingReferences:refs.join(', ')||'none',findingDispositions:refs.map(id=>id+(prior.includes(id)?'=resolved':'=active')).join(', ')||'none',
        blockers:'none',unexpectedWorkspaceEffects:'none',persistenceSummary:'Synthetic formal observation.'},newFindings};
    });
    if(missing){
      const apply=await syntheticAdmission(f,'APPLY_FINDINGS');
      await fs.appendFile(product,'export const variant'+cycle+'=greeting;\n');
      await syntheticRound(f,apply,'apply-'+cycle,(request,commands)=>syntheticCheck(request,commands,cycle));
    }
  }
}


function footprint(items){
  const lengths=items.map(b=>b.length);
  return {count:items.length,bytes:lengths.reduce((a,b)=>a+b,0),max:Math.max(...lengths),
    base64:items.reduce((n,b)=>n+b.toString('base64').length,0)};
}
test('AC-004/005 single 3 + 4 + 5 lineage, external CLI and committed large recovery',async t=>{
  const started=performance.now(),f=await representativeSeed(t);
  assert.ok(path.isAbsolute(PUBLISHER_CLI)&&!PUBLISHER_CLI.startsWith(f.root+path.sep));
  await assert.rejects(deriveCloseExecutionDisposition(f.target),/COMPLETE|cannot discard/u);
  await buildLineage(f);
  const current=await captureCurrentExecution(f.specPath);
  assert.equal(current.inspection.state,'COMPLETE');
  const [member]=JSON.parse(Buffer.from(current.files.get('continuity.json'))).deliveries;
  assert.deepEqual(member.counters,{implementationChecks:3,findingsChecks:4,validationAttempts:5,findings:4});
  const bundleBytes=Buffer.from(current.files.get(member.evidence.path)),bundle=JSON.parse(bundleBytes);
  assert.equal(sha(bundleBytes),member.evidence.sha256);
  const records=[...bundle.implementation,...bundle.findingsChecks,...bundle.support,bundle.validation];
  assert.deepEqual(['implementation-check','findings-check','validation'].map(kind=>records.filter(r=>r.kind===kind).length),[3,4,5]);
  const objects=footprint(bundle.objects.map(item=>{
    const bytes=Buffer.from(item.bytesBase64,'base64');
    assert.equal(sha(bytes),item.id);
    assert.equal(bytes.toString('base64').length,item.bytesBase64.length);
    return bytes;
  }));
  assert.equal(objects.count,72);
  assert.ok(objects.bytes>=7730486&&objects.base64>=10307408&&bundleBytes.length>=11780534,JSON.stringify(objects));
  const files=new Map([...current.files,['activation.json',current.activationBytes]].map(([name,bytes])=>[name,Buffer.from(bytes)]));
  const execution=footprint([...files.values()]);
  assert.equal(execution.count,8);
  assert.ok(execution.bytes>=12164324&&execution.base64>=16219108,JSON.stringify(execution));
  const roots=await resolveExecutionFilesystemRoots({specRoot:f.target,executionRoot:f.execution});
  const inventory=await captureLifecycleRetirementRoles(roots.materialRoot,{
    names:(await fs.readdir(roots.materialRoot)).filter(name=>name!=='lifecycle.lock')
  });
  const originals=new Map();
  for(const role of inventory)if(role.kind==='file'){
    const bytes=await fs.readFile(path.join(roots.materialRoot,role.path));
    assert.equal(sha(bytes),role.sha256);
    originals.set(role.path,bytes);
  }
  const material=footprint([...originals.values()]);
  assert.ok(material.count>=202&&material.bytes>=14850263&&material.base64>=19800640&&material.max>=376596&&material.max<=sourceLimit,JSON.stringify(material));
  const disposition=await deriveCloseExecutionDisposition(f.target);
  await interruptClose(f,'TERMINAL_WITNESS_DURABLE');
  const witness=JSON.parse(await fs.readFile(roots.lockPath)).terminalRetirement;
  const binding=witness.closeBinding.historicalArchive;
  assert.deepEqual(witness.closeBinding.sourceExecutionDisposition,disposition);
  assert.deepEqual(witness.closeBinding.operationalInventory,inventory);
  const archived=await fs.readFile(binding.path);
  assert.equal(binding.sha256,sha(archived));
  assert.equal(binding.size,archived.length);
  assert.ok(archived.length<=archiveLimit);
  assert.equal(archived.at(-1),10);
  const value=JSON.parse(archived);
  assert.equal(value.transactionId,witness.transactionId);
  assert.equal(value.executionSnapshot.activationId,current.inspection.activationId);
  assert.equal(value.executionSnapshot.requirementsAuthority,current.requirementsAuthority);
  assert.deepEqual(value.executionSnapshot.files.map(r=>r.path),[...files.keys()].sort());
  for(const row of value.executionSnapshot.files){
    assert.equal(row.sha256,sha(files.get(row.path)));
    assert.ok(files.get(row.path).equals(Buffer.from(row.bytesBase64,'base64')),row.path);
  }
  assert.deepEqual(value.entries.map(r=>r.role),inventory);
  for(const entry of value.entries){
    if(entry.role.kind==='directory')assert.equal(entry.bytesBase64,null);
    else assert.ok(originals.get(entry.role.path).equals(Buffer.from(entry.bytesBase64,'base64')),entry.role.path);
  }
  assert.equal(f.protectedFiles.size,6);
  const {stdout}=await run(process.execPath,[PUBLISHER_CLI,'CLOSE',f.target],{cwd:f.root,timeout:3600000});
  const outcome=JSON.parse(stdout);
  assert.equal(outcome.publication,'confirmed');
  assert.equal(outcome.cleanup,'complete',JSON.stringify(outcome.cleanupDiagnostics));
  assert.equal(outcome.historicalArchive,binding.path);
  assert.equal(outcome.transactionId,witness.transactionId);
  assert.ok(archived.equals(await fs.readFile(binding.path)));
  assert.equal(await recoverIncompletePublication(f.target),false);
  assert.equal(validateWorkspace(f.target).closed,true);
  await absent(f.execution);
  await absent(roots.materialRoot);
  await absent(roots.lockPath);
  for(const [name,prior] of f.protectedFiles){
    const file=path.join(f.root,name);
    assert.deepEqual(await physical(file),prior.identity);
    assert.equal((await fs.stat(file)).mode&0o777,prior.mode);
    assert.ok(prior.bytes.equals(await fs.readFile(file)));
  }
  t.diagnostic(JSON.stringify({objects,bundle:bundleBytes.length,execution,material,materialReferenceMax:376596,
    archive:archived.length,protectedInputs:f.protectedFiles.size,elapsedMs:Math.round(performance.now()-started),
    testProcessMaxRSSKiB:process.resourceUsage().maxRSS,publication:outcome.publication,cleanup:outcome.cleanup}));
});

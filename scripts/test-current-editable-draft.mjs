import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {promisify} from 'node:util';
import {initialArtifacts,REQUIREMENTS} from './fixtures/current-initial-preparation.mjs';
import {assertPreparationCandidate} from '../skills/workflows/stnl-execution-planner/runtime/prepare-plan-candidate.mjs';
import {preparePreparationCandidate} from '../skills/workflows/stnl-execution-planner/runtime/prepare-task-candidate.mjs';
import {publishPreparationCandidate} from '../skills/workflows/stnl-execution-planner/runtime/publish-task-candidate.mjs';
import {serializePlanPathClaims} from '../skills/workflows/stnl-execution-planner/runtime/serialize-plan-paths.mjs';
import {inspectCurrentExecution} from '../skills/workflows/stnl-slice-executor/runtime/execution-current-reader.mjs';
import {createPreparationDraft,capturePreparationDraft,revisePreparationDraft,approvePreparationDraft,assertPreparationDraftApproval,preparationDraftPaths} from '../skills/workflows/stnl-execution-planner/runtime/preparation-draft.mjs';
import {createPlanPreview} from '../skills/workflows/stnl-execution-planner/runtime/plan-preview.mjs';
import {READY_FIXTURE,copyTree} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/test/publisher-fixtures.mjs';
const run=promisify(execFile);
async function handoff(specPath){
 return JSON.parse((await run(process.execPath,['skills/workflows/stnl-spec-lifecycle-manager/runtime/validate-spec-lifecycle.mjs','handoff',path.dirname(specPath)])).stdout);
}
async function fixture(t,{form='standalone',single=false,specName='requirements.md',relabelFirst=false,initialRoot='absent',author=true}={}){
 const root=await fs.mkdtemp(path.resolve('tmp/public current preparation '));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await run('git',['-C',root,'init','-q']);await fs.writeFile(path.join(root,'.gitignore'),'/tmp/\n');
 const specPath=path.join(root,form==='lifecycle'?'docs/spec/feature_spec.md':'specs/pay/'+specName);
 if(form==='lifecycle')await copyTree(READY_FIXTURE,path.dirname(specPath));
 else{await fs.mkdir(path.dirname(specPath),{recursive:true});await fs.writeFile(specPath,'# Pay\n\nAC-001: Export pay.\n');}
 await fs.mkdir(path.join(root,'src'));await fs.writeFile(path.join(root,'src/pay.test.mjs'),'import assert from "node:assert/strict";import {pay} from "./pay.mjs";assert.equal(pay(),"paid");\n');
 const execution=path.join(path.dirname(specPath),'execution');
 if(initialRoot!=='absent'){
  await fs.mkdir(execution);
  if(initialRoot==='metadata')await fs.writeFile(path.join(execution,'.DS_Store'),'Finder metadata');
 }
 if(form==='lifecycle')assert.equal((await handoff(specPath)).normal_handoff.invocation,'OPERATION=PLAN');
 const draft=form!=='lifecycle'?await preparePreparationCandidate({specPath,operation:'PLAN'}):JSON.parse((await run(process.execPath,['skills/workflows/stnl-execution-planner/runtime/prepare-task-candidate.mjs','--spec-path',specPath,'--operation','PLAN'])).stdout);
 const {candidateExecutionRoot}=draft;
 if(!author)return {root,specPath,candidateExecutionRoot};
 for(const [name,bytes] of initialArtifacts({form})){
  if(single&&name.includes('slice-02'))continue;
  const target=path.join(candidateExecutionRoot,relabelFirst?name.replaceAll('slice-01','slice-03'):name);await fs.mkdir(path.dirname(target),{recursive:true});
  let text=bytes.toString().replaceAll(REQUIREMENTS,draft.requirementsAuthority).replace(/^- Delivery ID: .+$/gmu,'- Delivery ID: runtime');
  if(relabelFirst)text=text.replaceAll('slice-01','slice-03').replaceAll('01 - Foundation','03 - Foundation')
    .replaceAll('Slice 01 Tasks','Slice 03 Tasks').replaceAll('- Slice: 01','- Slice: 03');
  if(single)text=text.split('\n').filter(line=>!line.includes('| 02 - Verification |')).join('\n')
    .replaceAll('contribution: partial | full owner: slice-02','contribution: complete | full owner: slice-01');
  await fs.writeFile(target,text);
 }
 return {root,specPath,candidateExecutionRoot};
}
function reviewFor(authority){
 const hashes=new Map(authority.artifactHashes.map(x=>[x.path,x.sha256]));
 const decision=(scope,sha,names)=>({scope,decision:'approved',authoritySha256:sha,examinedArtifactHashes:names.sort().map(name=>({path:name,sha256:hashes.get(name)})),evidenceDecisions:[],summary:'Mechanical test review of these exact current artifacts.'});
 return {globalReview:decision('set',authority.globalReviewAuthoritySha256,['plan.md','tasks.md']),deliveries:authority.deliveries.map(d=>({deliveryId:d.deliveryId,review:decision('slice',d.authoritySha256,[`plans/${d.slice}.md`,`tasks/${d.slice}.md`])}))};
}

test('offline visual preview binds its exact pre-approval capture and rejects an editable-only change',async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f);
 const file=path.join(draft.draftRoot,'plan.md');
 const addFlow=async flow=>fs.appendFile(file,'\n- Preview flow: '+JSON.stringify(flow)+'\n');
 await addFlow({kind:'change',current:['CSV','Save valid rows immediately'],proposed:['CSV','Validate all rows','Save & report']});
 const first=await capturePreparationDraft(f),a={...f,captureSha256:first.captureSha256};
 const controls=await preparationDraftPaths(f);
 const original=await fs.readFile(controls.capture);
 const live=await createPlanPreview(a);
 assert.match(live,/Fluxo de componentes/u);
 assert.match(live,/Save valid rows immediately/u);
 assert.match(live,/Save &amp; report/u);
 assert.match(live,/Depende de: <a href="#slice-01-scope">slice-01<\/a>/u);
 assert.match(live,/Prepared node test/u);
 assert.ok(live.includes(first.captureSha256));
 const {stdout}=await run(process.execPath,[path.resolve('skills/workflows/stnl-execution-planner/runtime/plan-preview.mjs'),
  '--spec-path',f.specPath,'--candidate-execution-root',f.candidateExecutionRoot,'--capture-sha256',first.captureSha256]);
 assert.equal(stdout,live);
 assert.deepEqual(await fs.readFile(controls.capture),original);
 await assert.rejects(fs.access(controls.approval),{code:'ENOENT'});
 await assert.rejects(assertPreparationDraftApproval(f,{required:true}),{code:'STALE_APPROVAL'});
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');

 const editableTask=path.join(draft.draftRoot,'tasks','slice-01.md');
 await fs.appendFile(editableTask,'\n');
 await assert.rejects(createPlanPreview(a),{code:'STALE_APPROVAL'});
 await assert.rejects(approvePreparationDraft({...f,approvedCaptureSha256:first.captureSha256}),{code:'STALE_APPROVAL'});
 assert.ok(live.includes(first.captureSha256)&&live.includes('não consegue dizer se ela ainda é a vigente'));

 await revisePreparationDraft(f);
 const plan=await fs.readFile(file,'utf8');
 await fs.writeFile(file,plan.replace(/^- Preview flow: .*$/mu,''));
 await addFlow({kind:'new',current:null,proposed:['CSV','Review inventory','Check & verify']});
 const second=await capturePreparationDraft(f),b={...f,captureSha256:second.captureSha256};
 assert.notEqual(second.captureSha256,first.captureSha256);
 await assert.rejects(createPlanPreview(a),{code:'STALE_APPROVAL'});
 const refreshed=await createPlanPreview(b);
 assert.doesNotMatch(refreshed,/<h3>Atual|Fluxo atual não documentado|<script>/u);
 assert.match(refreshed,/Check &amp; verify/u);
 assert.ok(refreshed.includes(second.captureSha256));
 assert.ok(!refreshed.includes(first.captureSha256));
 const initialSpec=await fs.readFile(f.specPath);
 await fs.appendFile(f.specPath,'\nchanged authority\n');
 await assert.rejects(createPlanPreview(b),{code:'STALE_APPROVAL'});
 await fs.writeFile(f.specPath,initialSpec);
 await approvePreparationDraft({...f,approvedCaptureSha256:second.captureSha256});
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
});

test('preview uses the validated serial table order, not numeric slice order',async t=>{
 const f=await fixture(t,{relabelFirst:true}),draft=await createPreparationDraft(f);
 const plan=path.join(draft.draftRoot,'plan.md');
 const original=await fs.readFile(plan,'utf8');
 await fs.writeFile(plan,original.replace('| plans/slice-03.md |','|\u00a0plans/slice-03.md\u00a0|')+
   '\n- Preview flow: invalid optional description\n');
 const capture=await capturePreparationDraft(f);
 const html=await createPlanPreview({...f,captureSha256:capture.captureSha256});
 assert.match(html,/O fluxo de componentes registrado não pode ser exibido/u);
 assert.match(html,/href="#slice-03-scope"[\s\S]*href="#slice-02-scope"/u);
 assert.match(html,/Depende de: <a href="#slice-03-scope">slice-03<\/a>/u);
});
test('preview rejects same-content lifecycle aliases with the canonical documentary reader',async t=>{
 const f=await fixture(t,{form:'lifecycle'});
 await createPreparationDraft(f);
 const capture=await capturePreparationDraft(f),options={...f,captureSha256:capture.captureSha256};
 assert.ok(await createPlanPreview(options));
 const document=path.join(path.dirname(f.specPath),'shared','requirements.md');
 await fs.link(document,path.join(f.root,'hard-linked-requirements.md'));
 await assert.rejects(createPlanPreview(options),{code:'UNSAFE_PATH'});
});

test('a large capture or editable source does not bypass the preview byte budget',async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f);
 const capture=await capturePreparationDraft(f),options={...f,captureSha256:capture.captureSha256};
 const file=path.join(draft.draftRoot,'tasks.md'),original=await fs.readFile(file);
 await fs.appendFile(file,'x'.repeat(512*1024));
 await assert.rejects(createPlanPreview(options),{code:'PREVIEW_LIMIT'});
 await fs.writeFile(file,original);
 const technical=path.join(f.candidateExecutionRoot,'tasks.md'),technicalOriginal=await fs.readFile(technical);
 await fs.appendFile(technical,'y'.repeat(512*1024));
 await assert.rejects(assertPreparationCandidate(f.candidateExecutionRoot,f.specPath,{limits:{maxBytes:512*1024,maxEntries:128}}),{code:'PREVIEW_LIMIT'});
 await assert.rejects(createPlanPreview(options),{code:'PREVIEW_LIMIT'});
 await fs.writeFile(technical,technicalOriginal);
 const saved=await fs.readFile(capture.snapshotPath);
 await fs.chmod(capture.snapshotPath,0o644);
 await fs.writeFile(capture.snapshotPath,Buffer.concat([saved,Buffer.alloc(512*1024,32)]));
 await assert.rejects(createPlanPreview(options),{code:'PREVIEW_LIMIT'});
});
test('preview bounds workspace marker, claim, and directory inventory before rendering',async t=>{
 const f=await fixture(t);
 await createPreparationDraft(f);
 const capture=await capturePreparationDraft(f),options={...f,captureSha256:capture.captureSha256};
 const root=path.dirname(f.specPath),marker=root+'.owner.json';
 const start=path.dirname(path.dirname(f.candidateExecutionRoot));
 const claim=path.join(start,'draft-directory-'+createHash('sha256').update(root).digest('hex')+'.json');
 const claimBytes=await fs.readFile(claim);
 await fs.writeFile(marker,' '.repeat(512*1024+1));
 await assert.rejects(createPlanPreview(options),{code:'PREVIEW_LIMIT'});
 await fs.unlink(marker);
 await fs.chmod(claim,0o644);
 await fs.writeFile(claim,' '.repeat(512*1024+1));
 await assert.rejects(createPlanPreview(options),{code:'PREVIEW_LIMIT'});
 await fs.writeFile(claim,claimBytes);
 const many=path.join(f.candidateExecutionRoot,'many');
 await fs.mkdir(many);
 for(let i=0;i<129;i++)await fs.writeFile(path.join(many,String(i)),'');
 await assert.rejects(createPlanPreview(options),{code:'PREVIEW_LIMIT'});
});
test('editable Plan and Tasks beside SPEC stay non-authoritative through approval and independent review consumes exact snapshot',async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f);
 assert.equal(draft.draftRoot,path.dirname(f.specPath));
 const controls=await preparationDraftPaths(f);
 for(const file of Object.values(controls))assert.equal(path.dirname(file),path.dirname(f.candidateExecutionRoot)+'-drafts');
 assert.deepEqual((await fs.readdir(path.dirname(f.specPath))).sort(),[path.basename(f.specPath),'plan.md','tasks.md','plans','tasks'].sort());
 const plan=path.join(draft.draftRoot,'plan.md');await fs.appendFile(plan,'\n');
 const authored=await fs.readFile(plan);
 const captured=await capturePreparationDraft(f);
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
 const {authority}=await serializePlanPathClaims(f);
 await assert.rejects(publishPreparationCandidate({...f,reviewDecision:reviewFor(authority)}),e=>e.code==='STALE_APPROVAL');
 await assert.rejects(approvePreparationDraft({...f,approvedCaptureSha256:'sha256:'+'0'.repeat(64)}),e=>e.code==='STALE_APPROVAL');
 await approvePreparationDraft({...f,approvedCaptureSha256:captured.captureSha256});
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
 const reviewed=await assertPreparationDraftApproval(f,{required:true});
 for(const artifact of reviewed.artifacts)assert.equal(await fs.readFile(path.join(f.candidateExecutionRoot,artifact.path),'utf8'),artifact.utf8);
 // A separate reviewer closure consumes the same fixed snapshot, not a paraphrase.
 const reviewer=await import('../skills/workflows/stnl-plan-reviewer/runtime/preparation-draft.mjs');
 assert.deepEqual(await reviewer.assertPreparationDraftApproval(f,{required:true}),reviewed);
 // The public review command is repeatable read-only verification, not activation.
 const controlBefore=await Promise.all(Object.values(controls).map(async file=>[file,await fs.readFile(file)]));
 const cli=path.resolve('skills/workflows/stnl-plan-reviewer/runtime/preparation-draft.mjs');
 for(let attempt=0;attempt<2;attempt++){
  const {stdout}=await run(process.execPath,[cli,'review','--spec-path',f.specPath,'--candidate-execution-root',f.candidateExecutionRoot],{maxBuffer:4*1024*1024});
  const saved=path.join(f.root,`review-stdout-${attempt}.json`);await fs.writeFile(saved,stdout,{flag:'wx',mode:0o600});
  assert.deepEqual(JSON.parse(await fs.readFile(saved,'utf8')),reviewed);
  for(const [file,bytes] of controlBefore)assert.deepEqual(await fs.readFile(file),bytes);
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
 }

 await assert.rejects(publishPreparationCandidate({...f,reviewDecision:reviewFor(authority),expectedDraftCaptureSha256:'sha256:'+'0'.repeat(64)}),{code:'STALE_APPROVAL',message:/reviewed draft capture changed/u});
 const result=await publishPreparationCandidate({...f,reviewDecision:reviewFor(authority),expectedDraftCaptureSha256:captured.captureSha256});
 assert.equal(result.publication,'confirmed');
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'MATERIALIZED_PRISTINE');
 assert.deepEqual(await fs.readFile(plan),authored);
});
for(const target of ['draft','snapshot'])test('changes to '+target+' after capture reject review and activation',async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f),captured=await capturePreparationDraft(f);
 await approvePreparationDraft({...f,approvedCaptureSha256:captured.captureSha256});
 const {authority}=await serializePlanPathClaims(f);
 await fs.appendFile(path.join(target==='draft'?draft.draftRoot:f.candidateExecutionRoot,'plan.md'),'\n');
 await assert.rejects(assertPreparationDraftApproval(f),e=>e.code==='STALE_APPROVAL');
 await assert.rejects(publishPreparationCandidate({...f,reviewDecision:reviewFor(authority)}),e=>e.code==='STALE_APPROVAL');
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
});
test('capture is immutable and approval cannot be silently refreshed',async t=>{
 const f=await fixture(t);await createPreparationDraft(f);const captured=await capturePreparationDraft(f);
 await assert.rejects(capturePreparationDraft(f),e=>e.code==='STALE_APPROVAL');
 await assert.rejects(preparePreparationCandidate({...f,operation:'REVIEW_PLAN'}),e=>e.code==='STALE_APPROVAL');
 await approvePreparationDraft({...f,approvedCaptureSha256:captured.captureSha256});
 await assert.rejects(approvePreparationDraft({...f,approvedCaptureSha256:captured.captureSha256}));
});

test('public APIs reject absent user approval even without a draft association',async t=>{
 const f=await fixture(t);await publishPreparationCandidate(f);const {authority}=await serializePlanPathClaims(f),review=reviewFor(authority);
 await assert.rejects(publishPreparationCandidate({...f,reviewDecision:review}),e=>e.code==='STALE_APPROVAL');
 const {installCurrentInitial}=await import('../skills/workflows/stnl-execution-planner/runtime/install-current-initial.mjs');
 await assert.rejects(installCurrentInitial({specPath:f.specPath,preparationRoot:f.candidateExecutionRoot,review}),e=>e.code==='STALE_APPROVAL');
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
});
test('repeated PLAN reuses its registered draft without creating extra directories',async t=>{
 const f=await fixture(t),first=await createPreparationDraft(f);
 const second=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
 const next=await createPreparationDraft({specPath:f.specPath,candidateExecutionRoot:second.candidateExecutionRoot});
 assert.equal(second.reused,true);assert.equal(next.reused,true);assert.equal(first.draftRoot,next.draftRoot);
 assert.deepEqual((await fs.readdir(first.draftRoot)).sort(),[path.basename(f.specPath),'plan.md','plans','tasks','tasks.md'].sort());assert.equal((await fs.stat(first.draftRoot)).isDirectory(),true);
});
test('mutable association cannot redirect draft capture to an unrelated directory',async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f),outside=path.join(f.root,'unrelated');
 await fs.cp(draft.draftRoot,outside,{recursive:true});const original=await fs.readFile(path.join(outside,'plan.md'));
 const file=(await preparationDraftPaths(f)).binding,binding=JSON.parse(await fs.readFile(file));binding.draftRoot=outside;
 await fs.writeFile(file,JSON.stringify(binding));
 await assert.rejects(capturePreparationDraft(f),e=>e.code==='STALE_APPROVAL');
 assert.deepEqual(await fs.readFile(path.join(outside,'plan.md')),original);
});
test('draft symlink targets are rejected without modifying the referent',async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f),outside=path.join(f.root,'unrelated.md');
 await fs.writeFile(outside,'foreign bytes');const target=path.join(draft.draftRoot,'plan.md');await fs.unlink(target);await fs.symlink(outside,target);
 await assert.rejects(capturePreparationDraft(f));assert.equal(await fs.readFile(outside,'utf8'),'foreign bytes');
});


for(const layout of ['legacy','planning'])test(`${layout} draft and approval remain readable in place`,async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f);
 const modern=await preparationDraftPaths(f);
 const name=path.parse(f.specPath).name,allocation=path.basename(f.candidateExecutionRoot);
 const oldRoot=layout==='legacy'?path.join(draft.draftRoot,name+'-planning-draft-'+allocation):
  path.join(draft.draftRoot,name+'-planning',allocation);
 await fs.mkdir(oldRoot,{recursive:true});
 for(const entry of ['plan.md','tasks.md','plans','tasks'])await fs.rename(path.join(draft.draftRoot,entry),path.join(oldRoot,entry));
 const binding=JSON.parse(await fs.readFile(modern.binding));binding.draftRoot=oldRoot;delete binding.layout;
 const st=await fs.lstat(oldRoot);binding.draftIdentity={dev:String(st.dev),ino:String(st.ino)};
 if(layout==='legacy'){await fs.writeFile(oldRoot+'.owner.json',JSON.stringify(binding)+'\n');await fs.unlink(modern.binding);}
 else await fs.writeFile(modern.binding,JSON.stringify(binding)+'\n');
 const captured=await capturePreparationDraft(f);
 assert.equal(captured.draftRoot,oldRoot);
 await approvePreparationDraft({...f,approvedCaptureSha256:captured.captureSha256});
 assert.equal((await createPreparationDraft(f)).draftRoot,oldRoot);
 assert.equal((await assertPreparationDraftApproval(f,{required:true})).captureSha256,captured.captureSha256);
 assert.equal((await preparationDraftPaths(f)).capture,layout==='legacy'?oldRoot+'.capture.json':modern.capture);
 assert.equal(await fs.stat(path.join(draft.draftRoot,'plan.md')).catch(()=>null),null);
});
test('SPEC draft preserves unrelated documents and refuses unregistered Plan or shared SPEC directory',async t=>{
 const f=await fixture(t),root=path.dirname(f.specPath);
 const conflict=path.join(root,'plan.md');await fs.writeFile(conflict,'user-owned plan');
 await assert.rejects(createPreparationDraft(f),/Reserved Plan or Tasks/);
 assert.equal(await fs.readFile(conflict,'utf8'),'user-owned plan');
 await fs.unlink(conflict);
 const other=path.join(root,'spec.md');await fs.writeFile(other,'other SPEC');
 await assert.rejects(createPreparationDraft(f),/Multiple SPEC documents/);await fs.unlink(other);
 const unrelated=path.join(root,'notes.md');await fs.writeFile(unrelated,'user notes');
 await fs.writeFile(path.join(root,'release-planning'),'unrelated user file');
 assert.equal((await createPreparationDraft(f)).draftRoot,root);
 assert.equal((await capturePreparationDraft(f)).status,'AWAITING_USER_APPROVAL');
 assert.equal(await fs.readFile(unrelated,'utf8'),'user notes');
});

test('two independently registered SPEC paths cannot both claim one editable directory',async t=>{
 const f=await fixture(t,{specName:'first-document.md'}),root=path.dirname(f.specPath),other=path.join(root,'second-document.md');
 await fs.writeFile(other,'# Other\n\nAC-001: Other scope.\n');
 const second=await preparePreparationCandidate({specPath:other,operation:'PLAN'});
 await createPreparationDraft(f);
 const bytes=await fs.readFile(path.join(root,'plan.md'));
 await assert.rejects(createPreparationDraft({specPath:other,candidateExecutionRoot:second.candidateExecutionRoot}),/another SPEC/);
 assert.deepEqual(await fs.readFile(path.join(root,'plan.md')),bytes);
});
test('an interrupted capture removes its own staging and can retry without new documentary files',async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f),controls=await preparationDraftPaths(f);
 const rename=fs.rename;let injected=false;
 fs.rename=async function(from,to,...rest){
  if(!injected&&String(from).includes('.draft-write-')&&String(to)===path.join(f.candidateExecutionRoot,'plan.md')){
   injected=true;throw Object.assign(new Error('Controlled capture write interruption'),{code:'EACCES'});
  }
  return rename.call(this,from,to,...rest);
 };
 try{await assert.rejects(capturePreparationDraft(f),{code:'EACCES'});}finally{fs.rename=rename;}
 assert.equal(injected,true);
 assert.ok(!(await fs.readdir(path.dirname(controls.binding))).some(name=>name.includes('.draft-write-')));
 assert.deepEqual((await fs.readdir(draft.draftRoot)).sort(),[path.basename(f.specPath),'plan.md','plans','tasks','tasks.md'].sort());
 await assert.rejects(assertPreparationDraftApproval(f,{required:true}),{code:'ENOENT'});
 assert.equal((await capturePreparationDraft(f)).status,'AWAITING_USER_APPROVAL');
});

test('capture preserves an editor save while preparing the technical copy',async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f);
 const plan=path.join(f.candidateExecutionRoot,'plan.md'),tasks=path.join(draft.draftRoot,'tasks.md');
 const changed=Buffer.concat([await fs.readFile(tasks),Buffer.from('\nLate user edit\n')]);
 const rename=fs.rename;let injected=false;
 fs.rename=async function(from,to,...rest){
  if(!injected&&String(to)===plan){injected=true;await fs.writeFile(tasks,changed);}
  return rename.call(this,from,to,...rest);
 };
 try{await assert.rejects(capturePreparationDraft(f),/Draft changed during capture/u);}
 finally{fs.rename=rename;}
 assert.equal(injected,true);assert.deepEqual(await fs.readFile(tasks),changed);
 await assert.rejects(fs.lstat((await preparationDraftPaths(f)).capture),{code:'ENOENT'});
});
test('capture retries after a partial staging write without leaving scratch in the SPEC',async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f),controls=await preparationDraftPaths(f);
 const open=fs.open;let injected=false;
 fs.open=async function(file,flags,...args){
  const handle=await open.call(this,file,flags,...args);
  if(!injected&&String(file).includes('.draft-write-')){
   injected=true;const write=handle.writeFile.bind(handle);
   handle.writeFile=async bytes=>{await write(Buffer.from(bytes).subarray(0,9));
    throw Object.assign(new Error('Controlled partial staging write'),{code:'EIO'});};
  }
  return handle;
 };
 try{await assert.rejects(capturePreparationDraft(f),{code:'EIO'});}finally{fs.open=open;}
 assert.equal(injected,true);
 assert.equal((await capturePreparationDraft(f)).status,'AWAITING_USER_APPROVAL');
 assert.ok(!(await fs.readdir(path.dirname(controls.binding))).some(name=>name.includes('.draft-write-')));
 assert.ok(!(await fs.readdir(draft.draftRoot)).some(name=>name.includes('.draft-write-')));
});

test('a partial directory-claim write cannot leave a corrupt reservation or prevent retry',async t=>{
 const f=await fixture(t),open=fs.open;let injected=false;
 fs.open=async function(file,flags,...args){
  const handle=await open.call(this,file,flags,...args);
  if(!injected&&String(file).includes('.claim-stage-')){
   injected=true;const write=handle.writeFile.bind(handle);
   handle.writeFile=async bytes=>{await write(Buffer.from(bytes).subarray(0,11));throw Object.assign(Error('Partial claim'),{code:'EIO'});};
  }
  return handle;
 };
 try{await assert.rejects(createPreparationDraft(f),{code:'EIO'});}finally{fs.open=open;}
 assert.equal(injected,true);
 assert.deepEqual(await fs.readdir(path.dirname(f.specPath)),[path.basename(f.specPath)]);
 assert.equal((await createPreparationDraft(f)).draftRoot,path.dirname(f.specPath));
});

for(const interruption of ['during staging','after linking'])test('canonical binding retries '+interruption+' without accepting truncated control',async t=>{
 const f=await fixture(t),{binding}=await preparationDraftPaths(f),stage=binding+'.pending';
 const open=fs.open,unlink=fs.unlink;let injected=0;
 if(interruption==='during staging')fs.open=async(file,...args)=>{
   const handle=await open(file,...args);
   if(file===stage&&!injected){
    const write=handle.writeFile.bind(handle);handle.writeFile=async bytes=>{injected++;await write(bytes.subarray(0,15));throw Object.assign(new Error('controlled draft binding interruption'),{code:'EIO'});};
   }
   return handle;
 };
 else fs.unlink=async file=>{if(file===stage&&!injected++){throw Object.assign(new Error('controlled draft binding interruption'),{code:'EIO'});}return unlink(file);};
 try{await assert.rejects(createPreparationDraft(f),/controlled draft binding interruption/u);}finally{fs.open=open;fs.unlink=unlink;}
 if(interruption==='during staging')await assert.rejects(fs.lstat(binding),{code:'ENOENT'});
 else assert.equal((await fs.lstat(binding)).nlink,2);
 const retry=await createPreparationDraft(f);assert.equal(retry.draftRoot,path.dirname(f.specPath));
 assert.equal((await fs.lstat(binding)).nlink,1);await assert.rejects(fs.lstat(stage),{code:'ENOENT'});
 assert.equal((await capturePreparationDraft(f)).status,'AWAITING_USER_APPROVAL');
});

test('partial editable initialization stages no truncated file in the SPEC and retries',async t=>{
 const f=await fixture(t),open=fs.open;let injected=false;
 fs.open=async function(file,flags,...args){
  const handle=await open.call(this,file,flags,...args);
  if(!injected&&String(file).includes('.init-write-')){
   injected=true;const write=handle.writeFile.bind(handle);
   handle.writeFile=async bytes=>{await write(Buffer.from(bytes).subarray(0,11));throw Object.assign(Error('Partial initialization'),{code:'EIO'});};
  }
  return handle;
 };
 try{await assert.rejects(createPreparationDraft(f),{code:'EIO'});}finally{fs.open=open;}
 assert.equal(injected,true);
 assert.deepEqual(await fs.readdir(path.dirname(f.specPath)),[path.basename(f.specPath)]);
 const resumed=await createPreparationDraft(f);
 assert.equal(resumed.draftRoot,path.dirname(f.specPath));assert.equal(resumed.reused,true);
 assert.equal((await capturePreparationDraft(f)).status,'AWAITING_USER_APPROVAL');
});

test('planning container cannot redirect draft writes through a symlink',async t=>{
 const f=await fixture(t),outside=path.join(f.root,'outside');await fs.mkdir(outside);
 await fs.symlink(outside,path.join(path.dirname(f.specPath),path.parse(f.specPath).name+'-planning'));
 await assert.rejects(createPreparationDraft(f));assert.deepEqual(await fs.readdir(outside),[]);
});


test('explicit revision archives capture and approval and reuses the editable workspace',async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f),first=await capturePreparationDraft(f);
 await approvePreparationDraft({...f,approvedCaptureSha256:first.captureSha256});
 const controls=await preparationDraftPaths(f),oldCapture=await fs.readFile(controls.capture),oldApproval=await fs.readFile(controls.approval);
 await fs.appendFile(path.join(draft.draftRoot,'plan.md'),'\n');
 const approvalSha256='sha256:'+createHash('sha256').update(oldApproval).digest('hex');
 await assert.rejects(revisePreparationDraft({...f,expectedRevision:{captureSha256:first.captureSha256,approvalSha256:null}}),{code:'DRAFT_REVISION_CHANGED'});
 assert.deepEqual(await fs.readFile(controls.capture),oldCapture);
 assert.deepEqual(await fs.readFile(controls.approval),oldApproval);
 const revised=await revisePreparationDraft({...f,expectedRevision:{captureSha256:first.captureSha256,approvalSha256}});
 assert.equal(revised.draftRoot,draft.draftRoot);
 assert.deepEqual(await fs.readFile(path.join(revised.archivedCapture,'capture.json')),oldCapture);
 assert.deepEqual(await fs.readFile(path.join(revised.archivedCapture,'approval.json')),oldApproval);
 await assert.rejects(fs.stat(controls.approval),{code:'ENOENT'});
 const second=await capturePreparationDraft(f);assert.notEqual(second.captureSha256,first.captureSha256);
 await assert.rejects(assertPreparationDraftApproval(f,{required:true}));
 await assert.rejects(approvePreparationDraft({...f,approvedCaptureSha256:first.captureSha256}));
 await approvePreparationDraft({...f,approvedCaptureSha256:second.captureSha256});
 assert.equal((await assertPreparationDraftApproval(f,{required:true})).captureSha256,second.captureSha256);
 assert.deepEqual((await fs.readdir(draft.draftRoot)).sort(),[path.basename(f.specPath),'plan.md','plans','tasks','tasks.md'].sort());
});

test('revision retry is harmless after capture invalidation',async t=>{
 const f=await fixture(t);await createPreparationDraft(f);await capturePreparationDraft(f);
 await revisePreparationDraft(f);const again=await revisePreparationDraft(f);assert.equal(again.status,'EDITABLE_DRAFT');
 await capturePreparationDraft(f);await assert.rejects(assertPreparationDraftApproval(f,{required:true}));
});

test('revision cannot archive controls through a foreign symlink',async t=>{
 const f=await fixture(t);await createPreparationDraft(f);await capturePreparationDraft(f);
 const controls=await preparationDraftPaths(f),outside=path.join(f.root,'foreign-history');await fs.mkdir(outside);
 await fs.symlink(outside,controls.capture+'.history');
 const original=await fs.readFile(controls.capture);await assert.rejects(revisePreparationDraft(f));
 assert.deepEqual(await fs.readFile(controls.capture),original);assert.deepEqual(await fs.readdir(outside),[]);
});


test('revision can reduce slices without stale technical copies or a new draft',async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f);await capturePreparationDraft(f);await revisePreparationDraft(f);
 for(const dir of ['plans','tasks'])await fs.unlink(path.join(draft.draftRoot,dir,'slice-02.md'));
 for(const name of ['plan.md','tasks.md','plans/slice-01.md','tasks/slice-01.md']){
  const file=path.join(draft.draftRoot,name);let text=await fs.readFile(file,'utf8');
  text=text.split('\n').filter(line=>!line.includes('| 02 - Verification |')).join('\n')
   .replaceAll('contribution: partial | full owner: slice-02','contribution: complete | full owner: slice-01');
  await fs.writeFile(file,text);
 }
 const captured=await capturePreparationDraft(f);assert.equal(captured.draftRoot,draft.draftRoot);
 for(const dir of ['plans','tasks'])assert.deepEqual(await fs.readdir(path.join(f.candidateExecutionRoot,dir)),['slice-01.md']);
 await approvePreparationDraft({...f,approvedCaptureSha256:captured.captureSha256});
 assert.ok(await assertPreparationDraftApproval(f,{required:true}));
 const {exportPortableDraftApproval}=await import('../skills/workflows/stnl-execution-planner/runtime/preparation-draft.mjs');
 const exported=await exportPortableDraftApproval({...f,repositoryId:'synthetic/revised'});
 assert.deepEqual(Object.keys(exported.statement.deliveryIds),['slice-01.md']);
});

// Pause the write only after the producer has acquired its lock and checked
// authority. A competing revise must fail before it can invalidate these bytes.
for(const operation of ['approve','capture'])test(`concurrent ${operation} and revise cannot leave orphan approval or lose capture`,async t=>{
 const f=await fixture(t);await createPreparationDraft(f);
 const first=operation==='approve'?await capturePreparationDraft(f):null;
 const controls=await preparationDraftPaths(f),target=operation==='approve'?controls.approval:controls.capture;
 let signalEntered,releaseWrite;
 const entered=new Promise(resolve=>{signalEntered=resolve;}),gate=new Promise(resolve=>{releaseWrite=resolve;});
 const originalOpen=fs.open;
 let pending;
 fs.open=async function(file,...args){
  if(file===target){signalEntered();await gate;}
  return originalOpen.call(this,file,...args);
 };
 try{
  pending=operation==='approve'
   ?approvePreparationDraft({...f,approvedCaptureSha256:first.captureSha256})
   :capturePreparationDraft(f);
  // Race against failure so an admission regression cannot hang this test.
  await Promise.race([entered,pending.then(()=>{throw new Error('Expected paused control write');})]);
  const capturedBefore=operation==='approve'?await fs.readFile(controls.capture):null;
  await assert.rejects(revisePreparationDraft(f),/lock|owned|publication/iu);
  if(capturedBefore)assert.deepEqual(await fs.readFile(controls.capture),capturedBefore);
  releaseWrite();await pending;
 }finally{
  releaseWrite();fs.open=originalOpen;
  if(pending)await pending.catch(()=>{});
 }
 const captured=await fs.readFile(controls.capture);
 if(operation==='approve')assert.equal((await assertPreparationDraftApproval(f,{required:true})).captureSha256,first.captureSha256);
 else await assert.rejects(assertPreparationDraftApproval(f,{required:true}));
 // Once the first producer is settled, revision remains available and archives
 // exactly that capture. It cannot retain approval from the invalidated image.
 const revised=await revisePreparationDraft(f);
 assert.deepEqual(await fs.readFile(path.join(revised.archivedCapture,'capture.json')),captured);
 await assert.rejects(fs.stat(controls.capture),{code:'ENOENT'});
 await assert.rejects(fs.stat(controls.approval),{code:'ENOENT'});
 const replacement=await capturePreparationDraft(f);
 await assert.rejects(assertPreparationDraftApproval(f,{required:true}));
 await approvePreparationDraft({...f,approvedCaptureSha256:replacement.captureSha256});
 assert.equal((await assertPreparationDraftApproval(f,{required:true})).captureSha256,replacement.captureSha256);
});

test('interrupted Initial installation preserves approval and resumes without recapture or repeated approval',async t=>{
 const f=await fixture(t);await createPreparationDraft(f);const captured=await capturePreparationDraft(f);
 await approvePreparationDraft({...f,approvedCaptureSha256:captured.captureSha256});
 const controls=await preparationDraftPaths(f),beforeCapture=await fs.readFile(controls.capture),beforeApproval=await fs.readFile(controls.approval);
 const {authority}=await serializePlanPathClaims(f),review=reviewFor(authority);
 const {installCurrentInitial}=await import('../skills/workflows/stnl-execution-planner/runtime/install-current-initial.mjs');
 const options={specPath:f.specPath,preparationRoot:f.candidateExecutionRoot,review};
 // Interrupt at publication lock acquisition, after Initial generated its exact
 // approved snapshot and continuity, before publication owns a transaction.
 const originalOpen=fs.open;
 let injected=false;
 fs.open=async function(file,...args){
  if(String(file).startsWith(f.root+path.sep)&&String(file).endsWith('.lock')&&(args[0]&fs.constants.O_EXCL)!==0
    &&await fs.lstat(path.join(f.candidateExecutionRoot,'continuity.json')).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;})){
   injected=true;throw Object.assign(new Error('Controlled Initial publication lock failure'),{code:'EACCES'});
  }
  return originalOpen.call(this,file,...args);
 };
 try{await assert.rejects(installCurrentInitial(options),error=>error.code==='EACCES');}
 finally{fs.open=originalOpen;}
 assert.equal(injected,true);
 const generated=new Map();
 for(const name of ['approved-preparation.json','continuity.json'])generated.set(name,await fs.readFile(path.join(f.candidateExecutionRoot,name)));
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
 await assert.rejects(revisePreparationDraft(f),error=>error.code==='PREPARATION_INSTALL_PENDING');
 assert.deepEqual(await fs.readFile(controls.capture),beforeCapture);
 assert.deepEqual(await fs.readFile(controls.approval),beforeApproval);
 await assert.rejects(fs.stat(controls.capture+'.history'),{code:'ENOENT'});
 for(const [name,bytes] of generated)assert.deepEqual(await fs.readFile(path.join(f.candidateExecutionRoot,name)),bytes);
 assert.equal((await assertPreparationDraftApproval(f,{required:true})).captureSha256,captured.captureSha256);
 // The original exact review and user approval suffice. No new candidate,
 // capture or approve call is needed after the transient I/O failure ends.
 const resumed=await installCurrentInitial(options);
 assert.equal(resumed.publication,'confirmed');
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'MATERIALIZED_PRISTINE');
});

test('repeated PLAN and create preserve captured bytes and explicit approval',async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f),captured=await capturePreparationDraft(f);
 await approvePreparationDraft({...f,approvedCaptureSha256:captured.captureSha256});
 const files=await preparationDraftPaths(f),before=await Promise.all(Object.values(files).map(file=>fs.readFile(file)));
 const again=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
 assert.equal(again.candidateExecutionRoot,f.candidateExecutionRoot);assert.equal(again.reused,true);
 assert.equal((await createPreparationDraft({...f,candidateExecutionRoot:again.candidateExecutionRoot})).draftRoot,draft.draftRoot);
 assert.deepEqual(await Promise.all(Object.values(files).map(file=>fs.readFile(file))),before);
 assert.equal((await assertPreparationDraftApproval(f,{required:true})).captureSha256,captured.captureSha256);
});

for(const changed of [false,true])test(`interrupted draft create cannot authorize partial capture; changed partial=${changed}`,async t=>{
 const f=await fixture(t),originalLink=fs.link;
 const source=new Map();
 for(const name of ['plan.md','tasks.md','plans/slice-01.md','plans/slice-02.md','tasks/slice-01.md','tasks/slice-02.md'])source.set(name,await fs.readFile(path.join(f.candidateExecutionRoot,name)));
 let injected=false;
 fs.link=async function(from,to,...args){
  if(String(to)===path.join(path.dirname(f.specPath),'tasks.md')){
   injected=true;throw Object.assign(new Error('Controlled incomplete draft copy'),{code:'EACCES'});
  }
  return originalLink.call(this,from,to,...args);
 };
 try{await assert.rejects(createPreparationDraft(f),{code:'EACCES'});}finally{fs.link=originalLink;}
 assert.equal(injected,true);
 const controls=await preparationDraftPaths(f),pending=JSON.parse(await fs.readFile(controls.binding));
 assert.equal(pending.initializing,true);
 await assert.rejects(capturePreparationDraft(f),/initialization is incomplete/);
 for(const [name,bytes] of source)assert.deepEqual(await fs.readFile(path.join(f.candidateExecutionRoot,name)),bytes);
 if(changed){
  const plan=path.join(pending.draftRoot,'plan.md');await fs.appendFile(plan,'\nUser edit during interruption\n');
  const edited=await fs.readFile(plan);
  await assert.rejects(createPreparationDraft(f),/changed content/);
  assert.deepEqual(await fs.readFile(plan),edited);
  for(const [name,bytes] of source)assert.deepEqual(await fs.readFile(path.join(f.candidateExecutionRoot,name)),bytes);
 }else{
  const resumed=await createPreparationDraft(f);assert.equal(resumed.reused,true);
  assert.equal(JSON.parse(await fs.readFile(controls.binding)).initializing,undefined);
  for(const [name,bytes] of source)assert.deepEqual(await fs.readFile(path.join(resumed.draftRoot,name)),bytes);
  assert.equal((await capturePreparationDraft(f)).status,'AWAITING_USER_APPROVAL');
 }
});

test('editable draft protocol consistently bounds repeatable review query',async()=>{
 let expected;
 for(const skill of ['stnl-execution-planner','stnl-plan-reviewer'])for(const name of ['SKILL.md','references/editable-draft.md']){
  const text=await fs.readFile(path.resolve('skills/workflows',skill,name),'utf8');
  const paragraph=text.split('\n').find(line=>line.startsWith('`preparation-draft.mjs review` is a read-only verification'));
  assert.ok(paragraph);expected??=paragraph;assert.equal(paragraph,expected);
  for(const required of ['new exclusive private file','read every returned artifact in full','Changed/missing approval','never repeat capture, approve or publication','independent semantic review','official recovery/readback route'])assert.ok(paragraph.includes(required),required);
 }
});

test('duplicate integral owners can be corrected in the same uncaptured draft',async t=>{
 const f=await fixture(t),draft=await createPreparationDraft(f);
 const task=path.join(draft.draftRoot,'tasks','slice-01.md'),valid=await fs.readFile(task,'utf8');
 const invalid=valid.replace('contribution: partial | full owner: slice-02','contribution: complete | full owner: slice-01');
 assert.notEqual(invalid,valid);
 await fs.writeFile(task,invalid);
 await assert.rejects(capturePreparationDraft(f),e=>e.code==='INVALID_CURRENT_IMAGE'&&e.message==='AC-001: multiple integral owners');
 const controls=await preparationDraftPaths(f);
 await assert.rejects(fs.stat(controls.capture),{code:'ENOENT'});
 await assert.rejects(fs.stat(controls.approval),{code:'ENOENT'});
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
 const editable=await revisePreparationDraft(f);
 assert.equal(editable.draftRoot,draft.draftRoot);
 await fs.writeFile(task,valid);
 const captured=await capturePreparationDraft(f);
 assert.match(captured.captureSha256,/^sha256:[a-f0-9]{64}$/);
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
 await assert.rejects(fs.stat(controls.approval),{code:'ENOENT'});
});

for(const proofMode of ['absent','verified','wrong-reviewed-bytes','explicit-ids','malformed-envelope','conflicting-ids'])test('clean checkout resumes canonical Plan/Tasks without REPLAN: '+proofMode,async t=>{
 const source=await fixture(t,{single:proofMode!=='conflicting-ids'}),{draftRoot}=await createPreparationDraft(source);
 const api=await import('../skills/workflows/stnl-execution-planner/runtime/preparation-draft.mjs');
 assert.equal((await api.inspectCanonicalDraftRecovery(source)).status,'CONTINUE_EXISTING_LOCAL_DRAFT');
 let original=await capturePreparationDraft(source);
 if(['explicit-ids','conflicting-ids'].includes(proofMode)){
  const assigned=(await fs.readFile(path.join(source.candidateExecutionRoot,'plans/slice-01.md'),'utf8')).match(/^- Delivery ID: (.+)$/mu)[1];
  await revisePreparationDraft(source);
  for(const group of ['plans','tasks']){
   const file=path.join(draftRoot,group,'slice-01.md');
   await fs.writeFile(file,(await fs.readFile(file,'utf8')).replace('- Delivery ID: runtime','- Delivery ID: '+assigned));
  }
  original=await capturePreparationDraft(source);
 }
 assert.equal((await api.inspectCanonicalDraftRecovery(source)).status,'APPROVE_EXISTING_LOCAL_CAPTURE');
 await approvePreparationDraft({...source,approvedCaptureSha256:original.captureSha256});
 assert.equal((await api.inspectCanonicalDraftRecovery(source)).status,'REVIEW_EXISTING_LOCAL_DRAFT');
 await run('git',['-C',source.root,'add','.gitignore','specs','src']);
 await run('git',['-C',source.root,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','canonical draft only']);
 const target=await fs.mkdtemp(path.resolve('tmp/canonical-draft-second-root-'));t.after(()=>fs.rm(target,{recursive:true,force:true}));
 await run('git',['clone','--quiet','--no-local',source.root,target]);
 const specPath=path.join(target,path.relative(source.root,source.specPath));
 const localPlan=path.join(path.dirname(specPath),'plan.md'),originalPlan=await fs.readFile(path.join(draftRoot,'plan.md'));
 const proof=await import('../skills/workflows/stnl-execution-planner/runtime/portable-plan-approval.mjs');
 const repositoryId='sentinel/canonical-fixture';
 const exported=await api.exportPortableDraftApproval({...source,repositoryId});
 const pair=generateKeyPairSync('ed25519');
 const statement=structuredClone(exported.statement);
 if(proofMode==='conflicting-ids'){
  const ids=statement.deliveryIds;
  [ids['slice-01.md'],ids['slice-02.md']]=[ids['slice-02.md'],ids['slice-01.md']];
 }
 if(proofMode==='wrong-reviewed-bytes')statement.reviewedArtifacts[0].sha256='sha256:'+'0'.repeat(64);
 const envelope={statement,signature:sign(null,proof.portablePlanApprovalBytes(statement),pair.privateKey).toString('base64url')};
 const portableApproval={envelope,repositoryId,
  trustedPublicKey:pair.publicKey.export({type:'spki',format:'pem'}),
  trustedKeySha256:'sha256:'+createHash('sha256').update(pair.publicKey.export({type:'spki',format:'der'})).digest('hex')};
 assert.deepEqual(Buffer.from(exported.signingBytesBase64,'base64'),proof.portablePlanApprovalBytes(exported.statement));
 await fs.rename(path.join(path.dirname(specPath),'tasks.md'),path.join(path.dirname(specPath),'temporarily-missing.md'));
 await assert.rejects(api.inspectCanonicalDraftRecovery({specPath}),{code:'CANONICAL_INPUT_MISSING',missing:['tasks.md']});
 await fs.rename(path.join(path.dirname(specPath),'temporarily-missing.md'),path.join(path.dirname(specPath),'tasks.md'));
 assert.equal(await fs.stat(path.join(target,'tmp')).catch(e=>e.code),'ENOENT');
 const inspected=await api.inspectCanonicalDraftRecovery({specPath});
 assert.deepEqual(inspected,await api.inspectCanonicalDraftRecovery({specPath}));
 const basis={format:inspected.format,specPath:inspected.specPath,requirementsAuthority:inspected.requirementsAuthority,
  authoredArtifacts:inspected.authoredArtifacts};
 assert.equal(inspected.decisionSha256,'sha256:'+createHash('sha256').update(JSON.stringify(basis)+'\n').digest('hex'));
 assert.equal(inspected.historicalApproval,'unverified');
 assert.equal(inspected.formalStatus,'not-established');
 assert.equal(await fs.stat(path.join(target,'tmp')).catch(e=>e.code),'ENOENT');
 const candidate=await preparePreparationCandidate({specPath,operation:'PLAN'});
 const options={specPath,candidateExecutionRoot:candidate.candidateExecutionRoot,expectedResumeDecisionSha256:inspected.decisionSha256,
  ...(['absent','explicit-ids','malformed-envelope'].includes(proofMode)?{}:{portableApproval})};
 await assert.rejects(createPreparationDraft(options),{code:'STALE_APPROVAL'});
 await fs.appendFile(localPlan,'\n');
 await assert.rejects(api.captureCanonicalDraftRecovery(options),{code:'STALE_APPROVAL',message:/changed since inspection/u});
 await fs.writeFile(localPlan,originalPlan);
 const controls=await api.preparationDraftPaths(options);
 if(proofMode==='absent'){
  const interrupted=options.candidateExecutionRoot+'.resume.json.pending';
  await fs.writeFile(interrupted,'{"format":"stnl-canonical-recovery-owner-v1",');
  const captureStage=controls.capture+'.pending',open=fs.open;
  fs.open=async function(file,...args){
   if(file===captureStage){
    const writer=await open.call(this,file,...args);
    try{await writer.writeFile('{"format":"stnl-draft-capture-v1",');}finally{await writer.close();}
    throw new Error('synthetic interruption during capture staging');
   }
   return open.call(this,file,...args);
  };
  try{await assert.rejects(api.captureCanonicalDraftRecovery(options),/synthetic interruption/u);}
  finally{fs.open=open;}
 }
 let resumed;
 if(proofMode==='malformed-envelope'){
  const proofFile=path.join(target,'unfinished.json'),keyFile=path.join(source.root,'issuer.pub');
  await fs.writeFile(proofFile,'{"statement":');
  await fs.writeFile(keyFile,portableApproval.trustedPublicKey);
  const cli=path.resolve('skills/workflows/stnl-execution-planner/runtime/preparation-draft.mjs');
  const {stdout}=await run(process.execPath,[cli,'capture-resume','--spec-path',specPath,
   '--candidate-execution-root',options.candidateExecutionRoot,'--expected-resume-decision-sha256',inspected.decisionSha256,
   '--repository-id',repositoryId,'--portable-proof-file',proofFile,
   '--trusted-key-file',keyFile,'--trusted-key-sha256',portableApproval.trustedKeySha256]);
  resumed=JSON.parse(stdout);
  assert.equal(resumed.approvalReason,'invalid-proof');
 }else resumed=await api.captureCanonicalDraftRecovery(options);
 assert.equal(await fs.stat(controls.capture+'.pending').catch(e=>e.code),'ENOENT');
 assert.equal(await fs.stat(options.candidateExecutionRoot+'.resume.json.pending').catch(e=>e.code),'ENOENT');
 assert.equal(await fs.stat(options.candidateExecutionRoot+'.resume.json').catch(e=>e.code),'ENOENT');
 assert.equal(resumed.status,proofMode==='verified'?'AWAITING_INDEPENDENT_REVIEW':'AWAITING_USER_APPROVAL');
 assert.equal(resumed.historicalApproval,proofMode==='verified'?'verified':'unverified');
 if(proofMode==='verified')assert.equal(resumed.originalCaptureSha256,original.captureSha256);
 if(['wrong-reviewed-bytes','conflicting-ids'].includes(proofMode))assert.equal(resumed.approvalReason,'binding-mismatch');
 assert.notEqual(resumed.captureSha256,original.captureSha256);
 assert.equal((await api.captureCanonicalDraftRecovery(options)).captureSha256,resumed.captureSha256);
 assert.deepEqual(await fs.readFile(localPlan),originalPlan);
 assert.equal((await inspectCurrentExecution(specPath)).state,'NO_EXECUTION');
 if(proofMode!=='verified'){
  await assert.rejects(api.assertPreparationDraftApproval(options,{required:true}),{code:'STALE_APPROVAL'});
  if(proofMode==='absent')await fs.writeFile(controls.approval+'.pending','{"format":"stnl-user-draft-approval-v1",');
  await api.approvePreparationDraft({...options,approvedCaptureSha256:resumed.captureSha256});
  assert.equal(await fs.stat(controls.approval+'.pending').catch(e=>e.code),'ENOENT');
 }
 assert.equal((await api.captureCanonicalDraftRecovery(options)).status,'AWAITING_INDEPENDENT_REVIEW');
 const {authority}=await serializePlanPathClaims(options);
 const result=await publishPreparationCandidate({...options,reviewDecision:reviewFor(authority),expectedDraftCaptureSha256:resumed.captureSha256});
 assert.equal(result.publication,'confirmed');
 const next=await inspectCurrentExecution(specPath);
 assert.equal(next.state,'MATERIALIZED_PRISTINE');
 assert.equal(next.deliveries[0].formalStatus,null,'the source approval never establishes an execution PASS');
 assert.deepEqual(await fs.readFile(localPlan),originalPlan);
});

test('clean checkout inspection names both absent detailed files before allocating',async t=>{
 const source=await fixture(t),{draftRoot}=await createPreparationDraft(source);
 const target=await fs.mkdtemp(path.resolve('tmp/partial-canonical-draft-'));t.after(()=>fs.rm(target,{recursive:true,force:true}));
 await run('git',['-C',target,'init','-q']);
 await fs.writeFile(path.join(target,'.gitignore'),'/tmp/\n');
 const dest=path.join(target,'specs/pay');
 await fs.mkdir(path.dirname(dest),{recursive:true});
 await fs.cp(draftRoot,dest,{recursive:true});
 for(const group of ['plans','tasks'])await fs.unlink(path.join(dest,group,'slice-02.md'));
 const api=await import('../skills/workflows/stnl-execution-planner/runtime/preparation-draft.mjs');
 await assert.rejects(api.inspectCanonicalDraftRecovery({specPath:path.join(dest,'requirements.md')}),
  {code:'CANONICAL_INPUT_MISSING',missing:['plans/slice-02.md','tasks/slice-02.md']});
 assert.equal(await fs.stat(path.join(target,'tmp')).catch(e=>e.code),'ENOENT');
});

test('export holds the same publication lease during exact capture readback',async t=>{
 const f=await fixture(t);
 await createPreparationDraft(f);
 const capture=await capturePreparationDraft(f);
 await approvePreparationDraft({...f,approvedCaptureSha256:capture.captureSha256});
 const api=await import('../skills/workflows/stnl-execution-planner/runtime/preparation-draft.mjs');
 const originalOpen=fs.open;
 let enter,release,reads=0;
 const entered=new Promise(resolve=>{enter=resolve;}),gate=new Promise(resolve=>{release=resolve;});
 fs.open=async function(file,...args){
  if(file===capture.snapshotPath&&++reads===2){enter();await gate;}
  return originalOpen.call(this,file,...args);
 };
 const pending=api.exportPortableDraftApproval({...f,repositoryId:'synthetic/export'});
 try{
  await Promise.race([entered,pending.then(()=>{throw new Error('Expected paused capture readback');})]);
  await assert.rejects(revisePreparationDraft(f),/lock|owned|publication/iu);
  release();
  const proof=await pending;
  assert.equal(proof.statement.captureSha256,capture.captureSha256);
 }finally{
  release();fs.open=originalOpen;
  await pending.catch(()=>{});
 }
});

test('draft CLI rejects duplicate options before recovery admission',async()=>{
 const file=path.resolve('skills/workflows/stnl-execution-planner/runtime/preparation-draft.mjs');
 await assert.rejects(run(process.execPath,[file,'inspect-resume','--spec-path','missing','--spec-path','other']),
  error=>/duplicate draft arguments/u.test(error.stderr));
});

for(const initialRoot of ['absent','empty','metadata'])test('new lifecycle Plan and Tasks are canonical under execution before and after activation '+initialRoot,async t=>{
 const f=await fixture(t,{form:'lifecycle',single:true,initialRoot}),draft=await createPreparationDraft(f);
 const root=path.join(path.dirname(f.specPath),'execution');
 assert.equal(draft.draftRoot,root);
 const checkPair=async()=>{
  assert.deepEqual((await fs.readdir(root)).filter(n=>n.endsWith('.md')).sort(),['plan.md','tasks.md']);
  assert.deepEqual((await fs.readdir(path.dirname(root))).filter(n=>/^(plan|tasks)(s|\.md)?$/.test(n)),[]);
  if(initialRoot==='metadata')assert.equal(await fs.readFile(path.join(root,'.DS_Store'),'utf8'),'Finder metadata');
 };
 assert.deepEqual((await fs.readdir(root)).sort(),[...(initialRoot==='metadata'?['.DS_Store']:[]),'plan.md','plans','tasks','tasks.md']);
 await checkPair();
 assert.equal((await handoff(f.specPath)).normal_handoff,null);
 const lifecycle=await import('../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/execution-current-reader.mjs');
 assert.equal((await lifecycle.inspectCurrentExecution(f.specPath)).executionDraft,true);
 const again=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
 assert.equal(again.candidateExecutionRoot,f.candidateExecutionRoot);
 assert.equal((await createPreparationDraft(f)).reused,true);
 await assert.rejects(fs.lstat(path.join(path.dirname(f.specPath),'plan.md')),{code:'ENOENT'});
 const before=await inspectCurrentExecution(f.specPath);
 assert.equal(before.executionDraft,true);assert.equal(before.normalHandoff,null);assert.equal(before.activationId,null);
 const controllerCli=path.resolve('skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs');
 const cliStatus=JSON.parse((await run(process.execPath,[controllerCli,'inspect','--spec-path',f.specPath])).stdout);
 assert.deepEqual(cliStatus,before);
 await assert.rejects(run(process.execPath,[controllerCli,'begin','--spec-path',f.specPath,'--slice','slice-01','--operation','EXECUTE_SLICE']));
 await assert.rejects(fs.lstat(path.join(root,'activation.json')),{code:'ENOENT'});
 const api=await import('../skills/workflows/stnl-execution-planner/runtime/preparation-draft.mjs');
 const resume=await api.inspectCanonicalDraftRecovery(f);
 assert.equal(resume.status,'CONTINUE_EXISTING_LOCAL_DRAFT');
 assert.equal(resume.candidateExecutionRoot,f.candidateExecutionRoot);
 await fs.appendFile(path.join(root,'tasks','slice-01.md'),'\n');
 const captured=await capturePreparationDraft(f);
 await approvePreparationDraft({...f,approvedCaptureSha256:captured.captureSha256});
 const review=reviewFor((await serializePlanPathClaims(f)).authority);
 await fs.appendFile(path.join(root,'tasks','slice-01.md'),'\n');
 await assert.rejects(publishPreparationCandidate({...f,reviewDecision:review}),{code:'STALE_APPROVAL'});
 const controls=await preparationDraftPaths(f);
 const revised=await revisePreparationDraft(f);
 assert.equal(revised.draftRoot,root);await checkPair();
 assert.equal(revised.archivedCapture,undefined);
 await assert.rejects(fs.lstat(controls.capture+'.history'),{code:'ENOENT'});
 const second=await capturePreparationDraft(f);
 await approvePreparationDraft({...f,approvedCaptureSha256:second.captureSha256});
 const result=await publishPreparationCandidate({...f,reviewDecision:reviewFor((await serializePlanPathClaims(f)).authority)});
 assert.equal(result.publication,'confirmed');await checkPair();
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'MATERIALIZED_PRISTINE');
 assert.ok((await fs.stat(path.join(root,'tasks','slice-01.md'))).isFile());
 await assert.rejects(fs.lstat(path.join(path.dirname(f.specPath),'plan.md')),{code:'ENOENT'});
});

for(const phase of ['before-backup','after-backup','before-activation','after-activation-intent'])test('registered lifecycle draft resumes the same approval after '+phase,async t=>{
 const f=await fixture(t,{form:'lifecycle',single:true}),draft=await createPreparationDraft(f);
 const capture=await capturePreparationDraft(f);
 await approvePreparationDraft({...f,approvedCaptureSha256:capture.captureSha256});
 const approval=await fs.readFile((await preparationDraftPaths(f)).approval);
 const review=reviewFor((await serializePlanPathClaims(f)).authority);
 const {installCurrentInitial,recoverCurrentInitialPublication}=await import('../skills/workflows/stnl-execution-planner/runtime/install-current-initial.mjs');
 const options={specPath:f.specPath,preparationRoot:f.candidateExecutionRoot,review,expectedDraftCaptureSha256:capture.captureSha256};
 let allocation;
 await assert.rejects(installCurrentInitial({...options,checkpoint:async name=>{if(name===phase)throw new Error('controlled interruption');}}),
   error=>{allocation=error.allocation;return Boolean(allocation)&&/controlled interruption/u.test(error.message);});
 const restored=await recoverCurrentInitialPublication({specPath:f.specPath,allocation});
 assert.equal(restored.classification,'initial-draft-resumable');
 assert.equal(restored.candidateRoot,f.candidateExecutionRoot);
 assert.deepEqual(await fs.readFile((await preparationDraftPaths(f)).approval),approval);
 assert.equal((await createPreparationDraft(f)).draftRoot,draft.draftRoot);
 const result=await installCurrentInitial(options);
 assert.equal(result.publication,'confirmed');
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'MATERIALIZED_PRISTINE');
});

test('empty technical PLAN creates one registered execution draft before authoring',async t=>{
 const f=await fixture(t,{form:'lifecycle',initialRoot:'empty',author:false});
 const execution=path.join(path.dirname(f.specPath),'execution');
 const identity=(await fs.stat(execution)).ino;
 const cli=path.resolve('skills/workflows/stnl-execution-planner/runtime/preparation-draft.mjs');
 const create=async()=>JSON.parse((await run(process.execPath,[cli,'create','--spec-path',f.specPath,'--candidate-execution-root',f.candidateExecutionRoot])).stdout);
 assert.equal((await create()).draftRoot,execution);
 assert.equal((await fs.stat(execution)).ino,identity);
 assert.equal((await handoff(f.specPath)).normal_handoff,null);
 assert.equal((await inspectCurrentExecution(f.specPath)).executionDraft,true);
 assert.equal((await create()).reused,true);
 assert.deepEqual(await fs.readdir(execution),[]);
});

for(const change of ['replacement','foreign','metadata','binding','symlink','hardlink'])test('Initial PLAN preserves and refuses '+change,async t=>{
 const f=await fixture(t,{form:'lifecycle',single:true,initialRoot:change==='metadata'?'metadata':'empty'});
 const root=path.join(path.dirname(f.specPath),'execution'),outside=path.join(f.root,'external');
 await fs.writeFile(outside,'preserved');
 if(change==='replacement'){await fs.rename(root,root+'.old');await fs.mkdir(root);}
 if(change==='foreign')await fs.writeFile(path.join(root,'._foreign'),'unregistered');
 if(change==='metadata')await fs.writeFile(path.join(root,'.DS_Store'),'changed');
 if(change==='binding'){
  await createPreparationDraft(f);
  const {binding}=await preparationDraftPaths(f);
  const state=JSON.parse(await fs.readFile(binding));state.draftIdentity.ino='0';
  await fs.writeFile(binding,JSON.stringify(state));
 }
 if(change==='symlink')await fs.symlink(outside,path.join(root,'.DS_Store'));
 if(change==='hardlink')await fs.link(outside,path.join(root,'.DS_Store'));
 const before=await fs.readdir(root);
 assert.equal((await handoff(f.specPath)).normal_handoff,null);
 await assert.rejects(preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'}));
 await assert.rejects(createPreparationDraft(f));
 assert.deepEqual(await fs.readdir(root),before);
 assert.equal(await fs.readFile(outside,'utf8'),'preserved');
 if(change==='metadata')assert.equal(await fs.readFile(path.join(root,'.DS_Store'),'utf8'),'changed');
 if(change==='foreign')assert.equal(await fs.readFile(path.join(root,'._foreign'),'utf8'),'unregistered');
});

test('foreign lifecycle execution directory was never adopted as an Initial draft',async t=>{
 const f=await fixture(t,{form:'lifecycle',single:true});
 const root=path.join(path.dirname(f.specPath),'execution');
 await fs.mkdir(root);
 await fs.writeFile(path.join(root,'plan.md'),'foreign plan');
 await assert.rejects(createPreparationDraft(f));
 await assert.rejects(inspectCurrentExecution(f.specPath),{code:'CURRENT_FORMAT_REQUIRED'});
 assert.equal(await fs.readFile(path.join(root,'plan.md'),'utf8'),'foreign plan');
});

test('confirmed lifecycle draft activation is cleaned up without a second activation',async t=>{
 const f=await fixture(t,{form:'lifecycle',single:true});
 const draft=await createPreparationDraft(f);
 const capture=await capturePreparationDraft(f);
 await approvePreparationDraft({...f,approvedCaptureSha256:capture.captureSha256});
 const review=reviewFor((await serializePlanPathClaims(f)).authority);
 const {installCurrentInitial,recoverCurrentInitialPublication}=await import('../skills/workflows/stnl-execution-planner/runtime/install-current-initial.mjs');
 const options={specPath:f.specPath,preparationRoot:f.candidateExecutionRoot,review,expectedDraftCaptureSha256:capture.captureSha256};
 let allocation;
 await assert.rejects(installCurrentInitial({...options,checkpoint:async name=>{if(name==='after-activation')throw new Error('controlled post-activation interruption');}}),
   error=>{allocation=error.allocation;return Boolean(allocation)&&/controlled post-activation interruption/u.test(error.message);});
 const bytes=await fs.readFile(path.join(draft.draftRoot,'activation.json'));
 const before=await inspectCurrentExecution(f.specPath);
 const after=await recoverCurrentInitialPublication({specPath:f.specPath,allocation});
 assert.equal(after.publication,'confirmed');
 assert.equal(after.expectedActivationId,before.activationId);
 assert.equal(before.sequence,1);
 assert.deepEqual(await fs.readFile(path.join(draft.draftRoot,'activation.json')),bytes);
 await assert.rejects(installCurrentInitial(options),{code:'STALE_BASE'});
});

const specFlowEntry=path.resolve('skills/workflows/stnl-spec-lifecycle-manager/runtime/spec-flow-preview.mjs');
const macroNodes=['qa','review','close','open'].map(id=>({id,label:({qa:'QA',review:'Code Review',close:'Human CLOSE',open:'SPEC fica aberta'})[id],detail:'Comportamento da demanda: '+id}));
const edge=(from,to,when)=>({from,to,when});
const macroChange={kind:'change',problem:'A revisão precisa anteceder a decisão humana',
 current:{nodes:macroNodes.slice(0,3),edges:[edge('qa','close','QA concluído'),edge('close','review','Após fechamento')]},
 proposed:{nodes:macroNodes,edges:[edge('qa','review','QA concluído'),edge('review','close','Revisão conclusiva'),
  edge('review','open','Revisão inconclusiva')]},evidenceFiles:['src/workflow.mjs']};
async function specPreview(t,f,input) {
 const request=path.join(f.root,'tmp','visual-input.json');
 await fs.mkdir(path.dirname(request),{recursive:true});
 await fs.writeFile(request,JSON.stringify(input));
 const {stdout}=await run(process.execPath,[specFlowEntry,f.specPath,request]);
 const preview=JSON.parse(stdout);
 for(const result of [preview.output.record,preview.output.html])await run('git',['-C',f.root,'check-ignore','-q','--',result]);
 await fs.mkdir(preview.output.directory,{recursive:true,mode:0o700});
 await fs.writeFile(preview.output.record,JSON.stringify(preview.record),{mode:0o600});
 await fs.writeFile(preview.output.html,preview.html,{mode:0o600});
 return preview;
}

test('SPEC and PLAN renderers show distinct views, reuse the stored macro map, and detect a code-only change',async t=>{
 const f=await fixture(t,{form:'lifecycle'}), code=path.join(f.root,'src/workflow.mjs');
 await fs.writeFile(code,'export const order=["qa","close","review"];\n');
 const before=await fs.readFile(f.specPath);
 const preview=await specPreview(t,f,macroChange);
 assert.match(preview.html,/Fluxo da demanda · SPEC/u);
 assert.match(preview.html,/Revisão inconclusiva/u);
 const proposed=preview.html.split('class="flow-map" id="business-proposed"')[1];
 assert.match(proposed,/<svg class="flow-drawing"/u);
 assert.match(proposed,/data-from="qa" data-to="review"/u);
 assert.match(proposed,/data-from="review" data-to="close"/u);
 assert.match(proposed,/data-from="review" data-to="open"><title>Revisão inconclusiva<\/title><path [^>]*marker-end="url\(#business-proposed-arrow\)"/u);
 assert.match(proposed,/href="#business-proposed-open"/u);
 assert.match(proposed,/id="business-proposed-open"/u);
 assert.match(proposed,/for="business-proposed-large">Ampliado/u);
 assert.doesNotMatch(proposed,/<script\b/u);
 assert.match(preview.html,/Deixa de existir nessa forma/u);
 assert.match(preview.html,/Nova ou alterada/u);
 assert.doesNotMatch(preview.html,/export const order|Prova planejada|slice-01/u);
 assert.ok(!preview.output.html.startsWith(path.dirname(f.specPath)+path.sep));
 const draft=await createPreparationDraft(f);
 const technical={kind:'change',problem:'Reordenar chamadas sem alterar a decisão humana',
  current:{nodes:[{id:'adapter',label:'src/workflow.mjs',detail:'A revisão roda após o fechamento.',state:'changed',slice:'slice-01'}],edges:[]},proposed:{nodes:[
   {id:'adapter',label:'src/workflow.mjs',detail:'Reordenar conexão e verificar a regra.',state:'changed',slice:'slice-01'},
   {id:'fixture',label:'Fixture de revisão',detail:'Exercitar a revisão inconclusiva.',state:'added',slice:'slice-02'}],
   edges:[edge('adapter','fixture','Verificar a ordem')] }};
 await fs.appendFile(path.join(draft.draftRoot,'plan.md'),'\n- Technical preview: '+JSON.stringify(technical)+'\n');
 const capture=await capturePreparationDraft(f),opt={...f,captureSha256:capture.captureSha256};
 const html=await createPlanPreview({...opt,specPath:path.dirname(f.specPath)});
 assert.match(html,/Contexto da SPEC · fluxo da demanda/u);
 assert.match(html,/Revisão inconclusiva/u);
 assert.match(html,/Plano técnico · mudanças no código/u);
 assert.match(html,/href="#technical-proposed-adapter"/u);
 assert.match(html,/id="technical-proposed-adapter"[^>]*>[^<]*<a href="#slice-01-proof">Prova planejada da slice-01/u);
 assert.match(html,/id="slice-01-proof"/u);
 assert.match(html,/Fixture de revisão/u);
 assert.match(html,/src\/workflow.mjs/u);
 assert.match(html,/Nova ou alterada/u);
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
 await fs.writeFile(code,'export const order=["qa","review","close"];\n');
 const stale=await createPlanPreview(opt);
 assert.match(stale,/Mapa anterior da SPEC/u);
 assert.doesNotMatch(stale,/SPEC fica aberta/u);
 assert.match(stale,/Prova planejada da slice-01/u);
 assert.deepEqual(await fs.readFile(f.specPath),before);
 assert.match(await fs.readFile(preview.output.html,'utf8'),/Retrato offline/u);
 assert.match(await fs.readFile(preview.output.html,'utf8'),/SPEC fica aberta/u);
});

test('new feature does not invent an AS-IS; unknown current flow is explicit',async t=>{
 const f=await fixture(t,{form:'lifecycle'}), map={
  kind:'new',problem:'Entender um novo fluxo',current:null,evidenceFiles:[],
  proposed:{nodes:[{id:'a',label:'Enviar <form>',detail:'Entregar o formulário.'}],edges:[]}};
 const fresh=await specPreview(t,f,map);
 assert.doesNotMatch(fresh.html,/Atual \(AS-IS\)/u);
 assert.match(fresh.html,/Enviar &lt;form&gt;/u);
 const unknown=await specPreview(t,f,{...map,kind:'change'});
 assert.match(unknown.html,/Fluxo atual não documentado/u);
 assert.equal(fresh.output.html,unknown.output.html,'only one output per SPEC');
});

test('visual helper is identical and both installed skills stay self-contained',async()=>{
 const root='skills/workflows/';
 const [spec,plan]=await Promise.all(['stnl-spec-lifecycle-manager','stnl-execution-planner'].map(name=>fs.readFile(root+name+'/runtime/flow-preview.mjs')));
 assert.deepEqual(spec,plan);
});

test('Initial mkdir refuses a competing directory and retries only if still empty',async t=>{
 const f=await fixture(t,{form:'lifecycle',single:true});
 const root=path.join(path.dirname(f.specPath),'execution');
 let other;
 const mkdir=fs.mkdir,rename=fs.rename;
 async function compete(){await mkdir(root);other=(await fs.stat(root)).ino;}
 t.mock.method(fs,'mkdir',async (dir,...args)=>{
  if(dir===root&&!other)await compete();
  return mkdir(dir,...args);
 });
 t.mock.method(fs,'rename',async (from,to)=>{
  if(to===root&&from.endsWith('.draft-root'))await compete();
  return rename(from,to);
 });
 await assert.rejects(createPreparationDraft(f));
 assert.ok(other);
 assert.equal((await fs.stat(root)).ino,other);
 assert.deepEqual(await fs.readdir(root),[]);
 const plan=()=>preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
 assert.equal((await plan()).candidateExecutionRoot,f.candidateExecutionRoot);
 await fs.writeFile(path.join(root,'plan.md'),'other author');
 await assert.rejects(plan());
 await assert.rejects(createPreparationDraft(f));
 assert.equal(await fs.readFile(path.join(root,'plan.md'),'utf8'),'other author');
});

for(const initialRoot of ['absent','empty'])test('Initial registration cannot claim an injected plan '+initialRoot,async t=>{
 const f=await fixture(t,{form:'lifecycle',initialRoot,author:false});
 const file=path.join(path.dirname(f.specPath),'execution','plan.md');
 const link=fs.link;
 t.mock.method(fs,'link',async (from,to)=>{
  if(to.endsWith('.draft.owner.json'))await fs.writeFile(file,'foreign',{flag:'wx'});
  return link(from,to);
 });
 await assert.rejects(createPreparationDraft(f));
 await assert.rejects(inspectCurrentExecution(f.specPath));
 await assert.rejects(preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'}));
 await assert.rejects(createPreparationDraft(f));
 assert.equal(await fs.readFile(file,'utf8'),'foreign');
});

async function approvedInitialFixture(t,initialRoot){
 const f=await fixture(t,{form:'lifecycle',single:true,initialRoot});
 await createPreparationDraft(f);
 const capture=await capturePreparationDraft(f);
 await approvePreparationDraft({...f,approvedCaptureSha256:capture.captureSha256});
 const review=reviewFor((await serializePlanPathClaims(f)).authority);
 const api=await import('../skills/workflows/stnl-execution-planner/runtime/install-current-initial.mjs');
 return {api,controls:await preparationDraftPaths(f),options:{specPath:f.specPath,preparationRoot:f.candidateExecutionRoot,
  review,expectedDraftCaptureSha256:capture.captureSha256}};
}

for(const initialRoot of ['absent','metadata'])for(const role of ['approval','binding','capture'])
test('Initial activation requires uninterrupted '+role+' '+initialRoot,async t=>{
 const {api,controls,options}=await approvedInitialFixture(t,initialRoot);
 const file=controls[role],saved=file+'.saved',original=await fs.readFile(file);
 await assert.rejects(api.installCurrentInitial({...options,checkpoint:async phase=>{
  if(phase==='after-activation-intent')await fs.rename(file,saved);
 }}));
 assert.deepEqual(await fs.readFile(saved),original);
 await assert.rejects(fs.lstat(path.join(path.dirname(options.specPath),'execution','activation.json')),{code:'ENOENT'});
});

for(const initialRoot of ['absent','metadata'])for(const phase of ['before-backup','after-backup','before-activation','after-activation-intent'])
test('Initial recovery retains marker until approval returns after '+phase+' '+initialRoot,async t=>{
 const {api,controls,options}=await approvedInitialFixture(t,initialRoot);
 let allocation;
 await assert.rejects(api.installCurrentInitial({...options,checkpoint:async name=>{if(name===phase)throw new Error('interrupt');}}),
  error=>{allocation=error.allocation;return Boolean(allocation)&&/interrupt/u.test(error.message);});
 const recover=()=>api.recoverCurrentInitialPublication({specPath:options.specPath,allocation});
 const marker=await fs.readFile(allocation);
 await fs.rename(controls.approval,controls.approval+'.saved');
 await assert.rejects(recover());
 assert.deepEqual(await fs.readFile(allocation),marker);
 await fs.rename(controls.approval+'.saved',controls.approval);
 assert.equal((await recover()).classification,'initial-draft-resumable');
 assert.equal((await api.installCurrentInitial(options)).publication,'confirmed');
});

for(const change of ['none','plan.md','tasks.md','.DS_Store','symlink'])test('Initial interruption after mkdir resumes only while empty '+change,async t=>{
 const f=await fixture(t,{form:'lifecycle',single:true});
 const root=path.join(path.dirname(f.specPath),'execution'),mkdir=fs.mkdir;
 const injected=t.mock.method(fs,'mkdir',async(dir,...args)=>{
  const result=await mkdir(dir,...args);
  if(dir===root)throw new Error('interrupted after mkdir');
  return result;
 });
 await assert.rejects(createPreparationDraft(f),/interrupted after mkdir/u);
 injected.mock.restore();
 const original=(await fs.stat(root)).ino;
 const runtime=path.resolve('skills/workflows/stnl-execution-planner/runtime');
 const cli=async(name,...args)=>JSON.parse((await run(process.execPath,[path.join(runtime,name+'.mjs'),...args,'--spec-path',f.specPath])).stdout);
 const plan=()=>cli('prepare-task-candidate','--operation','PLAN');
 const create=()=>cli('preparation-draft','create','--candidate-execution-root',f.candidateExecutionRoot);
 if(change!=='none'){
  const file=path.join(root,change);
  if(change==='symlink')await fs.symlink(f.specPath,file);
  else await fs.writeFile(file,'preserve');
  assert.equal((await handoff(f.specPath)).normal_handoff,null);
  await assert.rejects(plan());await assert.rejects(create());
  if(change==='symlink')assert.equal(await fs.readlink(file),f.specPath);
  else assert.equal(await fs.readFile(file,'utf8'),'preserve');
  return;
 }
 assert.equal((await handoff(f.specPath)).normal_handoff.invocation,'OPERATION=PLAN');
 const resumed=await plan();
 assert.equal(resumed.reused,true);assert.equal(resumed.candidateExecutionRoot,f.candidateExecutionRoot);
 const link=fs.link;
 let competed=false;
 const barrier=t.mock.method(fs,'link',async(from,to)=>{
  if(to.endsWith('.draft.owner.json')){
   await assert.rejects(create(),/lock already exists/u);
   competed=true;
  }
  return link(from,to);
 });
 assert.equal((await createPreparationDraft(f)).draftRoot,root);
 barrier.mock.restore();
 assert.equal(competed,true);
 assert.equal((await create()).reused,true);
 assert.equal((await fs.stat(root)).ino,original);
 assert.deepEqual((await fs.readdir(root)).sort(),['plan.md','plans','tasks','tasks.md']);
 assert.equal((await inspectCurrentExecution(f.specPath)).executionDraft,true);
});

for(const change of ['empty','foreign','link'])test('Initial restore preserves detected destination '+change,async t=>{
 const {api,options}=await approvedInitialFixture(t,'metadata');
 const root=path.join(path.dirname(options.specPath),'execution');
 let backup,other,allocation;
 await assert.rejects(api.installCurrentInitial({...options,checkpoint:async(phase,paths)=>{
  if(phase==='after-backup')throw new Error('interrupt');
  if(phase==='before-restore'){
   backup=paths.backup;
   if(change==='link')await fs.symlink(backup,root);
   else await fs.mkdir(root);
   other=(await fs.lstat(root)).ino;
   if(change==='foreign')await fs.writeFile(path.join(root,'tasks.md'),'foreign');
  }
 }}),error=>{allocation=error.allocation;return /restore failed/u.test(error.message);});
 assert.equal((await fs.lstat(root)).ino,other);
 assert.equal(await fs.readFile(path.join(backup,'.DS_Store'),'utf8'),'Finder metadata');
 if(change==='foreign')assert.equal(await fs.readFile(path.join(root,'tasks.md'),'utf8'),'foreign');
 if(change==='link')assert.equal(await fs.readlink(root),backup);
 await assert.rejects(api.recoverCurrentInitialPublication({specPath:options.specPath,allocation}));
 assert.equal((await fs.lstat(root)).ino,other);
 assert.ok((await fs.stat(allocation)).isFile());
});

async function interruptInitialBinding(t,initialRoot,phase){
 const f=await fixture(t,{form:'lifecycle',initialRoot,single:true});
 const {binding}=await preparationDraftPaths(f),stage=binding+'.pending';
 const method=phase==='before link'?'link':'unlink',original=fs[method];
 const fault=t.mock.method(fs,method,async(file,...args)=>{
  if(file!==stage)return original(file,...args);
  if(phase==='after unlink')await original(file,...args);
  throw Object.assign(new Error('binding interruption'),{code:'EIO'});
 });
 await assert.rejects(createPreparationDraft(f),/binding interruption/u);
 fault.mock.restore();
 const root=path.join(path.dirname(f.specPath),'execution');
 return {f,root,binding,stage,plan:()=>preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'})};
}

for(const initialRoot of ['absent','empty','metadata'])for(const phase of ['before link','after link','after unlink'])
test('Initial binding retry '+phase+' '+initialRoot,async t=>{
 const {f,root,binding,stage,plan}=await interruptInitialBinding(t,initialRoot,phase);
 const before=(await fs.stat(root)).ino;
 if(phase==='after link'){
  assert.equal((await fs.lstat(binding)).nlink,2);
  assert.equal((await fs.lstat(stage)).ino,(await fs.lstat(binding)).ino);
  await assert.rejects(capturePreparationDraft(f));
  assert.equal((await fs.lstat(binding)).nlink,2);
 }
 if(phase!=='after unlink'){
  assert.equal((await handoff(f.specPath)).normal_handoff.invocation,'OPERATION=PLAN');
  assert.equal((await inspectCurrentExecution(f.specPath)).executionDraft,undefined);
 }
 assert.equal((await plan()).candidateExecutionRoot,f.candidateExecutionRoot);
 if(phase==='after link')assert.equal((await fs.lstat(stage)).nlink,2);
 assert.equal((await createPreparationDraft(f)).draftRoot,root);
 assert.equal((await fs.stat(root)).ino,before);
 assert.equal((await fs.lstat(binding)).nlink,1);
 await assert.rejects(fs.lstat(stage),{code:'ENOENT'});
 assert.equal((await createPreparationDraft(f)).reused,true);
 if(initialRoot==='metadata')assert.equal(await fs.readFile(path.join(root,'.DS_Store'),'utf8'),'Finder metadata');
 assert.equal((await capturePreparationDraft(f)).status,'AWAITING_USER_APPROVAL');
});

for(const change of ['third link','foreign alias','wrong bytes','wrong claim','seed file','changed metadata','foreign stage','approval present','wrong identity'])
test('Initial binding refuses '+change,async t=>{
 const {f,root,binding,stage,plan}=await interruptInitialBinding(t,change==='changed metadata'?'metadata':'absent','after link');
 if(change==='third link')await fs.link(stage,stage+'.other');
 if(change==='foreign stage'){await fs.rename(stage,stage+'.other');await fs.copyFile(binding,stage);}
 if(change==='approval present')await fs.writeFile((await preparationDraftPaths(f)).approval,'foreign');
 if(change==='wrong identity'){
  const value=JSON.parse(await fs.readFile(binding));value.draftIdentity.ino='0';
  await fs.writeFile(binding,JSON.stringify(value)+'\n');
 }
 if(change==='foreign alias')await fs.rename(stage,stage+'.other');
 if(change==='wrong bytes')await fs.appendFile(stage,' ');
 if(change==='wrong claim'){
  const {specDraftClaimPath}=await import('../skills/workflows/stnl-execution-planner/runtime/execution-publication.mjs');
  await fs.rename(specDraftClaimPath(f.candidateExecutionRoot,f.specPath),stage+'.claim');
 }
 if(change==='seed file')await fs.copyFile(path.join(f.candidateExecutionRoot,'plan.md'),path.join(root,'plan.md'));
 if(change==='changed metadata')await fs.writeFile(path.join(root,'.DS_Store'),'changed');
 const before=await fs.lstat(binding),bytes=await fs.readFile(binding);
 assert.equal((await handoff(f.specPath)).normal_handoff,null);
 await assert.rejects(plan());await assert.rejects(createPreparationDraft(f));
 assert.equal((await fs.lstat(binding)).nlink,before.nlink);
 assert.deepEqual(await fs.readFile(binding),bytes);
 if(change==='seed file')assert.deepEqual(await fs.readFile(path.join(root,'plan.md')),await fs.readFile(path.join(f.candidateExecutionRoot,'plan.md')));
 if(change==='changed metadata')assert.equal(await fs.readFile(path.join(root,'.DS_Store'),'utf8'),'changed');
});

async function interruptedSeed(t,initialRoot,relative,phase='linked'){
 const f=await fixture(t,{form:'lifecycle',single:true,initialRoot});
 const root=path.join(path.dirname(f.specPath),'execution'),target=path.join(root,relative);
 const link=fs.link,unlink=fs.unlink;
 let stage;
 const publish=t.mock.method(fs,'link',async(from,to)=>{
  if(to===target){stage=from;if(phase==='before')throw Object.assign(new Error('seed interruption'),{code:'EIO'});}
  return link(from,to);
 });
 const cleanup=t.mock.method(fs,'unlink',async file=>{
  if(file!==stage)return unlink(file);
  if(phase==='after')await unlink(file);
  throw Object.assign(new Error('seed interruption'),{code:'EIO'});
 });
 await assert.rejects(createPreparationDraft(f),/seed interruption/u);
 publish.mock.restore();cleanup.mock.restore();
 assert.ok(stage.includes('.init-write-'));
 return {f,root,target,stage,plan:()=>preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'})};
}

for(const initialRoot of ['absent','empty','metadata'])for(const relative of ['plan.md','tasks.md','plans/slice-01.md','tasks/slice-01.md'])
test('Initial linked seed retry '+initialRoot+' '+relative,async t=>{
 const {f,root,target,stage,plan}=await interruptedSeed(t,initialRoot,relative);
 const before=await fs.lstat(target);
 const {captureExecutionTree}=await import('../skills/workflows/stnl-execution-planner/runtime/execution-publication.mjs');
 await assert.rejects(captureExecutionTree(root));
 assert.equal(before.nlink,2);
 await assert.rejects(capturePreparationDraft(f));
 assert.equal((await plan()).candidateExecutionRoot,f.candidateExecutionRoot);
 assert.equal((await fs.lstat(stage)).nlink,2);
 assert.equal((await createPreparationDraft(f)).draftRoot,root);
 assert.equal((await fs.lstat(target)).ino,before.ino);
 assert.equal((await fs.lstat(target)).nlink,1);
 await assert.rejects(fs.lstat(stage),{code:'ENOENT'});
 assert.deepEqual(await fs.readFile(target),await fs.readFile(path.join(f.candidateExecutionRoot,relative)));
 if(initialRoot==='metadata')assert.equal(await fs.readFile(path.join(root,'.DS_Store'),'utf8'),'Finder metadata');
 assert.equal((await capturePreparationDraft(f)).status,'AWAITING_USER_APPROVAL');
});

for(const phase of ['before','after'])test('Initial seed retry '+phase+' link cleanup',async t=>{
 const {f,target,stage}=await interruptedSeed(t,'absent','tasks.md',phase);
 assert.equal((await createPreparationDraft(f)).reused,true);
 assert.equal((await fs.lstat(target)).nlink,1);
 await assert.rejects(fs.lstat(stage),{code:'ENOENT'});
});

for(const change of ['third','alias','bytes','wrong hash','injection','future seed','wrong claim','symlink','binding','approval'])
test('Initial linked seed rejects '+change,async t=>{
 const {f,root,target,stage,plan}=await interruptedSeed(t,'empty','plan.md');
 const {binding,approval}=await preparationDraftPaths(f);
 let retained=stage;
 if(change==='third')await fs.link(stage,stage+'.other');
 if(change==='alias'||change==='wrong hash'||change==='symlink'){
  retained=change==='wrong hash'?stage.replace(/init-write-[a-f0-9]{64}/u,'init-write-'+'0'.repeat(64)):stage+'.other';
  await fs.rename(stage,retained);
  if(change==='symlink')await fs.symlink(retained,stage);
 }
 if(change==='bytes')await fs.appendFile(target,'foreign');
 if(change==='injection')await fs.writeFile(path.join(root,'foreign.txt'),'keep');
 if(change==='future seed')await fs.copyFile(path.join(f.candidateExecutionRoot,'tasks.md'),path.join(root,'tasks.md'));
 if(change==='wrong claim'){
  const {specDraftClaimPath}=await import('../skills/workflows/stnl-execution-planner/runtime/execution-publication.mjs');
  await fs.rename(specDraftClaimPath(f.candidateExecutionRoot,f.specPath),binding+'.claim');
 }
 if(change==='binding'){const state=JSON.parse(await fs.readFile(binding));delete state.initializing;await fs.writeFile(binding,JSON.stringify(state));}
 if(change==='approval')await fs.writeFile(approval,'keep');
 const original=await fs.readFile(target),before=await fs.lstat(retained);
 await assert.rejects(plan());await assert.rejects(createPreparationDraft(f));
 assert.equal((await fs.lstat(retained)).nlink,before.nlink);
 assert.deepEqual(await fs.readFile(target),original);
});

for(const change of ['none','wrong bytes','extra link'])test('Initial SPEC claim after link '+change,async t=>{
 const f=await fixture(t,{form:'lifecycle',single:true}),unlink=fs.unlink;
 let stage;
 const fault=t.mock.method(fs,'unlink',async file=>{
  if(file.includes('.claim-stage-')){stage=file;throw Object.assign(new Error('claim interruption'),{code:'EIO'});}
  return unlink(file);
 });
 await assert.rejects(createPreparationDraft(f),/claim interruption/u);fault.mock.restore();
 assert.equal((await fs.lstat(stage)).nlink,2);
 if(change==='none'){
  assert.equal((await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'})).candidateExecutionRoot,f.candidateExecutionRoot);
  assert.equal((await createPreparationDraft(f)).status,'EDITABLE_DRAFT');
  await assert.rejects(fs.lstat(stage),{code:'ENOENT'});
 }else{
  if(change==='wrong bytes')await fs.appendFile(stage,'foreign');
  else await fs.link(stage,stage+'.extra');
  await assert.rejects(createPreparationDraft(f));
  assert.ok((await fs.lstat(stage)).nlink>=2);
 }
});

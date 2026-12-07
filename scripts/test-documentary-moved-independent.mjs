import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {fixture,implement} from './fixtures/portable-resume-independent.mjs';
import {inspectRequestedOperation,prepareDocumentaryResumption,installDocumentaryResumption} from '../skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs';
import {captureCurrentExecution} from '../skills/workflows/stnl-slice-executor/runtime/execution-current-reader.mjs';
import {normalizedFormal} from './fixtures/portable-formal-independent.mjs';
import {ChildProcess,execFileSync} from 'node:child_process';
function reviewOf(authority){const hashes=new Map(authority.artifactHashes.map(x=>[x.path,x.sha256]));const review=(scope,authoritySha256,names)=>({scope,decision:'approved',authoritySha256,examinedArtifactHashes:names.sort().map(path=>({path,sha256:hashes.get(path)})),evidenceDecisions:[],summary:'Synthetic current-byte review for new documentary context, never historical approval.'});return {globalReview:review('set',authority.globalReviewAuthoritySha256,['plan.md','tasks.md']),deliveries:authority.deliveries.map(d=>({deliveryId:d.deliveryId,review:review('slice',d.authoritySha256,[`plans/${d.slice}.md`,`tasks/${d.slice}.md`])}))};}
test('different physical root reaches fresh formal PASS and preserves original bytes',async t=>{
 const original=await fixture(t,true,{single:true});
 const root=await fs.mkdtemp(path.resolve('tmp/documentary-moved-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.cp(original.root,root,{recursive:true});await fs.rm(path.join(root,'tmp'),{recursive:true,force:true});await fs.rm(path.join(root,'reviewed'),{recursive:true,force:true});
 const f={root,specPath:path.join(root,path.relative(original.root,original.specPath)),image:{f:{execution:path.join(root,path.relative(original.root,original.image.f.execution))}}};
 for(const name of ['activation.json','approved-preparation.json','continuity.json'])await fs.unlink(path.join(f.image.f.execution,name));
 const productBefore=await fs.readFile(path.join(root,'src/pay.mjs'));const testBefore=await fs.readFile(path.join(root,'src/pay.test.mjs'));
 const files=new Map();for(const name of ['plan.md','tasks.md','plans/slice-01.md','tasks/slice-01.md'])files.set(name,await fs.readFile(path.join(f.image.f.execution,name)));
 const calls=[],spawn=ChildProcess.prototype.spawn;ChildProcess.prototype.spawn=function(o){if(o.args?.some(a=>/src\/pay\.test\.mjs$/.test(String(a))))calls.push(o.args);return spawn.call(this,o);};t.after(()=>{ChildProcess.prototype.spawn=spawn;});
 const request={specPath:f.specPath,slice:'slice-01',operation:'VALIDATE_SLICE'};
 const decision=await inspectRequestedOperation(request);const prepared=await prepareDocumentaryResumption({...request,expectedDecisionSha256:decision.decisionSha256});
 const installed=await installDocumentaryResumption({handle:prepared.handle,review:reviewOf(prepared.authority)});assert.equal(installed.publication,'confirmed');
 t.diagnostic(JSON.stringify({publication:installed}));
 assert.ok(installed.retainedBackup,'old source has an explicit retained path');for(const [name,bytes] of files)assert.deepEqual(await fs.readFile(path.join(installed.retainedBackup,name)),bytes);
 await implement(f,{slice:'slice-01'});assert.deepEqual(await fs.readFile(path.join(root,'src/pay.mjs')),productBefore);assert.deepEqual(await fs.readFile(path.join(root,'src/pay.test.mjs')),testBefore);await normalizedFormal({...f,delivery:{slice:'slice-01'}},{responseVariant:'stnl-current-native-judgment-v1'});
 const final=await captureCurrentExecution(f.specPath);assert.equal(final.inspection.deliveries[0].formalStatus,'PASS');assert.equal(calls.length,2);
 for(const [name,bytes] of files)assert.deepEqual(await fs.readFile(path.join(installed.retainedBackup,name)),bytes);
 const relocated=await fs.mkdtemp(path.resolve('tmp/documentary-controls-moved-'));t.after(()=>fs.rm(relocated,{recursive:true,force:true}));await fs.cp(root,relocated,{recursive:true});await fs.rm(path.join(relocated,'tmp'),{recursive:true,force:true});try{const probe=await inspectRequestedOperation({specPath:path.join(relocated,path.relative(root,f.specPath)),slice:'slice-01',operation:'VALIDATE_SLICE'});assert.equal(probe.mode,'documentary-resumption');assert.deepEqual(probe.missingControls,[]);assert.equal(probe.historicalProof,'unverified');assert.equal(probe.formalStatus,'not-established');t.diagnostic(JSON.stringify({relocationWithControls:{mode:probe.mode,missingControls:probe.missingControls,relocatedFrom:probe.relocatedFrom,historicalProof:probe.historicalProof,formalStatus:probe.formalStatus}}));const evidenceDir=path.join(relocated,path.relative(root,f.image.f.execution),'evidence');const evidenceFile=path.join(evidenceDir,(await fs.readdir(evidenceDir))[0]);await fs.appendFile(evidenceFile,'tampered');await assert.rejects(()=>inspectRequestedOperation({specPath:path.join(relocated,path.relative(root,f.specPath)),slice:'slice-01',operation:'VALIDATE_SLICE'}));}catch(error){t.diagnostic(JSON.stringify({relocationWithControls:{code:error.code,message:error.message,diagnostics:error.diagnostics}}));throw error;}t.diagnostic(JSON.stringify({physicalRecipeInvocations:calls.length}));
});
test('VALIDATE bootstrap cannot turn an admitted no-op execution into product editing',async t=>{
 const f=await fixture(t,true,{single:true});for(const name of ['activation.json','approved-preparation.json','continuity.json'])await fs.unlink(path.join(f.image.f.execution,name));
 const request={specPath:f.specPath,slice:'slice-01',operation:'VALIDATE_SLICE'},decision=await inspectRequestedOperation(request);
 const prepared=await prepareDocumentaryResumption({...request,expectedDecisionSha256:decision.decisionSha256});await installDocumentaryResumption({handle:prepared.handle,review:reviewOf(prepared.authority)});
 const controller=await import('../skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs');const image=await captureCurrentExecution(f.specPath);
 const admitted=await controller.begin({specPath:f.specPath,slice:'slice-01',operation:'EXECUTE_SLICE',expectedActivationId:image.inspection.activationId});
 await fs.appendFile(path.join(f.root,'src/pay.mjs'),'// unauthorized mutation after admission\n');
 await assert.rejects(()=>controller.reserveDispatch(admitted.handle,{responseVariant:'stnl-current-native-judgment-v1'}),e=>e.code==='RESUMPTION_SCOPE_CHANGED');
});

test('tracked formal evidence is current at its origin but documentary in another Git checkout',async t=>{
 const source=await fixture(t,true),slice='slice-01',operation='VALIDATE_SLICE',requestId='portable-review-1';
 await implement(source,{slice});
 await normalizedFormal({...source,delivery:{slice}},{responseVariant:'stnl-current-native-judgment-v1'});
 const execution=path.relative(source.root,source.image.f.execution);
 const trackedSpec=path.relative(source.root,source.specPath);
 const git=(...args)=>execFileSync('git',args,{encoding:'utf8'});
 git('-C',source.root,'add','-f','--','.gitignore',execution);
 git('-C',source.root,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Track canonical source and evidence only');
 const calls=[],spawn=ChildProcess.prototype.spawn;
 ChildProcess.prototype.spawn=function(o){
  const recipe=o.args?.find(a=>/src\/pay(?:-02)?\.test\.mjs$/.test(String(a)));
  if(recipe)calls.push(path.basename(recipe));return spawn.call(this,o);
 };t.after(()=>{ChildProcess.prototype.spawn=spawn;});
 const args={slice,operation,requestId,specPath:source.specPath};
 const sameRoot=await inspectRequestedOperation(args);
 assert.equal(sameRoot.mode,'current');
 assert.equal(sameRoot.inspection.deliveries[0].formalStatus,'PASS');
 assert.deepEqual(calls,[]);
 const root=await fs.mkdtemp(path.resolve('tmp/documentary-evidence-git-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 git('clone','--quiet','--no-local',source.root,root);
 assert.equal(git('-C',root,'status','--porcelain'),'');
 assert.equal(git('-C',root,'rev-parse','HEAD'),git('-C',source.root,'rev-parse','HEAD'));
 const original=source.root+'.unavailable';
 await fs.rename(source.root,original);t.after(()=>fs.rm(original,{recursive:true,force:true}));
 const target={root,specPath:path.join(root,trackedSpec),image:{f:{execution:path.join(root,execution)}}};
 for(const name of ['tmp','reviewed','.git/objects/info/alternates'])await assert.rejects(fs.stat(path.join(root,name)),{code:'ENOENT'});
 await assert.rejects(fs.stat(source.root),{code:'ENOENT'});
 const readTree=async dir=>Object.fromEntries(await Promise.all((await fs.readdir(dir,{recursive:true,withFileTypes:true}))
  .filter(e=>e.isFile()).map(async e=>{const absolute=path.join(e.parentPath,e.name);return [path.relative(dir,absolute),await fs.readFile(absolute)];})));
 const copied=await readTree(target.image.f.execution);
 assert.ok(Object.keys(copied).some(name=>name.startsWith('evidence/')));
 await assert.rejects(captureCurrentExecution(target.specPath),{code:'EVIDENCE_STALE'});
 const selected={...args,specPath:target.specPath};
 const cliResults=['stnl-slice-executor','stnl-slice-quality-manager'].map(skill=>JSON.parse(execFileSync(process.execPath,
  [fileURLToPath(new URL(`../skills/workflows/${skill}/runtime/execution-current-operation.mjs`,import.meta.url)),
  'inspect-request','--spec-path',target.specPath,'--slice',slice,'--operation',operation,'--request-id',requestId],
  {encoding:'utf8'})));
 const decision=await inspectRequestedOperation(selected);
 assert.deepEqual(cliResults,[decision,decision]);
 assert.equal(decision.mode,'documentary-resumption');
 assert.equal(decision.relocatedFrom,source.root);
 assert.equal(decision.historicalBudget,'unknown');
 assert.equal(decision.historicalProof,'unverified');
 assert.equal(decision.formalStatus,'not-established');
 assert.deepEqual(decision.deliveries.map(d=>d.slice),[slice]);
 assert.deepEqual(calls,[]);
 assert.deepEqual(await readTree(target.image.f.execution),copied);
 const prepared=await prepareDocumentaryResumption({...selected,expectedDecisionSha256:decision.decisionSha256});
 assert.deepEqual(calls,[]);
 assert.deepEqual(await readTree(target.image.f.execution),copied);
 const installed=await installDocumentaryResumption({handle:prepared.handle,review:reviewOf(prepared.authority)});
 assert.deepEqual(await readTree(installed.retainedBackup),copied);
 assert.deepEqual(calls,[]);
 assert.equal(installed.inspection.deliveries[0].formalStatus,null);
 const execute=await inspectRequestedOperation(selected);
 await implement(target,{slice},{beginOptions:{documentaryRequest:execute.documentaryRequest}});
 const validate=await inspectRequestedOperation(selected);
 await normalizedFormal({...target,delivery:{slice}},{responseVariant:'stnl-current-native-judgment-v1',beginOptions:{documentaryRequest:validate.documentaryRequest}});
 const settled=await inspectRequestedOperation(selected);
 assert.equal(settled.inspection.deliveries[0].formalStatus,'PASS');
 assert.notEqual(settled.inspection.deliveries[1].formalStatus,'PASS');
 assert.deepEqual(calls,['pay.test.mjs','pay.test.mjs'],'one auxiliary and one formal recipe, no second slice');
 await assert.rejects(normalizedFormal({...target,delivery:{slice}},{responseVariant:'stnl-current-native-judgment-v1',beginOptions:{documentaryRequest:settled.documentaryRequest}}));
 assert.deepEqual(calls,['pay.test.mjs','pay.test.mjs'],'the same request cannot spend a second formal attempt');
 assert.deepEqual(await readTree(installed.retainedBackup),copied);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import cp from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {createHash,randomUUID} from 'node:crypto';
import {verifyCapturedInvocation} from '../skills/workflows/stnl-slice-executor/runtime/execution-evidence-proof.mjs';
import {executeRunnerVerification} from '../skills/workflows/stnl-slice-executor/runtime/runner-verification.mjs';
import {nativeOperationCase} from './fixtures/current-native-operation.mjs';
import {begin,reserveDispatch,bindNative,verifyNative,validateNativeResponse,captureNative,publish,prepareNativeContinuation,normalizeSuccessor} from '../skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs';
import {captureCurrentExecution} from '../skills/workflows/stnl-slice-executor/runtime/execution-current-reader.mjs';
async function local(t) {
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'same-operation-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const exe=path.join(root,'check.sh'),count=path.join(root,'count');
 await fs.writeFile(exe,`#!/bin/sh\nprintf x >> '${count}'\nprintf ok\n`,{mode:0o700});
 const verification={checks:[{id:'verification-01',cwd:root,executable:exe,args:[]}]};
 let work={input:'unchanged'};const options={verification,outputFile:path.join(root,'verification.json'),observeState:async()=>work,invocationBinding:{owner:'synthetic-owner',round:1}};
 return {root,exe,count,options,setWork:value=>{work=value;},runs:async()=>(await fs.readFile(count,'utf8')).length};
}
for(const mutation of ['environment','executable','mode','arguments','cwd','work','output','context','pending','destination','binding'])test(`same-operation replay rejects ${mutation} without a second command`,async t=>{
 const f=await local(t);await executeRunnerVerification(f.options);const original=await fs.readFile(f.options.outputFile);
 const savedEnv=process.env.SENTINEL_REPLAY_TEST_SECRET;
 t.after(()=>{if(savedEnv===undefined)delete process.env.SENTINEL_REPLAY_TEST_SECRET;else process.env.SENTINEL_REPLAY_TEST_SECRET=savedEnv;});
 if(mutation==='environment')process.env.SENTINEL_REPLAY_TEST_SECRET='synthetic-secret-value-must-not-persist';
 if(mutation==='executable')await fs.appendFile(f.exe,'# changed bytes\n');
 if(mutation==='mode')await fs.chmod(f.exe,0o755);
 if(mutation==='arguments')f.options.verification.checks[0].args=['changed'];
 if(mutation==='cwd')f.options.verification.checks[0].cwd=os.tmpdir();
 if(mutation==='work')f.setWork({input:'changed'});
 if(mutation==='binding')f.options.invocationBinding={owner:'foreign-owner',round:1};
 if(mutation==='destination'){const moved=path.join(f.root,'foreign-operation.json');await fs.copyFile(f.options.outputFile,moved);f.options.outputFile=moved;}
 if(['output','context','pending','legacy'].includes(mutation)) {const v=JSON.parse(original);if(mutation==='output')v.checks[0].stdout='tampered';else if(mutation==='context')v.executionContext.environmentSha256='sha256:'+'a'.repeat(64);else if(mutation==='pending')v.status='started';else{v.format='stnl-runner-verification-v1';delete v.executionContext;}await fs.writeFile(f.options.outputFile,JSON.stringify(v));}
 await assert.rejects(()=>executeRunnerVerification(f.options),/runner verification:/);
 assert.equal(await f.runs(),1);
 assert.doesNotMatch(await fs.readFile(f.options.outputFile,'utf8'),/synthetic-secret-value-must-not-persist/);
 if(!['output','context','pending','legacy'].includes(mutation))assert.deepEqual(await fs.readFile(f.options.outputFile),original);
});
test('same-operation completed proof replays byte-identically without repeating command',async t=>{
 const f=await local(t),first=await executeRunnerVerification(f.options),bytes=await fs.readFile(f.options.outputFile);
 assert.deepEqual(await executeRunnerVerification(f.options),first);
 assert.deepEqual(await fs.readFile(f.options.outputFile),bytes);assert.equal(await f.runs(),1);
});

test('native draft envelope corrections and exact capture retry execute only one verification',async t=>{
 const f=await nativeOperationCase(t);
 const start=await begin({specPath:f.specPath,slice:f.delivery.slice,expectedActivationId:f.activationId});
 const dispatch=await reserveDispatch(start.handle,{responseVariant:'stnl-current-native-judgment-v1'});
 await bindNative(start.handle,'independent-formal-reviewer');
 const original=cp.spawn;let commands=0;
 cp.spawn=function(command,args,...rest){if(path.basename(String(command))==='node'&&args.some(arg=>String(arg)==='src/greeting.test.mjs'))commands++;return original.call(this,command,args,...rest);};
 syncBuiltinESMExports();t.after(()=>{cp.spawn=original;syncBuiltinESMExports();});
 const raw={format:'stnl-current-native-judgment-v1',result:{status:'PASS',commands:[],evidence:'Mechanical fixture review of AC-001.',findingReferences:'none',findingDispositions:'none',blockers:'none',unexpectedWorkspaceEffects:'none',persistenceSummary:'Read-only review.'},newFindings:[]};
 await assert.rejects(()=>validateNativeResponse(dispatch.originFile,JSON.stringify(raw)),{code:'EVIDENCE_INCOMPLETE'});
 assert.equal(commands,0,'draft checking cannot start verification');
 const measured=await verifyNative(dispatch.originFile);assert.equal(commands,1);
 raw.result.commands=measured.commands;
 const observedBytes=await fs.readFile(measured.observationFile);
 const verificationFile=dispatch.originFile.replace('.origin.json','.verification.json');
 const verificationBytes=await fs.readFile(verificationFile);
 for(const bad of [r=>{r.result.head=f.head;},r=>{r.requestSha256='sha256:'+'a'.repeat(64);},r=>{r.result.evidence='<semantic value>';}]) {
   const draft=structuredClone(raw);bad(draft);
   await assert.rejects(()=>validateNativeResponse(dispatch.originFile,JSON.stringify(draft)));
   assert.equal(commands,1);await assert.rejects(fs.lstat(dispatch.originFile.replace('.origin.json','.response.json')),{code:'ENOENT'});
 }
 const oldEnvironment=process.env.SENTINEL_NATIVE_REPLAY_CHANGE;
 process.env.SENTINEL_NATIVE_REPLAY_CHANGE='synthetic changed environment';
 try {await assert.rejects(()=>validateNativeResponse(dispatch.originFile,JSON.stringify(raw)),/context is stale/);} finally {if(oldEnvironment===undefined)delete process.env.SENTINEL_NATIVE_REPLAY_CHANGE;else process.env.SENTINEL_NATIVE_REPLAY_CHANGE=oldEnvironment;}
 const sourceFile=path.join(f.root,'src/greeting.mjs'),sourceBytes=await fs.readFile(sourceFile);
 await fs.appendFile(sourceFile,'// later author edit\n');
 try {await assert.rejects(()=>validateNativeResponse(dispatch.originFile,JSON.stringify(raw)));} finally {await fs.writeFile(sourceFile,sourceBytes);}
 assert.equal(commands,1,'changed context must never rerun checks');
 raw.result.evidence='Mechanical fixture review: literal <3 -> remains evidence text.';
 const finalResponse=JSON.stringify(raw);
 assert.equal((await validateNativeResponse(dispatch.originFile,finalResponse)).status,'valid-envelope');
 assert.equal((await validateNativeResponse(dispatch.originFile,finalResponse)).captured,false);
 const cli=await new Promise((resolve,reject)=>cp.execFile(process.execPath,[dispatch.verificationHelper,'validate-native-response','--origin-file',dispatch.originFile,'--response-json',finalResponse],{encoding:'utf8'},(error,stdout)=>error?reject(error):resolve(JSON.parse(stdout))));
 assert.equal(cli.status,'valid-envelope');assert.equal(cli.captured,false);
 assert.deepEqual(await fs.readFile(measured.observationFile),observedBytes);
 assert.deepEqual(await fs.readFile(verificationFile),verificationBytes);assert.equal(commands,1);
 const tool=path.join(f.root,'same-proof-tool.json');await fs.writeFile(tool,JSON.stringify({agentId:'independent-formal-reviewer',status:'completed',finalResponse}));
 await captureNative(start.handle,tool);assert.equal((await captureNative(start.handle,tool)).replayed,true);assert.equal(commands,1);
 await assert.rejects(()=>validateNativeResponse(dispatch.originFile,finalResponse),{code:'OWNER_MISMATCH'});
 const changed=path.join(f.root,'different-final-tool.json');await fs.writeFile(changed,JSON.stringify({agentId:'independent-formal-reviewer',status:'completed',finalResponse:finalResponse+' '}));
 await assert.rejects(()=>captureNative(start.handle,changed),{code:'OWNER_MISMATCH'});
 assert.equal(await prepareNativeContinuation(start.handle,{toolResultFile:tool,binding:{},firstTurnId:'late'}),null);
 await publish(start.handle);
 const image=await captureCurrentExecution(f.specPath);assert.equal(image.inspection.deliveries[0].formalStatus,'PASS');assert.equal(commands,1);
 const get=async name=>fs.readFile(dispatch.originFile.replace('.origin.json','.'+name+'.json'));
 const request=JSON.parse(await get('request')),origin=JSON.parse(await get('origin')),receipt=JSON.parse(await get('receipt'));
 const cap={transport:'native',rawResponse:await get('response'),receipt:await get('receipt'),baselineCapture:await get('baseline'),removalProofs:[],origin:await get('origin'),dispatch:await get('origin'),agentBinding:await get('agent'),agentClaim:await get('claim'),concludedToolResult:await get('tool-result'),verificationObservation:await get('observation'),validationRequest:await get('request')};
 assert.doesNotThrow(()=>verifyCapturedInvocation('current-validation',cap,receipt,finalResponse,{context:image.context,authority:request.authority,owner:request.owner},1,origin.verification));
 const observed=JSON.parse(cap.verificationObservation);observed.executionContext.invocation.binding.agentId='foreign-rehashed-reviewer';
 const canonical=value=>JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a<b?-1:a>b?1:0)):item);
 observed.executionContext.invocationSha256='sha256:'+createHash('sha256').update(canonical(observed.executionContext.invocation)).digest('hex');cap.verificationObservation=Buffer.from(JSON.stringify(observed));
 assert.throws(()=>verifyCapturedInvocation('current-validation',cap,receipt,finalResponse,{context:image.context,authority:request.authority,owner:request.owner},1,origin.verification),{code:'OWNER_MISMATCH'});

});


test('legacy v1 before observation publication resumes original flow without retroactive context',async t=>{
 const f=await nativeOperationCase(t);
 const start=await begin({specPath:f.specPath,slice:f.delivery.slice,expectedActivationId:f.activationId});
 const dispatch=await reserveDispatch(start.handle,{responseVariant:'stnl-current-native-judgment-v1'});
 await bindNative(start.handle,'legacy-original-reviewer');
 const measured=await verifyNative(dispatch.originFile);
 const verificationFile=dispatch.originFile.replace('.origin.json','.verification.json');
 const legacy=JSON.parse(await fs.readFile(verificationFile));legacy.format='stnl-runner-verification-v1';delete legacy.executionContext;
 const original=Buffer.from(JSON.stringify(legacy)+'\n');await fs.writeFile(verificationFile,original);await fs.unlink(measured.observationFile);
 const originalExec=cp.spawn;let checks=0;cp.spawn=function(command,args,...rest){if(path.basename(String(command))==='node'&&args.some(arg=>String(arg)==='src/greeting.test.mjs'))checks++;return originalExec.call(this,command,args,...rest);};syncBuiltinESMExports();t.after(()=>{cp.spawn=originalExec;syncBuiltinESMExports();});
 const replay=await verifyNative(dispatch.originFile);assert.equal(replay.replayContext,'legacy-unbound');assert.match(replay.diagnostic,/no environment\/executable fingerprint/);assert.equal(checks,0);
 assert.deepEqual(await fs.readFile(verificationFile),original);assert.equal(Object.hasOwn(JSON.parse(await fs.readFile(measured.observationFile)),'executionContext'),false);
 const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result:{status:'PASS',commands:measured.commands,evidence:'Original mechanical review remains separately captured.',findingReferences:'none',findingDispositions:'none',blockers:'none',unexpectedWorkspaceEffects:'none',persistenceSummary:'Read-only.'},newFindings:[]});
 await assert.rejects(()=>validateNativeResponse(dispatch.originFile,finalResponse),{code:'LEGACY_VERIFICATION_CONTEXT_UNAVAILABLE'});
 const tool=path.join(f.root,'legacy-original-tool.json');await fs.writeFile(tool,JSON.stringify({agentId:'legacy-original-reviewer',status:'completed',finalResponse}));
 await captureNative(start.handle,tool);await publish(start.handle);assert.equal(checks,0);
 assert.equal((await captureCurrentExecution(f.specPath)).inspection.deliveries[0].formalStatus,'PASS');
});


test('completed private proof copied between two real native operations is refused before execution',async t=>{
 const f=await nativeOperationCase(t),source=await begin({specPath:f.specPath,slice:f.delivery.slice,expectedActivationId:f.activationId});
 const first=await reserveDispatch(source.handle,{responseVariant:'stnl-current-native-judgment-v1'});await bindNative(source.handle,'source-reviewer');
 const measured=await verifyNative(first.originFile),sourceFile=first.originFile.replace('.origin.json','.verification.json'),bytes=await fs.readFile(sourceFile);
 const finalResponse='Malformed source envelope; completed checks remain preserved.';
 const tool=path.join(f.root,'transplant-source.json');await fs.writeFile(tool,JSON.stringify({agentId:'source-reviewer',status:'completed',finalResponse}));await captureNative(source.handle,tool);await publish(source.handle);
 const current=await captureCurrentExecution(f.specPath),target=await normalizeSuccessor({specPath:f.specPath,slice:f.delivery.slice,expectedActivationId:current.inspection.activationId});
 const second=await reserveDispatch(target.handle,{responseVariant:'stnl-current-native-judgment-v1'});await bindNative(target.handle,'target-reviewer');
 const targetFile=second.originFile.replace('.origin.json','.verification.json');await fs.writeFile(targetFile,bytes);
 const original=cp.spawn;let checks=0;cp.spawn=function(command,args,...rest){if(path.basename(String(command))==='node'&&args.some(arg=>String(arg)==='src/greeting.test.mjs'))checks++;return original.call(this,command,args,...rest);};syncBuiltinESMExports();t.after(()=>{cp.spawn=original;syncBuiltinESMExports();});
 await assert.rejects(()=>verifyNative(second.originFile),/context is stale/);assert.equal(checks,0);
 assert.deepEqual(await fs.readFile(targetFile),bytes);await assert.rejects(fs.lstat(second.originFile.replace('.origin.json','.observation.json')),{code:'ENOENT'});
});

// A real native runner used a cwd-relative origin while its dispatch persisted
// the absolute path. Both spellings must retain exactly the same admission.
test('native origin accepts relative paths and replays absolute proof without another check',async t=>{
 const f=await nativeOperationCase(t);
 const start=await begin({specPath:f.specPath,slice:f.delivery.slice,expectedActivationId:f.activationId});
 const dispatch=await reserveDispatch(start.handle,{responseVariant:'stnl-current-native-judgment-v1'});
 await bindNative(start.handle,'relative-origin-reviewer');
 const relative=path.relative(process.cwd(),dispatch.originFile);
 const raw={format:'stnl-current-native-judgment-v1',result:{status:'PASS',commands:[],evidence:'Mechanical relative-origin admission regression.',findingReferences:'none',findingDispositions:'none',blockers:'none',unexpectedWorkspaceEffects:'none',persistenceSummary:'Read-only review.'},newFindings:[]};
 await assert.rejects(()=>validateNativeResponse(relative,JSON.stringify(raw)),{code:'EVIDENCE_INCOMPLETE'});
 const measured=await verifyNative(relative);
 const verificationFile=dispatch.originFile.replace('.origin.json','.verification.json');
 const proof=await fs.readFile(verificationFile),observation=await fs.readFile(measured.observationFile);
 raw.result.commands=measured.commands;
 assert.equal((await validateNativeResponse(relative,JSON.stringify(raw))).status,'valid-envelope');
 assert.deepEqual(await verifyNative(dispatch.originFile),measured);
 assert.deepEqual(await fs.readFile(verificationFile),proof);
 assert.deepEqual(await fs.readFile(measured.observationFile),observation);
});
for(const fault of ['symlink','tamper'])test(`native relative origin rejects ${fault} before verification`,async t=>{
 const f=await nativeOperationCase(t);
 const start=await begin({specPath:f.specPath,slice:f.delivery.slice,expectedActivationId:f.activationId});
 const dispatch=await reserveDispatch(start.handle,{responseVariant:'stnl-current-native-judgment-v1'});
 await bindNative(start.handle,'relative-origin-reviewer');
 let supplied=dispatch.originFile;
 if(fault==='symlink'){
   const alias=path.join(f.root,'origin-alias');await fs.symlink(path.dirname(dispatch.originFile),alias);
   supplied=path.join(alias,path.basename(dispatch.originFile));
 }else{
   const origin=JSON.parse(await fs.readFile(supplied,'utf8'));origin.dispatchId='foreign-dispatch';
   await fs.writeFile(supplied,JSON.stringify(origin));
 }
 const relative=path.relative(process.cwd(),supplied);
 await assert.rejects(()=>verifyNative(relative));
 await assert.rejects(()=>validateNativeResponse(relative,'{}'));
 await assert.rejects(()=>fs.stat(dispatch.originFile.replace('.origin.json','.verification.json')),{code:'ENOENT'});
 await assert.rejects(()=>fs.stat(dispatch.originFile.replace('.origin.json','.observation.json')),{code:'ENOENT'});
});

test('native separate processes ignore only tool-call metadata and execute recipe once',async t=>{
 const f=await nativeOperationCase(t);
 const temp=path.join(f.root,'tmp');await fs.mkdir(temp,{recursive:true});
 const counter=path.join(temp,'recipe-count'),preload=path.join(temp,'observe-recipe.cjs');
 await fs.writeFile(preload,`if(process.argv[1]?.endsWith('/src/greeting.test.mjs')) { require('node:assert/strict').equal(process.env.CODEX_TOOL_CALL_ID,undefined); require('node:fs').appendFileSync(${JSON.stringify(counter)},'x'); }`);
 const start=await begin({specPath:f.specPath,slice:f.delivery.slice,expectedActivationId:f.activationId});
 const dispatch=await reserveDispatch(start.handle,{responseVariant:'stnl-current-native-judgment-v1'});
 await bindNative(start.handle,'separate-process-reviewer');
 const run=async(command,args,id,extra={})=>new Promise((resolve,reject)=>cp.execFile(process.execPath,[dispatch.verificationHelper,command,'--origin-file',dispatch.originFile,...args],{
   cwd:f.root,encoding:'utf8',env:{...process.env,NODE_OPTIONS:`--require=${preload}`,CODEX_TOOL_CALL_ID:id,...extra}
 },(error,stdout,stderr)=>{if(error&&!Number.isInteger(error.code))reject(error);else resolve({exit:error?.code??0,value:JSON.parse(stdout),stderr});}));
 const verified=await run('verify-native',[],'first-tool-call');
 assert.equal(verified.exit,0,JSON.stringify(verified));assert.equal(verified.value.status,'completed');
 const verificationFile=dispatch.originFile.replace('.origin.json','.verification.json');
 const bytes=await fs.readFile(verificationFile);
 assert.equal(await fs.readFile(counter,'utf8'),'x','recipe executes once and sees no host call identity');
 const raw=JSON.stringify({format:'stnl-current-native-judgment-v1',result:{status:'PASS',commands:verified.value.commands,evidence:'Mechanical separate-process admission regression.',findingReferences:'none',findingDispositions:'none',blockers:'none',unexpectedWorkspaceEffects:'none',persistenceSummary:'Read-only review.'},newFindings:[]});
 const validated=await run('validate-native-response',['--response-json',raw],'second-tool-call');
 assert.equal(validated.exit,0,JSON.stringify(validated));assert.equal(validated.value.status,'valid-envelope');
 const stale=await run('validate-native-response',['--response-json',raw],'third-tool-call',{SENTINEL_FUNCTIONAL_INPUT:'changed'});
 assert.match(stale.value.reason,/context is stale/);
 assert.equal(await fs.readFile(counter,'utf8'),'x');assert.deepEqual(await fs.readFile(verificationFile),bytes);
});

// Real mechanical S2 operations in separate disposable roots. These two
// adapters exercise one synthetic turn, never an installed host or real agent.
const controllers=[
  ['EX',await import('../skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs')],
  ['QM',await import('../skills/workflows/stnl-slice-quality-manager/runtime/execution-current-operation.mjs')]
];
const variant='stnl-current-native-judgment-v1';
const protocol='stnl-private-draft-v1';
const digest=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
const read=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const missing=file=>assert.rejects(fs.lstat(file),{code:'ENOENT'});
const key=s=>[s.dev,s.ino,s.uid,s.mode&0o7777,s.nlink];
const profileFor=(client,maxBytes=1048576)=>({controller:protocol,reviewer:protocol,client,
  session:randomUUID(),turn:randomUUID(),generation:randomUUID(),maxBytes,reviewable:true,exclusive:true});
async function isolated(t,api,profile) {
  const f=await nativeOperationCase(t);
  // Observe the actual test process, including any launch from a separate CLI.
  // This is part of the synthetic product before its formal admission.
  await fs.appendFile(path.join(f.root,'src/greeting.test.mjs'),
    "import {appendFileSync} from 'node:fs';appendFileSync(new URL('../tmp/draft-launches',import.meta.url),'x');\n");
  const activation=path.join(f.image.f.execution,'activation.json');
  const before=await fs.readFile(activation);
  const inspection=await api.inspect(f.specPath);
  assert.equal(inspection.activationId,f.activationId);
  assert.equal(inspection.normalHandoff.operation,'VALIDATE_SLICE');
  assert.equal(inspection.normalHandoff.slice,f.delivery.slice);
  assert.equal(inspection.normalHandoff.deliveryId,f.delivery.deliveryId);
  assert.equal((await fs.stat(f.root)).mode&0o7777,0o700);
  const args={specPath:f.specPath,operation:'VALIDATE_SLICE',slice:f.delivery.slice,
    expectedActivationId:f.activationId,draftProfile:profile};
  return {api,...f,args,activation,before};
}
async function dispatchDraft(seed,{bind=true}={}) {
  const {api,args}=seed;
  const start=await api.begin(args);
  assert.equal(start.activationA0,seed.activationId);
  assert.equal((await read(seed.activation)).activationId,start.activationA1);
  const options={responseVariant:variant,draftProfile:args.draftProfile};
  const dispatch=await api.reserveDispatch(start.handle,options);
  const {originFile,responseFile:file,dispatchId,verificationHelper:helper}=dispatch;
  const origin=await read(originFile);
  assert.equal(dispatch.round,1);
  assert.equal(origin.responseVariant,variant);
  assert.equal(origin.attempt,1);
  assert.equal(origin.admission.reservedActivation.activationId,start.activationA1);
  assert.equal(origin.owner.operationAttemptId,start.owner.operationAttemptId);
  assert.equal(origin.requestSha256,digest(await fs.readFile(dispatch.requestFile)));
  assert.equal(origin.dispatchId,dispatchId);
  assert.equal(origin.terminalPreparationUtf8,undefined);
  const privateRoot=origin.privateDraft?.root;
  if(file) {
    assert.equal(await fs.realpath(file),file);
    assert.equal(path.dirname(file),privateRoot);
    assert.notEqual(privateRoot,path.dirname(originFile));
    assert.equal((await fs.stat(privateRoot)).mode&0o7777,0o700);
    assert.equal((await fs.stat(file)).mode&0o7777,0o600);
    assert.equal((await fs.stat(file)).size,0);
  }
  const agentId='fixture-'+randomUUID();
  const control=name=>originFile.replace(/\.origin\.json$/u,'.'+name+'.json');
  const owner=path.join(path.dirname(originFile),'owner.json');
  const actor={agentId,session:args.draftProfile?.session,turn:args.draftProfile?.turn,
    generation:args.draftProfile?.generation,dispatchId};
  if(bind) {
    const bound=await api.bindNative(start.handle,agentId);
    assert.equal(bound.phase,'running');
    assert.equal((await read(control('claim'))).agentId,agentId);
  }
  return {...seed,handle:start.handle,options,dispatch,origin,originFile,file,privateRoot,helper,
    owner,control,agentId,actor,active:await fs.readFile(seed.activation)};
}
function response(commands,evidence='Measured greeting AC-001 in the private fixture.') {
  return JSON.stringify({format:variant,result:{status:'PASS',commands,evidence,findingReferences:'none',
    findingDispositions:'none',blockers:'none',unexpectedWorkspaceEffects:'none',persistenceSummary:'Read-only review.'},newFindings:[]});
}
async function verifyOnce(f) {
  const measured=await f.api.verifyNative(f.originFile);
  assert.equal(measured.status,'completed');
  assert.equal(measured.agentId,f.agentId);
  assert.equal(measured.commands.length,1);
  assert.equal(measured.commands[0].exit,0);
  f.commands=measured.commands;
  f.text=response(f.commands);
  f.proof=await fs.readFile(f.control('verification'));
  f.observation=await fs.readFile(f.control('observation'));
  return f;
}
async function noAdvance(f) {
  assert.deepEqual(await fs.readFile(f.activation),f.active);
  await missing(f.control('receipt'));
  if(f.proof) {
    assert.deepEqual(await fs.readFile(f.control('verification')),f.proof);
    assert.deepEqual(await fs.readFile(f.control('observation')),f.observation);
  }
}
function cli(f,args,code=null) {
  const run=cp.spawnSync(process.execPath,[f.helper,...args],{encoding:'utf8',timeout:12000});
  assert.ifError(run.error);
  assert.equal(run.status,code?1:0,run.stderr+run.stdout);
  const result=JSON.parse(run.stdout);
  if(code)assert.equal(result.code,code,run.stdout);
  return result;
}
const fileArgs=f=>['validate-native-response-file','--origin-file',f.originFile,'--response-file',f.file];
const preflight=f=>f.api.validateNativeResponseFile(f.originFile,f.file);
const write=(f,text=f.text,actor=f.actor)=>f.api.writeNativeResponseFile(f.originFile,f.file,Buffer.from(text),actor);
async function reviewed(f,text=f.text,via='api') {
  const before=key(await fs.lstat(f.file));
  const bytes=Buffer.from(text);
  const written=await write(f,text);
  assert.deepEqual(written,{size:bytes.length,sha256:digest(bytes)});
  assert.deepEqual(key(await fs.lstat(f.file)),before);
  assert.deepEqual(await fs.readFile(f.file),bytes);
  const marker=await fs.readFile(f.owner);
  const result=via==='cli'?cli(f,fileArgs(f)):await preflight(f);
  assert.equal(result.status,'valid-envelope');
  assert.equal(result.captured,false);
  assert.equal(result.byteLength,bytes.length);
  assert.equal(result.responseSha256,digest(bytes));
  assert.deepEqual(await fs.readFile(f.owner),marker);
  assert.deepEqual(await fs.readFile(f.file),bytes);
  await missing(f.control('response'));
  await noAdvance(f);
  return result;
}
async function conclude(f,review,finalResponse=f.text,via='api',agentId=f.agentId,status='completed') {
  const tool=path.join(f.root,'tmp',randomUUID()+'.json');
  await fs.writeFile(tool,JSON.stringify({agentId,status,finalResponse}),{flag:'wx',mode:0o600});
  if(via==='cli') {
    const handle=path.join(f.root,'tmp',randomUUID()+'.json');
    await fs.writeFile(handle,JSON.stringify(f.handle),{flag:'wx',mode:0o600});
    return cli(f,['capture-native','--handle',handle,'--tool-result-file',tool,'--draft-review-json',JSON.stringify(review)]);
  }
  return f.api.captureNative(f.handle,tool,{draftReview:review});
}
async function recorded(f,via='api') {
  const result=await conclude(f,await reviewed(f,f.text,via),f.text,via);
  assert.equal(result.status,'PASS');
  assert.equal(result.phase,'captured');
  assert.equal(result.nextAction,'publish');
  assert.equal(result.rawResponseSha256,digest(f.text));
  assert.deepEqual(await fs.readFile(f.control('response')),Buffer.from(f.text));
  assert.equal((await read(f.control('tool-result'))).finalResponse,f.text);
  assert.deepEqual((await read(f.control('receipt'))).verification,JSON.parse(f.observation));
  return f;
}
async function committed(f) {
  const publication=await f.api.publish(f.handle);
  assert.equal(publication.publication,'confirmed');
  assert.equal(publication.cleanup,'complete');
  const current=await f.api.inspect(f.specPath);
  assert.equal(current.deliveries.find(d=>d.deliveryId===f.delivery.deliveryId).formalStatus,'PASS');
  assert.deepEqual(await fs.readFile(f.file),Buffer.from(f.text));
  return current;
}
const release=f=>f.api.releaseNativeResponseFile(f.handle,{releaseRetention:true});
async function changeJson(file,alter) {
  const value=await read(file);alter(value);
  await fs.writeFile(file,JSON.stringify(value)+'\n');
}
async function hook(target,name,wrap,action) {
  const original=target[name];target[name]=wrap(original);
  try {return await action();}finally {target[name]=original;}
}
const cases=[
  async function short({fresh}) {
    const roots=new Set();
    for(const via of ['api','cli']) {
      const f=await fresh();
      roots.add(f.root);
      const malformed=JSON.parse(f.text);malformed.result.head=f.head;
      await write(f,JSON.stringify(malformed));
      await assert.rejects(()=>preflight(f),/head|metadata|field|key|envelope|judgment|response/iu);
      await noAdvance(f);
      await reviewed(f,f.text,via);
    }
    assert.equal(roots.size,2);
  },
  async function long({fresh}) {
    const f=await fresh();
    f.text=response(f.commands,'Ação 漢字 🌊 '.repeat(12000));
    assert.ok(Buffer.byteLength(f.text)>128*1024);
    const review=await reviewed(f,f.text,'cli');
    assert.equal((await conclude(f,review)).status,'PASS');
    assert.deepEqual(await fs.readFile(f.control('response')),Buffer.from(f.text));
  },
  async function limits({fresh}) {
    for(const via of ['api','cli']) {
      const f=await fresh({maxBytes:via==='api'?1048576:65536});
      const limit=f.origin.privateDraft.maxBytes;
      const text=f.text+' '.repeat(limit-Buffer.byteLength(f.text));
      assert.equal((await reviewed(f,text,via)).byteLength,limit);
      for(const corrupt of [text+' ','']) {
        await fs.writeFile(f.file,corrupt);
        if(via==='cli')cli(f,fileArgs(f),'DRAFT_SIZE');
        else await assert.rejects(()=>preflight(f),{code:'DRAFT_SIZE'});
        await noAdvance(f);
      }
    }
  },
  async function selection({seed,fresh}) {
    const s=await seed();
    for(const change of [{operation:'EXECUTE_SLICE'},{operation:'APPLY_FINDINGS'},{terminal:true},
      {successor:true},{retryBlocked:true},{draftProfile:{...s.args.draftProfile,reviewer:'legacy'}},
      {draftProfile:{...s.args.draftProfile,client:'real'}},{draftProfile:{...s.args.draftProfile,literal:true}}]) {
      await assert.rejects(()=>s.api.begin({...s.args,...change}),{code:'DRAFT_AUTHORITY'});
      assert.deepEqual(await fs.readFile(s.activation),s.before);
    }
    const f=await fresh();
    for(const extra of [['--response-json',f.text],['--response-file',f.file],['--terminal'],['--extra','x']])
      cli(f,[...fileArgs(f),...extra],'INVALID_ARGUMENTS');
    await assert.rejects(()=>f.api.validateNativeResponseFile(f.originFile,f.file,f.text),{code:'INVALID_ARGUMENTS'});
    await noAdvance(f);
  },
  async function syntax({fresh}) {
    const f=await fresh();
    for(const bytes of [Buffer.from(f.text.slice(0,-1)),Buffer.from('{bad}'),Buffer.from([0xc0,0x80]),
      Buffer.from('\uFEFF'+f.text),Buffer.from(f.text+'{}'),Buffer.from(f.text+'garbage'),
      Buffer.from('{"result":1,"res\\u0075lt":2}'),Buffer.from('{"x":{"a":1,"a":2}}')]) {
      await fs.writeFile(f.file,bytes);
      await assert.rejects(()=>preflight(f),{code:'DRAFT_DOCUMENT'});
      cli(f,fileArgs(f),'DRAFT_DOCUMENT');
      assert.deepEqual(await fs.readFile(f.file),bytes);await noAdvance(f);
    }
  },
  async function legacy({seed,fresh}) {
    const old=await fresh({legacy:true});
    assert.equal(old.origin.privateDraft,undefined);
    assert.equal((await old.api.validateNativeResponse(old.originFile,old.text)).status,'valid-envelope');
    await assert.rejects(()=>old.api.validateNativeResponseFile(old.originFile,old.originFile),{code:'DRAFT_PATH'});
    const s=await seed(),start=await s.api.begin(s.args);
    for(const draftProfile of [null,{...s.args.draftProfile,controller:'v0'}])
      await assert.rejects(()=>s.api.reserveDispatch(start.handle,{responseVariant:variant,draftProfile}),{code:'DRAFT_AUTHORITY'});
    const a=await fresh();
    await assert.rejects(()=>a.api.validateNativeResponse(a.originFile,a.text),{code:'DRAFT_AUTHORITY'});
    await changeJson(a.originFile,o=>{delete o.privateDraft;});
    await assert.rejects(()=>preflight(a),{code:'DRAFT_AUTHORITY'});
    const b=await fresh();
    await changeJson(b.owner,o=>{delete o.runner.draftSeal;});
    await assert.rejects(()=>preflight(b),{code:'DRAFT_AUTHORITY'});
    for(const f of [old,a,b])await noAdvance(f);
  },
  async function paths({fresh}) {
    const f=await fresh();await write(f);
    const outside=path.join(f.root,'tmp','foreign.json');
    await fs.writeFile(outside,f.text);
    for(const file of [outside,path.relative(process.cwd(),f.file),f.privateRoot+'/./response.json',
      f.privateRoot+'/../'+path.basename(f.privateRoot)+'/response.json']) {
      await assert.rejects(()=>f.api.validateNativeResponseFile(f.originFile,file),{code:'DRAFT_PATH'});
      cli(f,[...fileArgs(f).slice(0,-1),file],'DRAFT_PATH');
    }
    await assert.rejects(()=>f.api.validateNativeResponseFile(path.relative(process.cwd(),f.originFile),f.file),{code:'DRAFT_PATH'});
    assert.equal(await fs.readFile(outside,'utf8'),f.text);await noAdvance(f);
  },
  async function links({fresh}) {
    for(const ancestor of [false,true]) {
      const f=await fresh();await write(f);
      const target=ancestor?f.privateRoot:f.file;
      await fs.rename(target,target+'.saved');
      await fs.symlink(target+'.saved',target);
      await assert.rejects(()=>preflight(f),{code:'DRAFT_IDENTITY'});
      await assert.rejects(()=>write(f,f.text+' '),{code:'DRAFT_IDENTITY'});
      assert.equal(await fs.readFile(ancestor?path.join(target+'.saved','response.json'):target+'.saved','utf8'),f.text);
      await noAdvance(f);
    }
  },
  async function physical({fresh}) {
    const f=await fresh();await write(f);
    const alias=f.file+'.hard';
    await fs.link(f.file,alias);
    await assert.rejects(()=>preflight(f),{code:'DRAFT_IDENTITY'});
    await fs.unlink(alias);
    // Model foreign metadata and a special file without chown, devices or
    // platform permission denials. The hard link and replacement are real.
    for(const patch of [{mode:0o100644n},{uid:BigInt(process.getuid())+1n},{isFile:()=>false,isFIFO:()=>true}]) {
      let reached=false;
      await hook(fs,'lstat',original=>async(name,options)=>{
        const s=await original(name,options);
        if(name===f.file&&options?.bigint){reached=true;return Object.assign(s,patch);}
        return s;
      },async()=>{
        await assert.rejects(()=>preflight(f),{code:'DRAFT_IDENTITY'});
        await assert.rejects(()=>write(f,f.text+' '),{code:'DRAFT_IDENTITY'});
      });
      assert.ok(reached);assert.equal(await fs.readFile(f.file,'utf8'),f.text);
    }
    await fs.rename(f.file,alias);await fs.mkdir(f.file);
    await assert.rejects(()=>preflight(f),{code:'DRAFT_IDENTITY'});await noAdvance(f);
  },
  async function swapped({fresh}) {
    for(const dir of [false,true]) {
      const f=await fresh();await write(f);
      const original=await fs.lstat(f.file);
      let swapped=false;
      await hook(fs,'open',open=>async(name,...args)=>{
        if(name===f.file&&!swapped) {
          swapped=true;
          if(dir) {
            await fs.rename(f.privateRoot,f.privateRoot+'.saved');
            await fs.mkdir(f.privateRoot,{mode:0o700});
          } else await fs.rename(f.file,f.file+'.saved');
          await fs.writeFile(f.file,f.text,{mode:0o600,flag:'wx'});
        }
        return open(name,...args);
      },()=>assert.rejects(()=>write(f,f.text+' '),{code:'DRAFT_IDENTITY'}));
      assert.ok(swapped);assert.notEqual((await fs.lstat(f.file)).ino,original.ino);
      assert.equal(await fs.readFile(f.file,'utf8'),f.text);await noAdvance(f);
    }
  },
  async function changed({fresh}) {
    const f=await fresh();await write(f);
    for(const short of [true,false]) {
      let fired=false;
      await hook(fs,'open',open=>async(name,...args)=>{
        const fd=await open(name,...args);
        if(name===f.file) {
          const take=fd.read.bind(fd);
          fd.read=async(buffer,offset,length,position)=>{
            if(fired)return take(buffer,offset,length,position);
            fired=true;
            const result=await take(buffer,offset,short?length-1:length,position);
            if(!short)await fs.appendFile(f.file,' ');
            return result;
          };
        }
        return fd;
      },()=>assert.rejects(()=>preflight(f),{code:'DRAFT_CHANGED'}));
      assert.ok(fired);await noAdvance(f);
    }
    const g=await fresh(),review=await reviewed(g);
    await fs.appendFile(g.file,' ');
    await assert.rejects(()=>conclude(g,review),{code:'DRAFT_MISMATCH'});
    assert.equal(await fs.readFile(g.control('response'),'utf8'),g.text);await noAdvance(g);
  },
  async function mismatches({fresh}) {
    for(const patch of [{byteLength:0},{responseSha256:digest('different')},{reviewKey:digest('foreign')}]) {
      const f=await fresh(),review=await reviewed(f);
      await assert.rejects(()=>conclude(f,{...review,...patch}),{code:'DRAFT_REVIEW'});
      assert.equal(await fs.readFile(f.control('response'),'utf8'),f.text);
      await noAdvance(f);
    }
    const g=await fresh(),review=await reviewed(g);
    await fs.rename(g.file,g.file+'.saved');
    await fs.writeFile(g.file,g.text,{flag:'wx',mode:0o600});
    await assert.rejects(()=>conclude(g,review),{code:'DRAFT_IDENTITY'});await noAdvance(g);
  },
  async function actor({fresh}) {
    const f=await fresh();
    for(const name of ['agentId','generation','session','turn','dispatchId']) {
      await assert.rejects(()=>write(f,f.text,{...f.actor,[name]:randomUUID()}),{code:'DRAFT_AUTHORITY'});
      assert.equal((await fs.stat(f.file)).size,0);
    }
    const review=await reviewed(f);
    await assert.rejects(()=>conclude(f,review,f.text,'api','foreign'),{code:'OWNER_MISMATCH'});
    await missing(f.control('response'));await noAdvance(f);
  },
  async function proofs({fresh}) {
    for(const name of ['request','origin','observation','verification','work']) {
      const f=await fresh();await write(f);
      if(name==='work')await fs.appendFile(path.join(f.root,'src/greeting.mjs'),'// changed\n');
      else await changeJson(f.control(name),o=>{
        if(name==='request')o.scope.paths.push('foreign');
        if(name==='origin')o.privateDraft.generation=randomUUID();
        if(name==='observation')o.checks[0].exit=7;
        if(name==='verification')o.verification.checks[0].args.push('--changed');
      });
      const evidence=await fs.readFile(f.control('verification'));
      await assert.rejects(()=>preflight(f),error=>['DRAFT_AUTHORITY','EVIDENCE_STALE','STALE_BASE'].includes(error.code)
        ||/receipt recipe binding|completed receipt context|bound work|work changed|observation|product changed/iu.test(error.message));
      assert.deepEqual(await fs.readFile(f.control('verification')),evidence);
      assert.deepEqual(await fs.readFile(f.activation),f.active);await missing(f.control('receipt'));
    }
  },
  async function context({fresh}) {
    const f=await fresh();await write(f);
    const prior=process.env.STNL_SYNTHETIC_DRAFT_INPUT;
    try {
      process.env.STNL_SYNTHETIC_DRAFT_INPUT=randomUUID();
      await assert.rejects(()=>preflight(f),/context is stale/u);
    } finally {
      if(prior===undefined)delete process.env.STNL_SYNTHETIC_DRAFT_INPUT;
      else process.env.STNL_SYNTHETIC_DRAFT_INPUT=prior;
    }
    const cwd=process.cwd();
    try {process.chdir(f.root);await assert.rejects(()=>preflight(f),{code:'DRAFT_SESSION'});}
    finally {process.chdir(cwd);}
    const original=process.execPath;
    try {process.execPath=original+'.other';await assert.rejects(()=>preflight(f),{code:'DRAFT_SESSION'});}
    finally {process.execPath=original;}
    await assert.rejects(()=>write(f,f.text,{...f.actor,session:randomUUID()}),{code:'DRAFT_AUTHORITY'});
    await noAdvance(f);
  },
  async function missingProof({fresh}) {
    const f=await fresh({verify:false});
    await assert.rejects(()=>write(f,'{}'),{code:'EVIDENCE_INCOMPLETE'});
    await assert.rejects(()=>preflight(f),{code:'EVIDENCE_INCOMPLETE'});
    await missing(f.control('verification'));await noAdvance(f);
    const g=await fresh();await write(g);
    await assert.rejects(()=>conclude(g,null),{code:'DRAFT_REVIEW'});
    assert.equal(await fs.readFile(g.control('response'),'utf8'),g.text);
    await noAdvance(g);
  },
  async function unavailable({seed,fresh}) {
    const s=await seed();
    for(const field of ['reviewable','exclusive']) {
      await assert.rejects(()=>s.api.begin({...s.args,draftProfile:{...s.args.draftProfile,[field]:false}}),{code:'DRAFT_AUTHORITY'});
      assert.deepEqual(await fs.readFile(s.activation),s.before);
    }
    const f=await fresh(),review=await reviewed(f);
    await assert.rejects(()=>conclude(f,review,f.text,'api',f.agentId,'interrupted'),{code:'OWNER_UNCERTAIN'});
    await missing(f.control('response'));await noAdvance(f);
    assert.equal(await fs.readFile(f.file,'utf8'),f.text);
  },
  async function exclusive({seed,fresh}) {
    const f=await fresh();
    const first=write(f);
    await assert.rejects(()=>write(f,f.text+' '),{code:'DRAFT_BUSY'});
    await first;
    await assert.rejects(()=>f.api.reserveDispatch(f.handle,f.options),{code:'DRAFT_AUTHORITY'});
    await assert.rejects(()=>f.api.verifyNative(f.originFile),{code:'DRAFT_FENCED'});
    assert.equal(await fs.readFile(f.file,'utf8'),f.text);await noAdvance(f);
    const s=await seed(),start=await s.api.begin(s.args);
    const root=path.join(start.handle.filesystemContext.temporaryRoot,'draft-'+start.handle.operationId);
    await fs.mkdir(root,{mode:0o700});
    const foreign=path.join(root,'response.json');
    await fs.writeFile(foreign,'foreign',{flag:'wx'});
    await assert.rejects(()=>s.api.reserveDispatch(start.handle,{responseVariant:variant,draftProfile:s.args.draftProfile}),{code:'EEXIST'});
    assert.equal(await fs.readFile(foreign,'utf8'),'foreign');
    assert.equal((await read(s.activation)).activationId,start.activationA1);
  },
  async function terminal({fresh}) {
    const roots=new Set();
    for(const via of ['api','cli']) {
      const f=await recorded(await fresh(),via);
      roots.add(f.root);
      await assert.rejects(()=>conclude(f,null),{code:'DRAFT_FENCED'});
      const current=await committed(f);
      assert.ok(current.deliveries[0].evidenceSha256);
      assert.equal((await read(f.control('tool-result'))).agentId,f.agentId);
    }
    assert.equal(roots.size,2);
  },
  async function spelling({fresh}) {
    for(const mutate of [text=>text+' ',text=>text.replace('greeting','gr\\u0065eting')]) {
      const f=await fresh(),review=await reviewed(f),other=mutate(f.text);
      assert.notEqual(other,f.text);assert.deepEqual(JSON.parse(other),JSON.parse(f.text));
      await assert.rejects(()=>conclude(f,review,other),{code:'DRAFT_MISMATCH'});
      assert.equal(await fs.readFile(f.control('response'),'utf8'),other);
      assert.equal((await read(f.control('tool-result'))).finalResponse,other);
      await assert.rejects(()=>conclude(f,review),{code:'DRAFT_FENCED'});
      assert.equal(await fs.readFile(f.control('response'),'utf8'),other);
      assert.equal(await fs.readFile(f.file,'utf8'),f.text);await noAdvance(f);
    }
  },
  async function refusals({fresh}) {
    const f=await fresh(),review=await reviewed(f);
    await assert.rejects(()=>conclude(f,review,null),{code:'OWNER_UNCERTAIN'});
    await missing(f.control('response'));
    const partial=f.text.slice(0,-1);
    await assert.rejects(()=>conclude(f,review,partial),{code:'DRAFT_MISMATCH'});
    assert.equal(await fs.readFile(f.control('response'),'utf8'),partial);await noAdvance(f);
    const g=await fresh(),negative=JSON.parse(g.text);
    negative.result.status='BLOCKED';negative.result.blockers='No draft channel. Preserve the original refusal.';
    const raw=JSON.stringify(negative);
    await fs.unlink(g.file);
    const result=await conclude(g,null,raw);
    assert.equal(result.status,'BLOCKED');
    assert.equal(await fs.readFile(g.control('response'),'utf8'),raw);
    assert.equal((await read(g.control('receipt'))).semanticResponseStatus,'BLOCKED');
    assert.deepEqual(await fs.readFile(g.activation),g.active);
    await assert.rejects(()=>release(g),{code:'DRAFT_RETAINED'});
  },
  async function retention({fresh}) {
    const f=await recorded(await fresh());
    await assert.rejects(()=>release(f),{code:'DRAFT_RETAINED'});
    const failure=new Error('synthetic precommit stop');
    await assert.rejects(()=>f.api.publish(f.handle,{checkpoint:phase=>{if(phase==='before-backup')throw failure;}}),
      error=>error===failure||/synthetic precommit stop/u.test(error.message));
    await assert.rejects(()=>release(f),{code:'DRAFT_RETAINED'});
    assert.equal(await fs.readFile(f.file,'utf8'),f.text);
    const g=await recorded(await fresh());await committed(g);
    await fs.rename(g.activation,path.join(g.root,'tmp','saved-activation.json'));
    await assert.rejects(()=>release(g),error=>/activation|current|ENOENT|evidence|execution|image/iu.test(error.message));
    assert.equal(await fs.readFile(g.file,'utf8'),g.text);
    assert.equal(await fs.readFile(g.control('response'),'utf8'),g.text);
  },
  async function disposal({fresh}) {
    const f=await recorded(await fresh());await committed(f);
    await fs.rename(f.file,f.file+'.saved');
    await fs.writeFile(f.file,f.text,{flag:'wx',mode:0o600});
    await assert.rejects(()=>release(f),{code:'DRAFT_IDENTITY'});
    assert.equal(await fs.readFile(f.file,'utf8'),f.text);
    assert.equal(await fs.readFile(f.file+'.saved','utf8'),f.text);
    const g=await recorded(await fresh());const prior=await committed(g);
    let fired=false;
    await hook(fs,'unlink',unlink=>async name=>{
      if(name===g.file){fired=true;throw Object.assign(new Error('fixture cleanup stopped'),{code:'SYNTHETIC_CLEANUP'});}
      return unlink(name);
    },()=>assert.rejects(()=>release(g),{code:'SYNTHETIC_CLEANUP'}));
    assert.ok(fired);assert.equal(await fs.readFile(g.file,'utf8'),g.text);
    assert.deepEqual(await g.api.inspect(g.specPath),prior);
  },
  async function readback({fresh}) {
    const f=await recorded(await fresh());
    const prior=await committed(f);
    const witness=path.join(f.root,'tmp','unrelated');
    await fs.writeFile(witness,'preserve',{flag:'wx'});
    await assert.rejects(()=>f.api.releaseNativeResponseFile(f.handle),{code:'DRAFT_RETAINED'});
    assert.deepEqual(await release(f),{status:'removed',responseSha256:digest(f.text)});
    await missing(f.file);await missing(f.privateRoot);
    assert.equal(await fs.readFile(witness,'utf8'),'preserve');
    assert.deepEqual(await f.api.inspect(f.specPath),prior);
    assert.equal(await fs.readFile(f.control('response'),'utf8'),f.text);
    assert.deepEqual(await fs.readFile(f.control('observation')),f.observation);
    assert.deepEqual(await fs.readFile(f.control('verification')),f.proof);
    await assert.rejects(()=>release(f),{code:'DRAFT_RETAINED'});
  }
];

// Keep all 48 titles at the top level. Count actual recipe launches across
// fixture roots, including attempted repeats by capture, release or preflight.
for(const [tag,api] of controllers)for(const [index,exercise] of cases.entries()) {
  const title='A04-'+tag+'-'+'ABCD'[Math.floor(index/6)]+'-T'+String(index+1).padStart(2,'0');
  test(title,{timeout:15000},async t=>{
    const expected=new Map();
    const count=async root=>{
      try {return await fs.readFile(path.join(root,'tmp/draft-launches'),'utf8');}
      catch(error){if(error.code==='ENOENT')return '';throw error;}
    };
    const seed=async({maxBytes,legacy=false}={})=>{
      const s=await isolated(t,api,legacy?null:profileFor(tag==='EX'?'synthetic-codex':'synthetic-claude',maxBytes));
      assert.ok(!expected.has(s.root));
      expected.set(s.root,'');
      return s;
    };
    const fresh=async(options={})=>{
      const s=await seed(options),f=await dispatchDraft(s);
      assert.equal(await count(f.root),'');
      if(options.verify===false)return f;
      expected.set(f.root,'x');
      await verifyOnce(f);
      assert.equal(await count(f.root),'x');
      return f;
    };
    await exercise({fresh,seed});
    assert.ok(expected.size>0);
    let launches=0;
    for(const [root,value] of expected) {
      const actual=await count(root);
      assert.equal(actual,value);
      launches+=actual.length;
    }
    t.diagnostic('roots='+expected.size+' recipe launches='+launches);
  });
}

import{resolveCaseProfile}from'../case-profile.mjs';
import {after as cleanupAfterSuite} from 'node:test';
// Only fresh roots allocated by THIS test-file execution are disposable.
// Never glob temp, adopt a preexisting path, or delete a replaced root.
const ownedTestRoots = new Map();
function ownTestRoot(root) {
 const stat=fs.lstatSync(root);
 if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('test root must be a new real directory');
 ownedTestRoots.set(root,{dev:stat.dev,ino:stat.ino});
 return root;
}
cleanupAfterSuite(()=>{
 for(const [root,identity]of ownedTestRoots){
  let stat;try{stat=fs.lstatSync(root);}catch(error){if(error.code==='ENOENT')continue;throw error;}
  if(stat.isSymbolicLink()||stat.dev!==identity.dev||stat.ino!==identity.ino)throw Error('refusing cleanup of replaced test root: '+root);
  fs.rmSync(root,{recursive:true,force:false});
 }
});
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath}from'node:url';
import {executeCase,usageMayBeUnreported}from'../campaign.mjs';import {sha256,validateProfile}from'../core.mjs';
import {nativeCompletionPath} from '../native-completion.mjs';
const base=fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'));
// Entire provider/lifecycle in these tests is SIMULATED, never live qualification.
function setup(options={}){
 const temp=path.resolve(base,'../../benchmark-temp');fs.mkdirSync(temp,{recursive:true});
 const d=ownTestRoot(fs.mkdtempSync(path.join(temp,'campaign-fake-'))),w=d+'/workspace',e=d+'/evidence';fs.mkdirSync(w+'/src',{recursive:true});fs.mkdirSync(e);fs.writeFileSync(w+'/src/a.mjs','export const a=1');fs.writeFileSync(w+'/package.json','{}');const profile=JSON.parse(fs.readFileSync(path.join(base,'bench/profiles/default.json')));profile.contextPolicy='stage';let threadCounter=0,currentSlice='slice-01';let op='PLAN',calls=[],turns=0,captures=[],attempts=0,approvals=0;
 const authority=()=>op==='INIT'?{specPath:w+'/specs/rename',lifecycle:null,current:null}:({specPath:w+'/specs/rename',lifecycle:{exitCode:0,output:op==='READINESS'?{lifecycle_status:'draft'}:op==='CLOSED'?{lifecycle_status:'closed',execution_state:'NOT_APPLICABLE',normal_handoff:null}:{lifecycle_status:'ready',execution_state:op==='PLAN'?'EMPTY':'ACTIVE',legal_execution_operations:['PLAN']}},current:{exitCode:0,output:{state:op==='PLAN'?'NO_EXECUTION':op==='CLOSE'?'COMPLETE':op==='CLOSED'?'SPEC_CLOSED':'ACTIVE',normalHandoff:['PLAN','CLOSE','CLOSED'].includes(op)?null:{operation:op,slice:currentSlice}}}});
 const srv={active:null,async start(){calls.push('start')},async stop(){calls.push('stop')},async modelList(){return{data:Object.values(profile.roles).map(r=>({model:r.model}))}},async startThread(o){calls.push('startThread');return{thread:{id:o.sandbox==='read-only'?'review-'+(approvals+1):'root-'+(++threadCounter)},model:o.model,reasoningEffort:o.config.model_reasoning_effort,cwd:w,approvalPolicy:'never',sandbox:{type:o.sandbox==='read-only'?'readOnly':'workspaceWrite',networkAccess:false,excludeSlashTmp:true,writableRoots:[]}}},async resumeThread(o){calls.push('resumeThread');return{thread:{id:o.threadId},model:o.model,reasoningEffort:o.config.model_reasoning_effort,cwd:w,approvalPolicy:'never',sandbox:{type:'workspaceWrite',networkAccess:false,excludeSlashTmp:true,writableRoots:[]}}},async runTurn(o){let name;if(o.threadId.startsWith('review')){name='APPROVE';approvals++;}else if(op==='PLAN')name=o.input[0].text.includes('REVIEW_PLAN')?'REVIEW':'AUTHOR';else name=op;calls.push(name);const id='turn-'+(++turns);o.onAccepted({threadId:o.threadId,turnId:id});if(name==='AUTHOR'&&options.busyAfterAuthor)srv.active={turnId:id};if(name==='AUTHOR'&&options.incompleteAuthor)return{status:'interrupted',threadId:o.threadId,turnId:id};if(name==='INIT'&&!options.stall?.(op))op='READINESS';else if(name==='READINESS'&&!options.stall?.(op))op='PLAN';else if(name==='REVIEW'&&!options.stall?.('REVIEW_PLAN'))op='EXECUTE_SLICE';else if((op==='EXECUTE_SLICE'||op==='VALIDATE_SLICE')&&options.stall?.(op)){}else if(op==='EXECUTE_SLICE')op='VALIDATE_SLICE';else if(op==='VALIDATE_SLICE'){if(options.twoSlices&&currentSlice==='slice-01'){currentSlice='slice-02';op='EXECUTE_SLICE';}else op='CLOSE';}else if(op==='CLOSE'&&!options.stall?.(op))op='CLOSED';return{status:'completed',threadId:o.threadId,turnId:id}},async readThread(id){const reject=options.rejectFirst&&approvals===1;return{thread:{id,turns:[{id:'turn-'+(options.staleApproval&&approvals>1?turns-1:turns),status:'completed',items:[{type:'agentMessage',text:JSON.stringify({decision:reject?'REJECT':'APPROVE',reasons:['simulation'],missingCriteria:reject?['missing criterion']:[]})}]}]}}}};
 // SIMULATED source contract fixture: real bytes/path/hash, never a real model invocation.
 const runnerPath=path.join(d,'source/agents/codex/.codex/agents/stnl_validation_runner.toml');
 fs.mkdirSync(path.dirname(runnerPath),{recursive:true});
 fs.writeFileSync(runnerPath,'name = "simulated_runner"\nmodel = "simulation"\nmodel_reasoning_effort = "high"\ndeveloper_instructions = "SIMULATED test contract only"\n');
 const runnerContract={path:runnerPath,sha256:sha256(fs.readFileSync(runnerPath))};
 const m={caseId:'rename',repetition:1,workspace:w,evidence:e,home:d+'/home',codexHome:d+'/home/.codex',tmpDir:d,profile,runnerContract};
 const services={serverFactory:()=>srv,collectUsage:async()=>({observedTotals:{totalTokens:{value:1,complete:true}}}),inspectAuthority:authority,verifyCase:async()=>({status:'PASS'}),configureRunner:()=>{},allocatePlan:()=>{calls.push('allocate');return{candidateExecutionRoot:w+'/candidate'}},capturePlan:()=>{calls.push('capture');attempts++;if(attempts<=(options.captureFailures??0)){const error=Error('invalid draft simulation');if(!options.missingCode){error.code='INVALID_CURRENT_IMAGE';error.operation='capturePreparationDraft';}throw error;}const snapshot={simulation:true,attempt:attempts},bytes=JSON.stringify(snapshot),snapshotPath=w+'/capture-'+attempts+'.json';fs.writeFileSync(snapshotPath,bytes);const capture={snapshot,snapshotPath,captureSha256:'sha256:'+sha256(bytes)};captures.push(capture);return capture;},recoverUncapturedDraft:(_m,_spec,_root,_error,proof)=>{calls.push({recover:proof});if(!proof.providerTurnCompleted||!proof.transportIdle||options.helperReject)throw Error('RECOVERY_PROOF_REJECTED');return{status:'EDITABLE_DRAFT',draftRoot:w+'/draft'};},reviseRejectedPlan:(_m,_spec,_root,capture,decision,proof)=>{calls.push({revise:proof,digest:capture.captureSha256});assert.equal(decision.decision,'REJECT');if(!proof.providerTurnCompleted||!proof.transportIdle)throw Error('REVISION_PROOF_REJECTED');return{draftRoot:w+'/draft'};},approvePlan:(_m,_spec,_root,capture,decision)=>{calls.push({approve:capture.captureSha256,decision:decision.captureSha256});if(decision.captureSha256!==capture.captureSha256)throw Error('STALE_CAPTURE_APPROVAL');return{status:'APPROVED'}}};
 return{m,services,calls,srv,captures,authority,setOp:x=>op=x,run:(extra={})=>executeCase({manifest:m,campaignDeadline:Date.now()+60000,requirements:'simulation',services,...extra}),checkpoint:()=>JSON.parse(fs.readFileSync(e+'/checkpoint.json'))};
}


const requests=f=>fs.readdirSync(f.m.evidence).filter(n=>/^turn-\d+-request.json$/.test(n)).map(n=>JSON.parse(fs.readFileSync(path.join(f.m.evidence,n))));
test('SIMULATED stage policy creates fresh coordinator per operation and keeps approval separate',async()=>{const f=setup(),r=await f.run();assert.equal(r.status,'PASS',r.error);const s=f.checkpoint();assert.equal(s.contextPolicy,'stage');assert.equal(Object.keys(s.stageThreads).length,5);assert.equal(new Set(Object.values(s.stageThreads).map(t=>t.threadId)).size,5);assert.equal(s.roots.length,6);assert.equal(s.threadId,s.stageThreads[JSON.stringify(['CLOSE',null])].threadId);for(const t of Object.values(s.stageThreads))assert.ok(s.roots.some(root=>root.threadId===t.threadId&&root.stage===t.stage&&root.role===t.role));assert.equal(fs.readdirSync(f.m.evidence).filter(n=>/^coordinator-thread-effective-stage-/.test(n)).length,5);});
test('SIMULATED AUTHOR corrections reuse same PLAN thread, not fresh context each turn',async()=>{const f=setup({captureFailures:1}),r=await f.run();assert.equal(r.status,'PASS',r.error);const plans=requests(f).filter(r=>r.stage==='PLAN');assert.equal(plans.length,2);assert.equal(plans[0].threadId,plans[1].threadId);assert.equal(Object.keys(f.checkpoint().stageThreads).length,5);});
test('SIMULATED independent slices receive distinct EXECUTE and VALIDATE stage threads',async()=>{const f=setup({twoSlices:true}),r=await f.run();assert.equal(r.status,'PASS',r.error);const t=f.checkpoint().stageThreads;for(const op of ['EXECUTE_SLICE','VALIDATE_SLICE'])assert.notEqual(t[JSON.stringify([op,'slice-01'])].threadId,t[JSON.stringify([op,'slice-02'])].threadId);});
test('SIMULATED caller-resolved AUTHOR resume reuses persisted stage identity and counters',async()=>{const options={incompleteAuthor:true},f=setup(options),first=await f.run();assert.equal(first.status,'BLOCKED');const s=f.checkpoint(),oldId=s.stageThreads[JSON.stringify(['PLAN',null])].threadId;options.incompleteAuthor=false;s.pending=null;f.calls.length=0;const r=await f.run({resumeState:s,resumeAuthorization:{authorPlan:true,candidateExecutionRoot:s.plan.candidateExecutionRoot}});assert.equal(r.status,'PASS',r.error);assert.ok(f.calls.includes('resumeThread'));assert.equal(f.checkpoint().stageThreads[JSON.stringify(['PLAN',null])].threadId,oldId);const ps=requests(f).filter(r=>r.stage==='PLAN');assert.equal(ps.length,2);assert.equal(ps[0].threadId,ps[1].threadId);assert.equal(f.checkpoint().deadline,s.deadline);});
test('SIMULATED blocked pre-stage authority never creates unused coordinator thread',async()=>{const f=setup();f.setOp('BLOCKED');const r=await f.run();assert.equal(r.status,'BLOCKED');assert.equal(f.calls.filter(c=>c==='startThread').length,0);assert.deepEqual(f.checkpoint().stageThreads,{});assert.deepEqual(f.checkpoint().roots,[]);});
test('SIMULATED stage role model/effort binding is persisted and effective',async()=>{const f=setup();f.m.profile.roles.planner_light={model:'gpt-6-luna',effort:'low'};f.m.profile.stageRoles={PLAN:'planner_light'};const r=await f.run();assert.equal(r.status,'PASS',r.error);const p=f.checkpoint().stageThreads[JSON.stringify(['PLAN',null])];assert.equal(p.role,'planner_light');assert.equal(p.model,'gpt-6-luna');assert.equal(p.effort,'low');assert.equal(requests(f).find(r=>r.stage==='PLAN').role,'planner_light');});
test('profile rejects persistent role switches, undeclared role and invalid extra-role config',()=>{const f=setup(),p=f.m.profile;p.contextPolicy='persistent';p.stageRoles={PLAN:'execute_check'};assert.throws(()=>validateProfile(p),/cannot switch role/);p.contextPolicy='stage';p.stageRoles={PLAN:'missing'};assert.throws(()=>validateProfile(p),/invalid stage role/);p.stageRoles={};p.roles.extra={model:'m',effort:'bogus'};assert.throws(()=>validateProfile(p),/invalid role extra/);});
test('SIMULATED stage resume rejects role/model drift rather than silently replacing thread',async()=>{const options={incompleteAuthor:true},f=setup(options);await f.run();const s=f.checkpoint();s.pending=null;options.incompleteAuthor=false;f.m.profile.roles.coordinator.model='changed';const r=await f.run({resumeState:s,resumeAuthorization:{authorPlan:true,candidateExecutionRoot:s.plan.candidateExecutionRoot}});assert.equal(r.status,'BLOCKED');assert.match(r.error,/STAGE_THREAD_CONFIGURATION_MISMATCH/);});

test('SIMULATED observed token abort is budget-classified and pending identity preserved',async()=>{const f=setup(),factory=f.services.serverFactory;f.services.serverFactory=options=>{const server=factory(options);server.runTurn=async o=>{o.onAccepted({threadId:o.threadId,turnId:'budget-turn'});options.onEvent({method:'thread/tokenUsage/updated',params:{threadId:o.threadId,tokenUsage:{total:{totalTokens:f.m.profile.limits.maxReportedTokens}}}});assert.equal(o.signal.aborted,true);return{status:'interrupted',turnId:'budget-turn',threadId:o.threadId};};return server;};const r=await f.run();assert.equal(r.error,'OBSERVED_TOKEN_LIMIT');assert.equal(r.errorCode,'OBSERVED_TOKEN_LIMIT');assert.equal(r.errorOperation,'PLAN');assert.equal(r.pending.turnId,'budget-turn');assert.equal(r.stopReason,'OBSERVED_TOKEN_LIMIT');});
test('SIMULATED proven turn deadline is recorded without pretending transport failure',async()=>{const f=setup(),factory=f.services.serverFactory;f.m.profile.limits.turnMs=10;f.services.serverFactory=options=>{const server=factory(options);server.runTurn=async o=>{o.onAccepted({threadId:o.threadId,turnId:'deadline-turn'});await new Promise(resolve=>{if(o.signal.aborted)return resolve();o.signal.addEventListener('abort',resolve,{once:true});});return{status:'interrupted',turnId:'deadline-turn',threadId:o.threadId};};return server;};const r=await f.run();assert.equal(r.error,'TURN_DEADLINE');assert.equal(r.stopReason,'TURN_DEADLINE');assert.ok(r.pending);const t=JSON.parse(fs.readFileSync(path.join(f.m.evidence,'turn-1-result.json'))).timing;assert.equal(t.deadlineAt-t.scheduledAt,10);assert.ok(t.policyDeadlineFiredAt>=t.scheduledAt);assert.equal(t.interruptRpcAttemptedAt,undefined);assert.equal(t.providerInterruptedAt,undefined);});
test('SIMULATED unknown interrupted result remains uncertain, not deadline or budget',async()=>{const f=setup({incompleteAuthor:true}),r=await f.run();assert.equal(r.error,'UNCERTAIN_TRANSPORT_interrupted');assert.equal(r.errorCode,null);assert.equal(r.stopReason,null);});

test('SIMULATED interrupted dispatch preserves trajectory before-images for safe settlement',async()=>{const f=setup({incompleteAuthor:true});await f.run();const pending=f.checkpoint().pending;assert.ok(pending.trajectoryBefore);assert.equal(pending.trajectoryBefore.productBefore['src/a.mjs'],sha256(fs.readFileSync(f.m.workspace+'/src/a.mjs')));assert.equal(pending.trajectoryBefore.slice,null);assert.ok(pending.authorityBefore);});

test('SIMULATED case override reaches the actual stage thread without changing other stages',async()=>{const f=setup();const requested=structuredClone(f.m.profile);requested.caseOverrides={rename:{roles:{routine:{model:'gpt-6-luna',effort:'high'}},stageRoles:{EXECUTE_SLICE:'routine'}}};f.m.profile=resolveCaseProfile(requested,'rename');const result=await f.run();assert.equal(result.status,'PASS',result.error);const entries=Object.values(f.checkpoint().stageThreads);assert.equal(entries.find(e=>e.stage==='EXECUTE_SLICE').model,'gpt-6-luna');assert.equal(entries.find(e=>e.stage==='EXECUTE_SLICE').effort,'high');assert.equal(entries.find(e=>e.stage==='PLAN').model,requested.roles.coordinator.model);assert.ok(!f.m.profile.caseOverrides);});

test('SIMULATED campaign collection requires native execution-role authority on every measurement',async()=>{const f=setup(),observed=[];f.services.collectUsage=async options=>{observed.push(options);return{observedTotals:{totalTokens:{value:1,complete:true}}};};const r=await f.run();assert.equal(r.status,'PASS',r.error);assert.ok(observed.length>1);for(const options of observed){assert.equal(options.roleAuthority,'native');assert.deepEqual(options.authorizedTempRoots,[f.m.tmpDir]);assert.equal(options.sessionRoot,path.join(f.m.codexHome,'sessions'));}});

test('reported fields complete does not imply exhaustive usage after completed turns',async()=>{const f=setup();f.services.collectUsage=async()=>({observedTotals:{totalTokens:{value:17,complete:true}},gaps:[{code:'IN_FLIGHT_OR_UNFLUSHED_USAGE_NOT_OBSERVABLE'}]});const r=await f.run();assert.equal(r.pending,null);assert.equal(r.unreportedUsagePossible,true);assert.equal(r.tokenMetrics.totalTokens.complete,true);assert.equal(r.tokenMetrics.totalTokens.value,17);});
test('usage uncertainty covers missing records and pending turns but not role-only gaps',()=>{const u={observedTotals:{totalTokens:{value:10,complete:true}},gaps:[]};assert.equal(usageMayBeUnreported(u,null),false);assert.equal(usageMayBeUnreported(u,{}),true);assert.equal(usageMayBeUnreported(null,null),true);for(const code of ['NO_RESPONSE_USAGE','PARTIAL_TRAILING_LINE','INVALID_JSON','RESPONSE_IDENTITY_MISSING','CONFLICTING_USAGE','UNRELATED_OR_UNLINKED_RESPONSES_EXCLUDED'])assert.equal(usageMayBeUnreported({...u,gaps:[{code}]},null),true);assert.equal(usageMayBeUnreported({...u,gaps:[{code:'UNKNOWN_ROLE'}]},null),false);assert.equal(usageMayBeUnreported({...u,observedTotals:{totalTokens:{value:10,complete:false}}},null),true);});

test('usage coverage fails closed for empty totals, missing total and invalid values',()=>{for(const observedTotals of [{},{inputTokens:{value:10,complete:true}},...[-1,NaN,Infinity,-Infinity,1.5,'10',null,undefined,Number.MAX_SAFE_INTEGER+1].map(value=>({totalTokens:{value,complete:true}})),{totalTokens:{value:0,complete:false}}])assert.equal(usageMayBeUnreported({observedTotals,gaps:[]},null),true);assert.equal(usageMayBeUnreported({observedTotals:{totalTokens:{value:0,complete:true}},gaps:[]},null),false);});

test('SIMULATED v5 fresh dispatch observes former cap and unknown without token abort',async()=>{
 const {campaignTokenLimit,createCampaignBudget}=await import('../campaign.mjs');
 for(const reported of [14000000,60000001,null]){
  const f=setup(),factory=f.services.serverFactory;delete f.m.profile.limits.maxReportedTokens;delete f.m.profile.limits.maxCampaignReportedTokens;f.m.profile.limits.tokenPolicy='observe-only';
  const cap=campaignTokenLimit(f.m.profile.limits,6);assert.equal(cap,null);const budget=createCampaignBudget(cap);
  for(const id of ['rename-1','rename-2','query-1','query-2','import-2'])budget.observe(id,{observedTotals:{totalTokens:{value:15000000,complete:true}}});
  f.services.collectUsage=async()=>({observedTotals:{totalTokens:{value:reported,complete:reported!==null},inputTokens:{value:120,complete:true},cachedInputTokens:{value:100,complete:true},outputTokens:{value:7,complete:true}},gaps:[]});
  f.services.serverFactory=options=>{const server=factory(options),original=server.runTurn.bind(server);server.runTurn=async o=>{options.onEvent({method:'thread/tokenUsage/updated',params:{threadId:o.threadId,tokenUsage:{total:{totalTokens:60000001}}}});assert.equal(o.signal.aborted,false);return original(o);};return server;};
  const r=await f.run({campaignBudget:budget});assert.equal(r.status,'PASS',r.error);assert.equal(r.observedTokens,reported);
  assert.equal(r.tokenMetrics.cachedInputTokens.value,100);assert.equal(r.tokenMetrics.outputTokens.value,7);assert.equal(budget.snapshot().limit,null);assert.equal(budget.snapshot().stopReason,null);assert.ok(budget.admit());
  if(reported===null){assert.equal(r.unreportedUsagePossible,true);assert.ok(budget.snapshot().missingReports.includes('rename-1'));}
 }
});
test('SIMULATED deadline still aborts even when v5 token counters are above old guard',async()=>{
 const f=setup(),factory=f.services.serverFactory;delete f.m.profile.limits.maxReportedTokens;delete f.m.profile.limits.maxCampaignReportedTokens;
 Object.assign(f.m.profile.limits,{tokenPolicy:'observe-only',turnMs:10});
 f.services.serverFactory=options=>{const server=factory(options);server.runTurn=async o=>{o.onAccepted({threadId:o.threadId,turnId:'deadline-observe'});options.onEvent({method:'thread/tokenUsage/updated',params:{threadId:o.threadId,tokenUsage:{total:{totalTokens:60000001}}}});assert.equal(o.signal.aborted,false);await new Promise(resolve=>o.signal.addEventListener('abort',resolve,{once:true}));return{status:'interrupted',turnId:'deadline-observe',threadId:o.threadId};};return server;};
 const r=await f.run();assert.equal(r.error,'TURN_DEADLINE');assert.equal(r.pending.turnId,'deadline-observe');
});

test('SIMULATED v5 independently exceeds former case and campaign token thresholds',async()=>{
 const {createCampaignBudget}=await import('../campaign.mjs');
 for(const [caseTotal,otherTotal] of [[14000001,0],[12000000,48000001]]){
  const f=setup(),factory=f.services.serverFactory,budget=createCampaignBudget(null);f.m.caseId='import';delete f.m.profile.limits.maxReportedTokens;delete f.m.profile.limits.maxCampaignReportedTokens;f.m.profile.limits.tokenPolicy='observe-only';
  budget.observe('query-1',{observedTotals:{totalTokens:{value:otherTotal,complete:true}}});
  f.services.collectUsage=async()=>({observedTotals:{totalTokens:{value:caseTotal,complete:true}},gaps:[]});
  f.services.serverFactory=options=>{const server=factory(options),original=server.runTurn.bind(server);server.runTurn=async o=>{options.onEvent({method:'thread/tokenUsage/updated',params:{threadId:o.threadId,tokenUsage:{total:{totalTokens:caseTotal}}}});assert.equal(o.signal.aborted,false);return original(o);};return server;};
  const result=await f.run({campaignBudget:budget});assert.equal(result.status,'PASS',result.error);assert.equal(budget.snapshot().knownReportedTokens,caseTotal+otherTotal);assert.equal(budget.snapshot().stopReason,null);
 }
});

test('SIMULATED fresh case still stops and propagates uncertain exit after a buffered event write fails',async()=>{
 const f=setup(),event=path.join(f.m.evidence,'events.jsonl');
 const uncertainty=Object.assign(Error('unknown stop'),{code:'APP_SERVER_EXIT_UNCONFIRMED'});
 let emit,stopped=0;
 f.services.serverFactory=o=>{emit=o.onEvent;return f.srv;};
 f.srv.runTurn=async({threadId})=>{
  emit({method:'item/completed',params:{threadId,turnId:'unaccepted'}});
  fs.renameSync(event,event+'.preserved');fs.mkdirSync(event);
  throw Error('simulated dispatch interrupted');
 };
 f.srv.stop=async()=>{stopped++;throw uncertainty;};
 await assert.rejects(f.run(),error=>error===uncertainty);
 assert.equal(stopped,1);assert.ok(fs.existsSync(event+'.preserved'));
});

test('SIMULATED settled unchanged checkpoint gets one real corrective turn, in any normal operation',async()=>{
 for(const operation of ['INIT','READINESS','REVIEW_PLAN','EXECUTE_SLICE','VALIDATE_SLICE','CLOSE']){
  let stalled=0;const f=setup({stall:op=>op===operation&&stalled++===0});
  f.setOp('INIT');f.m.profile.limits.maxNoProgress=1;
  const oraclePaths=new Set();
  f.services.verifyCase=async ({evidenceDir})=>{assert.ok(!oraclePaths.has(evidenceDir));oraclePaths.add(evidenceDir);return{status:'PASS'};};
  const result=await f.run();assert.equal(result.status,'PASS',result.error);
  const attempts=requests(f).filter(r=>r.stage===operation);
  assert.equal(attempts.length,2);assert.equal(attempts[0].threadId,attempts[1].threadId);
  assert.match(attempts[1].prompt,/Retomada do mesmo checkpoint/);
  assert.deepEqual(result.automaticRecovery.map(r=>r.event),['planned','dispatched','settled']);
  assert.ok(result.automaticRecovery[1].turnId);
  assert.equal(result.automaticRecovery[2].outcome,'CHECKPOINT_CHANGED');
 }
});
test('SIMULATED checkpoint recovery can make progress after several admitted turns',async()=>{
 let unchanged=0;const f=setup({stall:stage=>stage==='EXECUTE_SLICE'&&unchanged++<3});
 f.m.profile.limits.maxNoProgress=5;
 const r=await f.run();assert.equal(r.status,'PASS',r.error);
 assert.equal(r.recovery.outcome,'PASS_WITH_RECOVERY');
 const turns=requests(f).filter(x=>x.stage==='EXECUTE_SLICE');
 assert.equal(turns.length,4);assert.equal(new Set(turns.map(x=>x.threadId)).size,1);
 assert.match(turns.at(-1).prompt,/NO_OBSERVED_PROGRESS/);
 assert.equal(r.recovery.attempts.at(-1).outcome,'CHECKPOINT_CHANGED');
});
test('SIMULATED failed correction does not loop or dispatch a replacement owner',async()=>{
 const f=setup({stall:op=>op==='EXECUTE_SLICE'});const result=await f.run();
 assert.equal(result.error,'NO_PROGRESS');
 assert.equal(f.calls.filter(c=>c==='EXECUTE_SLICE').length,2);
 assert.deepEqual(result.automaticRecovery.map(r=>r.event),['planned','dispatched','settled']);
 assert.equal(result.automaticRecovery.at(-1).outcome,'NO_PROGRESS');
});
test('SIMULATED read-only wait permits progress only when authority confirms, never counts as dispatch',async()=>{
 for(const publish of [true,false]){
  const f=setup();let blocked=true,waits=0;
  f.services.inspectAuthority=()=>{const a=f.authority();if(blocked)a.current={exitCode:1,output:{code:'OWNER_UNCERTAIN'}};return a;};
  f.services.wait=async ms=>{assert.equal(ms,1000);waits++;if(publish)blocked=false;};
  const result=await f.run();assert.equal(waits,1);
  assert.equal(result.status,publish?'PASS':'BLOCKED');
  if(!publish){assert.equal(result.errorCode,'OWNER_UNCERTAIN');assert.equal(result.failure.domain,'sentinel-boundary');assert.equal(result.turns,0);}
  assert.deepEqual(result.automaticRecovery.map(r=>r.event),['planned','observed']);
  for(const file of ['result.json','result-latest.json']){
   const saved=JSON.parse(fs.readFileSync(path.join(f.m.evidence,file),'utf8'));
   assert.deepEqual(saved.correctionTimeline,result.correctionTimeline);
  }
  const [read]=result.correctionTimeline.checkpointReads;
  assert.equal(read.action,'RECHECK_AUTHORITY');
  assert.equal(read.checkpoint,result.automaticRecovery[1].checkpoint);
  assert.equal(read.outcome,result.automaticRecovery[1].outcome);
  assert.ok(result.correctionTimeline.rows.every(row=>row.action!==read.action));
 }
});
test('SIMULATED permanent guard does not dispatch or report a false retry',async()=>{
 const f=setup();f.services.inspectAuthority=()=>({...f.authority(),current:{exitCode:1,output:{code:'EVIDENCE_STALE'}}});
 f.services.wait=async()=>assert.fail('independent wait not applicable to stale proof');
 const result=await f.run();assert.equal(result.status,'BLOCKED');assert.equal(result.turns,0);
 assert.equal(result.errorCode,'EVIDENCE_STALE');assert.deepEqual(result.automaticRecovery,[]);
});
test('SIMULATED active receipt resumes exact previous coordinator or refuses unsafe next action',async()=>{
 for(const mode of ['await-same-agent','reserve-dispatch','reserve-coverage','publish','bind-same-agent-or-block']){
  const coverage=mode==='reserve-coverage',nextAction=coverage?'reserve-dispatch':mode;
  const f=setup();let ownerOpen=false,resumes=0;const run=f.srv.runTurn.bind(f.srv);
  const spec=f.authority().specPath,scope={spec,operation:'EXECUTE_SLICE',slice:'slice-01',activationId:'fixture-activation',deliveryId:'fixture-delivery',
    handleFile:path.join(f.m.tmpDir,'original-handle.json')};
  f.services.inspectAuthority=()=>{const authority=f.authority();if(ownerOpen)authority.current={exitCode:1,output:{code:'OWNER_UNCERTAIN'}};return authority;};
  f.services.nativeReceiptScope=(_m,a)=>a.current?.output?.normalHandoff?.operation==='EXECUTE_SLICE'?scope:null;
  f.services.readNativeReceipt=s=>{assert.equal(s,scope);return {rawSha256:'fixture-receipt',handleFile:scope.handleFile};};
  f.services.readNativeOwner=(_m,s)=>{assert.equal(s,scope);return{exitCode:0,output:{nextAction,phase:nextAction==='await-same-agent'?'running':coverage?'captured':'working',agentId:'same-agent',...(coverage?{testCoverageCorrection:{paths:['src/a.mjs']}}:{})}};};
  f.services.wait=async()=>{};
  f.srv.runTurn=async o=>{
   if(o.input[0].text.startsWith('Retome apenas a tentativa')){
    resumes++;
    assert.match(o.input[0].text,/original-handle\.json/);
    assert.match(o.input[0].text,/Não use begin/);
    if(coverage){
     assert.match(o.input[0].text,/primeiro implementa a correção/);
     assert.match(o.input[0].text,/capturedResponseFile oficial e o digest da mesma captura/);
     assert.match(o.input[0].text,/Não use uma transcrição local nem recopie, formate ou apare bytes/);
     assert.match(o.input[0].text,/Só depois chame reserve-dispatch/);
     assert.match(o.input[0].text,/Paths exatos da admissão nativa atual \(dados\): \["src\/a.mjs"\]/);
    }else assert.doesNotMatch(o.input[0].text,/Paths exatos da admissão/);
    ownerOpen=false;
    return run(o);
   }
   if(f.authority().current.output.normalHandoff?.operation==='EXECUTE_SLICE'){
    assert.ok(o.input[0].text.includes('--bind-wait-until '+o.deadline+'.'));
    assert.ok(o.input[0].text.includes('node <verificationHelper> verify-native --origin-file <originFile> --bind-wait-until '+o.deadline));
    assert.match(o.input[0].text,/requestFile é só para leitura separada/);
    assert.match(o.input[0].text,/verifyNativeCommand retornada pela mesma reserva.*sem remontar caminhos/);
    assert.match(o.input[0].text,/INVALID_ARGUMENTS ou ENOENT.*a verificação não iniciou.*corrija apenas a invocação uma vez/);
    assert.match(o.input[0].text,/comando exato retornar ENOENT.*preserve e pare/);
    assert.match(o.input[0].text,/ativa sem stdout é pendente/);
    if(coverage){
     assert.match(o.input[0].text,/encerre este turno antes de editar/);
     assert.match(o.input[0].text,/sem renovar o prazo original do caso nem o limite nativo/);
    }
    const r=await run(o);f.setOp('EXECUTE_SLICE');ownerOpen=true;return r;
   }
   return run(o);
  };
  const r=await f.run();
  if(nextAction==='bind-same-agent-or-block'){
   assert.equal(r.status,'BLOCKED');assert.equal(resumes,0);
   assert.ok(r.automaticRecovery.some(e=>e.event==='refused'&&e.code==='NATIVE_NEXT_ACTION_UNSAFE'));
  }else{
   assert.equal(r.status,'PASS',r.error);assert.equal(resumes,1);
   const req=requests(f).filter(row=>row.stage==='EXECUTE_SLICE');
   assert.equal(req.length,2);assert.equal(req[0].threadId,req[1].threadId);
   assert.equal(req[1].recovery.action,nextAction==='await-same-agent'?'WAIT_NATIVE_RESULT':nextAction==='publish'?'SETTLE_NATIVE_RESULT':coverage?'CORRECT_NATIVE_COVERAGE':'RESUME_NATIVE_OWNER');
   assert.ok(r.automaticRecovery.some(e=>e.event===(nextAction==='await-same-agent'?'wait-settled':nextAction==='publish'?'settlement-finished':'settled')&&e.outcome==='AUTHORITY_READABLE'));
   assert.equal(r.automaticRecovery.filter(e=>e.event==='dispatched').length,nextAction==='reserve-dispatch'?1:0);
  }
 }
});
for(const outcome of ['correctable','changed-receipt','clarification','unchanged','distinct-controller-progress'])test('SIMULATED an Initial resume can yield a distinct, bounded coverage correction: '+outcome,async()=>{
 const f=setup(),run=f.srv.runTurn.bind(f.srv);let phase='closed',corrections=0;
 const scope={spec:f.authority().specPath,operation:'EXECUTE_SLICE',slice:'slice-01',activationId:'fixture-activation',
  deliveryId:'fixture-delivery',handleFile:path.join(f.m.tmpDir,'existing-handle.json')};
 f.services.inspectAuthority=()=>{const a=f.authority();if(phase!=='closed')a.current={exitCode:1,output:{code:'OWNER_UNCERTAIN'}};return a;};
 f.services.nativeReceiptScope=(_m,a)=>a.current?.output?.normalHandoff?.operation==='EXECUTE_SLICE'?scope:null;
 f.services.readNativeReceipt=()=>({rawSha256:phase==='captured'&&outcome==='changed-receipt'?'changed':'same',handleFile:scope.handleFile});
 f.services.readNativeOwner=()=>({exitCode:0,output:{phase,nextAction:'reserve-dispatch',...(phase==='captured'?{
  testCoverageCorrection:{paths:['test/service.test.mjs']},...(outcome==='clarification'?{testCoverageClarification:{reason:'needs-clarification'}}:{}),
  ...(outcome==='distinct-controller-progress'?{responseSha256:'proof-'+corrections}:{})
 }:{})}});
 f.services.wait=async()=>{};
 f.srv.runTurn=async o=>{
  const prompt=o.input[0].text;
  if(prompt.startsWith('Retome apenas a tentativa')){
   if(phase==='working'){assert.match(prompt,/Retomada da implementação inicial/);phase='captured';}
   else{
    corrections++;assert.match(prompt,/já é o turno corretivo separado/);
    assert.match(prompt,/noVerificationCommandConfirmation e nonApplicabilityRationale, não use valores vazios/);
    assert.match(prompt,/exatamente os bytes do JSON conferido/);
    if(outcome==='correctable'||outcome==='distinct-controller-progress'&&corrections===2){phase='closed';return run(o);}
   }
   const turnId='resume-coverage-'+corrections;o.onAccepted({threadId:o.threadId,turnId});
   return {status:'completed',threadId:o.threadId,turnId};
  }
  if(f.authority().current.output.normalHandoff?.operation==='EXECUTE_SLICE'){
   const r=await run(o);f.setOp('EXECUTE_SLICE');phase='working';return r;
  }
  return run(o);
 };
 const result=await f.run();
 const planned=outcome==='distinct-controller-progress'?2:['correctable','unchanged'].includes(outcome)?1:0;
 assert.equal(result.status,['correctable','distinct-controller-progress'].includes(outcome)?'PASS':'BLOCKED',result.error);
 assert.equal(corrections,planned);
 const sent=result.automaticRecovery.filter(r=>r.event==='dispatched');
 assert.deepEqual(sent.map(r=>r.action),['RESUME_NATIVE_OWNER',...Array(planned).fill('CORRECT_NATIVE_COVERAGE')]);
 assert.equal(new Set(sent.map(r=>r.rawSha256)).size,1);
 assert.equal(new Set(sent.map(r=>r.threadId)).size,1);
});
test('SIMULATED failed exact turn retries only if transport settled and no effect changed',async()=>{
 for(const mode of ['known-clean','dirty','foreign-ack']){
  const f=setup();let failed=false;const run=f.srv.runTurn.bind(f.srv);
  f.srv.runTurn=async o=>{
   if(!failed&&f.authority().current.output.normalHandoff?.operation==='EXECUTE_SLICE'){
    failed=true;const id='failed-exact';
    o.onAccepted({threadId:o.threadId,turnId:id});
    if(mode==='dirty')fs.appendFileSync(path.join(f.m.workspace,'src/a.mjs'),'\n// effect');
    return {threadId:o.threadId,turnId:mode==='foreign-ack'?'foreign':id,status:'failed',turn:{id,status:'failed'}};
   }
   return run(o);
  };
  const result=await f.run();
  if(mode==='known-clean'){
   assert.equal(result.status,'PASS',result.error);
   assert.ok(result.automaticRecovery.some(r=>r.action==='CHECK_FAILED_TURN'&&r.event==='observed'));
   assert.ok(result.automaticRecovery.some(r=>r.action==='RETRY_CHECKPOINT'&&r.event==='dispatched'));
  }else{
   assert.equal(result.status,'BLOCKED');assert.ok(result.pending);
   assert.deepEqual(result.automaticRecovery,[]);
  }
 }
});
test('SIMULATED two empty waits still leave the full corrective retry on the same receipt',async()=>{
 const f=setup();let ownerOpen=false,waits=0,fixes=0;const run=f.srv.runTurn.bind(f.srv);
 const scope={spec:f.authority().specPath,operation:'EXECUTE_SLICE',slice:'slice-01',activationId:'fixture-activation',
  deliveryId:'fixture-delivery',handleFile:path.join(f.m.tmpDir,'existing-handle.json')};
 f.m.profile.limits.maxNoProgress=1;
 f.services.inspectAuthority=()=>{const a=f.authority();if(ownerOpen)a.current={exitCode:1,output:{code:'OWNER_UNCERTAIN'}};return a;};
 f.services.nativeReceiptScope=(_m,a)=>a.current?.output?.normalHandoff?.operation==='EXECUTE_SLICE'?scope:null;
 f.services.readNativeReceipt=()=>({rawSha256:'same-receipt',handleFile:scope.handleFile});
 f.services.readNativeOwner=()=>({exitCode:0,output:{nextAction:waits<2?'await-same-agent':'reserve-dispatch',phase:waits<2?'running':'captured',agentId:'same-agent'}});
 f.services.wait=async()=>{};
 f.srv.runTurn=async o=>{
  if(o.input[0].text.startsWith('Retome apenas a tentativa')){
   if(waits<2){
    const turnId='wait-'+(++waits);o.onAccepted({threadId:o.threadId,turnId});
    return{status:'completed',threadId:o.threadId,turnId};
   }
   fixes++;ownerOpen=false;return run(o);
  }
  if(f.authority().current.output.normalHandoff?.operation==='EXECUTE_SLICE'){
   const completed=await run(o);f.setOp('EXECUTE_SLICE');ownerOpen=true;return completed;
  }
  return run(o);
 };
 const result=await f.run();assert.equal(result.status,'PASS',result.error);
 assert.equal(waits,2);assert.equal(fixes,1);
 const deadlines=result.automaticRecovery.filter(e=>e.event==='wait-dispatched').map(e=>e.waitUntil);
 assert.equal(deadlines.length,2);assert.equal(deadlines[0],deadlines[1]);assert.ok(deadlines[0]<=f.checkpoint().deadline);
 const dispatched=result.automaticRecovery.filter(e=>e.event==='wait-dispatched'||e.event==='dispatched');
 assert.deepEqual(dispatched.map(r=>r.action),['WAIT_NATIVE_RESULT','WAIT_NATIVE_RESULT','RESUME_NATIVE_OWNER']);
 assert.equal(dispatched.filter(r=>r.event==='dispatched').length,1);
 assert.equal(new Set(dispatched.map(r=>r.threadId)).size,1);
 assert.equal(new Set(dispatched.map(r=>r.rawSha256)).size,1);
});
for(const mode of ['same-receipt','changed-receipt','unsettled'])test('SIMULATED corrective capture settles publication at most once: '+mode,async()=>{
 const f=setup(),run=f.srv.runTurn.bind(f.srv);
 const scope={spec:f.authority().specPath,operation:'EXECUTE_SLICE',slice:'slice-01',activationId:'fixture-activation',
  deliveryId:'fixture-delivery',handleFile:path.join(f.m.tmpDir,'existing-handle.json')};
 let ownerOpen=false,fixes=0,settlements=0;
 f.services.inspectAuthority=()=>{const a=f.authority();if(ownerOpen)a.current={exitCode:1,output:{code:'OWNER_UNCERTAIN'}};return a;};
 f.services.nativeReceiptScope=(_m,a)=>a.current?.output?.normalHandoff?.operation==='EXECUTE_SLICE'?scope:null;
 f.services.readNativeReceipt=()=>({rawSha256:fixes&&mode==='changed-receipt'?'foreign-receipt':'same-receipt',handleFile:scope.handleFile});
 f.services.readNativeOwner=()=>({exitCode:0,output:{phase:'captured',nextAction:fixes?'publish':'reserve-dispatch'}});
 f.services.wait=async()=>{};
 f.srv.runTurn=async o=>{
  if(o.input[0].text.startsWith('Retome apenas a tentativa')){
   assert.match(o.input[0].text,/Capture não encerra a etapa/);
   const payload=JSON.parse(o.input[0].text.split('Dados oficiais: ')[1].split('\n')[0]);
   if(payload.nextAction==='reserve-dispatch')fixes++;
   else{
    assert.equal(payload.nextAction,'publish');settlements++;
    if(mode==='same-receipt'){ownerOpen=false;return run(o);}
   }
   const turnId='corrective-native-'+fixes+'-'+settlements;o.onAccepted({threadId:o.threadId,turnId});
   return {status:'completed',threadId:o.threadId,turnId};
  }
  if(f.authority().current.output.normalHandoff?.operation==='EXECUTE_SLICE'){
   const turn=await run(o);f.setOp('EXECUTE_SLICE');ownerOpen=true;return turn;
  }
  return run(o);
 };
 const r=await f.run();
 assert.equal(r.status,mode==='same-receipt'?'PASS':'BLOCKED',r.error);
 assert.equal(fixes,1);assert.equal(settlements,mode==='changed-receipt'?0:1);
 const dispatched=r.automaticRecovery.filter(e=>e.event.endsWith('dispatched'));
 assert.deepEqual(dispatched.map(e=>e.action),['RESUME_NATIVE_OWNER',...(settlements?['SETTLE_NATIVE_RESULT']:[])]);
 assert.equal(new Set(dispatched.map(e=>e.rawSha256)).size,1);
});

for(const disposition of ['observation','no-source','ambiguous'])test('SIMULATED native conclusion routes exact evidence without spending a wait: '+disposition,async()=>{
 const f=setup(),run=f.srv.runTurn.bind(f.srv),agentId='/root/execute_check';
 const scope={spec:f.authority().specPath,operation:'EXECUTE_SLICE',slice:'slice-01',activationId:'fixture-activation',
  deliveryId:'fixture-delivery',root:f.m.tmpDir,runtime:path.join(f.m.codexHome,'controller.mjs'),handleFile:path.join(f.m.tmpDir,'existing-handle.json')};
 const literal='{"status":"TESTS_PASS"}"}';
 let emit,ownerOpen=false,sourceTurn=null;
 f.services.serverFactory=o=>{emit=o.onEvent;return f.srv;};
 f.services.inspectAuthority=()=>{const a=f.authority();if(ownerOpen)a.current={exitCode:1,output:{code:'OWNER_UNCERTAIN'}};return a;};
 f.services.nativeReceiptScope=(_m,a)=>a.current?.output?.normalHandoff?.operation==='EXECUTE_SLICE'?scope:null;
 f.services.readNativeReceipt=()=>({rawSha256:'same-receipt',handleFile:scope.handleFile});
 f.services.readNativeOwner=()=>({exitCode:0,output:{nextAction:'await-same-agent',phase:'running',agentId,captureSource:disposition==='no-source'?null:'observation'}});
 f.services.wait=async()=>{};
 f.srv.runTurn=async o=>{
  if(o.input[0].text.startsWith('Retome apenas a tentativa')){
   assert.equal(o.threadId,sourceTurn.threadId);
   assert.match(o.input[0].text,/envelope oficial já materializado/);
   const file=nativeCompletionPath(scope,{threadId:'child',turnId:'child-turn',sha256:sha256(literal)});
   assert.ok(o.input[0].text.includes("'capture-native' '--handle' '"+scope.handleFile+"' '--tool-result-file' '"+file+"'"));
   assert.doesNotMatch(o.input[0].text,/SHA-256 [a-f0-9]{64}/);
   assert.deepEqual(JSON.parse(fs.readFileSync(file)),{agentId,status:'completed',finalResponse:literal});
   ownerOpen=false;return run(o);
  }
  if(f.authority().current.output.normalHandoff?.operation==='EXECUTE_SLICE'){
   sourceTurn=await run(o);f.setOp('EXECUTE_SLICE');ownerOpen=true;
   const parent={threadId:sourceTurn.threadId,turnId:sourceTurn.turnId},child={threadId:'child',turnId:'child-turn'};
   for(const kind of ['started','completed'])emit({method:'item/completed',params:{...parent,item:{type:'subAgentActivity',agentThreadId:child.threadId,agentPath:agentId,kind}}});
   emit({method:'item/completed',params:{...child,item:{type:'agentMessage',phase:'final_answer',id:'item',text:literal}}});
   emit({method:'turn/completed',params:{threadId:child.threadId,turn:{id:child.turnId,status:'completed'}}});
   if(disposition==='ambiguous')emit({method:'turn/completed',params:{threadId:child.threadId,turn:{id:'second-child-turn',status:'completed'}}});
   return sourceTurn;
  }
  return run(o);
 };
 const res=await f.run();
 if(disposition!=='observation'){
  assert.equal(res.status,'BLOCKED');
  assert.equal(res.errorCode,disposition==='no-source'?'NATIVE_CONCLUDED_WITHOUT_CAPTURE_SOURCE':'NATIVE_CONCLUSION_UNCERTAIN');
  assert.deepEqual(res.automaticRecovery.filter(e=>e.event.endsWith('dispatched')),[]);
  if(disposition==='no-source'){
   const stored=res.automaticRecovery.find(row=>row.completion)?.completion;
   assert.deepEqual(JSON.parse(fs.readFileSync(stored.file)),{agentId,status:'completed',finalResponse:literal});
  }
  return;
 }
 assert.equal(res.status,'PASS',res.error);
 const dispatched=res.automaticRecovery.filter(e=>e.event.endsWith('dispatched'));
 assert.deepEqual(dispatched.map(e=>e.action),['SETTLE_NATIVE_RESULT']);
 assert.equal(dispatched[0].event,'settlement-dispatched');
 const proof=res.automaticRecovery.find(e=>e.completion)?.completion;
 assert.equal(proof.sha256,sha256(literal));
 assert.equal(proof.text,undefined);
});

for(const mode of ['bound','after-capture-repairs','wrong-digest','wrong-model','parent-only'])test('SIMULATED technical review returns only the same approved draft to author: '+mode,async()=>{
 let offered=false,emit;
 const success=['bound','after-capture-repairs'].includes(mode),captureFailures=mode==='after-capture-repairs'?2:0;
 const f=setup({captureFailures,stall:stage=>stage==='REVIEW_PLAN'&&!offered}),run=f.srv.runTurn.bind(f.srv);
 if(captureFailures)f.m.profile.limits.maxNoProgress=5;
 f.services.serverFactory=o=>{emit=o.onEvent;return f.srv;};
 let revised=0;
 f.services.reviseAfterIndependentReview=(_m,_spec,root,plan,verdict,quiet)=>{
  assert.equal(root,f.m.workspace+'/candidate');
  assert.equal(plan.captureSha256,f.captures[0].captureSha256);
  assert.equal(verdict.captureSha256,plan.captureSha256);
  assert.deepEqual(quiet,{providerTurnCompleted:true,transportIdle:true});
  revised++;
  return {draftRoot:f.m.workspace+'/draft'};
 };
 f.srv.runTurn=async o=>{
  const isReview=o.input[0].text.includes('REVIEW_PLAN')&&!o.threadId.startsWith('review-');
  if(!success&&offered&&isReview)offered=false;
  const r=await run(o);
  if(!isReview||offered)return r;
  offered=true;
  const parent={threadId:r.threadId,turnId:r.turnId},child={threadId:'independent-'+r.turnId,turnId:'child-turn-'+r.turnId};
  const role=f.m.profile.roles.plan_review;
  const row={type:'subAgentActivity',agentThreadId:child.threadId,agentPath:'/root/plan_review_'+(captureFailures+1),model:mode==='wrong-model'?'not-the-profile':role.model,reasoningEffort:role.effort};
  for(const kind of ['started','completed'])emit({method:'item/completed',params:{...parent,item:{...row,kind}}});
  const text=JSON.stringify({format:'stnl-bench-plan-correction-v1',decision:'REVISE_DRAFT',
   captureSha256:mode==='wrong-digest'?'sha256:'+'0'.repeat(64):f.captures[0].captureSha256,
   reason:'The approved read/write acceptance criterion is tested at the wrong boundary.'});
  emit({method:'item/completed',params:{...(mode==='parent-only'?parent:child),item:{type:'agentMessage',phase:'final_answer',id:'literal-'+r.turnId,text}}});
  emit({method:'turn/completed',params:{threadId:child.threadId,turn:{id:child.turnId,status:'completed'}}});
  return r;
 };
 const r=await f.run();
 assert.equal(r.status,success?'PASS':'BLOCKED',r.error);
 assert.equal(revised,success?1:0);
 const {planReview,finalRunbook,finalDiffReview}=r.reviewEvidence.stages;
 assert.equal(planReview.status,success?'observed':'unobserved');
 assert.deepEqual(planReview.observations.map(x=>x.captureSha256),success?[f.captures[0].captureSha256]:[]);
 assert.equal(finalRunbook.status,'unobserved');
 assert.equal(finalDiffReview.status,'unobserved');
 assert.equal(f.calls.filter(x=>x==='allocate').length,1);
 assert.equal(f.captures.length,success?2:1);
 if(success){
  assert.notEqual(f.captures[0].captureSha256,f.captures[1].captureSha256);
  assert.equal(f.calls.filter(x=>x?.approve).length,2);
  assert.match(requests(f).find(x=>x.stage==='REVIEW_PLAN'&&x.prompt.includes('agente com nome exato plan_review_'+(captureFailures+2))).prompt,/REVISE_DRAFT/);
  const plan=f.checkpoint();
  assert.equal(plan.planHistory.length,1);
  assert.equal(plan.plan.captureRepairs,captureFailures);
  assert.equal(plan.plan.reviewRepairs,1);
  assert.equal(plan.plan.corrections,captureFailures+1);
 }
});

for(const captureSource of ['observation',null])test('SIMULATED corrective child conclusion can be delivered without repeating the check: '+captureSource,async()=>{
 const f=setup(),run=f.srv.runTurn.bind(f.srv),agentId='/root/corrective';
 const scope={spec:f.authority().specPath,operation:'EXECUTE_SLICE',slice:'slice-01',activationId:'fixture-activation',
  deliveryId:'fixture-delivery',root:f.m.tmpDir,runtime:path.join(f.m.codexHome,'controller.mjs'),handleFile:path.join(f.m.tmpDir,'existing-handle.json')};
 let emit,phase='closed',count=0;
 const literal='{"result":{"status":"TESTS_PASS"}}';
 f.services.serverFactory=o=>{emit=o.onEvent;return f.srv;};
 f.services.inspectAuthority=()=>{const a=f.authority();if(phase!=='closed')a.current={exitCode:1,output:{code:'OWNER_UNCERTAIN'}};return a;};
 f.services.nativeReceiptScope=(_m,a)=>a.current?.output?.normalHandoff?.operation==='EXECUTE_SLICE'?scope:null;
 f.services.readNativeReceipt=()=>({rawSha256:'same-receipt',handleFile:scope.handleFile});
 f.services.readNativeOwner=()=>({exitCode:0,output:phase==='captured'?{phase,nextAction:'reserve-dispatch',testCoverageCorrection:{paths:['test/service.test.mjs']}}:{phase,nextAction:'await-same-agent',agentId,captureSource}});
 f.services.wait=async()=>{};
 f.srv.runTurn=async o=>{
  const prompt=o.input[0].text;
  if(prompt.startsWith('Retome apenas a tentativa')){
   if(phase==='running'){
    assert.match(prompt,/envelope oficial já materializado/);
    const file=nativeCompletionPath(scope,{threadId:'child',turnId:'child-turn',sha256:sha256(literal)});
    assert.deepEqual(JSON.parse(fs.readFileSync(file)),{agentId,status:'completed',finalResponse:literal});
    phase='closed';return run(o);
   }
   assert.match(prompt,/turno corretivo separado/);assert.equal(++count,1);
   const parent={threadId:o.threadId,turnId:'corrective-parent'},child={threadId:'child',turnId:'child-turn'};
   o.onAccepted(parent);phase='running';
   for(const kind of ['started','completed'])emit({method:'item/completed',params:{...parent,item:{type:'subAgentActivity',agentThreadId:child.threadId,agentPath:agentId,kind}}});
   emit({method:'item/completed',params:{...child,item:{type:'agentMessage',phase:'final_answer',id:'final-corrective',text:literal}}});
   emit({method:'turn/completed',params:{threadId:child.threadId,turn:{id:child.turnId,status:'completed'}}});
   return {status:'completed',...parent};
  }
  if(f.authority().current.output.normalHandoff?.operation==='EXECUTE_SLICE'){
   const result=await run(o);f.setOp('EXECUTE_SLICE');phase='captured';return result;
  }
  return run(o);
 };
 const r=await f.run();
 assert.equal(count,1);assert.equal(r.status,captureSource?'PASS':'BLOCKED',r.error);
 const actions=r.automaticRecovery.filter(row=>row.event.endsWith('dispatched')).map(row=>row.action);
 assert.deepEqual(actions,captureSource?['CORRECT_NATIVE_COVERAGE','SETTLE_NATIVE_RESULT']:['CORRECT_NATIVE_COVERAGE']);
});

test('SIMULATED exact quiet deadline retries once on the same untouched checkpoint',async()=>{
 for(const mode of ['unchanged','changed','foreign','uncertain','completed-race']){
  const f=setup(),run=f.srv.runTurn.bind(f.srv);f.setOp('INIT');
  f.m.tmpDir=fs.mkdtempSync(path.join(path.dirname(f.m.workspace),'deadline-scratch-'));f.m.profile.limits.turnMs=20;
  let offered=0;
  f.srv.runTurn=async o=>{
   if(f.authority().lifecycle!==null||offered++)return run(o);
   const id='exact-init';o.onAccepted({threadId:o.threadId,turnId:id});
   await new Promise(resolve=>{if(o.signal.aborted)return resolve();o.signal.addEventListener('abort',resolve,{once:true});});
   if(o.maySettleDeadline?.()&&mode!=='uncertain')o.timing.deadlineSettlement=mode==='completed-race'?'provider-completed':'provider-interrupted-quiet';
   if(mode==='changed')fs.writeFileSync(path.join(f.m.tmpDir,'partial'), 'effect');
   const status=mode==='completed-race'&&o.timing.deadlineSettlement?'completed':'interrupted';
   if(status==='completed')f.setOp('READINESS');
   return {threadId:o.threadId,turnId:mode==='foreign'?'other':id,status,turn:{id,status}};
  };
  const before=Date.now(),r=await f.run();
  const initial=requests(f).filter(x=>x.stage==='INIT');
  if(mode==='unchanged'){
   assert.equal(r.status,'PASS',r.error);assert.equal(initial.length,2);
   assert.equal(initial[0].threadId,initial[1].threadId);
   assert.ok(r.automaticRecovery.some(x=>x.code==='EXACT_QUIET_TURN_DEADLINE'));
   assert.equal(r.automaticRecovery.filter(x=>x.action==='RETRY_CHECKPOINT'&&x.event==='dispatched').length,1);
  }else if(mode==='completed-race'){
   assert.equal(r.status,'PASS',r.error);assert.equal(initial.length,1);
   assert.ok(!r.automaticRecovery.some(x=>x.action==='RETRY_CHECKPOINT'));
  }else{
   assert.equal(r.errorCode,'TURN_DEADLINE');assert.equal(initial.length,1);assert.ok(r.pending);
  }
  assert.ok(f.checkpoint().deadline<=before+60100,mode);
 }
});

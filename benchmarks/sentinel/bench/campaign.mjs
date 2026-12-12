import{resolveCaseProfile}from'./case-profile.mjs';
import{buildTrajectoryReport}from'./trajectory-report.mjs';
import{buildCorrectionTimeline}from'./correction-timeline.mjs';
import{campaignReviewEvidence}from'./review-evidence.mjs';
import{collectRunnerContractProof}from'./runner-contract-proof.mjs';
import{environmentPreflight}from'./environment-preflight.mjs';
import{admitOfficial}from'./qualification.mjs';
import{verifyQualificationEvidence}from'./qualification-store.mjs';
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath}from'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import{UsageBudgetMonitor}from'./budget-monitor.mjs';
import{collectCommunicationProof}from'./communication-proof.mjs';
import{buildCycleReport,toCycleCsv}from'./cycle-report.mjs';
import{renderReport}from'./report.mjs';
import{recoveryAccounting}from'./recovery-accounting.mjs';
import{classifyFailure,assessHarnessObservation,failureObservation,nativeRejectionObservation}from'./failures.mjs';
import{Ledger,atomicJson,writeOnce,treeHashes,digest,safeId,validateProfile,budgetDecision,acquireLock,classifyMeasurement,confined,sha256}from'./core.mjs';
import{materializeSourceSnapshot}from'./source-snapshot.mjs';
import{runPool}from'./pool.mjs';
import{semanticFingerprint,trajectoryProductHashes}from'./checkpoint-fingerprint.mjs';
export {semanticFingerprint,trajectoryProductHashes} from './checkpoint-fingerprint.mjs';
import{readApplyFindings}from'./apply-findings-read.mjs';
import{readPriorProof}from'./prior-proof.mjs';
import{nativeReceiptScope,readNativeReceipt,readNativeSuccessor,assertFreshNativeSuccessor}from'./native-operation-receipt.mjs';
import{boundedReviewReadInstruction}from'./review-page.mjs';
import{stageObservedBind}from'./native-observed-bind.mjs';
import{nativeCompletionPath,observeNativeConclusion,selectNativeCompletion,stageNativeCompletion}from'./native-completion.mjs';
import{planReviewCorrection}from'./plan-review-correction.mjs';
import{prepareCase,configureRunner}from'./prepare.mjs';import{AppServer}from'./app-server.mjs';import{CASES,verifyCase}from'./scenarios.mjs';import{collectUsage}from'./telemetry.mjs';
import{inspectAuthority,nextOperation,allocatePlan,capturePlan,isEditableDraftCaptureError,recoverUncapturedDraft,reviseRejectedPlan,reviseAfterIndependentReview,approvePlan,stagePrompt,nativeBindPrompt,nativeInitialWorkPrompt,nativeCoverageRepairPrompt,NATIVE_AUXILIARY_FINAL,planApproverPrompt,bindPlanVerdict,readPlanApproverVerdict,runtime}from'./workflow.mjs';
const MAX_PENDING_RESULT_MS=5*60_000;
const checkpointLimit=limits=>Math.max(2,limits.maxNoProgress);
// Keep typed counters for reporting, separate from the repeated-obstacle policy.
const captureRepairs=plan=>plan.captureRepairs??plan.corrections??0;
const reviewRepairs=plan=>plan.reviewRepairs??plan.corrections??0;
function nextPlanDraft(plan,draftRoot,feedback){
 return {candidateExecutionRoot:plan.candidateExecutionRoot,draftRoot,phase:'AUTHOR',feedback,
  corrections:(plan.corrections??0)+1,captureRepairs:captureRepairs(plan),reviewRepairs:reviewRepairs(plan)+1,obstacle:plan.obstacle};
}
export const BASE=fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'));
// Field completeness covers collected response records, not exhaustive consumption.
export function usageMayBeUnreported(usage,pending){
 if(pending||!usage?.observedTotals||!Array.isArray(usage.gaps))return true;
 const total=usage.observedTotals.totalTokens;if(!total||total.complete!==true||!Number.isSafeInteger(total.value)||total.value<0)return true;
 const coverageGaps=new Set(['IN_FLIGHT_OR_UNFLUSHED_USAGE_NOT_OBSERVABLE','NO_RESPONSE_USAGE','PARTIAL_TRAILING_LINE','INVALID_JSON','RESPONSE_IDENTITY_MISSING','CONFLICTING_USAGE','UNRELATED_OR_UNLINKED_RESPONSES_EXCLUDED']);
 return usage.gaps.some(g=>coverageGaps.has(g?.code))||Object.values(usage.observedTotals).some(metric=>metric?.complete!==true);
}
export const ADAPTER_PROTOCOL='sentinel-app-server-public-v1';
export const implementationHashes=(root=path.join(BASE,'bench'))=>treeHashes(root,{exclude:['profiles','cases','test','README.md']});
export function campaignIdentity(profile,sourceRoot=path.join(BASE,'source')){return{engine:digest(implementationHashes()),fixture:digest(treeHashes(path.join(BASE,'fixtures/todo'))),scenarioOracle:digest({cases:CASES,oracles:treeHashes(path.join(BASE,'bench/cases'))}),source:digest(treeHashes(sourceRoot)),profile:digest(profile),concurrency:profile.concurrency,cliVersion:profile.cliVersion,sentinelRevision:profile.sentinelRevision,contextPolicy:profile.contextPolicy??'stage',adapterProtocol:ADAPTER_PROTOCOL};}
const roleRules=[{role:'plan_review',agentNamePrefix:'plan_review'},{role:'execute_check',agentNamePrefix:'execute_check'},{role:'formal_validate',agentNamePrefix:'formal_validate'}];
export function validateModels(roles,listing){const available=new Set((listing?.data??[]).flatMap(item=>[item.model,item.id]).filter(v=>typeof v==='string'));for(const [role,config]of Object.entries(roles)){if(!available.has(config.model))throw Error(`MODEL_UNAVAILABLE_${role}: ${config.model}`);const item=listing.data.find(x=>x.model===config.model||x.id===config.model);if(Array.isArray(item.supportedReasoningEfforts)&&!item.supportedReasoningEfforts.some(x=>x.reasoningEffort===config.effort))throw Error(`EFFORT_UNAVAILABLE_${role}: ${config.effort}`);}return true;}
export function effectiveThread(response){return {threadId:response.thread?.id??null,...Object.fromEntries(['model','modelProvider','reasoningEffort','cwd','approvalPolicy','sandbox'].map(k=>[k,response[k]??null]))};}
/** Provider acknowledgement must match before a role may dispatch any model turn. */
export function assertEffectiveThread(response,{model,effort,cwd,sandbox,tmpDir=null}){
 const actual=effectiveThread(response),mismatches=[];
 for(const [name,expected]of Object.entries({model,reasoningEffort:effort,cwd,approvalPolicy:'never'}))if(actual[name]!==expected)mismatches.push(name);
 if(typeof actual.threadId!=='string'||!actual.threadId)mismatches.push('threadId');
 if(actual.sandbox?.type!==sandbox)mismatches.push('sandbox.type');
 if(actual.sandbox?.networkAccess!==false)mismatches.push('sandbox.networkAccess');
 if(sandbox==='workspaceWrite'&&actual.sandbox?.excludeSlashTmp!==true)mismatches.push('sandbox.excludeSlashTmp');
 const writable=actual.sandbox?.writableRoots;
 if(sandbox==='workspaceWrite'){
  const allowed=[cwd,...(tmpDir?[tmpDir]:[])];
  if(!Array.isArray(writable)||writable.some(root=>typeof root!=='string'||!path.isAbsolute(root)||!allowed.some(base=>{try{return confined(base,root)===path.resolve(root);}catch{return false;}})))mismatches.push('sandbox.writableRoots');
 }else if(sandbox==='readOnly'&&writable!==undefined&&(!Array.isArray(writable)||writable.length))mismatches.push('sandbox.writableRoots');
 if(mismatches.length)throw Error('EFFECTIVE_THREAD_MISMATCH:'+mismatches.join(','));return actual;
}
/** Context is bound to accepted thread/turn identities, never the latest phase. */
export function eventContextRegistry(write) {
 const accepted=new Map(); let pending=null; const buffered=[];
 const key=(threadId,turnId)=>JSON.stringify([threadId,turnId]);
 const ids=p=>({threadId:p.params?.threadId,turnId:p.params?.turnId??p.params?.turn?.id});
 const emit=(payload,context={})=>write({at:new Date().toISOString(),context,payload});
 return {
  begin(threadId,context){pending={threadId,context};},
  event(payload){const {threadId,turnId}=ids(payload),context=accepted.get(key(threadId,turnId));if(context)return emit(payload,context);if(pending&&threadId===pending.threadId&&turnId){buffered.push(payload);return;}emit(payload);},
  accept({threadId,turnId}){if(!pending||threadId!==pending.threadId)throw Error('context acceptance identity mismatch');accepted.set(key(threadId,turnId),pending.context);emit({method:'benchmark/dispatch',params:{threadId,turnId}},pending.context);for(const payload of buffered.splice(0)){const p=ids(payload);emit(payload,accepted.get(key(p.threadId,p.turnId))??{});}pending=null;},
  finish(){for(const payload of buffered.splice(0))emit(payload);pending=null;}
 };
}
export function observedBudgetTokens(usage,completedTurns){const value=usage?.observedTotals?.totalTokens?.value;if(Number.isSafeInteger(value)&&value>=0)return value;if(completedTurns>0)throw Error('BLOCKED_TELEMETRY_NO_REPORTED_TOTAL');return 0;}
export function admitDeadline(deadline){if(!Number.isFinite(deadline)||Date.now()>=deadline)throw Error('DEADLINE');}
export async function durableEffect({state,ledger,save,evidence,deadline},name,args,action){
 admitDeadline(deadline);if(state.pendingEffect)throw Error('UNSETTLED_EFFECT');
 const index=(state.effects??0)+1;state.effects=index;state.pendingEffect={index,name,args};ledger.append('effect-intent',state.pendingEffect);save();
 const result=await action();writeOnce(path.join(evidence,`effect-${index}-result.json`),{name,result});ledger.append('effect-result',{index,name,result});state.lastEffect={index,name,result};state.pendingEffect=null;save();admitDeadline(deadline);return result;
}
/** Latest cumulative observations replace prior snapshots; unknown is never fabricated as zero. */
export function turnDeadlineFor(now,activeDeadline,turnMs){return Math.min(activeDeadline,now+turnMs);}
export function campaignTokenLimit(limits,count){return limits.tokenPolicy==='observe-only'?null:limits.maxCampaignReportedTokens??limits.maxReportedTokens*count;}
export function createCampaignBudget(limit){
 if(limit!==null&&(!Number.isSafeInteger(limit)||limit<=0))throw Error('invalid campaign token limit');
 const cells=new Map(),restoreGaps=[];let stopReason=null,restored=false;
 const snapshot=()=>({limit,...(limit===null?{policy:'observe-only'}:{}),...(restored?{restoreProvenance:'structural-summary-observations-not-authenticated',restoreGaps:[...restoreGaps]}:{}),knownReportedTokens:[...cells.values()].reduce((n,c)=>n+(c.lastKnown??0),0),missingReports:[...cells].filter(([,c])=>c.latest===null).map(([id])=>id),partialReports:[...cells].filter(([,c])=>c.complete===false).map(([id])=>id),cells:Object.fromEntries(cells),stopReason,hardCap:false,observationDelayed:true});
 return {
  register(id){if(!cells.has(id))cells.set(id,{latest:null,lastKnown:null,complete:false});},
  noteRestore(gap=null){restored=true;if(gap)restoreGaps.push(gap);},
  restoreObservation(id,entry){
   const {latest,lastKnown,complete}=entry??{};
   if(limit!==null||![latest,lastKnown].every(n=>n===null||Number.isSafeInteger(n)&&n>=0)||latest!==null&&latest!==lastKnown||typeof complete!=='boolean'||latest===null&&complete)return false;
   cells.set(id,{latest,lastKnown,complete});return true;
  },
  observe(id,usage){this.register(id);const metric=usage?.observedTotals?.totalTokens,value=metric?.value;const known=Number.isSafeInteger(value)&&value>=0;const previous=cells.get(id);cells.set(id,{latest:known?value:null,lastKnown:known?value:previous.lastKnown,complete:known&&metric.complete===true});if(limit!==null&&snapshot().knownReportedTokens>=limit)stopReason='CAMPAIGN_OBSERVED_TOKEN_LIMIT';return snapshot();},
  admit(){if(limit!==null&&snapshot().knownReportedTokens>=limit)stopReason='CAMPAIGN_OBSERVED_TOKEN_LIMIT';return stopReason===null;},
  snapshot
 };
}
export async function executeCase({manifest:m,campaignDeadline,requirements,campaignBudget,providerWindows=null,resumeState=null,resumeAuthorization=null,services={}}){
 const api={serverFactory:options=>new AppServer(options),collectUsage,inspectAuthority,verifyCase,allocatePlan,capturePlan,recoverUncapturedDraft,reviseRejectedPlan,reviseAfterIndependentReview,approvePlan,configureRunner,readApplyFindings,readPriorProof,nativeReceiptScope,readNativeReceipt,readNativeOwner:(m,scope)=>runtime(m,scope.operation==='VALIDATE_SLICE'?'stnl-slice-quality-manager':'stnl-slice-executor','execution-current-operation.mjs',['resume','--handle',scope.handleFile]),inspectEvidence:(m,spec,id)=>{
  const result=runtime(m,'stnl-slice-executor','execution-current-operation.mjs',['inspect-evidence','--spec-path',spec,'--delivery-id',id]);
  if(result.exitCode!==0)throw Object.assign(Error(result.output?.reason??'Evidence inspection failed'),{code:result.output?.code});
  return result.output;
 },wait,...services};
 validateProfile(m.profile);const contextPolicy=m.profile.contextPolicy??'stage';
 const resuming=resumeState!==null;
 if(resuming&&resumeState.plan?.phase==='CAPTURED')throw Error('RESUME_CAPTURED_APPROVAL_NOT_AUTHORIZED');
 if(resuming&&(resumeState.contextPolicy??'persistent')!==contextPolicy)throw Error('RESUME_CONTEXT_POLICY_MISMATCH');
 if(resuming&&contextPolicy==='stage'&&(!resumeState.stageThreads||typeof resumeState.stageThreads!=='object'||Array.isArray(resumeState.stageThreads)))throw Error('RESUME_STAGE_THREADS_MISSING');
 if(resuming){if(resumeState.pending!=null||resumeState.pendingEffect!=null)throw Error('RESUME_UNSETTLED_EFFECT_OR_TURN');if(!resumeState.threadId||!Number.isFinite(resumeState.deadline)||!Number.isFinite(resumeState.startedAt)||!['turns','completedTurns','unchanged'].every(k=>Number.isSafeInteger(resumeState[k])&&resumeState[k]>=0)||!Array.isArray(resumeState.roots))throw Error('RESUME_CHECKPOINT_INVALID');}
 if(!Number.isFinite(campaignDeadline))throw Error('CAMPAIGN_DEADLINE_REQUIRED');
 const budgetCell=`${m.caseId}-${m.repetition}`;campaignBudget?.register(budgetCell);
 const stateFile=path.join(m.evidence,'checkpoint.json'),ledger=new Ledger(path.join(m.evidence,'ledger.jsonl')),eventsFile=path.join(m.evidence,'events.jsonl');
 const readRecordedEvents=()=>fs.readFileSync(eventsFile,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
 if(resuming){if(!fs.existsSync(eventsFile))throw Error('RESUME_EVENT_HISTORY_MISSING');const text=fs.readFileSync(eventsFile,'utf8');if(text&&!text.endsWith('\n'))throw Error('RESUME_EVENT_HISTORY_TRUNCATED');}else fs.writeFileSync(eventsFile,'',{flag:'wx'});
 const state=resuming?structuredClone(resumeState):{status:'RUNNING',startedAt:Date.now(),deadline:Math.min(campaignDeadline,Date.now()+m.profile.limits.caseMs),campaignDeadline,turns:0,completedTurns:0,unchanged:0,pending:null,pendingEffect:null,threadId:null,plan:null,contextPolicy,stageThreads:{},threadOpenings:0};
 state.contextPolicy=contextPolicy;state.stageThreads??={};state.threadOpenings??=0;
 const roots=structuredClone(state.roots??[]);
 campaignDeadline=Math.min(campaignDeadline,state.campaignDeadline??state.deadline);
 const activeDeadline=Math.min(state.deadline,campaignDeadline);
 const recoveryIndex=resuming?(state.recoveryCount??0)+1:0,suffix=resuming?`-recovery-${recoveryIndex}`:'';
 if(resuming){state.recoveryHistory??=[];state.recoveryHistory.push({index:recoveryIndex,previousStatus:state.status,error:state.error??null,finishedAt:state.finishedAt??null,resumedAt:Date.now()});state.recoveryCount=recoveryIndex;state.status='RUNNING';delete state.error;delete state.errorCode;delete state.errorOperation;delete state.stopReason;delete state.finishedAt;delete state.telemetryError;}
 m={...m,deadline:activeDeadline};const save=()=>atomicJson(stateFile,{...state,roots});save();
 const assertCapture=()=>{const p=state.plan;if(!p?.captureSha256||!p.snapshotPath)throw Error('PLAN_CAPTURE_BINDING_MISSING');const bytes=fs.readFileSync(confined(m.workspace,p.snapshotPath));if('sha256:'+sha256(bytes)!==p.captureSha256||p.snapshot&&digest(JSON.parse(bytes))!==digest(p.snapshot))throw Error('PLAN_CAPTURE_CHANGED');if(['APPROVED','REVIEWED'].includes(p.phase)&&(p.approvedCaptureSha256!==p.captureSha256||!p.approvalResult))throw Error('PLAN_APPROVAL_BINDING_MISSING');};
 const contexts=eventContextRegistry(row=>{fs.appendFileSync(eventsFile,JSON.stringify(row)+'\n');ledger.append('provider-event',row);});
 let activeAbort=null,activeStopReason=null;const observedFailures=[],nativeCompletionEvents=[];const observeOnly=m.profile.limits.tokenPolicy==='observe-only';const monitor=new UsageBudgetMonitor({limit:observeOnly?null:m.profile.limits.maxReportedTokens,onLimit:()=>{if(activeAbort){activeStopReason??='OBSERVED_TOKEN_LIMIT';activeAbort.abort();}}});
 const server=api.serverFactory({cli:m.profile.cli,cwd:m.workspace,home:m.codexHome,tmpDir:m.tmpDir,onEvent:payload=>{contexts.event(payload);monitor.observe(payload);
  const item=payload.params?.item;
  if(payload.method==='turn/completed'||payload.method==='item/completed'&&(item?.type==='subAgentActivity'||item?.type==='agentMessage'&&item.phase==='final_answer'))nativeCompletionEvents.push(payload);
  const observation=failureObservation(payload);if(observation)observedFailures.push(observation);const rejection=nativeRejectionObservation(payload);if(rejection){state.nativeRejections??=[];if(state.nativeRejections.length<64&&!state.nativeRejections.some(previous=>previous.threadId===rejection.threadId&&previous.turnId===rejection.turnId&&previous.itemId===rejection.itemId)){state.nativeRejections.push(rejection);ledger.append('native-rejection-observed',rejection);}}}});
 let usage=null,oracle=null,closedObserved=false,completeProof=state.preCloseComplete??null,lastPreCloseCheckpoint=null;
 const noteRecovery=(event,data)=>{ledger.append('recovery-'+event,data);state.automaticRecovery??=[];state.automaticRecovery.push({event,...data});save();};
 const recordPlanObstacle=(source,reason,code)=>{
  const signature=digest({source,reason,code});
  const previous=state.plan.obstacle,occurrences=previous?.signature===signature?previous.occurrences+1:1;
  const limit=checkpointLimit(m.profile.limits);
  state.plan.obstacle={signature,occurrences,source,code};
  const feedback={action:'CORRECT_PLAN',source,code,checkpoint:semanticFingerprint(m.workspace,authorityNow()),obstacle:signature,occurrences,limit};
  noteRecovery('observed',feedback);
  return {permitted:occurrences<limit,feedback};
 };
 const effect=(name,args,action)=>durableEffect({state,ledger,save,evidence:m.evidence,deadline:activeDeadline},name,args,action);
 async function measure(){const threadConfigurations=fs.readdirSync(m.evidence).filter(name=>/^(coordinator|plan-approver)-thread-effective.*\.json$/.test(name)).map(name=>{const file=confined(m.evidence,name),bytes=fs.readFileSync(file);return{...JSON.parse(bytes),source:{file,sha256:sha256(bytes),kind:'observed-app-server-thread-configuration'}};});usage=await api.collectUsage({roleAuthority:'native',authorizedTempRoots:[m.tmpDir],observedBindHelper:m.engineRoot?path.join(m.engineRoot,'native-observed-bind.mjs'):null,threadConfigurations,sessionRoot:path.join(m.codexHome,'sessions'),eventFiles:[eventsFile],rootThreads:roots,roleRules,expectedProfile:{roles:Object.fromEntries(Object.entries(m.profile.roles).map(([role,config])=>[role,{...config,sandbox:role==='plan_approver'?'read-only':'workspace-write',approval:'never',network:false}]))}});usage.observedAt=new Date().toISOString();usage.freshness={collectedAt:usage.observedAt,refreshPolicy:'between-turns-and-finalization',inFlightUsageMayBeMissing:true,hardTokenCap:false};atomicJson(path.join(m.evidence,'usage.json'),usage);if(campaignBudget)atomicJson(path.join(m.evidence,'campaign-budget-observed.json'),campaignBudget.observe(budgetCell,usage));}
 const authorityNow=()=>{admitDeadline(activeDeadline);const a=api.inspectAuthority(m);admitDeadline(activeDeadline);return a;};
 const unchangedLocalBytes=()=>{
  try{return digest({workspace:treeHashes(m.workspace),scratch:treeHashes(m.tmpDir)});}catch{return null;}
 };
 async function oracleAt(name){admitDeadline(activeDeadline);const r=await api.verifyCase({caseId:m.caseId,workspace:m.workspace,evidenceDir:path.join(m.evidence,name+suffix),deadline:activeDeadline,engineRoot:m.engineRoot});admitDeadline(activeDeadline);return r;}
 const loadedStageThreads=new Set();
 async function ensureStageThread(stage,authority){
  if(contextPolicy==='persistent')return{threadId:state.threadId,role:'coordinator'};
  const slice=['EXECUTE_SLICE','APPLY_FINDINGS','VALIDATE_SLICE'].includes(stage)?authority.current?.output?.normalHandoff?.slice:null;
  if(['EXECUTE_SLICE','APPLY_FINDINGS','VALIDATE_SLICE'].includes(stage)&&(typeof slice!=='string'||!slice))throw Error('STAGE_SLICE_IDENTITY_MISSING');
  const key=JSON.stringify([stage,slice]),role=m.profile.stageRoles?.[stage]??'coordinator',requested=m.profile.roles[role];
  let entry=state.stageThreads[key];
  if(entry&&(entry.role!==role||entry.model!==requested.model||entry.effort!==requested.effort||entry.cwd!==m.workspace||entry.stage!==stage||entry.slice!==slice||!entry.threadId))throw Error('STAGE_THREAD_CONFIGURATION_MISMATCH');
  if(entry&&!roots.some(r=>r.threadId===entry.threadId&&r.role===role&&r.stage===stage&&r.slice===slice))throw Error('STAGE_ROOT_HISTORY_MISSING');
  if(!entry||!loadedStageThreads.has(entry.threadId)){
   admitDeadline(activeDeadline);const opening=++state.threadOpenings;save();
   const options={model:requested.model,config:{model_reasoning_effort:requested.effort},sandbox:'workspace-write'};
   const ack=entry?await server.resumeThread({...options,threadId:entry.threadId}):await server.startThread(options);
   writeOnce(path.join(m.evidence,`coordinator-thread-effective-stage-${opening}.json`),{...effectiveThread(ack),stage,slice,role,contextPolicy});
   assertEffectiveThread(ack,{...requested,cwd:m.workspace,sandbox:'workspaceWrite',tmpDir:m.tmpDir});
   if(entry&&ack.thread.id!==entry.threadId)throw Error('RESUME_STAGE_THREAD_IDENTITY_MISMATCH');
   if(!entry){if(roots.some(r=>r.threadId===ack.thread.id))throw Error('STAGE_THREAD_ID_REUSED');entry={threadId:ack.thread.id,role,model:requested.model,effort:requested.effort,cwd:m.workspace,stage,slice};state.stageThreads[key]=entry;roots.push({threadId:entry.threadId,caseId:m.caseId,role,stage,slice});}
   loadedStageThreads.add(entry.threadId);
  }
  state.threadId=entry.threadId;save();return entry;
 }
 async function turn(stage,prompt,role='coordinator',threadId=null,captureSha256=null,retry=null,stageInput=null,revalidate=null,allowFailedCheckpoint=false){
  const nativeRetry=['RESUME_NATIVE_OWNER','CORRECT_NATIVE_COVERAGE','SETTLE_NATIVE_RESULT','WAIT_NATIVE_RESULT'].includes(retry?.action);
  const coordinated=threadId===null||nativeRetry;
  await measure();if(campaignBudget&&!campaignBudget.admit())throw Error('CAMPAIGN_OBSERVED_TOKEN_LIMIT');const reportedTokens=observeOnly?null:observedBudgetTokens(usage,state.completedTurns);
  const o={campaignDeadline,caseDeadline:activeDeadline,turns:state.turns,unchanged:state.unchanged,reportedTokens};
  const limits=retry?.action==='RETRY_CHECKPOINT'?{...m.profile.limits,maxNoProgress:checkpointLimit(m.profile.limits)}:m.profile.limits;
  const decision=budgetDecision(o,limits);
  if(decision!=='ALLOW'&&!(decision==='NO_PROGRESS'&&retry&&retry.action!=='RETRY_CHECKPOINT'&&
     budgetDecision({...o,unchanged:0},limits)==='ALLOW'))throw Error(decision);
  const authorityBefore=authorityNow();
  if(retry&&(semanticFingerprint(m.workspace,authorityBefore)!==retry.checkpoint||(!nativeRetry&&nextOperation(authorityBefore)!==retry.authorityOperation)))throw Error('RECOVERY_CHECKPOINT_CHANGED');
  if(retry?.feedback?.localBytes&&unchangedLocalBytes()!==retry.feedback.localBytes)throw Error('RECOVERY_CHECKPOINT_CHANGED');
  if(nativeRetry){
   if(authorityBefore.current?.output?.code!=='OWNER_UNCERTAIN'||!roots.some(root=>root.threadId===threadId&&root.role===role&&(contextPolicy==='persistent'||root.stage===stage&&root.slice===retry.slice)))throw Error('RECOVERY_OWNER_BINDING_CHANGED');
  }else if(coordinated){const selected=await ensureStageThread(stage,authorityBefore);threadId=selected.threadId;role=selected.role;}
  if(stageInput&&!nativeRetry){
   const fresh=authorityNow(),current=fresh.current?.output;
   if(nextOperation(fresh)!==stage||fresh.specPath!==authorityBefore.specPath||
      current?.activationId!==stageInput.activationId||
      current.normalHandoff?.slice!==stageInput.slice||current.normalHandoff?.deliveryId!==stageInput.deliveryId||
      current.deliveries?.find(row=>row.deliveryId===stageInput.deliveryId)?.evidenceSha256!==stageInput.evidenceSha256)
    throw Error('STAGE_INPUT_BINDING_CHANGED');
  }
  if(revalidate){revalidate();admitDeadline(activeDeadline);}
  const productBefore=coordinated?trajectoryProductHashes(m.workspace):null;const before=semanticFingerprint(m.workspace,authorityBefore),context={caseId:m.caseId,stage,role,slice:nativeRetry?retry.slice:authorityBefore.current?.output?.normalHandoff?.slice??null,contextPolicy};const index=++state.turns;
  // The only scope with complete local byte evidence so far is a
  // coordinator with no lifecycle, draft, owner, or durable side effect.
  const localBytes=allowFailedCheckpoint&&coordinated&&!nativeRetry&&!state.pending&&!state.pendingEffect&&!state.plan&&
   !captureSha256&&authorityBefore.lifecycle===null&&authorityBefore.current===null?unchangedLocalBytes():null;
  const scheduledAt=Date.now(),turnDeadline=Math.min(turnDeadlineFor(scheduledAt,activeDeadline,m.profile.limits.turnMs),retry?.waitUntil??Infinity);
  if(coordinated&&['EXECUTE_SLICE','APPLY_FINDINGS'].includes(stage))prompt+='\n'+NATIVE_AUXILIARY_FINAL+'\n';
  if(coordinated&&m.engineRoot&&['EXECUTE_SLICE','APPLY_FINDINGS','VALIDATE_SLICE'].includes(stage))
   prompt+='\nNo despacho inicial ou corretivo, passe ao próprio filho: '+boundedReviewReadInstruction(m.engineRoot)+'\n';
  if(coordinated&&!m.nativeHandoffAlias&&['EXECUTE_SLICE','APPLY_FINDINGS','VALIDATE_SLICE'].includes(stage))
   prompt+='\nSe esta ação autorizar despacho nativo, passe ao filho este limite fixo na chamada única com a forma exata node <verificationHelper> verify-native --origin-file <originFile> --bind-wait-until '+turnDeadline+'. Use a linha verifyNativeCommand retornada pela mesma reserva: copie-a inteira, sem remontar caminhos, acrescente apenas --bind-wait-until com o número acima e repasse a linha pronta, literalmente, como comando para o filho. requestFile é só para leitura separada. Diga ao filho: se INVALID_ARGUMENTS ou ENOENT comprovar que a chamada digitada divergiu dessa linha e a verificação não iniciou, corrija apenas a invocação uma vez no mesmo turno, usando a linha literal e o prazo original; não repita receita. Se o comando exato retornar ENOENT, ou houver recusa de permissão ou autoridade, preserve e pare. O helper só espera o vínculo oficial já reservado, até esse prazo e nunca mais que 12 minutos. Não espere para vincular, não dispare outro filho e não renove o prazo. Sessão de comando ainda ativa sem stdout é pendente: aguarde a saída final na mesma sessão, nunca conclua BLOCKED só porque ainda não saiu; não reexecute. Enquanto só aguarda bind, não há receita iniciada nem falha de teste.\n';
  if(coordinated&&m.engineRoot&&['EXECUTE_SLICE','APPLY_FINDINGS','VALIDATE_SLICE'].includes(stage)){
   const bindingScope=api.nativeReceiptScope(m,nativeRetry?state.trajectorySnapshots?.find(row=>row.index===retry.sourceIndex)?.beforeAuthority??authorityBefore:authorityBefore);
   if(bindingScope?.workspace&&bindingScope.operation===stage){
    const commands=stageObservedBind(m,bindingScope,eventsFile,threadId,turnDeadline,index);
    if(m.nativeHandoffAlias)prompt+='\nPara o filho independente da reserva spawn-and-bind: depois das leituras obrigatórias, execute a receita autorizada uma vez na raiz com node ../native-handoff.mjs verify-native, sem argumentos extras. A chamada usa o origin já vinculado e o prazo original. Não acrescente --origin-file nem --bind-wait-until. Se a chamada misturada tiver recebido OBSERVED_HANDOFF_ALIAS_ARGS por argumento extra na raiz, o runtime nem iniciou: corrija só a invocação, uma vez no mesmo filho, reserva e prazo, com o comando curto literal sem flags. Não repita se a receita iniciou ou se houver recusa real de autoridade. Se request trouxer correctiveEvidenceInstruction, siga-a para a evidência da rodada anterior. Não copie caminhos, não chame o runtime diretamente e não execute outra receita. Se OBSERVED_READ_PENDING ocorrer antes de iniciar o runtime, aguarde brevemente a observação do mesmo filho e repita apenas essa chamada pendente no prazo original. Se a sessão de comando estiver ativa sem stdout, aguarde a saída da mesma sessão, sem reexecutar. Não use o alias para bind-same-agent nem para concluir PASS sem as leituras obrigatórias.\n';
    if(m.nativeHandoffAlias)prompt+='\nPasse literalmente ao próprio verificador: quando conferir o snapshot aprovado, comece antes da receita com `node ../native-handoff.mjs snapshot authority` a partir da raiz. Esse comando entrega somente a projeção normativa original COMPLETA (todas as entregas, não um resumo), sem misturar textos duplicados. Siga o próximo nextCommand literal até null antes do julgamento; próximas páginas disponíveis são trabalho pendente, não motivo para BLOCKED. Leia os textos Plan/Tasks revisados e completos um por vez, pelo path oficial, com `node ../native-handoff.mjs snapshot artifact plan.md` (ou tasks.md, plans/slice-NN.md, tasks/slice-NN.md conforme o escopo), seguindo nextCommand até null em cada texto necessário. Depois de ler authority e os artefatos exigidos, não releia um dump inteiro do snapshot só por hábito: falta de leitura não é truncamento quando o próximo comando está disponível. Para comparar outros campos exigidos, a leitura bruta `node ../native-handoff.mjs snapshot` continua disponível. Nunca junte reviewedArtifacts com normativeProjection em um único dump. Não repita receita para resolver leitura. A leitura não define o veredito nem substitui outros insumos exigidos. Para um filho novo da reserva spawn-and-bind, a partir da raiz leia requestFile com `node ../native-handoff.mjs request` e originFile com `node ../native-handoff.mjs origin`, seguindo nextCommand nas páginas exigidas: as duas chamadas já usam a reserva oficial atual e não recebem caminho. Se o contrato exigir inspeção de evidência publicada da mesma entrega, copie literalmente inspectEvidenceCommand do cabeçalho da primeira página do request, incluindo Node. Não invoque o arquivo .mjs diretamente. A presença do comando não torna obrigatória uma consulta que o contrato não exige. Não digite os caminhos temporários à mão. Se a própria leitura retornar OBSERVED_READ_PENDING, aguarde brevemente a observação do mesmo filho e consulte de novo dentro do prazo original, sem novo despacho. Essas leituras não executam teste nem substituem verify-native. Para clarificação bind-same-agent preserve as leituras oficiais já vinculadas.\n';

    prompt+='\nRegra final para bind: se a reserva oficial retornar spawn-and-bind, após o spawn execute imediatamente a chamada literal abaixo, uma vez e sem argumentos extras. A bancada obtém a identidade do filho da observação do provedor no mesmo turno; não diga, copie nem infira o ID em um bind manual para spawn-and-bind. Não volte ao comando manual se a observação recusar ou for ambígua. Não repita reserva, spawn ou receita. Se a reserva retornar bind-same-agent, não use este helper nem abra outro filho; preserve o bind oficial com a identidade de clarificação já congelada.\n'+commands.bind+'\nPara o filho novo vinculado pelo helper neste turno, após a conclusão real e a observação oficial, use somente a captura literal abaixo. Não copie nem ajuste o JSON do filho; a bancada obtém os bytes do transporte. Se indicar OBSERVED_CAPTURE_PENDING, aguarde a conclusão desse mesmo filho dentro do prazo original e repita apenas a consulta de captura que não iniciou. Se recusar por outro motivo, preserve o diagnóstico e não tente uma captura manual substituta. O controlador oficial decide o próximo passo devolvido pela captura. Para a clarificação oficial do mesmo agente, preserve a captura nativa própria conforme o controlador.\n'+commands.capture+'\n';
   }
  }
  writeOnce(path.join(m.evidence,`turn-${index}-request.json`),{stage,prompt,role,threadId,model:m.profile.roles[role],before,...(captureSha256?{captureSha256}:{}),...(stageInput?{stageInput}:{}),...(retry?{recovery:{action:retry.action,checkpoint:retry.checkpoint}}:{})});state.pending={index,stage,threadId,before,authorityBefore,turnId:null,...(coordinated?{trajectoryBefore:{productBefore,slice:context.slice}}:{})};ledger.append('dispatch-intent',state.pending);save();contexts.begin(threadId,context);
  let result,turnStopReason=null,acceptedApproval=null,providerAcceptance=null;activeAbort=new AbortController();activeStopReason=null;if(monitor.triggered)throw Object.assign(Error('OBSERVED_TOKEN_LIMIT'),{code:'OBSERVED_TOKEN_LIMIT',operation:stage});
  const timing={scheduledAt,deadlineAt:turnDeadline};
  const deadlineTimer=setTimeout(()=>{activeStopReason??=turnDeadline===activeDeadline?'CASE_DEADLINE':turnDeadline===retry?.waitUntil?'NATIVE_RESULT_WAIT_DEADLINE':'TURN_DEADLINE';timing.policyDeadlineFiredAt=Date.now();activeAbort?.abort();},Math.max(0,turnDeadline-Date.now()));
  try{result=await server.runTurn({threadId,input:[{type:'text',text:prompt}],...m.profile.roles[role],deadline:turnDeadline,signal:activeAbort.signal,timing,
   ...(localBytes?{maySettleDeadline:()=>activeStopReason==='TURN_DEADLINE'&&Date.now()+1000<activeDeadline}:{}),onAccepted:accepted=>{if(accepted.threadId===threadId&&accepted.turnId)providerAcceptance??={startedAt:Date.now(),threadId,turnId:accepted.turnId};if(captureSha256){if(acceptedApproval||accepted.threadId!==threadId||!accepted.turnId)throw Error('APPROVAL_DISPATCH_IDENTITY_MISMATCH');acceptedApproval={...accepted};}state.pending={...state.pending,...accepted};ledger.append('dispatch-accepted',state.pending);save();contexts.accept(accepted);if(retry&&providerAcceptance&&!retry.accepted){retry.accepted=true;noteRecovery(retry.action==='WAIT_NATIVE_RESULT'?'wait-dispatched':retry.action==='SETTLE_NATIVE_RESULT'?'settlement-dispatched':'dispatched',{...retry,threadId,turnId:accepted.turnId});}}});}finally{clearTimeout(deadlineTimer);turnStopReason=activeStopReason;contexts.finish();activeAbort=null;activeStopReason=null;atomicJson(path.join(m.evidence,'operational-budget-monitor.json'),monitor.snapshot());}
  const providerWindow=result.status==='completed'&&providerAcceptance&&providerAcceptance.threadId===result.threadId&&providerAcceptance?.turnId===result.turnId?{...providerAcceptance,index,finishedAt:Date.now()}:null;
  if(providerWindow&&providerWindow.finishedAt>providerWindow.startedAt)providerWindows?.push(providerWindow);
  if(retry&&result.status==='completed'&&(!providerAcceptance||result.threadId!==threadId||result.turnId!==providerAcceptance.turnId))throw Error('RECOVERY_COMPLETION_IDENTITY_MISMATCH');
  if(captureSha256&&result.status==='completed'&&(!acceptedApproval||result.threadId!==threadId||result.turnId!==acceptedApproval.turnId))throw Error('APPROVAL_COMPLETION_IDENTITY_MISMATCH');
  result={...result,timing,...(providerWindow?{providerWindow}:{}),...(acceptedApproval?{approvalDispatch:{index,captureSha256,promptSha256:sha256(prompt),...acceptedApproval}}:{})};
  if(result.status==='interrupted'&&turnStopReason)result={...result,stopReason:turnStopReason};
  writeOnce(path.join(m.evidence,`turn-${index}-result.json`),result);ledger.append('dispatch-result',result);await measure();
  if(retry&&providerWindow){
   const cost={event:'cost-observed',action:retry.action,checkpoint:retry.checkpoint,turnId:result.turnId,
    durationMs:providerWindow.finishedAt-providerWindow.startedAt};
   state.recoveryCosts??=[];state.recoveryCosts.push(cost);ledger.append('recovery-cost-observed',cost);
  }
  if(result.status==='interrupted'&&turnStopReason==='TURN_DEADLINE'&&timing.deadlineSettlement==='provider-interrupted-quiet'&&localBytes&&
     providerAcceptance&&result.threadId===threadId&&result.turnId===providerAcceptance.turnId&&
     result.turn?.id===result.turnId&&result.turn.status==='interrupted'&&server.active==null&&!server.closed&&!state.pendingEffect&&
     Date.now()<activeDeadline){
   const checked=authorityNow();
   if(semanticFingerprint(m.workspace,checked)===before&&nextOperation(checked)===nextOperation(authorityBefore)&&
      unchangedLocalBytes()===localBytes){
    const fact={checkpoint:before,operation:stage,threadId,turnId:result.turnId,code:'EXACT_QUIET_TURN_DEADLINE',localBytes};
    state.recoveryFeedback={...fact,index};state.pending=null;state.unchanged++;
    noteRecovery('observed',{action:'CHECK_INTERRUPTED_TURN',...fact});
    return result;
   }
  }
  if(result.status==='failed'&&allowFailedCheckpoint&&(!retry||retry.action==='RETRY_CHECKPOINT')&&providerAcceptance&&
     result.threadId===threadId&&result.turnId===providerAcceptance.turnId&&result.turn?.id===result.turnId&&
     result.turn?.status==='failed'&&server.active==null&&!server.closed){
   const failedAfter=authorityNow();
   if(semanticFingerprint(m.workspace,failedAfter)===before&&nextOperation(failedAfter)===nextOperation(authorityBefore)){
    const fact={checkpoint:before,operation:stage,threadId,turnId:result.turnId,outcome:'EXACT_FAILED_TURN_WITHOUT_PROGRESS'};
    state.recoveryFeedback={...fact,index,code:'EXACT_FAILED_TURN_WITHOUT_PROGRESS'};
    state.pending=null;state.unchanged++;noteRecovery('observed',{action:'CHECK_FAILED_TURN',...fact});
    return result;
   }
  }
  if(result.status!=='completed'){state.status='BLOCKED';state.stopReason=result.stopReason??null;save();const reason=result.stopReason??('UNCERTAIN_TRANSPORT_'+result.status);throw Object.assign(Error(reason),{code:result.stopReason??null,operation:stage});}
  state.completedTurns++;const afterAuthority=authorityNow();const after=semanticFingerprint(m.workspace,afterAuthority);
  if(coordinated&&retry?.action!=='WAIT_NATIVE_RESULT'){
   const rejections=(state.nativeRejections??[]).filter(e=>e.turnId===result.turnId&&e.threadId===threadId)
    .map(({operation,code,itemId})=>({operation,code,itemId}));
   state.recoveryFeedback=before===after?{checkpoint:after,operation:stage,index,threadId,turnId:result.turnId,
    code:afterAuthority.current?.output?.code??'NO_OBSERVED_PROGRESS',rejections}:null;
  }
  if(coordinated){const snapshot={index,stage,slice:context.slice,threadId,turnId:result.turnId,beforeAuthority:authorityBefore,afterAuthority,productBefore,productAfter:trajectoryProductHashes(m.workspace),...(nativeRetry?{nativeSourceIndex:retry.sourceIndex}:{})};writeOnce(path.join(m.evidence,`turn-${index}-authority-after.json`),snapshot);state.trajectorySnapshots??=[];state.trajectorySnapshots.push(snapshot);ledger.append('authority-after',snapshot);}if(coordinated){if(before!==after)state.unchanged=0;else if(retry?.action!=='WAIT_NATIVE_RESULT')state.unchanged++;}state.pending=null;save();return result;
 }
 async function advance(operation,authority,prompt,stageInput=null){
   let retry=null;
   if(state.unchanged>0&&!state.pending&&!state.pendingEffect&&server.active==null){
    const checkpoint=semanticFingerprint(m.workspace,authority);
    if(state.unchanged>=checkpointLimit(m.profile.limits))throw Error('NO_PROGRESS');
    const feedback=state.recoveryFeedback?.checkpoint===checkpoint&&state.recoveryFeedback.operation===operation?state.recoveryFeedback:null;
    retry={action:'RETRY_CHECKPOINT',checkpoint,operation,authorityOperation:nextOperation(authority),feedback,
     unchanged:state.unchanged,limit:checkpointLimit(m.profile.limits)};
   }else if(operation==='PLAN'&&state.plan?.feedback&&state.plan.obstacle&&
     !state.pending&&!state.pendingEffect&&server.active==null&&!server.closed){
    retry={action:'CORRECT_PLAN',checkpoint:semanticFingerprint(m.workspace,authority),operation,
     authorityOperation:nextOperation(authority),feedback:{source:state.plan.obstacle.source,code:state.plan.obstacle.code}};
   }
   if(retry)noteRecovery('planned',retry);
   const outcome=await turn(operation,retry?.action==='RETRY_CHECKPOINT'?prompt+'\nRetomada do mesmo checkpoint por ausência de progresso verificado. Confira o estado e o que falta antes de agir. Reaproveite resultados e recibos válidos. Execute apenas o menor passo ainda autorizado pela ferramenta oficial. Nunca duplique tentativa, despacho ou publicação. Diagnóstico observado, não é autorização: '+JSON.stringify(retry.feedback??{code:'NO_OBSERVED_PROGRESS',checkpoint:retry.checkpoint}):prompt,'coordinator',null,null,retry,stageInput,null,true);
   if(retry)noteRecovery('settled',{...retry,turnId:outcome.turnId,outcome:nextOperation(authorityNow())==='BLOCKED'?'AUTHORITY_BLOCKED':
    retry.action==='CORRECT_PLAN'?'DRAFT_AUTHOR_RETURNED_REQUIRES_CAPTURE':state.unchanged===0?'CHECKPOINT_CHANGED':'NO_PROGRESS'});
  return outcome;
 }
 try{
  admitDeadline(activeDeadline);await server.start();admitDeadline(activeDeadline);const models=await server.modelList();writeOnce(path.join(m.evidence,'models'+suffix+'.json'),models);validateModels(m.profile.roles,models);admitDeadline(activeDeadline);
  if(contextPolicy==='persistent'){
  const threadOptions={model:m.profile.roles.coordinator.model,config:{model_reasoning_effort:m.profile.roles.coordinator.effort}};
  const started=resuming?await server.resumeThread({...threadOptions,threadId:state.threadId}):await server.startThread(threadOptions);
  if(resuming&&started.thread?.id!==state.threadId)throw Error('RESUME_THREAD_IDENTITY_MISMATCH');
  writeOnce(path.join(m.evidence,'coordinator-thread-effective'+suffix+'.json'),effectiveThread(started));assertEffectiveThread(started,{...m.profile.roles.coordinator,cwd:m.workspace,sandbox:'workspaceWrite',tmpDir:m.tmpDir});state.threadId=started.thread.id;
  if(!resuming)roots.push({threadId:state.threadId,caseId:m.caseId,role:'coordinator'});else if(!roots.some(r=>r.threadId===state.threadId&&r.role==='coordinator'))throw Error('RESUME_ROOT_HISTORY_MISSING');save();
  }
  while(true){const authority=authorityNow(),operation=nextOperation(authority);ledger.append('authority',{operation,authority});atomicJson(path.join(m.evidence,'authority-latest.json'),authority);
   if(operation==='CLOSED'){closedObserved=true;if(!completeProof||nextOperation(completeProof)!=='CLOSE'||completeProof.specPath!==authority.specPath)throw Error('CLOSED_WITHOUT_COMPLETE_PROOF');oracle=await oracleAt('oracle-final');state.status=oracle.status==='PASS'?'PASS':'FAIL';break;}
   if(operation==='BLOCKED'){
    const code=authority.current?.output?.code??null;
    const checkpoint=digest({specPath:authority.specPath,code,turns:state.completedTurns});
    if(code==='OWNER_UNCERTAIN'&&!state.pending&&!state.pendingEffect&&server.active==null&&
       !state.automaticRecovery?.some(r=>r.action==='RECHECK_AUTHORITY'&&r.checkpoint===checkpoint)&&Date.now()+1000<activeDeadline){
     const entry={action:'RECHECK_AUTHORITY',checkpoint,code};
     noteRecovery('planned',entry);
     await api.wait(1000);
     // A read-only recheck can observe publication; it cannot authorize replay by itself.
     const latest=authorityNow(),next=nextOperation(latest);
     noteRecovery('observed',{...entry,outcome:latest.specPath===authority.specPath?next:'IDENTITY_CHANGED'});
     if(latest.specPath===authority.specPath&&next!=='BLOCKED')continue;
     const last=state.trajectorySnapshots?.at(-1);
     const previous=last?.nativeSourceIndex?state.trajectorySnapshots.find(row=>row.index===last.nativeSourceIndex&&row.threadId===last.threadId&&row.stage===last.stage):last;
     if(latest.specPath===authority.specPath&&latest.current?.output?.code===code&&last?.index===state.turns&&previous){
      const scope=api.nativeReceiptScope(m,previous.beforeAuthority);
      if(scope&&scope.spec===latest.specPath){
       let proof,owner;
       try{proof=api.readNativeReceipt(scope);owner=api.readNativeOwner(m,scope);}
       catch(error){noteRecovery('refused',{action:'RESUME_NATIVE_OWNER',code:error.code??error.message});}
       const nextAction=owner?.output?.nextAction;
       const ownerWaiting=nextAction==='await-same-agent'&&owner?.output?.phase==='running'&&typeof owner.output.agentId==='string'&&owner.output.agentId.length>0;
       const parentTurns=[last,...(last.turnId===previous.turnId?[]:[previous])];
       const observations=ownerWaiting&&!owner.output.priorTestCoverageClarification?parentTurns.map(parent=>{
        const binding={parentThreadId:parent.threadId,parentTurnId:parent.turnId,agentId:owner.output.agentId};
        return {binding,...observeNativeConclusion(nativeCompletionEvents,binding)};
       }):[];
       const conclusions=observations.filter(r=>r.status==='concluded');
       const observed=observations.some(r=>r.status==='uncertain')||conclusions.length>1?{status:'uncertain'}:conclusions[0];
       const completion=observed?.completion??null;
       if(proof&&observed?.status==='uncertain'){
        noteRecovery('refused',{action:'SETTLE_NATIVE_RESULT',code:'NATIVE_CONCLUSION_UNCERTAIN',activationId:scope.activationId,deliveryId:scope.deliveryId});
        throw Object.assign(Error('NATIVE_CONCLUSION_UNCERTAIN'),{code:'NATIVE_CONCLUSION_UNCERTAIN',operation:scope.operation});
       }
       if(proof&&completion&&owner.output.captureSource===null){
        noteRecovery('refused',{action:'SETTLE_NATIVE_RESULT',code:'NATIVE_CONCLUDED_WITHOUT_CAPTURE_SOURCE',activationId:scope.activationId,deliveryId:scope.deliveryId,completion:stageNativeCompletion(scope,completion)});
        throw Object.assign(Error('NATIVE_CONCLUDED_WITHOUT_CAPTURE_SOURCE'),{code:'NATIVE_CONCLUDED_WITHOUT_CAPTURE_SOURCE',operation:scope.operation});
       }
       const waiting=ownerWaiting&&!completion;
       const settlement=completion||nextAction==='publish';
       const coverage=owner?.exitCode===0?nativeCoverageRepairPrompt(scope,owner.output):'';
       const reserveAction=coverage?'CORRECT_NATIVE_COVERAGE':'RESUME_NATIVE_OWNER';
       const nativeStateSha256=owner?.exitCode===0?digest(owner.output):null;
       const alreadyDispatched=(action,stateSha=nativeStateSha256)=>state.automaticRecovery?.some(row=>
        ['dispatched','settlement-dispatched'].includes(row.event)&&row.action===action&&
        row.activationId===scope.activationId&&row.deliveryId===scope.deliveryId&&
        (!row.nativeStateSha256||row.nativeStateSha256===stateSha));
       if(proof&&owner?.exitCode===0&&(waiting||settlement&&!alreadyDispatched('SETTLE_NATIVE_RESULT')||
          nextAction==='reserve-dispatch'&&!alreadyDispatched(reserveAction))){
        const root=roots.find(row=>row.threadId===previous.threadId),input=JSON.parse(fs.readFileSync(confined(m.evidence,`turn-${previous.index}-request.json`),'utf8')).stageInput;
        if(root&&(contextPolicy==='persistent'||loadedStageThreads.has(previous.threadId))&&
           (scope.operation!=='APPLY_FINDINGS'||input?.activationId===scope.activationId&&input?.deliveryId===scope.deliveryId)){
         const firstWait=waiting?state.automaticRecovery?.find(row=>row.action==='WAIT_NATIVE_RESULT'&&row.event==='planned'&&row.activationId===scope.activationId&&row.deliveryId===scope.deliveryId&&row.agentId===owner.output.agentId):null;
         const waitUntil=waiting?firstWait?.waitUntil??Math.min(activeDeadline,Date.now()+MAX_PENDING_RESULT_MS):null;
         if(waiting&&Date.now()>=waitUntil)throw Object.assign(Error('NATIVE_RESULT_WAIT_DEADLINE'),{code:'NATIVE_RESULT_WAIT_DEADLINE',operation:scope.operation});
         const conclusionFile=completion?nativeCompletionPath(scope,completion):null;
         const retry={action:waiting?'WAIT_NATIVE_RESULT':settlement?'SETTLE_NATIVE_RESULT':reserveAction,checkpoint:semanticFingerprint(m.workspace,latest),activationId:scope.activationId,deliveryId:scope.deliveryId,slice:scope.slice,sourceIndex:previous.index,nextAction,rawSha256:proof.rawSha256,nativeStateSha256,...(waiting?{waitUntil,agentId:owner.output.agentId}:{})};
         noteRecovery('planned',retry);
         const prompt='Retome apenas a tentativa oficial já aberta, com o mesmo handle. Não use begin, não refaça uma receita anterior e não substitua um agente pendente ou já concluído. Um filho independente novo só cabe se uma nova reserva corretiva legítima retornar spawn-and-bind. Consulte resume com o handle exato e siga somente as ações que o controlador confirmar no mesmo escopo, mantendo revisão independente, prazos e limites. Se await-same-agent e não houver envelope de conclusão explícito neste pedido, use uma espera nativa longa dentro do prazo pelo mesmo agente. Se ainda estiver pendente não registre falha nem abra outra tentativa. Capture só a resposta literal verificada. Se o controlador já confirmar nextAction publish, publique pelo mesmo handle e siga a limpeza que ele autorizar, sem novo agente ou verificação. Capture não encerra a etapa. Se o próximo passo não estiver comprovado, pare e informe o motivo. Dados oficiais: '+JSON.stringify({scope:{operation:scope.operation,slice:scope.slice,deliveryId:scope.deliveryId,specPath:scope.spec},handleFile:proof.handleFile,nextAction,waitUntil,stageInput:input??null});
         const captureCommand=completion?[process.execPath,scope.runtime,'capture-native','--handle',proof.handleFile,'--tool-result-file',conclusionFile]
          .map(value=>"'"+value.replaceAll("'","'\\''")+"'").join(' '):null;
         const continuation=completion?'\nO transporte registrou conclusão real do mesmo filho. O envelope oficial já materializado preserva o texto literal do evento final. Confirme o mesmo handle/agentId com resume e execute a captura oficial abaixo, sem editar o envelope, recalcular checksum do arquivo, chamar validate-native-response no pai, esperar, copiar, criar agente ou repetir receita. O próprio capture-native autentica o escopo e a prova; não trate a captura como PASS. Depois siga apenas as transições legais do controlador.\n'+captureCommand:'';
         const outcome=await turn(scope.operation,prompt+nativeBindPrompt({runtime:scope.runtime,handleFile:proof.handleFile,observedFresh:!!m.engineRoot&&!!scope.workspace})+nativeInitialWorkPrompt(scope,owner.output)+coverage+(coverage?'\nEste já é o turno corretivo separado. Faça a correção admitida agora; não encerre novamente apenas por existir a primeira captura. Após o novo check, publique somente se o controlador confirmar publish.':'')+continuation,root.role,previous.threadId,null,retry,input??null,()=>{
          const freshProof=api.readNativeReceipt(scope),freshOwner=api.readNativeOwner(m,scope);
          if(freshProof.rawSha256!==proof.rawSha256||freshProof.handleFile!==proof.handleFile||
             freshOwner.exitCode!==0||digest(freshOwner.output)!==digest(owner.output))throw Error('RECOVERY_OWNER_BINDING_CHANGED');
          if(completion){
           const selected=selectNativeCompletion(nativeCompletionEvents,observed.binding);
           if(!selected||digest(selected)!==digest(completion))throw Error('NATIVE_COMPLETION_BINDING_CHANGED');
           noteRecovery('conclusion-observed',{...retry,completion:stageNativeCompletion(scope,completion)});
          }
         });
         const after=authorityNow(),nextAfter=nextOperation(after);
         noteRecovery(waiting?'wait-settled':settlement?'settlement-finished':'settled',{...retry,turnId:outcome.turnId,outcome:nextAfter==='BLOCKED'?(waiting?'AUTHORITY_STILL_UNAVAILABLE':'AUTHORITY_BLOCKED'):'AUTHORITY_READABLE'});
         if(nextAfter!=='BLOCKED'||waiting)continue;
         if(['RESUME_NATIVE_OWNER','CORRECT_NATIVE_COVERAGE'].includes(retry.action)&&outcome.status==='completed'&&after.specPath===scope.spec&&
            after.current?.output?.code===code&&!state.pending&&server.active==null){
          // An Initial recovery can discover a concrete coverage omission;
          // the resulting correction or publication is not another Initial retry.
          const checked=api.readNativeReceipt(scope),captured=api.readNativeOwner(m,scope);
          if(checked.rawSha256===proof.rawSha256&&checked.handleFile===proof.handleFile&&captured?.exitCode===0){
           const current=captured.output,changed=digest(current);
           if(changed!==nativeStateSha256&&current.phase==='captured'&&
             (current.nextAction==='publish'&&!alreadyDispatched('SETTLE_NATIVE_RESULT',changed)||
              !alreadyDispatched('CORRECT_NATIVE_COVERAGE',changed)&&nativeCoverageRepairPrompt(scope,current)))continue;
           // A corrective child can already have finished even though the
           // coordinator failed to deliver the handoff. Re-enter owner routing,
           // not the verifier, only on a concrete conclusion and capture source.
           if(changed!==nativeStateSha256&&current.phase==='running'&&current.nextAction==='await-same-agent'&&
              ['observation','divergence'].includes(current.captureSource)&&!current.priorTestCoverageClarification&&
              !alreadyDispatched('SETTLE_NATIVE_RESULT',changed)){
            const completed=observeNativeConclusion(nativeCompletionEvents,{parentThreadId:previous.threadId,parentTurnId:outcome.turnId,agentId:current.agentId});
            if(completed.status==='concluded')continue;
           }
          }
         }
        }
       }else if(proof)noteRecovery('refused',{action:'RESUME_NATIVE_OWNER',code:owner?.output?.code??'NATIVE_NEXT_ACTION_UNSAFE'});
      }
     }
    }
    throw Object.assign(Error('SENTINEL_AUTHORITY_BLOCKED'),{code,operation:'inspect-authority'});
   }
   if(operation==='PLAN'){
    if(!state.plan){if(resuming)throw Error('RESUME_PLAN_ALLOCATION_NOT_AUTHORIZED');await effect('allocate-plan',{specPath:authority.specPath},async()=>{const allocated=await api.allocatePlan(m,authority.specPath);state.plan={...allocated,phase:'AUTHOR',captureRepairs:0,reviewRepairs:0};return allocated;});}
    if(!['AUTHOR','CAPTURED','APPROVED','REVIEWED'].includes(state.plan.phase))throw Error('PLAN_PHASE_REQUIRES_RECONCILIATION');
    if(state.plan.phase==='AUTHOR'){
     if(state.plan.captureSha256||state.plan.snapshotPath||state.lastEffect?.name==='capture-plan')throw Error('AUTHOR_HAS_IMMUTABLE_CAPTURE');
     if(resuming&&(resumeAuthorization?.authorPlan!==true||resumeAuthorization.candidateExecutionRoot!==state.plan.candidateExecutionRoot))throw Error('RESUME_AUTHOR_NOT_AUTHORIZED');
     const authored=await advance('PLAN',authority,stagePrompt({manifest:m,operation,authority,plan:state.plan})+(state.plan.feedback?'\nCorreção limitada do draft: '+state.plan.feedback:''));
     if(authored.status!=='completed')continue;
     try{await effect('capture-plan',{specPath:authority.specPath,root:state.plan.candidateExecutionRoot},async()=>{const captured=await api.capturePlan(m,authority.specPath,state.plan.candidateExecutionRoot);state.plan={...state.plan,...captured,phase:'CAPTURED'};return captured;});}
     catch(error){
      ledger.append('capture-refused',{pendingEffect:state.pendingEffect,code:error.code??null,operation:error.operation??null,reasonCode:error.reasonCode??null,message:error.message});
      if(!isEditableDraftCaptureError(error)||!recordPlanObstacle('controller-draft-capture',
       [error.reasonCode??null,error.message],error.code).permitted)throw error;
      const rejected=structuredClone(state.pendingEffect);ledger.append('draft-recovery-intent',{rejected,turnId:authored.turnId,threadId:authored.threadId});
      const recovered=api.recoverUncapturedDraft(m,authority.specPath,state.plan.candidateExecutionRoot,error,{providerTurnCompleted:authored.status==='completed',transportIdle:server.active==null});
      ledger.append('draft-recovery-confirmed',{rejected,recovered});state.resolvedEffects??=[];state.resolvedEffects.push({rejected,recovered,reason:error.message});state.pendingEffect=null;state.plan.reviewRepairs=reviewRepairs(state.plan);state.plan.captureRepairs=captureRepairs(state.plan)+1;state.plan.corrections=(state.plan.corrections??0)+1;state.plan.feedback=`Erro oficial de capturePreparationDraft (${error.code}): ${JSON.stringify(error.message)}. Corrija a classe de erro apontada em todos os artefatos de Plan/Tasks globais e detalhados da mesma alocação existente, não somente a primeira ocorrência indicada. Confira ocorrências equivalentes preservando os requisitos, critérios e significado técnico; não amplie o escopo nem crie outra alocação. Não substitua a validação oficial por parser próprio, não edite controles/capturas/aprovações e não publique nada. A próxima captura oficial continua obrigatória. Corrija o problema comprovado sem renovar o prazo ou o orçamento.`;state.unchanged=0;save();continue;
     }
     state.unchanged=0;save();writeOnce(path.join(m.evidence,'plan-capture'+suffix+'-'+(state.plan.corrections??0)+'.json'),state.plan);
    }
    if(state.plan.phase==='CAPTURED'){
     assertCapture();const capture=state.plan,reviewSuffix=suffix+'-plan-'+(state.plan.corrections??0);
     if(state.plan.delegatedApproval)throw Error('DELEGATED_APPROVAL_ALREADY_PRESENT');
     let delegated;
     const prompt=planApproverPrompt({requirements,capture,trajectory:m.trajectory});
     const verifyBinding=receipt=>{
      const binding=receipt.binding,hash=capture.captureSha256,thread=receipt.threadId,turnId=receipt.turnId;
      if(!binding||typeof thread!=='string'||!thread||typeof turnId!=='string'||!turnId||!Number.isSafeInteger(binding.index)||binding.index<1||binding.index>state.turns||binding.captureSha256!==hash||binding.promptSha256!==sha256(prompt)||binding.threadId!==thread||binding.turnId!==turnId||receipt.captureSha256!==hash||receipt.completionStatus!=='completed'||!roots.some(r=>r.role==='plan_approver'&&r.threadId===thread))throw Error('DELEGATED_APPROVAL_BINDING_MISMATCH');
      const read=name=>JSON.parse(fs.readFileSync(confined(m.evidence,name),'utf8'));
      const request=read(`turn-${binding.index}-request.json`),result=read(`turn-${binding.index}-result.json`);
      if(request.stage!=='APPROVE_PLAN'||request.role!=='plan_approver'||request.threadId!==thread||request.prompt!==prompt||request.captureSha256!==hash||result.status!=='completed'||result.threadId!==thread||result.turnId!==turnId||!result.approvalDispatch||digest(result.approvalDispatch)!==digest(binding)||digest(bindPlanVerdict(receipt.verdict,hash))!==digest(receipt.decision))throw Error('DELEGATED_APPROVAL_BINDING_MISMATCH');
      assertCapture();
     };
     {
      admitDeadline(activeDeadline);const reviewThread=await server.startThread({model:m.profile.roles.plan_approver.model,config:{model_reasoning_effort:m.profile.roles.plan_approver.effort},sandbox:'read-only'});
      if(roots.some(r=>r.threadId===reviewThread.thread.id))throw Error('PLAN_APPROVER_THREAD_ID_REUSED');
      writeOnce(path.join(m.evidence,'plan-approver-thread-effective'+reviewSuffix+'.json'),effectiveThread(reviewThread));assertEffectiveThread(reviewThread,{...m.profile.roles.plan_approver,cwd:m.workspace,sandbox:'readOnly'});roots.push({threadId:reviewThread.thread.id,caseId:m.caseId,role:'plan_approver'});save();
      const approval=await turn('APPROVE_PLAN',prompt,'plan_approver',reviewThread.thread.id,capture.captureSha256);
      admitDeadline(activeDeadline);
      const verdict=readPlanApproverVerdict(await server.readThread(reviewThread.thread.id),approval);
      const decision=bindPlanVerdict(verdict,capture.captureSha256);
      delegated={provenance:'DELEGATED_AUTONOMY',threadId:reviewThread.thread.id,turnId:approval.turnId,completionStatus:approval.status,captureSha256:capture.captureSha256,binding:approval.approvalDispatch,verdict,decision,receipt:'delegated-approval'+reviewSuffix+'.json'};
      verifyBinding(delegated);
      writeOnce(confined(m.evidence,delegated.receipt),delegated);state.plan.delegatedApproval=delegated;save();
     }
     if(delegated.decision.decision==='BLOCKED')throw Error('APPROVAL_OPERATIONALLY_BLOCKED');
     if(delegated.decision.decision==='REJECT'){
      if(!recordPlanObstacle('delegated-approval',
       [delegated.decision.missingCriteria,delegated.decision.reasons],'PLAN_REJECTION_LIMIT').permitted)throw Error('PLAN_REJECTION_LIMIT');
      await effect('revise-rejected-plan',{captureSha256:capture.captureSha256,decision:delegated.decision},()=>{const revised=api.reviseRejectedPlan(m,authority.specPath,capture.candidateExecutionRoot,capture,delegated.decision,{providerTurnCompleted:delegated.completionStatus==='completed',transportIdle:server.active==null});state.planHistory??=[];state.planHistory.push(state.plan);state.plan=nextPlanDraft(capture,revised.draftRoot,JSON.stringify(delegated.decision));state.unchanged=0;return revised;});continue;
     }
     assertCapture();await effect('approve-plan',{specPath:authority.specPath,root:state.plan.candidateExecutionRoot,captureSha256:capture.captureSha256,decision:delegated.decision},async()=>{const approved=await api.approvePlan(m,authority.specPath,state.plan.candidateExecutionRoot,capture,delegated.decision);state.plan={...state.plan,phase:'APPROVED',approvalResult:approved,approvedCaptureSha256:capture.captureSha256};return approved;});
    }
    if(state.plan.phase==='APPROVED'){
     assertCapture();
     const plan=state.plan;
     const review=await advance('REVIEW_PLAN',authority,stagePrompt({manifest:m,operation:'REVIEW_PLAN',authority,plan}));
     const nextAuthority=authorityNow(),nextStage=nextOperation(nextAuthority);
     if(nextStage!=='PLAN'){state.plan.phase='REVIEWED';save();continue;}
     const correction=planReviewCorrection(nativeCompletionEvents,review,plan,m.profile.roles.plan_review);
     if(correction&&nextAuthority.specPath===authority.specPath&&server.active==null&&!server.closed){
      const {verdict,completion}=correction;
      if(!recordPlanObstacle('independent-plan-review',verdict.reason,'PLAN_REJECTION_LIMIT').permitted)throw Error('PLAN_REJECTION_LIMIT');
      assertCapture();
      const receipt='plan-review-correction-'+state.turns+'.json';
      writeOnce(confined(m.evidence,receipt),{verdict,completion,parentThreadId:review.threadId,parentTurnId:review.turnId});
      state.planReviewReceipts??=[];
      state.planReviewReceipts.push(receipt);
      await effect('revise-independently-reviewed-plan',{captureSha256:plan.captureSha256,receipt},()=>{
       const revised=api.reviseAfterIndependentReview(m,authority.specPath,plan.candidateExecutionRoot,plan,verdict,{providerTurnCompleted:true,transportIdle:server.active==null&&!server.closed});
       state.planHistory??=[];state.planHistory.push({...plan,reviewCorrection:receipt});
       state.plan=nextPlanDraft(plan,revised.draftRoot,JSON.stringify(verdict));
       state.unchanged=0;return revised;
      });
     }
     continue;
    }
    throw Error('REVIEWED_PLAN_NOT_ACTIVATED');
   }
   if(state.plan?.phase==='REVIEWED')assertCapture();
   if(state.plan?.phase==='APPROVED'&&['EXECUTE_SLICE','VALIDATE_SLICE','APPLY_FINDINGS','CLOSE'].includes(operation)){assertCapture();state.plan.phase='REVIEWED';save();}
   admitDeadline(activeDeadline);if(operation==='VALIDATE_SLICE')api.configureRunner(m.home,m.profile.roles.formal_validate);else if(['EXECUTE_SLICE','APPLY_FINDINGS'].includes(operation))api.configureRunner(m.home,m.profile.roles.execute_check);
   if(operation==='CLOSE'){
    if(authority.current.output.state!=='COMPLETE')throw Error('CLOSE_REQUIRES_COMPLETE');
    const checkpoint=semanticFingerprint(m.workspace,authority);
    if(checkpoint!==lastPreCloseCheckpoint){
     const tag=lastPreCloseCheckpoint===null?'':'-'+state.turns;
     completeProof=authority;state.preCloseComplete=authority;save();
     writeOnce(path.join(m.evidence,'pre-close-authority'+tag+suffix+'.json'),authority);
     oracle=await oracleAt('oracle-pre-close'+tag);
     if(oracle.status!=='PASS'){state.status='FAIL';break;}
     lastPreCloseCheckpoint=checkpoint;
    }
   }
   let stageInput=null;
   if(operation==='APPLY_FINDINGS'){
    const read=()=>api.readApplyFindings({workspace:m.workspace,authority,inspectEvidence:(spec,id)=>api.inspectEvidence(m,spec,id)});
    try{stageInput=read();}
    catch(error){
     if(!['ENOENT','EAGAIN','EBUSY','ETIMEDOUT','EVIDENCE_SELECTION_NOT_FOUND'].includes(error.code)||Date.now()+1000>=activeDeadline)throw error;
     const entry={action:'REREAD_STAGE_INPUT',checkpoint:semanticFingerprint(m.workspace,authority),code:error.code};
     noteRecovery('planned',entry);await api.wait(1000);admitDeadline(activeDeadline);
     stageInput=read();noteRecovery('observed',{...entry,outcome:'EVIDENCE_READ'});
    }
   }
   let nativeScope=api.nativeReceiptScope(m,authority);
   const priorProof=nativeScope?.workspace?await api.readPriorProof({manifest:m,authority}):null;
   const selected=nativeScope&&authority.current.output.deliveries?.find(row=>row.deliveryId===nativeScope.deliveryId);
   if(selected?.evidenceSha256){
    const index=api.inspectEvidence(m,nativeScope.spec,nativeScope.deliveryId);
    const successor=readNativeSuccessor(nativeScope,authority,index);
    if(successor){
     nativeScope={...nativeScope,successor};
     const retry={action:'NORMALIZE_REJECTED_OWNER',checkpoint:semanticFingerprint(m.workspace,authority),
      authorityOperation:operation,slice:nativeScope.slice,deliveryId:nativeScope.deliveryId,activationId:nativeScope.activationId,...successor};
     assertFreshNativeSuccessor(retry,state.automaticRecovery);
     const prompt=stagePrompt({manifest:m,operation,authority,plan:state.plan,stageInput,nativeScope,priorProof});
     noteRecovery('planned',retry);
     const outcome=await turn(operation,prompt,'coordinator',null,null,retry,stageInput,()=>{
      const fresh=authorityNow(),read=api.inspectEvidence(m,nativeScope.spec,nativeScope.deliveryId);
      if(digest(readNativeSuccessor(nativeScope,fresh,read))!==digest(successor))throw Error('NATIVE_SUCCESSOR_BINDING_CHANGED');
     });
     // Transport ACK alone does not prove an actual native successor or its result.
     const proof=api.readNativeReceipt(nativeScope);
     noteRecovery('successor-reserved',{...retry,turnId:outcome.turnId,rawSha256:proof.rawSha256,outcome:nextOperation(authorityNow())});
     continue;
    }
   }
   const prompt=stagePrompt({manifest:m,operation,authority,plan:state.plan,stageInput,nativeScope,priorProof});
   await advance(operation,authority,prompt,stageInput);
  }
 }catch(error){state.status=state.status==='FAIL'?'FAIL':'BLOCKED';state.error=error.message;state.errorCode=error.code??null;state.errorOperation=error.operation??null;ledger.append('stop',{error:error.message,errorCode:state.errorCode,errorOperation:state.errorOperation,pending:state.pending,pendingEffect:state.pendingEffect});}finally{try{contexts.finish();}finally{await server.stop();}await measure().catch(error=>{state.telemetryError=error.message;});state.finishedAt=Date.now();save();if(usage){const cycles=buildCycleReport({usage,events:readRecordedEvents()});atomicJson(path.join(m.evidence,'cycle-report'+suffix+'.json'),cycles);fs.writeFileSync(path.join(m.evidence,'cycles'+suffix+'.csv'),toCycleCsv(cycles),{flag:'wx'});try{const communications=await collectCommunicationProof({events:fs.readFileSync(eventsFile,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse),workspace:m.workspace,tmpDir:m.tmpDir,home:m.home,sessionRoot:path.join(m.codexHome,'sessions'),eventsFile,observedBindHelper:m.engineRoot?path.join(m.engineRoot,'native-observed-bind.mjs'):null});atomicJson(path.join(m.evidence,'communication-proof'+suffix+'.json'),communications);}catch(error){atomicJson(path.join(m.evidence,'communication-proof'+suffix+'.json'),{status:'INCOMPLETE',error:error.message});}}}
 let correctionTimeline;
 try{
  correctionTimeline=buildCorrectionTimeline({caseId:m.caseId,cycles:buildCycleReport({usage,events:readRecordedEvents()}).cycles,snapshots:state.trajectorySnapshots??[],recovery:state.automaticRecovery??[],rejections:state.nativeRejections??[],threads:usage?.threadTree??[]});
 }catch{
  correctionTimeline={schemaVersion:1,caseId:m.caseId,rows:[],gaps:[{source:'correction-timeline',code:'DIAGNOSTIC_PROJECTION_UNAVAILABLE'}]};
 }
 const trajectory=buildTrajectoryReport({caseId:m.caseId,trajectory:m.trajectory??{minSlices:1},snapshots:state.trajectorySnapshots??[]});writeOnce(path.join(m.evidence,'trajectory-report'+suffix+'.json'),trajectory);
 const planRevisions=(state.planReviewReceipts??[]).flatMap(receipt=>{
  if(typeof receipt!=='string'||!/^plan-review-correction-[0-9]+[.]json$/u.test(receipt))return [];
  try{
   const row=JSON.parse(fs.readFileSync(confined(m.evidence,receipt),'utf8'));
   return row.verdict?.format==='stnl-bench-plan-correction-v1'&&row.verdict.decision==='REVISE_DRAFT'
     ? [{receipt,captureSha256:row.verdict.captureSha256,threadId:row.parentThreadId,turnId:row.parentTurnId}] : [];
  }catch{return [];}
 });
 const reviewEvidence=campaignReviewEvidence({planRevisions,correctionTimeline});
 const result={effectiveProfileDigest:digest(m.profile),measurementEnvironment:{platform:process.platform,arch:process.arch,node:process.version},correctionTimeline,reviewEvidence,trajectoryStatus:trajectory.status,sharedFileChange:trajectory.sharedFileChange,caseId:m.caseId,repetition:m.repetition,status:state.status,error:state.error??null,errorCode:state.errorCode??null,errorOperation:state.errorOperation??null,stopReason:state.stopReason??null,durationMs:state.finishedAt-state.startedAt,turns:state.turns,measurement:'diagnostic',oracle:oracle?.status??null,complete:!!completeProof,pending:state.pending,pendingEffect:state.pendingEffect,automaticRecovery:state.automaticRecovery??[],recovery:recoveryAccounting([...(state.automaticRecovery??[]),...(state.recoveryCosts??[])],usage,state.status),nativeRejections:state.nativeRejections??[],observedTokens:usage?.observedTotals?.totalTokens?.value??null,tokenMetrics:usage?.observedTotals??null,usageScope:'reported-responses-only',unreportedUsagePossible:usageMayBeUnreported(usage,state.pending),tokenBudgetIsHardCap:false,failure:classifyFailure({error:state.error,errorCode:state.errorCode,stopReason:state.stopReason,status:state.status,oracle:oracle?.status,providerEvents:observedFailures,terminalAttempt:state.pending}),closed:closedObserved,usage};writeOnce(path.join(m.evidence,resuming?`recovery-${recoveryIndex}-result.json`:'result.json'),result);atomicJson(path.join(m.evidence,'result-latest.json'),result);return result;
}
export async function runCampaign({id,profile,caseIds=profile.suiteCases??CASES.map(c=>c.id),repetitions=profile.repetitions,admission=null}){
 safeId(id);if(!Number.isSafeInteger(repetitions)||repetitions<1)throw Error('invalid repetitions');
 profile={...profile,repetitions,suiteCases:Array.isArray(caseIds)?[...caseIds]:caseIds};validateProfile(profile);
 if(!Array.isArray(caseIds)||!caseIds.length||new Set(caseIds).size!==caseIds.length||caseIds.some(id=>!CASES.some(c=>c.id===id)))throw Error('invalid cases');
 const cells=Array.from({length:repetitions},(_,i)=>caseIds.map(caseId=>({caseId,repetition:i+1}))).flat();
 const cap=campaignTokenLimit(profile.limits,cells.length);
 const source=await materializeSourceSnapshot({base:BASE,repository:path.resolve(BASE,'../..'),revision:profile.sentinelRevision});
 const budget=createCampaignBudget(cap),identity=campaignIdentity(profile,source.sourceRoot),directory=path.join(BASE,'evidence/campaigns',id);
 let mode='diagnostic',verifiedAdmission=null;
 if(admission){const verification=verifyQualificationEvidence({base:BASE,qualification:admission.qualification,targetProof:admission.targetProof});const decision=admitOfficial({qualification:admission.qualification,identity,harnessIdentity:admission.harnessIdentity,targetProof:admission.targetProof});if(verification.status!=='PASS'||!decision.allowed){throw Error('OFFICIAL_ADMISSION_REFUSED:'+JSON.stringify({verification,decision}));}mode='official';verifiedAdmission={decision,verification};}
 if(fs.existsSync(directory))throw Error('campaign ID already exists');
 fs.mkdirSync(directory,{recursive:true});const release=acquireLock(directory);
 const startedAt=Date.now(),deadline=startedAt+profile.limits.campaignMs;

 const caseProfiles=Object.fromEntries(caseIds.map(caseId=>{const effective=resolveCaseProfile(profile,caseId);return[caseId,{profile:effective,profileDigest:digest(effective)}]}));
 const campaign={schemaVersion:1,id,mode,identity,profile,caseProfiles,startedAt,deadline,planned:cells.length,started:0,notStarted:cells.length,stopReason:null,caseIds,repetitions,results:[],dispatches:[],tokenBudget:budget.snapshot()};
 const save=()=>{campaign.tokenBudget=budget.snapshot();campaign.stopReason??=campaign.tokenBudget.stopReason;if(Date.now()>=deadline)campaign.stopReason??='CAMPAIGN_DEADLINE';atomicJson(path.join(directory,'summary.json'),campaign);fs.writeFileSync(path.join(directory,'report.md'),renderReport(campaign));};
 try{
  if(verifiedAdmission)writeOnce(path.join(directory,'admission.json'),{...admission,reverified:verifiedAdmission});
  writeOnce(path.join(directory,'campaign.json'),campaign);fs.cpSync(path.join(BASE,'bench'),path.join(directory,'engine-snapshot'),{recursive:true});if(digest(implementationHashes(path.join(directory,'engine-snapshot')))!==identity.engine)throw Error('engine changed during snapshot');
  const pool=await runPool(cells,profile.concurrency,async({caseId,repetition},{queueIndex})=>{
   const dispatch=campaign.dispatches[queueIndex];
   const scenario=CASES.find(c=>c.id===caseId),requirements=`# ${scenario.title}\n\n${scenario.requirements.map((r,i)=>`${i+1}. ${r}`).join('\n')}`;
   let manifest;
   try{
    manifest=await prepareCase({base:BASE,campaignId:id,caseId,repetition,profile:caseProfiles[caseId].profile,requestedProfile:profile,requirements,trajectory:scenario.trajectory??{minSlices:1},deadline,sourceRoot:source.sourceRoot,engineRoot:path.join(directory,'engine-snapshot')});
    if(manifest.fixtureDigest!==identity.fixture||manifest.sourceProof.sha256TreeDigest!==identity.source)throw Error('campaign immutable snapshot drift');
    await environmentPreflight({manifest,deadline});
   }catch(error){if(error.code==='APP_SERVER_EXIT_UNCONFIRMED')throw error;return {caseId,repetition,status:'PREPARATION_FAILED',measurement:'diagnostic',error:String(error.message),evidence:path.join(directory,`${caseId}-${repetition}`)};}
   dispatch.executionStartedAt=Date.now();
   let result;
   try{result=await executeCase({manifest,campaignDeadline:deadline,requirements,campaignBudget:budget,providerWindows:dispatch.providerWindows});}
   finally{dispatch.executionFinishedAt=Date.now();}
   const observedIdentity=campaignIdentity(profile,source.sourceRoot);
   const snapshotIntegrity={engine:digest(implementationHashes(manifest.engineRoot)),scenarioOracle:digest({cases:CASES,oracles:treeHashes(path.join(manifest.engineRoot,'cases'))})};
   const integrity=digest(observedIdentity)===digest(identity)&&snapshotIntegrity.engine===identity.engine&&snapshotIntegrity.scenarioOracle===identity.scenarioOracle;
   const runnerContractProof=collectRunnerContractProof({manifest,usage:result.usage,events:path.join(manifest.evidence,'events.jsonl')});writeOnce(path.join(manifest.evidence,'runner-contract-proof.json'),runnerContractProof);
   const harness=assessHarnessObservation({result,integrity,configuration:result.usage?.configuration,runnerContractProof,trajectoryStatus:result.trajectoryStatus});
   const classification=classifyMeasurement({mode,qualificationMatches:!!verifiedAdmission,harnessValid:harness.harnessValid,outcome:result.status,closed:result.closed,oracle:result.oracle});
   const observation={...classification,...harness,identityAtStart:identity,identityAtEnd:observedIdentity,snapshotIntegrity,runnerContractProofStatus:runnerContractProof.status,classificationIsProspective:true};writeOnce(path.join(manifest.evidence,'measurement-admission.json'),observation);
   return{...result,...classification,...harness,runnerContractProofStatus:runnerContractProof.status};
  },{
   isFatal:error=>error.code==='APP_SERVER_EXIT_UNCONFIRMED',
   admit:()=>{if(Date.now()>=deadline){campaign.stopReason??='CAMPAIGN_DEADLINE';return false;}if(!budget.admit()){campaign.stopReason??=budget.snapshot().stopReason;return false;}return true;},
   onStart:({caseId,repetition},{slot,queueIndex})=>{campaign.dispatches.push({caseId,repetition,slot,queueIndex,startedAt:Date.now(),providerWindows:[]});campaign.started++;campaign.notStarted=campaign.planned-campaign.started;save();},
   onResult:(result,{queueIndex})=>{const dispatch=campaign.dispatches[queueIndex];if(dispatch)dispatch.finishedAt=Date.now();campaign.results.push({...result,usage:undefined});save();}
  });
  campaign.started=pool.started;campaign.notStarted=pool.notStarted;campaign.stopped=pool.stopped;
 }catch(error){campaign.stopReason??='HARNESS_FAILED';campaign.error=String(error.message);if(error.code==='APP_SERVER_EXIT_UNCONFIRMED')campaign.exitUnconfirmed=true;throw error;}
 finally{campaign.finishedAt=Date.now();try{save();}finally{if(!campaign.exitUnconfirmed)release();}}
 return campaign;
}

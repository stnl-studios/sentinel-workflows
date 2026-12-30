#!/usr/bin/env node
import {byteQaFilename,byteQaSelector,observeByteQa,readByteQa} from './final-qa-byte-equality.mjs';
import {resolveFinalQaSelectors} from './final-qa-selectors.mjs';
import {readFinalQaCompanions} from './final-qa-repository-contract.mjs';
import {captureFinalQaCompanions,restrictFinalQaVerification} from './final-qa-repositories.mjs';

// EC-1 native/manual S2 controller. The current-image, evidence and publication
// modules own their respective parsers and validators; this file only binds
// their existing contracts to one durable operation.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify,isDeepStrictEqual} from 'node:util';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {computeRequirementsAuthority,resolveCurrentExecutionContext,executionWorkspaceFromContext} from './execution-workspace.mjs';
import {captureCurrentExecution,captureCurrentActiveExecution,observeCurrentDeliveryWork,preflightCurrentPreparationPaths,inspectCurrentExecution} from './execution-current-reader.mjs';
import {parseCurrentJson,validateCurrentEvidence,validateCurrentCandidate,validateCurrentActivation,validateCurrentImage,validateDocumentaryRequest,currentOperationBindingSha256,currentTerminalProjection,validateCurrentAbortDisposition} from './execution-current.mjs';
import {verifyWorkObservation,findingsRoundCaptureSha256,NATIVE_JUDGMENT_VARIANT,restoreCaptureSources,
  projectNativeJudgment,isolatedFormalReviewPrompt,assertIndependentFormalMaterial,currentOutputPaths,validateNativeContinuation,nativeContinuationSha256,validateRemovalPreimage} from './execution-evidence-proof.mjs';
import {composePostConversionValidation,composePostConversionFindings,
  inspectPostConversionEvidence,inspectPostConversionFindingsPrefix,
  parseCurrentValidationResponse,currentEvidenceValueSha256,inspectCurrentEvidence,verifyCurrentTerminalRequest,
  inspectCurrentFindingsPrefix,
  composeInitialCurrentOperation} from './current-evidence-state.mjs';
import {composeInitialImplementationEvidence,assertTestCoverageCorrectionWork} from './execution-evidence-current.mjs';
import {recoverableRunnerResultDiagnostic,MAX_NATIVE_PRODUCER_TURNS,MIN_CORRECTIONS_BEFORE_RECURRENCE,parseSemanticExecutionPayload,assertRunnerVerdictConsistency,hasTemplatePlaceholder} from './runner-result-contract.mjs';
import {assertCompletedRunnerReceipt} from './runner-verification.mjs';
import {executeRunnerVerification,verificationCommand} from './runner-verification.mjs';
import {continueFinalQaCheck} from './final-qa-receipt.mjs';
import {deriveFinalQaSuccessor} from './final-qa-successor.mjs';
import {withExecutionPublicationLock,assertNoPendingExecutionPublication,readOwnedFile,readBoundedOwnedFile,writeNew,persistAllocation,captureExecutionTree,
  reserveCurrentExecutionOperation,publishCurrentExecutionOperation,abortCurrentExecutionOperation,copyCurrentCandidateTree,
  recoverCurrentExecutionOperation,restorePreActivationExecutionOperation,withCurrentNativeBindRecovery,finishCurrentExecutionCleanup,syncLockParent,publishExecutionUpdate,recoverDocumentaryResumptionPublication,lifecycleCommonLeaseBinding,withLifecycleRecoveryPublicationLock,assertExecutionPublicationLock} from './execution-publication.mjs';
import {initialMetadata,resolveExecutionFilesystemRoots,resolveExecutionFilesystemContext,ensureExecutionMaterialRoot,hasUntrustedGitAuthorityOverride,validateCurrentOperationAllocationBinding} from './execution-publication.mjs';

import {projectDocumentaryPreparation,restoreDocumentaryPreparationArtifacts,projectInitialPreparation,approveInitialPreparation,validateCurrentPreparation} from './execution-preparation-current.mjs';

const run=promisify(execFile);
const sha=bytes=>`sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const hex=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=value=>Buffer.from(JSON.stringify(value)+'\n','utf8');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const order=(a,b)=>a<b?-1:a>b?1:0;
const here=path.resolve(fileURLToPath(import.meta.url));
function fail(code,message) {throw Object.assign(new Error(message),{code});}
async function maybe(file) {try {return await fs.lstat(file);}catch(error){if(error.code==='ENOENT')return null;throw error;}}
async function readJson(file) {return parseCurrentJson((await readOwnedFile(file)).bytes.toString('utf8'));}
async function put(file,value) {await writeNew(file,json(value));await syncLockParent(path.dirname(file));}
async function active(specPath,owner) {
  const image=await captureCurrentActiveExecution(specPath,owner);
  return {...image,activation:parseCurrentJson(Buffer.from(image.activationBytes).toString('utf8'))};
}
async function quiet(specPath,requestedSlice=null) {
  const image=await captureCurrentExecution(specPath,{requestedSlice});
  return {...image,activation:parseCurrentJson(Buffer.from(image.activationBytes).toString('utf8'))};
}
function baseFiles(image) {return new Map([...image.files].map(([name,bytes])=>[name,Buffer.from(bytes)]));}
function identity(metadata) {return {dev:String(metadata.dev),ino:String(metadata.ino)};}
async function realDirectory(directory) {
  const metadata=await fs.lstat(directory);
  if(!metadata.isDirectory() || metadata.isSymbolicLink() || await fs.realpath(directory)!==directory)
    fail('TEMP_ROOT_UNPROVEN',`real directory required: ${directory}`);
  return metadata;
}
async function namespaceFor(context,{create=false,filesystemContext=null}={}) {
  const workspace=executionWorkspaceFromContext(context,{...(filesystemContext===null?{}:{filesystemContext})});
  const roots=await (create?resolveExecutionFilesystemContext:resolveExecutionFilesystemRoots)(workspace);
  if(roots.productRoot!==context.productRoot)fail('TEMP_ROOT_UNPROVEN','operation product root differs from official context');
  if(create&&roots.exclusion.kind==='git-ignore-unverified') {
    if(hasUntrustedGitAuthorityOverride(process.env))
      fail('TEMP_ROOT_UNPROVEN','Git repository/index/configuration overrides are not accepted. Retry this same worktree from a fresh trusted project terminal that does not inject Git overrides; if the host adds them again, contact its operator. Do not change global Git settings.');
    try {await run('git',['-C',roots.productRoot,'check-ignore','-q','--',roots.temporaryRoot+path.sep],
      {shell:false,timeout:10000,maxBuffer:16384,encoding:'utf8',windowsHide:true});}
    catch {fail('TEMP_ROOT_UNPROVEN',`operation namespace is not Git-ignored: ${roots.temporaryRoot}`);}
  }
  const resolved=create?await ensureExecutionMaterialRoot(workspace,roots):roots;
  return {namespace:resolved.materialRoot,registry:resolved.operationRegistry,key:resolved.specKey,
    exists:resolved.materialRootIdentity!==null,identity:resolved.materialRootIdentity,device:resolved.officialAnchor.identity.dev,
    filesystemContext:{productRoot:resolved.productRoot,temporaryRoot:resolved.temporaryRoot,excludedRoots:resolved.excludedRoots},
    filesystemBinding:{targetParentIdentity:resolved.targetParentIdentity,leaseParentIdentity:resolved.leaseParentIdentity,materialRootIdentity:resolved.materialRootIdentity}};
}
export async function allocateCurrentLocalReviewCandidate(context,{filesystemContext=null}={}) {
  const location=await namespaceFor(context,{create:true,filesystemContext});
  const workspace=executionWorkspaceFromContext(context,{filesystemContext:location.filesystemContext});
  return withExecutionPublicationLock(workspace,async()=>{
    const current=await namespaceFor(context,{filesystemContext:location.filesystemContext});
    if(!same(current.filesystemBinding,location.filesystemBinding))fail('OWNER_UNCERTAIN','local-review physical namespace changed before allocation');
    await assertNoPendingExecutionPublication(workspace);
    return fs.realpath(await fs.mkdtemp(path.join(location.namespace,'local-review-')));
  });
}
async function registryAt(location,executionRoot) {
  const exists=await maybe(location.registry);
  if(!exists) return {format:'stnl-current-operation-registry-v1',executionRoot,operations:[]};
  const registry=await readJson(location.registry);
  if(registry.format!=='stnl-current-operation-registry-v1' || registry.executionRoot!==executionRoot
    || !Array.isArray(registry.operations)) fail('OWNER_UNCERTAIN','current operation registry differs');
  for(const entry of registry.operations) {
    if(!entry || typeof entry.operationId!=='string' || typeof entry.marker!=='string'
      || entry.marker!==path.join(location.namespace,entry.operationId,'owner.json'))
      fail('OWNER_UNCERTAIN','current operation registry has a foreign entry');
  }
  return registry;
}
async function saveRegistry(location,current) {
  if(await maybe(location.registry)) await persistAllocation(location.registry,current);
  else await put(location.registry,current);
}
function usesCurrentChecks(image,owner) {
  if(owner.preparationRevision===1 || owner.operation==='EXECUTE_SLICE')return true;
  const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
  const current=continuity.deliveries.find(item=>item.deliveryId===owner.deliveryId);
  if(!current?.evidence)return false;
  const bundle=parseCurrentJson(Buffer.from(image.files.get(current.evidence.path)).toString('utf8'));
  if(bundle.implementation.some(item=>item.recordFormat==='stnl-task-record-v2'))return true;
  if(!bundle.validation || bundle.validation.recordFormat!=='stnl-task-record-v2')return false;
  const captured=restoreCaptureSources('current-validation',bundle.validation,new Map(bundle.objects.map(item=>[item.id,Buffer.from(item.bytesBase64,'base64')])));
  return ['stnl-current-validation-request-v1','stnl-current-validation-request-v2'].includes(parseCurrentJson(Buffer.from(captured.validationRequest).toString('utf8')).format);
}
function formalPredecessor(op,image) {
  if(op.owner.operation!=='VALIDATE_SLICE'||!op.binding.normalization)return null;
  const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
  const current=continuity.deliveries.find(item=>item.deliveryId===op.owner.deliveryId);
  const bundle=parseCurrentJson(Buffer.from(image.files.get(current.evidence.path)).toString('utf8'));
  const record=bundle.support.find(item=>item.kind==='rejection'
    &&item.operationAttemptId===op.binding.normalization.sourceOperationAttemptId);
  if(!record)fail('OWNER_MISMATCH','formal recovery predecessor is absent');
  const capture=restoreCaptureSources('current-validation',record,new Map(bundle.objects.map(item=>[item.id,Buffer.from(item.bytesBase64,'base64')])));
  return {request:parseCurrentJson(Buffer.from(capture.validationRequest).toString('utf8')),
    agent:parseCurrentJson(Buffer.from(capture.agentBinding).toString('utf8')).agentId,
    agents:bundle.support.filter(item=>item.kind==='rejection'&&item.origin.operation==='VALIDATE_SLICE').map(item=>{
      const cap=restoreCaptureSources('current-validation',item,new Map(bundle.objects.map(x=>[x.id,Buffer.from(x.bytesBase64,'base64')])));
      return parseCurrentJson(Buffer.from(cap.agentBinding).toString('utf8')).agentId;
    })};
}
function requireS2(image,slice,operation,{successor=false}={}) {
  const activation=image.activation;
  if(activation.preparationRevision<=1 || activation.activeAttempt!==null
    || !['EXECUTE_SLICE','VALIDATE_SLICE','APPLY_FINDINGS'].includes(operation)
    || image.inspection.normalHandoff?.operation!==operation
    || image.inspection.normalHandoff?.slice!==slice)
    fail('UNSUPPORTED_FORMAT','EC-1 native profile requires an exact converted S2 handoff');
  const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
  const pristine=continuity.deliveries.find(item=>item.slice===slice);
  if(operation==='EXECUTE_SLICE') {
    if(successor) {
      const facts=image.inspection.deliveries.find(item=>item.slice===slice);
      if(!pristine?.evidence || pristine.normalization?.operation!=='EXECUTE_SLICE'
        || pristine.normalization.status!=='settled' || pristine.normalization.round<1 || pristine.normalization.round>=MAX_NATIVE_PRODUCER_TURNS
        || pristine.normalization.consumedInvocations>=MAX_NATIVE_PRODUCER_TURNS || facts?.observedValidation==='uncertain')
        fail('NORMALIZATION_NOT_ELIGIBLE','EXECUTE predecessor is not a verified settled refusal');
      return pristine;
    }
    if(pristine?.evidence!==null || pristine.validation!=='unvalidated'
      || pristine.normalization!==null || pristine.lastDiagnostic!==null
      || Object.values(pristine.counters).some(value=>value!==0)
      || currentEvidenceValueSha256(pristine.baseline)!==currentEvidenceValueSha256(image.observedByDelivery.get(pristine.deliveryId)?.manifest))
      fail('EVIDENCE_STALE','current EXECUTE requires an unconsumed pristine delivery');
    return pristine;
  }
  if(usesCurrentChecks(image,{deliveryId:pristine?.deliveryId,operation,preparationRevision:activation.preparationRevision})) {
    if(!pristine?.evidence || pristine.normalization!==null && !(successor&&pristine.normalization.operation===operation
        &&pristine.normalization.status==='settled'&&pristine.normalization.round>=1&&pristine.normalization.round<MAX_NATIVE_PRODUCER_TURNS)
      || image.inspection.deliveries.some(item=>item.formalStatus==='BLOCKED'||item.observedValidation==='uncertain'))
      fail('OWNER_UNCERTAIN','current implementation predecessor is not eligible');
    if(operation==='APPLY_FINDINGS') {
      const bundle=parseCurrentJson(Buffer.from(image.files.get(pristine.evidence.path)).toString('utf8'));
      if(image.inspection.deliveries.find(item=>item.slice===slice)?.formalStatus!=='NEEDS_FIX'
        || !bundle.openFindings.some(item=>item.severity==='blocking')
        || currentEvidenceValueSha256(bundle.validation.testedWork)!==currentEvidenceValueSha256(image.observedByDelivery.get(pristine.deliveryId)?.manifest))
        fail('EVIDENCE_STALE','current APPLY requires a sealed blocking formal and unchanged product');
    }
    return pristine;
  }
  if(continuity.deliveries.some(item=>item.normalization!==null && !(successor && item.slice===slice
      && item.normalization.status==='settled' && item.normalization.round>=1 && item.normalization.round<MAX_NATIVE_PRODUCER_TURNS)
    || item.validation==='uncertain'))
    fail('UNSUPPORTED_FORMAT','another normalization or uncertain delivery blocks native execution');
  const current=continuity.deliveries.find(item=>item.slice===slice);
  const inspected=image.inspection.deliveries.find(item=>item.slice===slice);
  if(continuity.completed.length) {
    const bundle=current?.evidence?parseCurrentJson(Buffer.from(image.files.get(current.evidence.path)).toString('utf8')):null;
    if(bundle?.validation?.recordFormat!=='stnl-task-record-v2'
      || bundle.validation.origin.transport!=='native' || bundle.implementation.length
      || bundle.openDivergences.length)
      fail('UNSUPPORTED_FORMAT','completed native profile requires a verified native formal base');
    const captured=restoreCaptureSources('current-validation',bundle.validation,
      new Map(bundle.objects.map(item=>[item.id,Buffer.from(item.bytesBase64,'base64')])));
    const origin=parseCurrentJson(Buffer.from(captured.origin).toString('utf8'));
    if(!origin.admission)fail('UNSUPPORTED_FORMAT','completed native base lacks official A0/A1 admission');
    if(operation==='VALIDATE_SLICE' && !successor
      && !(inspected.formalStatus==='PASS'&&current.validation==='current'&&!bundle.openFindings.length)
      && !['TESTS_PASS','TESTS_FAIL'].includes(inspected.auxiliaryStatus)
      && !(current.localRevision>bundle.validation.origin.localRevision&&current.validation==='revalidation-required'&&current.normalization===null))
      fail('UNSUPPORTED_FORMAT','completed formal requires a closed PASS or concluded findings checks');
  }
  if(!current || !inspected || current.counters.validationAttempts<1
    || (current.evidence===null && current.lastDiagnostic?.code!=='EVIDENCE_INCOMPLETE')
    || inspected.formalStatus==='BLOCKED')
    fail('UNSUPPORTED_FORMAT','EC-1 S2 proof boundary is not eligible');
  if(image.inspection.deliveries.some(item=>item.formalStatus==='BLOCKED' || item.observedValidation==='uncertain'))
    fail('OWNER_UNCERTAIN','another delivery blocks current execution');
  if(successor && (current.normalization?.operation!==operation
    || current.normalization?.status!=='settled' || current.normalization.round<1 || current.normalization.round>=MAX_NATIVE_PRODUCER_TURNS
    || operation==='APPLY_FINDINGS' && current.normalization.consumedInvocations>=MAX_NATIVE_PRODUCER_TURNS
    || image.activation.lastAttempt?.outcome!=='rejected'
    || image.activation.lastAttempt?.operationAttemptId!==current.lastDiagnostic?.operationAttemptId
    || (operation==='VALIDATE_SLICE'?inspected.formalStatus!==null
      :inspected.formalStatus!=='NEEDS_FIX') || !current.evidence))
    fail('NORMALIZATION_NOT_ELIGIBLE','official rejection is not settled for an independent successor');
  if(operation==='APPLY_FINDINGS') {
    const bundle=parseCurrentJson(Buffer.from(image.files.get(current.evidence.path)).toString('utf8'));
    const observed=image.observedByDelivery.get(current.deliveryId)?.manifest;
    if(inspected.formalStatus!=='NEEDS_FIX' || current.validation!=='revalidation-required'
      || bundle.validation?.recordFormat!=='stnl-task-record-v2'
      || !bundle.openFindings.some(item=>item.severity==='blocking')
      || currentEvidenceValueSha256(current.baseline)!==currentEvidenceValueSha256(observed))
      fail('EVIDENCE_STALE','APPLY requires a sealed blocking formal and unchanged pre-edit product');
  }
  return current;
}
async function initialSuccessorOwnsDrift(image,current,continuity) {
  const last=image.activation.lastAttempt;
  if(!current?.evidence || current.normalization?.operation!=='EXECUTE_SLICE'
    || current.normalization.status!=='settled' || current.normalization.consumedInvocations>=MAX_NATIVE_PRODUCER_TURNS
    || last?.outcome!=='rejected' || last.operation!=='EXECUTE_SLICE' || last.deliveryId!==current.deliveryId
    || last.operationAttemptId!==current.normalization.sourceOperationAttemptId
    || last.operationAttemptId!==current.lastDiagnostic?.operationAttemptId)return false;
  const snapshot=parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'));
  const delivery=snapshot.normativeProjection.deliveries.find(item=>item.deliveryId===current.deliveryId);
  const {areas,inputs}=verifyWorkObservation('initial-implementation',{context:image.context,delivery,slice:current.slice});
  const ownBaseline=new Map(current.baseline.entries.map(entry=>[entry.path,entry]));
  const ownObservation=image.observedByDelivery.get(current.deliveryId);
  if(!ownObservation)return false;
  const ownNow=new Map(ownObservation.manifest.entries.map(entry=>[entry.path,entry]));
  // Only a literal absent entry (leaf or ancestor) proves absence here. A
  // projected directory's omitted children are not a complete inventory.
  const absent=(entries,name)=>{
    for(let current=name;current!=='.';current=path.posix.dirname(current)) {
      const entry=entries.get(current);
      if(entry?.kind==='absent')return true;
      if(current===name&&entry)return false;
    }
    return false;
  };
  const newDirectories=new Set(),newFiles=new Set(),contextRoots=new Set();
  let found=false;
  for(const prior of continuity.deliveries) {
    if(prior===current)continue;
    const status=image.inspection.deliveries.find(item=>item.deliveryId===prior.deliveryId);
    if(status?.observedValidation!=='revalidation-required')continue;
    if(!prior.evidence)return false;
    const bundle=parseCurrentJson(Buffer.from(image.files.get(prior.evidence.path)).toString('utf8'));
    if(!bundle.validation || status.formalStatus!=='PASS')return false;
    const beforeByPath=new Map(bundle.validation.testedWork.entries.map(entry=>[entry.path,entry]));
    const observed=image.observedByDelivery.get(prior.deliveryId)?.manifest;
    if(!observed)return false;
    const now=new Map(observed.entries.map(entry=>[entry.path,entry]));
    // Check the union: directory child additions are real stale dependencies,
    // even when another changed file is legitimately owned by this executor.
    for(const name of new Set([...beforeByPath.keys(),...now.keys()])) {
      const before=beforeByPath.get(name),after=now.get(name);
      if(isDeepStrictEqual(before??null,after??null))continue;
      if(before?.kind==='directory' && after?.kind==='directory') {
        if(before.mode!==after.mode)return false;
        if(before.externalContextSha256!==after.externalContextSha256) {
          const original=ownBaseline.get(name),selected=ownNow.get(name);
          if(original?.kind!=='directory'||selected?.kind!=='directory'
            ||original.externalContextSha256===undefined
            ||original.externalContextSha256!==selected.externalContextSha256
            ||original.mode!==selected.mode)return false;
          contextRoots.add(name);
        }
        continue;
      }
      if(after?.kind==='directory'&&(!before||before.kind==='absent')) {
        if(!absent(beforeByPath,name)||!absent(ownBaseline,name)
          ||!isDeepStrictEqual(ownNow.get(name)??null,after))return false;
        newDirectories.add(name);continue;
      }
      // Existing directory replacement/removal is outside this narrow case.
      if(before?.kind==='directory' || after?.kind==='directory')return false;
      if(inputs.some(input=>input.path===name)
        || !areas.some(area=>area.path===name || area.kind==='directory'&&name.startsWith(area.path+'/'))
        || !isDeepStrictEqual(ownNow.get(name)??null,after??null))return false;
      const baseline=ownBaseline.get(name);
      if(!before || before.kind==='absent') {
        // Broad directory authorization does not prove that an added package,
        // resolver configuration or discovery input belongs to this attempt.
        // Only an explicitly approved file with captured absence can qualify.
        if(after?.kind!=='file' || !absent(ownBaseline,name)
          || !areas.some(area=>area.kind==='file'&&area.path===name))return false;
        newFiles.add(name);
      } else if(!isDeepStrictEqual(baseline??null,before))return false;
      found=true;
    }
  }
  // A's projected exact-file domain need not contain B's output leaf. An
  // unchanged B external-context fingerprint over the identical physical root
  // can explain A's context delta, but only through B's exact owned leaf delta.
  // This admits correction of the authenticated B refusal, never keeps A PASS.
  for(const root of contextRoots) {
    let explained=false;
    for(const name of new Set([...ownBaseline.keys(),...ownNow.keys()])) {
      if(name!==root&&!name.startsWith(root+'/'))continue;
      const before=ownBaseline.get(name),after=ownNow.get(name);
      if(isDeepStrictEqual(before??null,after??null))continue;
      if(before?.kind==='directory'||after?.kind==='directory') {
        if(before?.kind==='directory'&&after?.kind==='directory') {
          if(before.mode!==after.mode||before.externalContextSha256!==after.externalContextSha256)return false;
        } else if(after?.kind!=='directory'||!absent(ownBaseline,name))return false;
        continue;
      }
      if(absent(ownBaseline,name)&&absent(ownNow,name))continue;
      if(inputs.some(input=>input.path===name)||!areas.some(area=>area.kind==='file'&&area.path===name)
        ||!['file','absent'].includes(after?.kind)
        ||before?.kind!=='file'&&!absent(ownBaseline,name))return false;
      explained=true;
    }
    if(!explained)return false;
    found=true;
  }
  if(!found)return false;
  return !newDirectories.size||await verifyInitialStructuralAdditions(image,ownObservation,ownNow,newDirectories,newFiles);
}
function documentaryDecision(image,{requestId,requestedSlice,requestedOperation,terminal=false},admitted=null) {
  if(typeof requestId!=='string'||!requestId.trim()||requestId.length>512)fail('INVALID_ARGUMENTS','a stable current user request ID is required');
  const handoff=admitted??image.inspection.normalHandoff;
  if(!handoff)fail('RESUMPTION_TARGET_CURRENT','requested target has no pending operation');
  if(typeof terminal!=='boolean'||terminal&&requestedOperation!=='VALIDATE_SLICE')fail('INVALID_ARGUMENTS','terminal selection requires explicit validation');
  const base={format:'stnl-documentary-request-v1',requestId,requestedSlice,requestedOperation,terminal:terminal&&handoff.operation==='VALIDATE_SLICE'&&handoff.slice===requestedSlice,
    slice:handoff.slice,operation:handoff.operation,activationId:image.activation.activationId,newAttemptLimit:1};
  return {...base,decisionSha256:sha(json(base))};
}
async function assertUnusedDocumentaryRequest(image,location,request) {
  const matches=value=>value?.requestId===request.requestId&&value.slice===request.slice&&value.operation===request.operation&&value.terminal===request.terminal;
  if(image.activation.lastAttempt?.abort) {
    const disposition=validateCurrentAbortDisposition(image.activation.lastAttempt);
    if(matches(disposition.origin.admission?.binding?.documentaryRequest))fail('RESUMPTION_ATTEMPT_CONSUMED','the retained abort already consumed this user request');
  }
  // The ordinary retained operation allocations already hold consumed grants.
  // No new ledger or retry counter is created by documentary admission.
  if(location.exists)for(const name of await fs.readdir(location.namespace))if(/^[a-f0-9-]{36}$/u.test(name)) {
    const file=path.join(location.namespace,name,'owner.json');
    if(await maybe(file)) {const prior=await readJson(file);if(matches(prior.binding?.documentaryRequest))
      fail('RESUMPTION_ATTEMPT_CONSUMED','this current user request already admitted an attempt for this phase and slice');}
  }
  // Copying a project does not renew grants which survived inside native proof.
  for(const [name,bytes] of image.files)if(name.startsWith('evidence/')) {
    const bundle=parseCurrentJson(Buffer.from(bytes).toString('utf8'));
    for(const object of bundle.objects??[]) {
      let source;try{source=parseCurrentJson(Buffer.from(object.bytesBase64,'base64').toString('utf8'));}catch{continue;}
      if(source?.originUtf8) {try{source=parseCurrentJson(source.originUtf8);}catch{continue;}}
      if(matches(source?.admission?.binding?.documentaryRequest))
        fail('RESUMPTION_ATTEMPT_CONSUMED','native evidence already consumed this request for this phase and slice');
    }
  }
}

function invocationLimit(op) {
  const request=op.binding.documentaryRequest;if(!request)return MAX_NATIVE_PRODUCER_TURNS;
  validateDocumentaryRequest(request);
  if(request.slice!==op.owner.slice||request.operation!==op.owner.operation||request.activationId!==op.binding.baseActivationId)
    fail('OWNER_MISMATCH','documentary invocation limit is not bound to this owner');
  return request.newAttemptLimit;
}
function resumptionOf(image) {return parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8')).resumption??null;}
function assertResumptionBudget(image,slice,operation,{dispatchRound=null}={}) {
  if(!resumptionOf(image))return;
  if(dispatchRound!==null&&dispatchRound>1)
    fail('RESUMPTION_ATTEMPT_CONSUMED','one new attempt was admitted; an additional attempt needs a new current user decision');
}
function assertResumptionObservation(image,slice,request=null,operation='EXECUTE_SLICE') {
  if(operation!=='EXECUTE_SLICE')return;
  const resumption=resumptionOf(image);if(!resumption)return;
  const granted=request??{requestedOperation:resumption.operation,requestedSlice:resumption.slice};
  if(['EXECUTE_SLICE','APPLY_FINDINGS'].includes(granted.requestedOperation)&&granted.requestedSlice===slice)return;
  const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
  const current=continuity.deliveries.find(item=>item.slice===slice);
  if(!isDeepStrictEqual(current?.baseline,image.observedByDelivery.get(current?.deliveryId)?.manifest))
    fail('RESUMPTION_SCOPE_CHANGED','validation/dependency bootstrap observes existing implementation; it does not authorize product edits');
}
async function requireInitial(image,slice,operation,{successor=false}={}) {
  assertResumptionBudget(image,slice,operation);
  const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
  const current=continuity.deliveries.find(item=>item.slice===slice);
  const ownsDrift=successor && operation==='EXECUTE_SLICE' && image.inspection.state==='EVIDENCE_STALE'
    && image.inspection.normalHandoff?.operation==='VALIDATE_SLICE'
    && image.inspection.normalHandoff?.slice!==slice && await initialSuccessorOwnsDrift(image,current,continuity);
  if(image.activation.preparationRevision!==1 || image.activation.activeAttempt!==null
    || !['EXECUTE_SLICE','VALIDATE_SLICE','APPLY_FINDINGS'].includes(operation)
    || !ownsDrift && (image.inspection.normalHandoff?.operation!==operation
      || image.inspection.normalHandoff?.slice!==slice))
    fail('UNSUPPORTED_FORMAT','EC-1 Initial requires the exact official handoff');
  if(continuity.completed.length || continuity.deliveries.some(item=>item.localRevision!==1
    || item.normalization!==null && !(successor&&item.slice===slice&&item.normalization.operation===operation
      &&item.normalization.status==='settled'&&item.normalization.round>=1&&item.normalization.round<MAX_NATIVE_PRODUCER_TURNS) || item.validation==='uncertain') || !current)
    fail('UNSUPPORTED_FORMAT','Initial excludes completed, local review and uncertain delivery');
  if(image.inspection.deliveries.some(item=>item.formalStatus==='BLOCKED'
    || item.observedValidation==='uncertain')) fail('OWNER_UNCERTAIN','another delivery blocks Initial');
  if(operation==='EXECUTE_SLICE' && !successor && (current.evidence!==null
    || Object.values(current.counters).some(value=>value!==0)
    || currentEvidenceValueSha256(current.baseline)!==currentEvidenceValueSha256(image.observedByDelivery.get(current.deliveryId)?.manifest)))
    fail('EVIDENCE_STALE','Initial EXECUTE requires pristine baseline and zero consumption');
  if(operation!=='EXECUTE_SLICE' && !current.evidence)
    fail('EVIDENCE_INCOMPLETE','Initial formal or APPLY requires captured evidence');
  if(operation==='APPLY_FINDINGS') {
    const snapshot=parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'));
    const leaf=snapshot.normativeProjection.deliveries.find(item=>item.deliveryId===current.deliveryId);
    const authority={preparationRevision:1,localRevision:1,normativeSha256:snapshot.normativeSha256,
      delivery:leaf,context:{requirementsAuthority:image.requirementsAuthority,
        objective:snapshot.normativeProjection.global.objective,strategy:snapshot.normativeProjection.global.strategy,
        risks:snapshot.normativeProjection.global.risks}};
    const facts=inspectCurrentEvidence({context:image.context,authority,
      bundleBytes:image.files.get(current.evidence.path),counters:current.counters,
      baseline:current.baseline,observedWork:image.observedByDelivery.get(current.deliveryId).manifest});
    if(facts.formalStatus!=='NEEDS_FIX' || !facts.openFindings.some(item=>item.severity==='blocking'))
      fail('EVIDENCE_STALE','Initial APPLY requires a sealed blocking formal');
  }
  return current;
}

function removalPath(root,round,name) {
  return path.join(root,`round-${round}.removal-${hex(Buffer.from(name,'utf8'))}.json`);
}
function removalCandidates(manifest,info) {
  return manifest.entries.filter(item=>item.kind==='file'
    && info.areas.some(area=>area.path===item.path||area.kind==='directory'&&item.path.startsWith(area.path+'/'))
    && !info.inputs.some(input=>input.path===item.path));
}
async function captureRemovalBefore({root,context,owner,round,manifest,info}) {
  let total=0;
  for(const entry of removalCandidates(manifest,info)) {
    const filename=removalPath(root,round,entry.path),source=await readOwnedFile(path.join(context.productRoot,entry.path));
    total+=source.bytes.length;if(total>128*1024*1024)fail('EVIDENCE_INCOMPLETE','removal source capture exceeds 128 MiB');
    const metadata=await fs.lstat(path.join(context.productRoot,entry.path));
    if(sha(source.bytes)!==entry.sha256 || (metadata.mode&0o777)!==entry.mode)
      fail('EVIDENCE_STALE','removal baseline changed before immutable byte capture');
    const proof=json({format:'stnl-current-removal-proof-v1',owner,round,path:entry.path,
      sha256:entry.sha256,mode:entry.mode,bytesBase64:source.bytes.toString('base64')});
    if(await maybe(filename)) {
      if(!(await readOwnedFile(filename)).bytes.equals(proof))fail('EVIDENCE_STALE','removal source already differs');
    } else await writeNew(filename,proof);
  }
}
// Explicit user-authorized revalidation, not an automatic handoff or a retry
// of an uncertain producer. The previous BLOCKED proof remains immutable.
function blockedRevalidation(image,slice,operation,{successor=false,activeOwner=null}={}) {
  if(operation!=='VALIDATE_SLICE'||successor||(activeOwner===null?image.activation.activeAttempt!==null
    :image.activation.activeAttempt?.operationAttemptId!==activeOwner.operationAttemptId
      ||image.activation.activeAttempt?.ownershipToken!==activeOwner.ownershipToken))
    fail('BLOCKED_REVALIDATION_NOT_ELIGIBLE','blocked revalidation requires quiet formal validation');
  const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
  const current=continuity.deliveries.find(item=>item.slice===slice);
  const facts=image.inspection.deliveries.find(item=>item.slice===slice);
  if(!current?.evidence||current.normalization!==null||facts?.formalStatus!=='BLOCKED'
    ||facts.auxiliaryStatus==='BLOCKED'||facts.observedValidation==='uncertain'
    ||image.inspection.deliveries.some(item=>item.slice!==slice&&(item.formalStatus==='BLOCKED'
      ||item.auxiliaryStatus==='BLOCKED'||item.observedValidation==='uncertain'
      ||item.diagnostics?.some(diagnostic=>!image.milestoneDeliveryIds?.includes(item.deliveryId)
        ||diagnostic.kind!=='observation'||diagnostic.field!=='observedWork'||diagnostic.reason!=='EVIDENCE_STALE'))))
    fail('BLOCKED_REVALIDATION_NOT_ELIGIBLE','only a recorded formal BLOCKED without other unresolved work can be revalidated');
  if(!usesCurrentChecks(image,{preparationRevision:image.activation.preparationRevision,deliveryId:current.deliveryId,operation}))
    fail('UNSUPPORTED_FORMAT','blocked revalidation requires current checks');
  const bundle=parseCurrentJson(Buffer.from(image.files.get(current.evidence.path)).toString('utf8'));
  if(!bundle.validation||bundle.support.some(item=>item.kind==='rejection')
    ||image.activation.lastAttempt?.outcome!=='recorded'
    ||image.activation.lastAttempt.operationAttemptId!==bundle.validation.origin.operationAttemptId)
    fail('BLOCKED_REVALIDATION_NOT_ELIGIBLE','blocked revalidation requires the latest concluded formal, not a refusal');
  const snapshot=parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'));
  if(snapshot.resumption)fail('UNSUPPORTED_FORMAT','documentary request cannot authorize another blocked invocation');
  const delivery=snapshot.normativeProjection.deliveries.find(item=>item.deliveryId===current.deliveryId);
  const info=verifyWorkObservation('initial-implementation',{context:image.context,delivery,slice});
  const members=[...snapshot.deliveries,...snapshot.completed];
  const allAreas=[...snapshot.normativeProjection.deliveries,...snapshot.normativeProjection.completed].flatMap(leaf=>
    verifyWorkObservation('initial-implementation',{context:image.context,delivery:leaf,slice:members.find(item=>item.deliveryId===leaf.deliveryId)?.slice}).areas);
  const inputs=new Set(info.inputs.map(item=>item.path).filter(name=>!allAreas.some(area=>
    area.path===name||area.kind==='directory'&&name.startsWith(area.path+'/'))));
  const before=new Map(bundle.validation.testedWork.entries.map(item=>[item.path,item]));
  const after=new Map(image.observedByDelivery.get(current.deliveryId).manifest.entries.map(item=>[item.path,item]));
  for(const name of new Set([...before.keys(),...after.keys()])) {
    const old=before.get(name),next=after.get(name);
    if(isDeepStrictEqual(old,next))continue;
    if(!inputs.has(name)||old?.kind!=='file'||next?.kind!=='file'||old.mode!==next.mode)
      fail('EVIDENCE_STALE','blocked revalidation permits only content refresh of declared existing input files; outputs and scope must stay unchanged');
  }
  return current;
}
// The file profile is intentionally unavailable to deployed clients. Only the
// isolated replay fixture has a cooperative, single-turn host for this protocol.
const fileProtocol='stnl-private-draft-v1';
const draftLimit=1024*1024;
const draftEntry=fileURLToPath(new URL('../../../../scripts/test-same-operation-replay.mjs',import.meta.url));
function requireDraft(condition,reason,code='DRAFT_AUTHORITY') {
  if(!condition)fail(code,reason);
}
function checkDraftPair(pair) {
  const {controller,reviewer,client,turn,session,generation,maxBytes,reviewable,exclusive}=pair??{};
  requireDraft(isDeepStrictEqual(pair,{controller,reviewer,client,turn,session,generation,maxBytes,reviewable,exclusive})
    &&controller===fileProtocol&&reviewer===fileProtocol&&['synthetic-codex','synthetic-claude'].includes(client)
    &&[session,turn,generation].every(value=>typeof value==='string'&&/^[a-f0-9-]{36}$/u.test(value))
    &&new Set([session,turn,generation]).size===3&&reviewable===true&&exclusive===true
    &&Number.isSafeInteger(maxBytes)&&maxBytes>0&&maxBytes<=draftLimit,'incompatible or unreviewable draft profile');
}
async function admitDraft(pair,{operation,specPath,successor,retryBlocked,documentaryRequest,filesystemContext,terminal}) {
  checkDraftPair(pair);
  const product=path.dirname(specPath);
  requireDraft(operation==='VALIDATE_SLICE'&&!successor&&!retryBlocked&&!documentaryRequest&&!filesystemContext
    &&terminal===false&&process.env.NODE_TEST_CONTEXT&&path.resolve(process.argv[1])===draftEntry
    &&path.dirname(product)===path.resolve('tmp/current-seeds')&&path.basename(product).startsWith('ec1-')
    &&specPath===path.join(product,'requirements.md')&&typeof process.getuid==='function'
    &&Number.isInteger(fs.constants.O_NOFOLLOW)&&Number.isInteger(fs.constants.O_NONBLOCK),
    'file profile requires the isolated ordinary formal fixture');
  const stat=await realDirectory(product);
  requireDraft(stat.uid===process.getuid()&&(stat.mode&0o7777)===0o700,'private fixture workspace required');
  return {pair:structuredClone(pair),hostPid:process.pid,cwd:process.cwd(),executable:process.execPath,helper:here,
    productIdentity:identity(stat)};
}
function draftSession(binding) {
  const selected=binding.privateDraft;
  checkDraftPair(selected?.pair);
  requireDraft(selected.helper===here&&selected.cwd===process.cwd()&&selected.executable===process.execPath
    &&(selected.hostPid===process.pid||selected.hostPid===process.ppid&&path.resolve(process.argv[1])===here),
    'original draft session, helper and working directory required','DRAFT_SESSION');
  return selected;
}
function draftLocation(binding) {
  const root=path.join(binding.filesystemContext.temporaryRoot,'draft-'+binding.operationId);
  return {root,file:path.join(root,'response.json')};
}
function draftIdentity(s) {
  return {...identity(s),birth:String(s.birthtimeNs),uid:String(s.uid),mode:Number(s.mode&0o7777n)};
}
function draftVersion(s) {
  return {identity:draftIdentity(s),size:Number(s.size),mtime:String(s.mtimeNs),ctime:String(s.ctimeNs)};
}
async function draftDirectories(binding,root) {
  const product=binding.filesystemContext.productRoot;
  const dirs=[product,path.join(product,'tmp'),binding.filesystemContext.temporaryRoot,root];
  const chain=[];
  for(const dir of dirs) {
    const s=await fs.lstat(dir,{bigint:true});
    requireDraft(s.isDirectory()&&!s.isSymbolicLink()&&await fs.realpath(dir)===dir
      &&s.uid===BigInt(process.getuid())&&String(s.dev)===String(binding.filesystemDevice)
      &&(dir===root?(s.mode&0o7777n)===0o700n:(s.mode&0o022n)===0n),'unprotected draft ancestor','DRAFT_IDENTITY');
    chain.push(draftIdentity(s));
  }
  requireDraft(same(identity(chain[0]),binding.privateDraft.productIdentity)
    &&same(identity(chain[2]),binding.filesystemBinding.leaseParentIdentity),'draft parent changed','DRAFT_IDENTITY');
  return chain;
}
function regularDraft(stat,expected) {
  const id=draftIdentity(stat);
  requireDraft(stat.isFile()&&stat.nlink===1n&&id.uid===String(process.getuid())&&id.mode===0o600
    &&(!expected||same(id,expected)),'private draft file identity, type, links, owner or mode changed','DRAFT_IDENTITY');
  return id;
}
async function allocateDraft(op,dispatchId) {
  const selected=draftSession(op.binding);
  const {root,file}=draftLocation(op.binding);
  const {O_CREAT,O_EXCL,O_RDWR,O_NOFOLLOW}=fs.constants;
  await fs.mkdir(root,{mode:0o700});
  const chain=await draftDirectories(op.binding,root);
  const fd=await fs.open(file,O_CREAT|O_EXCL|O_RDWR|O_NOFOLLOW,0o600);
  try {
    const s=await fd.stat({bigint:true}),object=regularDraft(s);
    regularDraft(await fs.lstat(file,{bigint:true}),object);
    requireDraft(s.size===0n&&same(chain,await draftDirectories(op.binding,root)),'unstable private allocation','DRAFT_IDENTITY');
    await fd.sync();
    return {format:fileProtocol,purpose:'formal-preflight',...draftLocation(op.binding),chain,object,
      generation:selected.pair.generation,maxBytes:selected.pair.maxBytes,dispatchId,
      operationAttemptId:op.owner.operationAttemptId,selectionSha256:sha(json(selected))};
  } finally {await fd.close();}
}
async function draftBinding(op,origin,originBytes) {
  const selected=op.binding.privateDraft,seal=op.record.runner?.draftSeal;
  if(!selected&&!Object.hasOwn(origin,'privateDraft')&&!seal)return null;
  const d=origin.privateDraft;
  requireDraft(selected&&d&&seal&&op.owner.operation==='VALIDATE_SLICE'&&!op.binding.normalization
    &&!op.record.preVerificationContinuation&&!op.record.interruptedFormalReviewSource&&!op.record.ownedNativeLaunch
    &&origin.attempt===1&&!Object.hasOwn(origin,'terminalPreparationUtf8')&&origin.responseVariant===NATIVE_JUDGMENT_VARIANT
    &&same(origin.admission?.binding,op.binding)&&same(origin.owner,op.owner)
    &&d.format===fileProtocol&&d.purpose==='formal-preflight'&&d.dispatchId===op.record.runner.dispatchId
    &&origin.dispatchId===d.dispatchId&&d.operationAttemptId===op.owner.operationAttemptId
    &&d.generation===selected.pair.generation&&d.maxBytes===selected.pair.maxBytes
    &&d.selectionSha256===sha(json(selected))&&d.file===draftLocation(op.binding).file&&d.root===draftLocation(op.binding).root
    &&seal.mode===fileProtocol&&seal.descriptorSha256===sha(json(d))&&seal.originSha256===sha(originBytes)
    &&origin.requestSha256===sha((await readOwnedFile(op.record.runner.requestFile)).bytes),
    'reserved private transport, origin or request differs');
  draftSession(op.binding);
  return d;
}
async function draftStat(binding,d,fd=null) {
  requireDraft(same(await draftDirectories(binding,d.root),d.chain),'draft directory was replaced','DRAFT_IDENTITY');
  const leaf=await fs.lstat(d.file,{bigint:true});
  regularDraft(leaf,d.object);
  if(fd) {
    const current=await fd.stat({bigint:true});
    regularDraft(current,d.object);
    requireDraft(same(draftVersion(current),draftVersion(leaf)),'draft descriptor and path differ','DRAFT_CHANGED');
  }
  return draftVersion(leaf);
}
async function withDraft(binding,d,write,action) {
  const before=await draftStat(binding,d);
  const {O_RDWR,O_RDONLY,O_NOFOLLOW,O_NONBLOCK}=fs.constants;
  const fd=await fs.open(d.file,(write?O_RDWR:O_RDONLY)|O_NOFOLLOW|O_NONBLOCK);
  try {
    requireDraft(same(before,await draftStat(binding,d,fd)),'draft changed before open','DRAFT_CHANGED');
    return await action(fd,before);
  } finally {await fd.close();}
}
async function readDraft(binding,d) {
  return withDraft(binding,d,false,async(fd,before)=>{
    requireDraft(before.size>0&&before.size<=Math.min(d.maxBytes,draftLimit),'empty or oversized private document','DRAFT_SIZE');
    const bytes=Buffer.alloc(before.size);
    const got=await fd.read(bytes,0,bytes.length,0);
    const eof=await fd.read(Buffer.alloc(1),0,1,bytes.length);
    requireDraft(got.bytesRead===bytes.length&&!eof.bytesRead&&same(before,await draftStat(binding,d,fd)),
      'short read, trailing bytes or concurrent draft mutation','DRAFT_CHANGED');
    return {bytes,version:before};
  });
}
function decodeDraft(bytes) {
  try {
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
    if(text.startsWith('\uFEFF'))throw new Error('unexpected BOM');
    parseCurrentJson(text);
    return text;
  } catch(error) {fail('DRAFT_DOCUMENT','invalid private JSON document: '+error.message);}
}
async function authorizedDraft(originFile,responseFile) {
  requireDraft(typeof originFile==='string'&&path.isAbsolute(originFile)&&path.resolve(originFile)===originFile,
    'canonical absolute draft origin required','DRAFT_PATH');
  const {op,origin}=await opFromOrigin(originFile);
  const d=origin.privateDraft,runner=op.record.runner;
  requireDraft(d&&responseFile===d.file,'only the designated absolute response file is allowed','DRAFT_PATH');
  requireDraft(runner.status==='running'&&runner.agentId&&!await maybe(runner.responseFile),'draft turn is closed','DRAFT_FENCED');
  const agent=await readJson(path.join(op.root,'round-1.agent.json'));
  const claim=await readJson(path.join(op.root,'round-1.claim.json'));
  requireDraft(agent.agentId===runner.agentId&&agent.originFile===originFile&&claim.agentId===agent.agentId
    &&claim.originFile===originFile&&same(claim.owner,op.owner),'draft reviewer changed');
  const observed=path.join(op.root,'round-1.observation.json'),receipt=path.join(op.root,'round-1.verification.json');
  requireDraft(await maybe(receipt)&&await maybe(observed),'draft requires complete verification','EVIDENCE_INCOMPLETE');
  const image=await requireA1(op),work=image.observedByDelivery.get(op.owner.deliveryId);
  const obs=await readJson(observed),proof=await readJson(receipt);
  requireDraft(obs.status==='completed'&&obs.binding?.agentId===agent.agentId&&obs.binding.dispatchId===d.dispatchId
    &&obs.binding.requestSha256===origin.requestSha256&&same(obs.owner,op.owner)&&same(obs.checks,proof.checks)
    &&same(obs.executionContext,proof.executionContext)&&claim.boundWorkSha256===boundNativeWorkSha256(work),
    'draft observation or bound work changed','EVIDENCE_STALE');
  assertCompletedRunnerReceipt(proof,{verification:origin.verification,outputFile:receipt,workState:work.manifest,
    invocationBinding:{owner:op.owner,round:1,dispatchId:d.dispatchId,agentId:agent.agentId,
      requestSha256:origin.requestSha256,originSha256:runner.draftSeal.originSha256}});
  return {op,d,agentId:agent.agentId};
}

// The host owns the reviewed bytes and identity. No create, chmod, rename,
// removal or truncation on open. Serialize cooperative writers on this object.
const writingDrafts=new Set();
export async function writeNativeResponseFile(originFile,responseFile,bytes,actor) {
  requireDraft(!writingDrafts.has(responseFile),'draft writer is already active','DRAFT_BUSY');
  writingDrafts.add(responseFile);
  try {
    const {op,d,agentId}=await authorizedDraft(originFile,responseFile);
    const {session,turn,generation}=op.binding.privateDraft.pair;
    requireDraft(isDeepStrictEqual(actor,{agentId,session,turn,generation,dispatchId:d.dispatchId})
      &&Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=d.maxBytes,'unapproved draft writer or bytes');
    const reviewed=Buffer.from(bytes);
    decodeDraft(reviewed);
    return await withDraft(op.binding,d,true,async(fd,before)=>{
      await authorizedDraft(originFile,responseFile);
      requireDraft(same(before,await draftStat(op.binding,d,fd)),'draft changed before truncation','DRAFT_CHANGED');
      await fd.truncate(0);
      const written=await fd.write(reviewed,0,reviewed.length,0);
      await fd.sync();
      requireDraft(written.bytesWritten===reviewed.length&&same(before.identity,(await draftStat(op.binding,d,fd)).identity)
        &&(await readDraft(op.binding,d)).bytes.equals(reviewed),'draft write or readback differs','DRAFT_CHANGED');
      return {size:reviewed.length,sha256:sha(reviewed)};
    });
  } finally {writingDrafts.delete(responseFile);}
}
function reviewKey(op,d,version,digest) {
  return sha(json({version,digest,dispatchId:d.dispatchId,agentId:op.record.runner.agentId,
    originSha256:op.record.runner.draftSeal.originSha256}));
}
export async function validateNativeResponseFile(originFile,responseFile) {
  if(arguments.length!==2)fail('INVALID_ARGUMENTS','only origin and response file are admitted');
  const {op,d}=await authorizedDraft(originFile,responseFile);
  const {bytes,version}=await readDraft(op.binding,d);
  const result=await preflightNativeResponse(originFile,decodeDraft(bytes),d);
  requireDraft(same(version,await draftStat(op.binding,d))&&result.responseSha256===sha(bytes),
    'draft changed during preflight','DRAFT_CHANGED');
  return {...result,byteLength:bytes.length,reviewKey:reviewKey(op,d,version,result.responseSha256)};
}

// A consultative result is only a client-side gate. There is no second
// receipt or trusted verdict here. Capture independently authenticates the
// observation and parses the original terminal after the byte comparison.
async function compareDraft(op,d,raw,review) {
  const {bytes,version}=await readDraft(op.binding,d);
  const digest=sha(bytes);
  requireDraft(bytes.length===raw.length&&digest===sha(raw)&&bytes.equals(raw),
    'official terminal differs from private bytes','DRAFT_MISMATCH');
  requireDraft(review?.status==='valid-envelope'&&review.operation==='VALIDATE_SLICE'&&review.captured===false
    &&review.byteLength===raw.length&&review.responseSha256===digest&&review.reviewKey===reviewKey(op,d,version,digest),
    'missing or stale review of the original bytes','DRAFT_REVIEW');
  decodeDraft(bytes);
  return version;
}
async function retainDraftTerminal(op,tool,raw,review) {
  const runner=op.record.runner;
  await writeNew(runner.responseFile,raw);
  await put(path.join(op.root,'round-1.tool-result.json'),tool);
  try {
    const originBytes=(await readOwnedFile(runner.originFile)).bytes;
    const d=await draftBinding(op,parseCurrentJson(originBytes.toString('utf8')),originBytes);
    requireDraft(d&&raw.length>0&&raw.length<=d.maxBytes,'missing or oversized official terminal','DRAFT_SIZE');
    // The official negative must remain reportable even when no draft exists.
    if(review===null&&parseCurrentJson(raw.toString('utf8')).result?.status==='BLOCKED')return;
    runner.draftSeal.reviewedVersion=await compareDraft(op,d,raw,review);
  } catch(error) {
    runner.status='uncertain';
    runner.draftSeal.failure=error.code??'DRAFT_BLOCKED';
    await persistAllocation(op.marker,op.record);
    throw error;
  }
}

// Explicit owner action, separate from publication and ordinary registry cleanup.
// Any incomplete transition, negative outcome, replacement or missing replica
// keeps the draft under retention. Historical reads use only the native bundle.
export async function releaseNativeResponseFile(handle,{releaseRetention=false}={}) {
  const prior=await load(handle,{requireRegistry:false});
  requireDraft(releaseRetention===true&&prior.binding.privateDraft,'draft retention remains active','DRAFT_RETAINED');
  return withExecutionPublicationLock(prior.workspace,async()=>{
    const op=await load(handle,{requireRegistry:false}),r=op.record,runner=r.runner;
    requireDraft(!op.registry.operations.length&&r.phase==='committed'&&r.cleanup?.status==='complete'
      &&r.terminalTransition?.outcome==='recorded'&&runner?.status==='captured'&&runner.draftSeal?.reviewedVersion
      &&['PASS','NEEDS_FIX'].includes(runner.resultStatus),'draft commitment is not confirmed','DRAFT_RETAINED');
    const image=await quiet(handle.specPath);
    requireDraft(same(image.activation,r.expectedInstalledActivation)&&image.activation.activationId===r.confirmation?.activationId
      &&image.activation.lastAttempt?.operationAttemptId===op.owner.operationAttemptId,'unconfirmed draft readback','DRAFT_RETAINED');
    const item=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8')).deliveries
      .find(value=>value.deliveryId===op.owner.deliveryId);
    const bundle=parseCurrentJson(Buffer.from(image.files.get(item.evidence.path)).toString('utf8'));
    const cap=restoreCaptureSources('current-validation',bundle.validation,new Map(bundle.objects.map(o=>[o.id,Buffer.from(o.bytesBase64,'base64')])));
    const live=await capturedSources(op);
    for(const name of ['origin','rawResponse','concludedToolResult','receipt','verificationObservation','validationRequest','agentBinding','agentClaim'])
      requireDraft(Buffer.from(cap[name]).equals(live[name]),'official evidence replica differs','DRAFT_RETAINED');
    const d=await draftBinding(op,parseCurrentJson(live.origin.toString('utf8')),live.origin);
    const {bytes,version}=await readDraft(op.binding,d);
    requireDraft(bytes.equals(live.rawResponse)&&same(version,runner.draftSeal.reviewedVersion)
      &&same(await fs.readdir(d.root),[path.basename(d.file)]),'retained object changed','DRAFT_RETAINED');
    await withDraft(op.binding,d,false,async(fd,current)=>{
      requireDraft(same(current,version)&&same(await draftStat(op.binding,d,fd),version),'unsafe draft deletion','DRAFT_CHANGED');
      await fs.unlink(d.file);
      requireDraft((await fd.stat()).nlink===0,'original draft was not removed','DRAFT_CHANGED');
    });
    requireDraft(same(await draftDirectories(op.binding,d.root),d.chain),'draft parent changed','DRAFT_IDENTITY');
    await fs.rmdir(d.root);
    delete runner.draftSeal;
    await persistAllocation(op.marker,r);
    return {status:'removed',responseSha256:sha(bytes)};
  });
}

export async function begin({specPath,slice,expectedActivationId,operation='VALIDATE_SLICE',successor=false,filesystemContext=null,documentaryRequest=null,retryBlocked=false,draftProfile=null,terminal=false}) {
  const privateDraft=draftProfile===null?null:await admitDraft(draftProfile,{operation,specPath,successor,retryBlocked,documentaryRequest,filesystemContext,terminal});
  if(typeof retryBlocked!=='boolean')fail('INVALID_ARGUMENTS','retryBlocked must be boolean');
  const first=await quiet(specPath,documentaryRequest?.requestedSlice??null);
  const provenance=resumptionOf(first);
  if(privateDraft)requireDraft(!provenance&&!first.activation.activeAttempt&&!first.activation.lastAttempt
    &&first.inspection.normalHandoff?.operation==='VALIDATE_SLICE'&&first.inspection.normalHandoff.slice===slice,
    'private draft requires a new ordinary formal handoff');
  let request=null;
  if(provenance) {
    if(successor)fail('RESUMPTION_ATTEMPT_CONSUMED','a successor cannot renew a documentary request');
    const declaration=documentaryRequest??{requestId:provenance.decisionSha256,requestedSlice:provenance.slice,requestedOperation:provenance.operation};
    requestedOperation(declaration.requestedSlice,declaration.requestedOperation);
    request=documentaryDecision(first,declaration);
    if(documentaryRequest&&!same(request,documentaryRequest))fail('STALE_APPROVAL','current user request binding differs');
    if(request.slice!==slice||request.operation!==operation)fail('UNSUPPORTED_FORMAT','requested phase is not the eligible current documentary handoff');
    assertResumptionObservation(first,slice,request,operation);
  } else if(documentaryRequest!==null)fail('INVALID_ARGUMENTS','documentary request is only for a resumed context');
  const initial=first.activation.preparationRevision===1;
  const current=retryBlocked?blockedRevalidation(first,slice,operation,{successor})
    :initial?await requireInitial(first,slice,operation,{successor}):requireS2(first,slice,operation,{successor});
  if(first.activation.activationId!==expectedActivationId) fail('STALE_BASE','begin expectedActivationId differs');
  const {workspace,context}=await resolveCurrentExecutionContext(specPath,{filesystemContext});
  const officialWorkspace=executionWorkspaceFromContext(context,workspace);
  const location=await namespaceFor(context,{create:true,filesystemContext:workspace.filesystemContext??null});
  const operationId=randomUUID(),operationRoot=path.join(location.namespace,operationId);
  const owner={operationAttemptId:randomUUID(),ownershipToken:randomUUID(),deliveryId:current.deliveryId,
    slice,operation,preparationRevision:first.activation.preparationRevision,
    localRevision:current.localRevision,normativeSha256:initial?first.activation.normativeSha256:current.authoritySha256,
    originActivationId:expectedActivationId};
  const binding={operationId,specKey:location.key,logicalExecutionRoot:context.logicalExecutionRoot,
    logicalSpecRoot:context.logicalSpecRoot,producer:operation==='EXECUTE_SLICE'?'implementation'
      :operation==='APPLY_FINDINGS'?'findings':'validation',owner,
    baseActivationId:expectedActivationId,baseTree:await captureExecutionTree(context.logicalExecutionRoot),
    candidatePath:'candidate',previousPath:'previous',namespaceIdentity:location.identity,
    filesystemDevice:location.device,filesystemContext:location.filesystemContext,filesystemBinding:location.filesystemBinding,
    ...(privateDraft?{privateDraft}:{}),
    ...(request?{documentaryRequest:request}:{}),
    ...(successor?{normalization:{...current.normalization,
      sourceEvidenceSha256:current.evidence.sha256,sourceActivationId:expectedActivationId}}:{})};
  const marker=path.join(operationRoot,'owner.json');
  const reserved=await reserveCurrentExecutionOperation({workspace:officialWorkspace,
    expectedActivationId,expectedBaseActivation:first.activation,owner,binding,marker,
    bindingSha256:currentOperationBindingSha256(binding),
    readQuiet:async()=>{const image=await quiet(specPath,request?.requestedSlice??null);if(retryBlocked)blockedRevalidation(image,slice,operation,{successor});else if(initial)await requireInitial(image,slice,operation,{successor});return image;},
    readActive:expected=>active(specPath,expected),
    registryReservation:async()=>{
      if(request)await assertUnusedDocumentaryRequest(first,location,request);
      const registry=await registryAt(location,context.logicalExecutionRoot);
      if(registry.operations.length) fail('OWNER_ACTIVE','another current operation or cleanup is pending');
      await fs.mkdir(operationRoot,{mode:0o700});
      const operationMetadata=await realDirectory(operationRoot);
      if(operationMetadata.dev!==Number(location.device)) fail('CROSS_FILESYSTEM','operation controls cross filesystem');
      await writeNew(path.join(operationRoot,'base.activation.json'),Buffer.from(first.activationBytes));
      if(operation!=='VALIDATE_SLICE') {
        const manifest=first.observedByDelivery.get(current.deliveryId).manifest;
        await put(path.join(operationRoot,'base.work.json'),manifest);
        const snapshot=parseCurrentJson(Buffer.from(first.files.get('approved-preparation.json')).toString('utf8'));
        const delivery=snapshot.normativeProjection.deliveries.find(item=>item.deliveryId===current.deliveryId);
        const info=verifyWorkObservation('initial-implementation',{context,delivery,slice});
        await captureRemovalBefore({root:operationRoot,context,owner,round:1,manifest,info});
      }
      registry.operations.push({operationId,marker});await saveRegistry(location,registry);
    }});
  const handle={format:'stnl-current-operation-handle-v1',specPath:context.logicalAuthorityPath,
    operationId,ownershipToken:owner.ownershipToken,filesystemContext:location.filesystemContext};
  return {handle,owner:reserved.owner,activationA0:reserved.baseActivation.activationId,
    activationA1:reserved.reservedActivation.activationId,phase:'working',nextAction:'reserve-dispatch'};
}

async function load(handle,{requireRegistry=true}={}) {
  if(!handle || handle.format!=='stnl-current-operation-handle-v1'
    || typeof handle.specPath!=='string' || typeof handle.operationId!=='string'
    || typeof handle.ownershipToken!=='string') fail('OWNER_MISMATCH','invalid operation handle');
  const {workspace,context}=await resolveCurrentExecutionContext(handle.specPath,{filesystemContext:handle.filesystemContext??null});
  const officialWorkspace=executionWorkspaceFromContext(context,workspace);
  const location=await namespaceFor(context,{filesystemContext:workspace.filesystemContext??null});
  if(!location.exists || location.key!==createHash('sha256').update(context.logicalExecutionRoot).digest('hex'))
    fail('OWNER_UNCERTAIN','operation namespace is absent');
  const root=path.join(location.namespace,handle.operationId);
  const metadata=await realDirectory(root);
  if(metadata.dev!==Number(location.device)) fail('CROSS_FILESYSTEM','operation root moved');
  const marker=path.join(root,'owner.json');
  const record=await readJson(marker);
  let binding;
  try{binding=validateCurrentOperationAllocationBinding(record,{operationId:handle.operationId,specKey:location.key,
    logicalExecutionRoot:context.logicalExecutionRoot,logicalSpecRoot:context.logicalSpecRoot,ownershipToken:handle.ownershipToken,
    namespaceIdentity:location.identity,filesystemDevice:location.device,filesystemContext:location.filesystemContext,filesystemBinding:location.filesystemBinding});}
  catch(error){fail('OWNER_MISMATCH',error.message);}
  const registry=await registryAt(location,context.logicalExecutionRoot);
  const entry=registry.operations.find(item=>item.operationId===handle.operationId);
  if(requireRegistry && (!entry || entry.marker!==marker)) fail('OWNER_UNCERTAIN','operation registry association is absent');
  return {handle,workspace:officialWorkspace,context,location,root,marker,record,binding,
    owner:binding.owner,registry};
}
async function requireA1(operation) {
  const image=await active(operation.handle.specPath,{
    ...operation.owner,operationRef:{operationId:operation.binding.operationId,
      allocationSha256:currentOperationBindingSha256(operation.binding)}});
  if(image.activation.activeAttempt?.operationRef?.allocationSha256!==currentOperationBindingSha256(operation.binding)
    || image.activation.activeAttempt.originActivationId!==operation.binding.baseActivationId)
    fail('OWNER_MISMATCH','active owner does not bind this operation');
  assertResumptionObservation(image,operation.owner.slice,operation.binding.documentaryRequest??null,operation.owner.operation);
  return image;
}
async function requestInputs(image,operation,dispatchId,round=1,previous=null,terminal=false) {
  const snapshot=parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'));
  const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
  const current=continuity.deliveries.find(item=>item.deliveryId===operation.owner.deliveryId);
  const leaf=snapshot.normativeProjection.deliveries.find(item=>item.deliveryId===operation.owner.deliveryId);
  if(!current || !leaf || current.slice!==operation.owner.slice
    || (operation.owner.preparationRevision===1?snapshot.normativeSha256:current.authoritySha256)
      !==operation.owner.normativeSha256)
    fail('EVIDENCE_STALE','selected delivery authority changed');
  const info=verifyWorkObservation('initial-implementation',{context:operation.context,delivery:leaf,slice:current.slice});
  const observed=image.observedByDelivery.get(current.deliveryId);
  if(!observed) fail('EVIDENCE_INCOMPLETE','selected product observation is absent');
  const output=name=>info.areas.some(area=>area.path===name || area.kind==='directory' && name.startsWith(area.path+'/'));
  const paths=manifest=>manifest.entries.filter(item=>item.kind==='file' && output(item.path)).map(item=>item.path);
  const priorScopePaths=paths(current.baseline).sort(order);
  const scopePaths=[...new Set([...priorScopePaths,...(previous?.scopePaths??[]),...paths(observed.manifest),
    ...info.refs.filter(item=>item.kind==='product').map(item=>item.path)])].sort(order);
  const authority={preparationRevision:snapshot.preparationRevision,localRevision:current.localRevision,
    normativeSha256:operation.owner.preparationRevision===1?snapshot.normativeSha256:current.authoritySha256,delivery:leaf,
    context:{requirementsAuthority:image.requirementsAuthority,
      objective:snapshot.normativeProjection.global.objective,
      strategy:snapshot.normativeProjection.global.strategy,
      risks:snapshot.normativeProjection.global.risks}};
  if(usesCurrentChecks(image,operation.owner)) {
    if(operation.owner.operation==='EXECUTE_SLICE') {
      const request={format:'stnl-current-initial-dispatch-v1',owner:operation.owner,authority,
        round:round+(operation.binding.normalization?.consumedInvocations??0),checkId:`implementation-check-${String(round+(operation.binding.normalization?.consumedInvocations??0)).padStart(2,'0')}`,
        scopePaths,previousCheck:null,...(previous?.stale?{priorVerificationDivergence:{round:previous.stale.round,
          diagnostic:previous.stale.diagnostic,diff:previous.stale.diff,
          sha256:sha(json(previous.stale))}}:{})};
      return {request,info,observed,dispatchId,current};
    }
    const bundleBytes=Buffer.from(image.files.get(current.evidence.path));
    const bundle=parseCurrentJson(bundleBytes.toString('utf8'));
    const facts=inspectCurrentEvidence({context:operation.context,authority,bundleBytes,
      counters:current.counters,baseline:current.baseline,observedWork:observed.manifest});
    if(operation.owner.operation==='APPLY_FINDINGS') {
      if(facts.formalStatus!=='NEEDS_FIX' || !facts.latest
        || !facts.openFindings.some(item=>item.severity==='blocking'))
        fail('UNSUPPORTED_FORMAT','Initial APPLY predecessor no longer requires correction');
      const formalScope=facts.latest.request.scope.paths;
      const applyScope=[...new Set([...formalScope,...(previous?.scopePaths??[]),...paths(observed.manifest),
        ...info.refs.filter(item=>item.kind==='product' && observed.manifest.entries.some(entry=>entry.path===item.path&&entry.kind==='file')).map(item=>item.path)])].sort(order);
      const corrective=operation.binding.normalization;
      const request={format:corrective?'stnl-current-findings-request-v2':'stnl-current-findings-request-v1',owner:operation.owner,authority,
        base:{evidenceSha256:sha(bundleBytes),counters:structuredClone(current.counters),
          validation:{id:bundle.validation.id,recordSha256:currentEvidenceValueSha256(bundle.validation)},
          openFindings:structuredClone(bundle.openFindings),priorScopePaths:corrective?facts.cycle.lastScope:formalScope},
        round:round+(corrective?.consumedInvocations??0),...(corrective?{invocation:round}:{}),checkId:`findings-check-${String(current.counters.findingsChecks+round).padStart(2,'0')}`,
        previousCheck:previous?{id:previous.request.checkId,
          roundCaptureSha256:findingsRoundCaptureSha256(previous.cap)}:null,scopePaths:applyScope};
      return {request,info,observed,dispatchId,current};
    }
    const implementation=bundle.implementation.at(-1);
    const initialPrior=implementation?parseCurrentJson(Buffer.from(restoreCaptureSources('initial-implementation',implementation,
      new Map(bundle.objects.map(item=>[item.id,Buffer.from(item.bytesBase64,'base64')]))).receipt).toString('utf8'))
      .testedState.entries.map(item=>path.relative(operation.context.productRoot,
        path.resolve(operation.context.logicalExecutionRoot,'tasks',item.path)).split(path.sep).join('/')).sort(order):priorScopePaths;
    const formalPrior=facts.cycle?.lastScope??facts.latest?.request.scope.paths??initialPrior;
    const auxiliary=facts.cycle?{kind:'findings',operationAttemptId:facts.cycle.owner.operationAttemptId,
      cycle:facts.cycle.admissionId,firstCheckId:facts.cycle.checks[0].id,
      lastCheckId:facts.cycle.checks.at(-1).id,
      recordsSha256:currentEvidenceValueSha256(facts.cycle.checks)}:null;
    const formalScope=[...new Set([...formalPrior,...paths(observed.manifest),
      ...info.refs.filter(item=>item.kind==='product' && observed.manifest.entries.some(entry=>entry.path===item.path&&entry.kind==='file')).map(item=>item.path)])].sort(order);
    const request={format:auxiliary?'stnl-current-validation-request-v2':'stnl-current-validation-request-v1',
      owner:operation.owner,authority,...(terminal?{terminal:currentTerminalProjection(snapshot)}:{}),
      base:{evidenceSha256:sha(bundleBytes),counters:structuredClone(current.counters),
        openFindings:structuredClone(bundle.openFindings),priorScopePaths:formalPrior,
        ...(auxiliary?{auxiliary}:{})},
      attemptId:`attempt-${String(current.counters.validationAttempts+1).padStart(2,'0')}`,
      scope:{paths:formalScope,filelessReason:formalScope.length?null:
        'No approved product output paths were present in the captured domain.'}};
    return {request,info,observed,dispatchId,current};
  }
  // The activation tracks the last operation across all deliveries. Only this
  // delivery's terminal reference can authenticate its own predecessor proof;
  // sibling evidence still validates against its complete captured admission.
  const lastAttempt=image.activation.lastAttempt?.deliveryId===current.deliveryId
    ?image.activation.lastAttempt:null;
  if(operation.owner.operation==='APPLY_FINDINGS') {
    const snapshotBytes=Buffer.from(image.files.get('approved-preparation.json'));
    const bundleBytes=Buffer.from(image.files.get(current.evidence.path));
    const bundle=parseCurrentJson(bundleBytes.toString('utf8'));
    const facts=await inspectPostConversionEvidence({context:operation.context,snapshotBytes,current,
      bundleBytes,observedWork:current.baseline,lastAttempt,
      admissionRef:lastAttempt?.operationRef??null});
    const successor=operation.binding.normalization!==undefined;
    if(facts.formalStatus!=='NEEDS_FIX' || (bundle.validation.id===facts.cycle?.admissionId
      && !(successor && facts.rejection?.origin.operation==='APPLY_FINDINGS'
        && facts.consumption?.kind==='bounded-findings-rejection')))
      fail('UNSUPPORTED_FORMAT','APPLY predecessor no longer requires correction');
    const formalScope=successor?facts.cycle.lastScope:facts.latest.request.scope.paths;
    const applyScope=[...new Set([...formalScope,...(previous?.scopePaths??[]),...paths(observed.manifest),
      ...info.refs.filter(item=>item.kind==='product' && observed.manifest.entries.some(entry=>entry.path===item.path&&entry.kind==='file')).map(item=>item.path)])].sort(order);
    const request={format:successor?'stnl-current-findings-request-v2':'stnl-current-findings-request-v1',
      owner:operation.owner,authority,
      base:{evidenceSha256:sha(bundleBytes),counters:structuredClone(current.counters),
        validation:{id:bundle.validation.id,recordSha256:currentEvidenceValueSha256(bundle.validation)},
        openFindings:structuredClone(bundle.openFindings),priorScopePaths:formalScope},
      round:(successor?operation.binding.normalization.consumedInvocations:0)+round,
      ...(successor?{invocation:round}:{}),
      checkId:`findings-check-${String(current.counters.findingsChecks+round).padStart(2,'0')}`,
      previousCheck:previous?{id:previous.request.checkId,
        roundCaptureSha256:findingsRoundCaptureSha256(previous.cap)}:null,scopePaths:applyScope};
    return {request,info,observed,dispatchId,current};
  }
  let formalPrior=priorScopePaths,openFindings=[],auxiliary=null;
  if(current.evidence) {
    const bundleBytes=Buffer.from(image.files.get(current.evidence.path));
    const bundle=parseCurrentJson(bundleBytes.toString('utf8'));
    if(bundle.validation?.recordFormat==='stnl-task-record-v2') {
      const facts=await inspectPostConversionEvidence({context:operation.context,
        snapshotBytes:Buffer.from(image.files.get('approved-preparation.json')),current,bundleBytes,
        observedWork:current.baseline,lastAttempt,
        admissionRef:lastAttempt?.operationRef??null});
      const baselineScope=current.baseline.entries
        .filter(item=>['file','absent'].includes(item.kind)&&output(item.path)).map(item=>item.path);
      const historicalPrior=bundle.validation?.origin?.localRevision<current.localRevision;
      const previousRejected=current.normalization?.operation==='VALIDATE_SLICE'
        &&bundle.support.some(item=>item.kind==='rejection'&&item.origin.operation==='VALIDATE_SLICE');
      const findingsCycle=facts.cycle?.checks?.length?facts.cycle:null;
      if(findingsCycle?.admissionId===bundle.validation?.id) formalPrior=findingsCycle.lastScope;
      else if(previousRejected&&facts.rejection?.origin.operation==='VALIDATE_SLICE') formalPrior=facts.rejection.request.scope.paths;
      else formalPrior=[...new Set([...baselineScope,...(!historicalPrior?(facts.latest?.request.scope.paths??[]):[])])].sort(order);
      if(findingsCycle) {
      openFindings=bundle.openFindings;
      auxiliary={kind:'findings',operationAttemptId:findingsCycle.owner.operationAttemptId,
        cycle:findingsCycle.admissionId,firstCheckId:findingsCycle.checks[0].id,
        lastCheckId:findingsCycle.checks.at(-1).id,
        recordsSha256:currentEvidenceValueSha256(findingsCycle.checks)};
      }
    }
  }
  const formalScope=[...new Set([...formalPrior,...paths(observed.manifest),
    ...info.refs.filter(item=>item.kind==='product' && observed.manifest.entries.some(entry=>entry.path===item.path&&entry.kind==='file')).map(item=>item.path)])].sort(order);
  const request={format:auxiliary?'stnl-current-validation-request-v4':'stnl-current-validation-request-v3',
    owner:operation.owner,authority,...(terminal?{terminal:currentTerminalProjection(snapshot)}:{}),
    base:{approvedSnapshotSha256:sha(image.files.get('approved-preparation.json')),
      evidenceSha256:current.evidence?.sha256??null,counters:structuredClone(current.counters),
      baseline:structuredClone(current.baseline),validation:current.validation,
      lastDiagnostic:structuredClone(current.lastDiagnostic),priorScopePaths:formalPrior,openFindings,
      ...(auxiliary?{auxiliary}:{})},
    attemptId:`attempt-${String(current.counters.validationAttempts+1).padStart(2,'0')}`,
    scope:{paths:formalScope,filelessReason:formalScope.length?null:
      'No approved product output paths were present in the captured domain.'}};
  return {request,info,observed,dispatchId,current};
}
async function verifiedPreviousChecks(op,image,count) {
  const rounds=[];
  for(let index=1;index<=count;index++)rounds.push(await capturedSources(op,index));
  const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
  const current=continuity.deliveries.find(item=>item.deliveryId===op.owner.deliveryId);
  const request=await readJson(path.join(op.root,`round-${count}.request.json`));
  const initial=usesCurrentChecks(image,op.owner);
  const result=initial
    ?op.owner.operation==='EXECUTE_SLICE'
      ?composeInitialImplementationEvidence({context:op.context,authority:request.authority,owner:op.owner,
        currentEvidence:current.evidence?image.files.get(current.evidence.path):null,counters:current.counters,rounds})
      :inspectCurrentFindingsPrefix({context:op.context,authority:request.authority,owner:op.owner,
        previous:{bundleBytes:image.files.get(current.evidence.path),counters:current.counters},rounds})
    :await inspectPostConversionFindingsPrefix({context:op.context,
      snapshotBytes:Buffer.from(image.files.get('approved-preparation.json')),current,
      bundleBytes:Buffer.from(image.files.get(current.evidence.path)),owner:op.owner,rounds});
  return {cap:rounds.at(-1),request,initial,result,
    scopePaths:initial?request.scopePaths:result.lastScope,
    lastWork:initial?parseCurrentJson(Buffer.from(rounds.at(-1).verificationObservation).toString('utf8')).after:result.lastWork};
}

async function checkedStaleDivergence(operation,image,round) {
  const runner=operation.record.runner;
  if(runner?.captureClass!=='verification-divergence'||runner.status!=='captured')return null;
  if(operation.owner.operation!=='EXECUTE_SLICE'
    ||runner.round!==round||runner.consumedInvocations!==round||round<1
    ||runner.divergenceFile!==path.join(operation.root,`round-${round}.divergence.json`)
    ||runner.divergenceResultFile!==path.join(operation.root,`round-${round}.tool-result.json`))
    fail('OWNER_UNCERTAIN','stale verification recovery binding differs');
  const [divergence,resultBytes,origin,producer,baseline,receipt,observation,responseBytes]=await Promise.all([
    readJson(runner.divergenceFile),readOwnedFile(runner.divergenceResultFile).then(value=>value.bytes),
    readJson(path.join(operation.root,`round-${round}.origin.json`)),
    readJson(path.join(operation.root,`round-${round}.verification.json`)),
    readJson(path.join(operation.root,`round-${round}.baseline.json`)),
    readJson(path.join(operation.root,`round-${round}.receipt.json`)),
    readJson(path.join(operation.root,`round-${round}.observation.json`)),
    readOwnedFile(path.join(operation.root,`round-${round}.response.json`)).then(value=>value.bytes)]);
  const tool=parseCurrentJson(resultBytes.toString('utf8'));
  const observed=image.observedByDelivery.get(operation.owner.deliveryId);
  if(sha(resultBytes)!==runner.divergenceResultSha256||tool.status!=='completed'
    ||tool.agentId!==runner.agentId||!same(divergence.owner,operation.owner)
    ||divergence.round!==round||divergence.dispatchId!==runner.dispatchId
    ||divergence.originSha256!==sha(json(origin))||divergence.status!=='stale'
    ||divergence.diagnostic!=='EVIDENCE_STALE'||!same(divergence.observation,observation)
    ||!same(divergence.before,evidenceWorkState(producer.workStateBefore))||!same(divergence.before.manifest,baseline.manifest)
    ||!same(divergence.checks,producer.checks)||!same(divergence.diff,workStateDiff(divergence.before,divergence.after))
    ||receipt.status!=='RUNNER_RESULT_BLOCKED'||receipt.captureFailure!=='EVIDENCE_STALE'
    ||receipt.semanticResponseStatus!==null||receipt.testedState!==null||!same(receipt.verification,divergence)
    ||!responseBytes.equals(Buffer.from(tool.finalResponse,'utf8'))
    ||!['completed','inputs-changed'].includes(producer.status)||!observed
    ||!same(observed.manifest,divergence.after.manifest)||!same(evidenceWorkState(observed).identities,divergence.after.identities))
    fail('OWNER_UNCERTAIN','stale verification recovery evidence is incomplete or changed');
  return {divergence,origin,producer,baseline,observed};
}

export async function reserveDispatch(handle,{responseVariant=null,terminal=false,ownedLaunchContractSha256=null,draftProfile=null}={}) {
  if(ownedLaunchContractSha256!==null&&!/^sha256:[a-f0-9]{64}$/u.test(ownedLaunchContractSha256))
    fail('INVALID_ARGUMENTS','invalid owned launch contract digest');
  if(typeof terminal!=='boolean') fail('INVALID_CURRENT_IMAGE','terminal selection must be boolean');
  if(responseVariant!==null && responseVariant!==NATIVE_JUDGMENT_VARIANT)
    fail('UNSUPPORTED_FORMAT','native response variant is not supported');
  const op=await load(handle);
  if(op.owner.operation==='VALIDATE_SLICE'&&op.binding.normalization) {
    const prior=formalPredecessor(op,await requireA1(op));
    if(terminal!==Object.hasOwn(prior.request,'terminal'))
      fail('FORMAL_RECOVERY_NOT_ELIGIBLE','formal recovery cannot change the frozen terminal target');
  }
  return withExecutionPublicationLock(op.workspace,async()=>{
    const now=await load(handle);
    if(now.binding.documentaryRequest&&terminal!==now.binding.documentaryRequest.terminal)fail('STALE_APPROVAL','terminal selection differs from the current user request');
    const auxiliary=now.owner.operation!=='VALIDATE_SLICE';
    if(ownedLaunchContractSha256!==null&&(auxiliary||responseVariant!==NATIVE_JUDGMENT_VARIANT||now.binding.normalization||now.record.runner))
      fail('OWNER_UNCERTAIN','optional launch can register only the first formal validation dispatch');
    if(now.binding.privateDraft||draftProfile!==null) {
      requireDraft(now.binding.privateDraft&&isDeepStrictEqual(now.binding.privateDraft.pair,draftProfile)
        &&!terminal&&!auxiliary&&!ownedLaunchContractSha256&&!now.record.runner&&!now.binding.normalization
        &&responseVariant===NATIVE_JUDGMENT_VARIANT,'draft selection cannot change after admission');
      draftSession(now.binding);
    }
    if(terminal && auxiliary) fail('INVALID_CURRENT_IMAGE','terminal judgment requires VALIDATE_SLICE');
    const previousRound=now.record.runner?.round??0;
    if(previousRound && (now.record.responseVariant??null)!==responseVariant)
      fail('OWNER_MISMATCH','native response variant changed within the operation');
    const staleRetry=now.record.runner?.captureClass==='verification-divergence';
    if(staleRetry&&(now.owner.operation!=='EXECUTE_SLICE'||!auxiliary))
      fail('OWNER_UNCERTAIN','stale verification retry is supported only for the same EXECUTE_SLICE owner');
    if(staleRetry&&previousRound+(now.binding.normalization?.consumedInvocations??0)>=invocationLimit(now))
      fail('OWNER_UNCERTAIN','stale verification exhausted the admitted invocation limit');
    const productDrift=now.record.runner?.productDrift??null;
    const coveragePrefix=now.owner.operation==='EXECUTE_SLICE' && previousRound
      && now.record.runner.status==='captured' && now.record.runner.resultStatus==='BLOCKED'
      ?await capturedImplementationPrefix(now):null;
    if(now.record.phase!=='working' || (!auxiliary && now.record.runner!==null)
      || auxiliary && previousRound && !staleRetry && (now.record.runner.status!=='captured'
        || !(recordedTestsFail(now.record.runner) || productDrift && now.record.runner.resultStatus==='TESTS_PASS'
          || (coveragePrefix?.testCoverageCorrection || coveragePrefix?.testCoverageClarification) && now.record.runner.resultStatus==='BLOCKED')
        || now.record.runner.resultStatus==='TESTS_PASS'
          && productDrift.sourceRound!==previousRound
        || previousRound+(now.binding.normalization?.consumedInvocations??0)>=invocationLimit(now)))
      fail('OWNER_UNCERTAIN','dispatch is already reserved, terminal or uncertain');
    const round=auxiliary?previousRound+1:1;
    if(await maybe(path.join(now.root,`round-${round}.origin.json`)))
      fail('OWNER_UNCERTAIN','this round already has an origin');
    const image=await requireA1(now);
    assertResumptionBudget(image,now.owner.slice,now.owner.operation,{dispatchRound:round});
    const selected=image.inspection.deliveries.find(item=>item.deliveryId===now.owner.deliveryId);
    if(now.owner.operation==='VALIDATE_SLICE'&&selected?.formalStatus==='BLOCKED') {
      blockedRevalidation(image,now.owner.slice,now.owner.operation,{activeOwner:now.owner});
      const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
      const current=continuity.deliveries.find(item=>item.deliveryId===now.owner.deliveryId);
      const bundle=parseCurrentJson(Buffer.from(image.files.get(current.evidence.path)).toString('utf8'));
      if(Boolean(bundle.validation.contract.terminal)!==terminal)
        fail('BLOCKED_REVALIDATION_NOT_ELIGIBLE','blocked revalidation must preserve local versus terminal target');
    }
    if(!terminal && now.owner.operation==='VALIDATE_SLICE' && selected?.formalStatus==='PASS'
      && selected.observedValidation==='current' && image.inspection.normalHandoff?.operation==='VALIDATE_SLICE'
      && image.inspection.diagnostics.some(item=>item.field==='terminal'))
      fail('EVIDENCE_INCOMPLETE','reviewed terminal reentry requires an explicit terminal dispatch');
    if(image.activation.activationId!==now.record.binding.baseActivationId &&
      image.activation.previousActivationId!==now.record.binding.baseActivationId)
      fail('STALE_BASE','A1 no longer descends from admitted A0');
    const stalePrefix=staleRetry?await checkedStaleDivergence(now,image,previousRound):null;
    let previous=null;
    if(auxiliary && previousRound && !staleRetry) {
      previous=await verifiedPreviousChecks(now,image,previousRound);
      const result=previous.result;
      if(previous.initial) {
        if(result.outcome!=='recorded'
          || (now.owner.operation==='EXECUTE_SLICE'
            ?(parseCurrentJson(Buffer.from(previous.cap.rawResponse).toString('utf8')).result?.status??parseCurrentJson(Buffer.from(previous.cap.rawResponse).toString('utf8')).status)
            :result.auxiliaryStatus)!=='TESTS_FAIL'
          && !result.testCoverageCorrection
          && !result.testCoverageClarification
          && !(productDrift&&parseCurrentJson(Buffer.from(previous.cap.rawResponse).toString('utf8')).result?.status==='TESTS_PASS')
          || result.consumedInvocations!==previousRound+(now.binding.normalization?.consumedInvocations??0))
          fail('OWNER_UNCERTAIN','previous Initial prefix is not an eligible failed check');
      } else {
        if(!['TESTS_FAIL',...(productDrift?['TESTS_PASS']:[])].includes(result.status)
          || result.status==='TESTS_PASS' && productDrift.sourceRound!==previousRound
          || result.rounds!==previousRound+(now.binding.normalization?.consumedInvocations??0))
          fail('OWNER_UNCERTAIN','previous findings prefix is not an eligible validated result');
      }
    }
    const dispatchId=previousRound?now.record.runner.dispatchId:randomUUID();
    const inputPrevious=stalePrefix?{scopePaths:[],stale:stalePrefix.divergence}:previous;
    const {request,info,observed,current}=await requestInputs(image,now,dispatchId,round,inputPrevious,terminal);
    const firstImplementation=request.format==='stnl-current-initial-dispatch-v1'&&now.owner.operation==='EXECUTE_SLICE';
    const firstFindingsCorrection=request.format==='stnl-current-findings-request-v1'&&now.owner.operation==='APPLY_FINDINGS';
    if(process.env.SENTINEL_BENCH_REQUIRE_AUTHORED_WORK==='1'&&request.round===1&&
       (firstImplementation||firstFindingsCorrection)&&!now.binding.normalization) {
      // Ignore inputs, mode-only changes, directories and out-of-scope scratch.
      const files=manifest=>removalCandidates(manifest,info).map(({path,sha256})=>({path,sha256}));
      const baseline=firstImplementation?current.baseline:await readJson(path.join(now.root,'base.work.json'));
      if(same(files(baseline),files(observed.manifest)))
        fail('AUTHORING_REQUIRED',firstImplementation
          ?'complete the authorized implementation before the first reservation; the same handle is still working'
          :'apply the authorized finding corrections before the first reservation; the same handle is still working');
    }
    if(staleRetry) {
      preflightCorrection(stalePrefix.baseline.manifest,observed.manifest,info);
    }
    if(auxiliary && previousRound+(now.binding.normalization?.consumedInvocations??0)>MIN_CORRECTIONS_BEFORE_RECURRENCE
      && previousRound>=2 && now.record.runner.resultStatus==='TESTS_FAIL') {
      const last=await capturedSources(now,previousRound),prior=await capturedSources(now,previousRound-1);
      const result=cap=>{const raw=parseCurrentJson(Buffer.from(cap.rawResponse).toString('utf8'));return raw.result??raw;};
      const latestResult=result(last),priorResult=result(prior);
      const latestWork=parseCurrentJson(Buffer.from(last.verificationObservation).toString('utf8')).after;
      const priorWork=parseCurrentJson(Buffer.from(prior.verificationObservation).toString('utf8')).after;
      if(priorResult.status==='TESTS_FAIL'&&latestResult.failures===priorResult.failures
        &&same(latestResult.commands,priorResult.commands)&&same(latestWork,priorWork)&&same(latestWork,observed.manifest))
        fail('EVIDENCE_INCOMPLETE','repeated failed check has no demonstrated author correction');
    }
    if(coveragePrefix?.testCoverageCorrection)
      assertTestCoverageCorrectionWork(coveragePrefix.testCoverageCorrection,previous.lastWork,observed.manifest);
    if(coveragePrefix?.testCoverageClarification && !same(previous.lastWork,observed.manifest))
      fail('EVIDENCE_STALE','coverage clarification cannot follow a product correction');
    if(productDrift) {
      if(now.binding.normalization || !previous || productDrift.class!=='product-drift'
        || productDrift.sourceOperationAttemptId!==now.owner.operationAttemptId
        || productDrift.used!==1 || productDrift.sourceRound>=round
        || productDrift.sourceCaptureSha256!==findingsRoundCaptureSha256(
          await capturedSources(now,productDrift.sourceRound))
        || round===productDrift.sourceRound+1
          && productDrift.expectedWorkSha256!==currentEvidenceValueSha256(observed.manifest))
        fail('EVIDENCE_STALE','reserved product drift witness differs');
      if(round===productDrift.sourceRound+1) {
        const prior=await readJson(path.join(now.root,`round-${productDrift.sourceRound}.observation.json`));
        await checkedProductDrift(now,image,prior);
      }
    }
    const baseActivation=await readJson(path.join(now.root,'base.activation.json'));
    if(baseActivation.activationId!==now.binding.baseActivationId
      || !same(baseActivation.artifacts,image.activation.artifacts))
      fail('STALE_BASE','A0 artifacts differ from A1');
    const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
    const allDeliveries=[...continuity.deliveries,...continuity.completed];
    const draft=now.binding.privateDraft?await allocateDraft(now,dispatchId):null;
    const origin={transport:'native',specPath:now.context.logicalAuthorityPath,
      workspace:now.context.productRoot,owner:now.owner,verification:info.resolved,
      dispatchId,attempt:round,
      ...(draft?{privateDraft:draft}:{}),
      ...(responseVariant?{responseVariant,requestSha256:sha(json(request))}:{}),
      admission:{binding:now.binding,baseActivation,reservedActivation:image.activation},
      ...(terminal?{terminalPreparationUtf8:Buffer.from(image.files.get('approved-preparation.json')).toString('utf8')}:{}),
      otherDeliveryWork:[...image.observedByDelivery]
        .filter(([deliveryId])=>deliveryId!==now.owner.deliveryId)
        .map(([deliveryId,value])=>({deliveryId,
          slice:allDeliveries.find(item=>item.deliveryId===deliveryId).slice,manifest:value.manifest})),
      ...(productDrift?{productDrift}:{})};
    const baseline={format:'stnl-current-baseline-v1',owner:now.owner,round,
      context:now.context,manifest:staleRetry?observed.manifest:auxiliary
        ?previous?.lastWork??await readJson(path.join(now.root,'base.work.json')):observed.manifest};
    const originFile=path.join(now.root,`round-${round}.origin.json`);
    await put(path.join(now.root,`round-${round}.request.json`),request);
    await put(path.join(now.root,`round-${round}.baseline.json`),baseline);
    await put(originFile,origin);
    now.record.runner={dispatchId,agentId:null,status:'reserved',round,consumedInvocations:round,
      ...(draft?{draftSeal:{mode:fileProtocol,descriptorSha256:sha(json(draft)),originSha256:sha(json(origin))}}:{}),
      ...(productDrift?{productDrift}:{}),
      originFile,requestFile:path.join(now.root,`round-${round}.request.json`),
      responseFile:path.join(now.root,`round-${round}.response.json`)};
    if(!previousRound && responseVariant) now.record.responseVariant=responseVariant;
    if(ownedLaunchContractSha256!==null)now.record.ownedNativeLaunch={
      format:'stnl-owned-native-launch-v1',operationAttemptId:now.owner.operationAttemptId,
      dispatchId,round,contractSha256:ownedLaunchContractSha256,state:'provider-not-requested'};
    await persistAllocation(now.marker,now.record);
    return {phase:'dispatch-reserved',nextAction:coveragePrefix?.testCoverageClarification?'bind-same-agent':'spawn-and-bind',owner:now.owner,
      ...(coveragePrefix?.testCoverageClarification?{testCoverageClarification:coveragePrefix.testCoverageClarification}:{}),
      originFile,requestFile:now.record.runner.requestFile,requestSha256:sha(json(request)),
      verificationHelper:here,dispatchId,round,
      ...(draft?{responseFile:draft.file}:{}),
      ...(responseVariant?{responseVariant}:{})};
  });
}

function boundNativeWorkSha256(work) {
  if(!work)fail('EVIDENCE_INCOMPLETE','native bound work is absent');
  return sha(json({manifest:work.manifest,identities:[...work.identities]}));
}
function workState(work) {
  if(!work)fail('EVIDENCE_INCOMPLETE','native work state is absent');
  return {manifest:work.manifest,identities:[...work.identities]};
}
function evidenceWorkState(work) {
  if(!work)fail('EVIDENCE_INCOMPLETE','native work state is absent');
  return {manifest:work.manifest,identities:[...work.identities].map(([name,value])=>[name,
    Object.fromEntries(Object.entries(value).map(([key,item])=>[key,
      key==='mtimeMs'||key==='ctimeMs'?String(item):item]))])};
}
function workStateDiff(before,after) {
  const prior=new Map(before.manifest.entries.map(entry=>[entry.path,entry]));
  const next=new Map(after.manifest.entries.map(entry=>[entry.path,entry]));
  const paths=new Set([...prior.keys(),...next.keys()]);
  return [...paths].sort(order).filter(name=>!same(prior.get(name)??null,next.get(name)??null))
    .map(name=>({path:name,before:prior.get(name)??{kind:'absent'},after:next.get(name)??{kind:'absent'}}));
}
async function preserveNativeDivergence(op,origin,round,recipe,before,after,checks,verificationSha256) {
  before=evidenceWorkState(before);after=evidenceWorkState(after);
  const observation={format:'stnl-runner-verification-divergence-v1',status:'stale',owner:op.owner,round,
    recipe,resolved:origin.verification,before:before.manifest,after:after.manifest,checks};
  const divergence={format:'stnl-native-verification-divergence-v1',status:'stale',owner:op.owner,round,
    dispatchId:origin.dispatchId,originSha256:sha(json(origin)),verificationSha256,
    diagnostic:'EVIDENCE_STALE',before,after,observation,
    diff:workStateDiff(before,after),checks};
  if(!divergence.diff.length)fail('OWNER_UNCERTAIN','stale verification has no reproducible product diff');
  const file=path.join(op.root,`round-${round}.divergence.json`);
  if(await maybe(file)) {
    if(!same(await readJson(file),divergence))fail('OWNER_UNCERTAIN','native verification divergence differs on replay');
  } else await put(file,divergence);
  const observationFile=path.join(op.root,`round-${round}.observation.json`);
  if(await maybe(observationFile)) {
    if(!same(await readJson(observationFile),observation))fail('OWNER_UNCERTAIN','stale verification observation differs on replay');
  } else await put(observationFile,observation);
  return file;
}

// Read or atomically claim a first dispatch owned by the optional launcher.
// There is no CLI assertion of whether a provider received a request. Only
// this marker, written with the initial reservation, establishes the boundary.
export async function ownedFormalInitialDispatch(handle,{contractSha256,claim=false}={}) {
  if(!/^sha256:[a-f0-9]{64}$/u.test(contractSha256??'')||typeof claim!=='boolean')
    fail('INVALID_ARGUMENTS','exact runner contract digest is required');
  const op=await load(handle);
  return withExecutionPublicationLock(op.workspace,async()=>{
    const now=await load(handle),runner=now.record.runner;
    if(now.owner.operation!=='VALIDATE_SLICE'||now.record.phase!=='working')
      fail('OWNER_UNCERTAIN','not an open formal validation owner');
    const mark=now.record.ownedNativeLaunch;
    if(!runner) {
      if(mark||claim||(await fs.readdir(now.root)).some(name=>name.startsWith('round-')))
        fail('OWNER_UNCERTAIN','initial owned reservation is incomplete or uncertain');
      return {state:'reserve-owned-initial'};
    }
    if(!mark)return {state:'owner-not-registered-for-optional-launch',mayDispatch:false};
    const allowed=['provider-not-requested','provider-request-uncertain'];
    const marker={format:'stnl-owned-native-launch-v1',operationAttemptId:now.owner.operationAttemptId,
      dispatchId:runner.dispatchId,round:1,contractSha256,state:mark.state};
    if(!allowed.includes(mark.state)||!same(mark,marker)||runner.round!==1)
      fail('OWNER_MISMATCH','optional dispatch marker does not match the original reservation');
    if(runner.status==='running'&&runner.hostBinding&&mark.state==='provider-request-uncertain')
      return {state:'original-reviewer-bound',mayDispatch:false,
        binding:exactNativeHostBinding(runner.hostBinding,runner.agentId,now.context.productRoot),
        dispatch:{round:runner.round,originFile:runner.originFile}};
    if(mark.state==='provider-request-uncertain')
      return {state:mark.state,mayDispatch:false};
    if(runner.status!=='reserved'||runner.agentId!==null||now.record.nativeBindRecovery)
      fail('OWNER_UNCERTAIN','the original dispatch already has a producer or an unresolved bind');
    const file=suffix=>path.join(now.root,'round-1.'+suffix+'.json');
    if(runner.originFile!==file('origin')||runner.requestFile!==file('request'))
      fail('OWNER_MISMATCH','optional launch paths do not match the original reservation');
    for(const name of ['agent','claim','verification','observation','divergence','response','receipt','tool-result'])
      if(await maybe(file(name)))fail('OWNER_UNCERTAIN','original dispatch has additional control or verification evidence');
    const image=await requireA1(now);
    const [origin,request,baseline]=await Promise.all([readJson(file('origin')),readOwnedFile(file('request')),readJson(file('baseline'))]);
    if(!same(origin.owner,now.owner)||origin.dispatchId!==runner.dispatchId
      ||origin.requestSha256!==sha(request.bytes)||origin.responseVariant!==NATIVE_JUDGMENT_VARIANT
      ||!same(origin.admission.reservedActivation,image.activation))
      fail('OWNER_MISMATCH','optional launch request does not match the approved reservation');
    const work=image.observedByDelivery.get(now.owner.deliveryId)?.manifest;
    if(!work||!same(work,baseline.manifest))fail('EVIDENCE_STALE','approved work changed before owned dispatch');
    await assertInitialStructuralInventory(image,now.owner,baseline.manifest);
    if(claim){
      now.record.ownedNativeLaunch={...marker,state:'provider-request-uncertain'};
      await persistAllocation(now.marker,now.record);
      await syncLockParent(now.root);
    }
    return {state:claim?'owned-provider-start-authorized':'resume-owned-before-send',mayDispatch:claim,
      cwd:now.context.productRoot,dispatch:{originFile:runner.originFile,requestFile:runner.requestFile,
        dispatchId:runner.dispatchId,round:runner.round,verificationHelper:here}};
  });
}

const nativeHostFields=['parentThreadId','parentTurnId','agentThreadId','childTurnId','agentPath','cwd'];
function exactNativeHostBinding(value,agentId,cwd) {
  if(value===null)return null;
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==nativeHostFields.length
    ||!nativeHostFields.every(key=>Object.hasOwn(value,key)&&typeof value[key]==='string'&&value[key].length>0)
    ||value.agentPath!==agentId||value.cwd!==cwd||value.parentThreadId===value.agentThreadId)
    fail('OWNER_MISMATCH','invalid exact native host binding');
  return Object.fromEntries(nativeHostFields.map(key=>[key,value[key]]));
}
export async function bindNative(handle,agentId,{checkpoint=null,providerBinding=null}={}) {
  if(typeof agentId!=='string' || !agentId.trim()) fail('OWNER_MISMATCH','official agent identity required');
  const op=await load(handle);
  const bind=async(lease,verifyRecord=null)=>{
    const now=await load(handle);
    const round=now.record.runner?.round;
    if(now.record.phase!=='working' || now.record.runner?.status!=='reserved'
      || now.record.runner.agentId!==null)
      fail('OWNER_UNCERTAIN','native binding already exists or is uncertain');
    const reservedBytes=(await readOwnedFile(now.record.runner.originFile)).bytes;
    const d=await draftBinding(now,parseCurrentJson(reservedBytes.toString('utf8')),reservedBytes);
    if(d)requireDraft(!providerBinding&&(await draftStat(now.binding,d)).size===0,'private draft must be empty at bind');
    const agentFile=path.join(now.root,`round-${round}.agent.json`);
    const claimFile=path.join(now.root,`round-${round}.claim.json`);
    const hasAgent=await maybe(agentFile),hasClaim=await maybe(claimFile);
    if(Boolean(hasAgent)!==Boolean(hasClaim))
      fail('OWNER_UNCERTAIN','partial native binding has no complete claim; preserve the dispatch and its original agent');
    const priorWasStale=round>1
      &&(await readJson(path.join(now.root,`round-${round-1}.receipt.json`))).captureFailure==='EVIDENCE_STALE';
    const previousPrefix=now.owner.operation==='EXECUTE_SLICE'&&round>1&&!priorWasStale
      ?await capturedImplementationPrefix({...now,record:{...now.record,runner:{...now.record.runner,round:round-1}}}):null;
    const clarification=previousPrefix?.testCoverageClarification;
    if(clarification && agentId!==clarification.agentId)
      fail('OWNER_MISMATCH','coverage clarification requires the same producer');
    for(let index=1;index<round;index+=1)
      if((await readJson(path.join(now.root,`round-${index}.agent.json`))).agentId===agentId && !clarification)
        fail('OWNER_MISMATCH','a fresh native agent is required for each findings round');
    const image=await requireA1(now);
    await assertInitialStructuralInventory(image,now.owner,(await readJson(path.join(now.root,`round-${round}.baseline.json`))).manifest);
    if((now.binding.normalization||now.owner.operation==='VALIDATE_SLICE'
      &&image.inspection.deliveries.find(item=>item.deliveryId===now.owner.deliveryId)?.formalStatus==='BLOCKED') && !clarification){
      const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
      const current=continuity.deliveries.find(item=>item.deliveryId===now.owner.deliveryId);
      const bundle=parseCurrentJson(Buffer.from(image.files.get(current.evidence.path)).toString('utf8'));
      if([...bundle.implementation,...bundle.findingsChecks,...bundle.support,bundle.validation].filter(Boolean)
        .some(record=>record.origin.operation===now.owner.operation&&record.origin.runnerId===agentId))
        fail('OWNER_MISMATCH','corrective recovery requires a new independent agent');
    }
    const reservedHost=now.record.nativeBindRecovery?.hostBinding??null;
    const requestedHost=exactNativeHostBinding(providerBinding,agentId,now.context.productRoot);
    const hostBinding=exactNativeHostBinding(reservedHost??requestedHost,agentId,now.context.productRoot);
    if(now.record.ownedNativeLaunch&&(!hostBinding||now.record.ownedNativeLaunch.state!=='provider-request-uncertain'))
      fail('OWNER_UNCERTAIN','owned launch requires the original authenticated host and launch intent');
    if(hasAgent&&requestedHost&&!reservedHost)
      fail('OWNER_MISMATCH','a host relation cannot be added to an older interrupted bind');
    if(reservedHost&&requestedHost&&!same(reservedHost,requestedHost))
      fail('OWNER_MISMATCH','interrupted bind cannot switch its original host relation');
    const expectedAgent={agentId,originFile:now.record.runner.originFile};
    const work=image.observedByDelivery.get(now.owner.deliveryId);
    const expectedClaim={...expectedAgent,owner:now.owner,boundWorkSha256:boundNativeWorkSha256(work)};
    const bindRecoveryProof=async()=>{
      const originFile=path.join(now.root,`round-${round}.origin.json`);
      const requestFile=path.join(now.root,`round-${round}.request.json`);
      if(now.record.runner.originFile!==originFile||now.record.runner.requestFile!==requestFile)
        fail('OWNER_MISMATCH','interrupted native bind controls are outside the canonical dispatch');
      const read=async file=>{
        const value=await readOwnedFile(file);
        return {identity:value.identity,sha256:sha(value.bytes)};
      };
      return {format:'stnl-native-bind-recovery-v1',agentId,round,dispatchId:now.record.runner.dispatchId,
        reservedActivationId:image.activation.activationId,boundWorkSha256:expectedClaim.boundWorkSha256,
        agent:await read(agentFile),claim:await read(claimFile),
        origin:await read(originFile),request:await read(requestFile),
        baseline:await read(path.join(now.root,`round-${round}.baseline.json`)),...(hostBinding?{hostBinding}:{})};
    };
    if(hasAgent) {
      if(!same(await readJson(agentFile),expectedAgent)||!same(await readJson(claimFile),expectedClaim))
        fail('OWNER_MISMATCH','interrupted native bind differs from original agent or frozen work');
      for(const suffix of ['verification','observation','divergence','response','receipt','tool-result'])
        if(await maybe(path.join(now.root,`round-${round}.${suffix}.json`)))
          fail('OWNER_UNCERTAIN','verification or capture evidence exists while native binding is incomplete');
      if(verifyRecord&&!same(verifyRecord.nativeBindRecovery,now.record.nativeBindRecovery))
        fail('OWNER_UNCERTAIN','interrupted native bind journal changed');
      if(now.record.nativeBindRecovery&&!same(now.record.nativeBindRecovery,await bindRecoveryProof()))
        fail('OWNER_MISMATCH','interrupted native bind proof bytes, identities or work changed');
      if(verifyRecord) {
        if(!now.record.nativeBindRecovery)fail('OWNER_UNCERTAIN','native bind has no durable lease witness');
        return;
      }
    } else {
      if(verifyRecord||now.record.nativeBindRecovery)
        fail('OWNER_UNCERTAIN','native bind recovery cannot recreate missing original controls');
      await put(agentFile,expectedAgent);
      await put(claimFile,expectedClaim);
      now.record.nativeBindRecovery=await bindRecoveryProof();
      now.record.commonLease=await lifecycleCommonLeaseBinding(lease);
      await persistAllocation(now.marker,now.record);
      if(checkpoint)await checkpoint('native-claim-written');
    }
    await assertExecutionPublicationLock(lease);
    now.record.runner.agentId=agentId;now.record.runner.status='running';
    if(hostBinding)now.record.runner.hostBinding=hostBinding;
    delete now.record.nativeBindRecovery;
    await persistAllocation(now.marker,now.record);
    return {phase:'running',agentId,originFile:now.record.runner.originFile,nextAction:'await-same-agent',
      ...(hasAgent?{recovery:'original-native-bind'}:{})};
  };
  if(op.record.nativeBindRecovery) {
    return withCurrentNativeBindRecovery({workspace:op.workspace,marker:op.marker,binding:op.binding,
      previousPath:path.join(op.root,op.binding.previousPath),agentId,round:op.record.runner?.round,
      verify:record=>bind(null,record)},bind);
  }
  return withExecutionPublicationLock(op.workspace,bind);
}

// Only this producer decides local eligibility. The native collector supplies
// the authenticated concluded turn; the caller reserves cost before admission.
export async function prepareNativeContinuation(handle,{toolResultFile,binding,firstTurnId,commit=true}) {
  const op=await load(handle);
  if(op.binding.privateDraft)return null;
  if(op.binding.documentaryRequest)fail('RESUMPTION_ATTEMPT_CONSUMED','a documentary request does not authorize an additional native invocation');
  const toolBytes=(await readOwnedFile(toolResultFile)).bytes;
  return withExecutionPublicationLock(op.workspace,async()=>{
    const now=await load(handle),runner=now.record.runner,round=runner?.round;
    const existing=now.record.preVerificationContinuation;
    // Every initialization turn also spends the frozen target's local margin;
    // an exhausted successor cannot acquire another grant.
    if(now.owner.operation==='VALIDATE_SLICE'&&now.binding.normalization
      &&now.binding.normalization.consumedInvocations>=MAX_NATIVE_PRODUCER_TURNS-1)return null;
    if(!runner||now.record.phase!=='working'||!(existing?['running','captured']:['running']).includes(runner.status)
      ||now.record.responseVariant!==NATIVE_JUDGMENT_VARIANT)return null;
    const originBytes=(await readOwnedFile(runner.originFile)).bytes,origin=parseCurrentJson(originBytes.toString('utf8'));
    const claim=await readJson(path.join(now.root,`round-${round}.claim.json`));
    const image=await requireA1(now),work=image.observedByDelivery.get(now.owner.deliveryId);
    if(!same(image.activation,origin.admission.reservedActivation)
      ||!same(origin.owner,now.owner)||!same(origin.admission.binding,now.binding)
      ||origin.dispatchId!==runner.dispatchId||claim.agentId!==runner.agentId
      ||claim.originFile!==runner.originFile)
      fail('EVIDENCE_STALE','native continuation authority or bound work changed');
    const registry=await registryAt(now.location,now.context.logicalExecutionRoot);
    if(registry.operations.length!==1||registry.operations[0].marker!==now.marker)
      fail('OWNER_UNCERTAIN','native continuation registry differs');
    // This optional probe grants no continuation after verification started.
    // Later author edits are judged by capture/readback, not as fresh eligibility.
    if(!existing&&await maybe(path.join(now.root,`round-${round}.verification.json`)))return null;
    if(claim.boundWorkSha256!==boundNativeWorkSha256(work))
      fail('EVIDENCE_STALE','native continuation authority or bound work changed');
    if(existing) {
      validateNativeContinuation(existing,{origin,originBytes,agentId:runner.agentId,claim});
      if(existing.firstToolResultUtf8!==toolBytes.toString('utf8')||existing.firstTurnId!==firstTurnId
        ||!same(existing.binding,binding))fail('OWNER_UNCERTAIN','native continuation already used');
      return {grant:existing,replayed:true};
    }
    const names=['base.activation.json','owner.json',...(now.owner.operation==='VALIDATE_SLICE'?[]:['base.work.json'])];
    for(let i=1;i<=round;i++)names.push(...(i===round?['request','baseline','origin','agent','claim']
      :['request','baseline','origin','agent','claim','verification','observation','response','tool-result','receipt'])
      .map(name=>`round-${i}.${name}.json`));
    const present=await fs.readdir(now.root);
    for(let i=1;i<=round;i++) {
      const baseline=await readJson(path.join(now.root,`round-${i}.baseline.json`));
      for(const entry of baseline.manifest.entries.filter(x=>x.kind==='file')) {
        const file=removalPath(now.root,i,entry.path);
        if(present.includes(path.basename(file))) {
          validateRemovalPreimage((await readOwnedFile(file)).bytes,{owner:now.owner,round:i,prior:entry});
          names.push(path.basename(file));
        }
      }
    }
    if(present.length!==names.length||present.some(name=>!names.includes(name)))
      fail('OWNER_UNCERTAIN','verification, capture, publication or foreign controls prevent continuation');
    for(const name of names)await readOwnedFile(path.join(now.root,name));
    const grant={format:'stnl-native-pre-verification-continuation-v1',id:randomUUID(),owner:now.owner,
      operationId:now.binding.operationId,dispatchId:runner.dispatchId,round,binding,firstTurnId,
      firstToolResultUtf8:toolBytes.toString('utf8'),firstToolResultSha256:sha(toolBytes),
      originSha256:sha(originBytes),workStateSha256:claim.boundWorkSha256};
    if(!Buffer.from(grant.firstToolResultUtf8,'utf8').equals(toolBytes))fail('OWNER_MISMATCH','continuation source is not faithful UTF-8');
    validateNativeContinuation(grant,{origin,originBytes,agentId:runner.agentId,claim});
    if(!commit)return {eligible:true};
    now.record.preVerificationContinuation=grant;await persistAllocation(now.marker,now.record);
    return {grant,replayed:false};
  });
}

async function opFromOrigin(originFile) {
  const match=typeof originFile==='string' && /^round-([1-5])\.origin\.json$/u.exec(path.basename(originFile));
  if(!match)
    fail('OWNER_MISMATCH','noncanonical native origin path');
  const round=Number(match[1]);
  const originBytes=(await readOwnedFile(originFile)).bytes;
  const origin=parseCurrentJson(originBytes.toString('utf8'));
  const operationId=origin.admission?.binding?.operationId;
  const handle={format:'stnl-current-operation-handle-v1',specPath:origin.specPath,
    operationId,ownershipToken:origin.owner?.ownershipToken,filesystemContext:origin.admission?.binding?.filesystemContext};
  const op=await load(handle);
  if(originFile!==path.join(op.root,`round-${round}.origin.json`) || !same(origin.owner,op.owner)
    || !same(origin.admission?.binding,op.binding)
    || origin.dispatchId!==op.record.runner?.dispatchId || origin.attempt!==round
    || (origin.responseVariant??null)!==(op.record.responseVariant??null)
    || op.record.runner?.round!==round)
    fail('OWNER_MISMATCH','native origin does not belong to reserved dispatch');
  await draftBinding(op,origin,originBytes);
  return {op,origin,round};
}
async function boundAgent(op,originFile,round,bindWaitUntil=null) {
  const start=Date.now(),deadline=bindWaitUntil===null?start+30000:Math.min(bindWaitUntil,start+12*60000);
  const admit=()=>{if(Date.now()>=deadline)fail('OWNER_UNCERTAIN',bindWaitUntil===null
    ?'native bind did not complete within 30 seconds':'native bind did not complete by the authorized wait deadline');};
  while(true) {
    admit();
    const current=await load(op.handle);
    const agentFile=path.join(current.root,`round-${round}.agent.json`);
    if(current.record.runner?.agentId && await maybe(agentFile)) {
      const agent=await readJson(agentFile);
      if(agent.agentId!==current.record.runner.agentId || agent.originFile!==originFile
        || current.record.runner.status!=='running')
        fail('OWNER_MISMATCH','native agent binding differs');
      admit();
      return current.record.runner.agentId;
    }
    const now=Date.now(),interval=bindWaitUntil===null||now-start<2000?100:1000;
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,Math.min(interval,deadline-now))));
  }
}
function preflightCorrection(baseline,current,info) {
  const old=new Map(baseline.entries.map(item=>[item.path,item]));
  const next=new Map(current.entries.map(item=>[item.path,item]));
  const allowed=name=>info.areas.some(area=>area.path===name
    || area.kind==='directory' && name.startsWith(`${area.path}/`));
  for(const name of new Set([...old.keys(),...next.keys()])) {
    const before=old.get(name),after=next.get(name);
    if(same(before??null,after??null)) continue;
    if(before?.kind==='directory' || after?.kind==='directory') continue;
    if(!allowed(name) || before?.kind==='file' && !['file','absent'].includes(after?.kind)
      || info.inputs.some(item=>item.path===name))
      fail('EVIDENCE_STALE',`unauthorized correction before recipe: ${name}`);
  }
}
function literalAbsence(entries,name) {
  for(let parent=name;parent!=='.';parent=path.posix.dirname(parent)) {
    const entry=entries.get(parent);
    if(entry?.kind==='absent')return true;
    if(entry&&entry.kind!=='directory')return false;
  }
  return false;
}
async function verifyInitialStructuralAdditions(image,observation,entries,directories,files) {
  const metadataIdentity=value=>({dev:String(value.dev),ino:String(value.ino),mode:value.mode&0o777,
    size:value.size,mtimeMs:value.mtimeMs,ctimeMs:value.ctimeMs});
  const expected=new Map();
  const roots=[...directories].filter(name=>![...directories].some(other=>other!==name&&name.startsWith(other+'/')));
  for(const root of roots) {
    if(![...files].some(name=>name.startsWith(root+'/')))return false;
    expected.set(root,'directory');
    for(const name of files)if(name.startsWith(root+'/')) {
      expected.set(name,'file');
      for(let parent=path.posix.dirname(name);parent.startsWith(root+'/');parent=path.posix.dirname(parent))expected.set(parent,'directory');
    }
  }
  if(expected.size>10000)return false;
  const checkedDirectories=new Map();let total=0;
  const checkDirectory=async name=>{
    const absolute=name?path.join(image.context.productRoot,...name.split('/')):image.context.productRoot;
    const before=await realDirectory(absolute);
    const bound=name?observation.identities.get(name):observation.rootIdentity;
    if(!bound||!same(metadataIdentity(before),bound))return false;
    checkedDirectories.set(absolute,metadataIdentity(before));return true;
  };
  for(const root of roots) {
    if(!await checkDirectory(''))return false;
    const segments=root.split('/');
    for(let i=1;i<=segments.length;i++)if(!await checkDirectory(segments.slice(0,i).join('/')))return false;
  }
  for(const [name,kind] of expected) {
    const absolute=path.join(image.context.productRoot,...name.split('/'));
    if(kind==='directory') {
      if(!await checkDirectory(name))return false;
      const children=(await fs.readdir(absolute)).sort(order);
      const required=[...expected.keys()].filter(child=>path.posix.dirname(child)===name).map(child=>path.posix.basename(child)).sort(order);
      if(!same(children,required))return false;
    } else {
      const before=await fs.lstat(absolute);
      if(!before.isFile()||before.isSymbolicLink()||before.size>128*1024*1024-total)return false;
      const captured=await readOwnedFile(absolute);total+=captured.bytes.length;
      if(total>128*1024*1024||!same(captured.identity,observation.identities.get(name))
        ||!same({path:name,kind:'file',sha256:sha(captured.bytes),mode:captured.mode},entries.get(name)))return false;
    }
  }
  for(const [absolute,before] of checkedDirectories)
    if(!same(metadataIdentity(await realDirectory(absolute)),before))return false;
  return true;
}
async function assertInitialStructuralInventory(image,owner,baseline) {
  if(owner.operation!=='EXECUTE_SLICE')return;
  const observation=image.observedByDelivery.get(owner.deliveryId);
  if(!observation)fail('EVIDENCE_INCOMPLETE','selected product observation is absent');
  const before=new Map(baseline.entries.map(item=>[item.path,item]));
  const after=new Map(observation.manifest.entries.map(item=>[item.path,item]));
  for(const [name,entry] of before)if(entry.kind==='directory'&&entry.mode!==undefined
    &&after.get(name)?.mode!==entry.mode)
    fail('EVIDENCE_STALE',`output structural directory mode changed before execution: ${name}`);
  const emptyContext=sha(Buffer.from('stnl-output-external-context-v1\0[]'));
  for(const [name,entry] of after)if(entry.externalContextSha256!==undefined
    && entry.externalContextSha256!==(before.get(name)?.externalContextSha256??emptyContext))
    fail('EVIDENCE_STALE',`external output context changed before execution: ${name}`);
  for(const [name,entry] of before)if(entry.externalContextSha256!==undefined
    && after.get(name)?.externalContextSha256===undefined)
    fail('EVIDENCE_STALE',`external output context omitted before execution: ${name}`);
  const directories=new Set([...after].filter(([name,item])=>item.kind==='directory'
    && literalAbsence(before,name)).map(([name])=>name));
  if(!directories.size)return;
  const snapshot=parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'));
  const delivery=snapshot.normativeProjection.deliveries.find(item=>item.deliveryId===owner.deliveryId);
  const info=verifyWorkObservation('initial-implementation',{context:image.context,delivery,slice:owner.slice});
  const files=new Set([...after].filter(([name,item])=>item.kind==='file'&&literalAbsence(before,name)
    && info.areas.some(area=>area.kind==='file'&&area.path===name)
    && !info.inputs.some(input=>input.path===name)).map(([name])=>name));
  if(!await verifyInitialStructuralAdditions(image,observation,after,directories,files))
    fail('EVIDENCE_STALE','new output ancestor contains unproved files or changed physical identities');
}
function assertOtherInitialWork(image,origin) {
  if(origin.otherDeliveryWork===undefined && origin.owner.preparationRevision!==1
    && origin.terminalPreparationUtf8===undefined)return;
  if(!Array.isArray(origin.otherDeliveryWork)) fail('OWNER_MISMATCH','Initial other-delivery witness is absent');
  const snapshot=parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'));
  const selectedLeaf=snapshot.normativeProjection.deliveries.find(item=>item.deliveryId===origin.owner.deliveryId);
  if(!selectedLeaf) fail('OWNER_MISMATCH','Initial selected delivery is absent');
  const selectedInfo=verifyWorkObservation('initial-implementation',{
    context:image.context,delivery:selectedLeaf,slice:origin.owner.slice});
  const members=[...snapshot.deliveries,...snapshot.completed];
  if(origin.terminalPreparationUtf8!==undefined) {
    const others=members.filter(item=>item.deliveryId!==origin.owner.deliveryId);
    if(origin.otherDeliveryWork.length!==others.length
      || origin.otherDeliveryWork.some(item=>item===null || typeof item!=='object' || Array.isArray(item))
      || new Set(origin.otherDeliveryWork.map(item=>item.deliveryId)).size!==others.length
      || others.some(item=>!origin.otherDeliveryWork.some(frozen=>frozen.deliveryId===item.deliveryId
        && frozen.slice===item.slice)))fail('EVIDENCE_INCOMPLETE','terminal other-delivery basis is incomplete');
  }
  for(const frozen of origin.otherDeliveryWork) {
    if(frozen===null || typeof frozen!=='object' || Array.isArray(frozen))
      fail('OWNER_MISMATCH','other-delivery witness is not an object');
    const current=image.observedByDelivery.get(frozen.deliveryId)?.manifest;
    const leaf=[...snapshot.normativeProjection.deliveries,...snapshot.normativeProjection.completed]
      .find(item=>item.deliveryId===frozen.deliveryId);
    if(!current || !leaf || frozen.deliveryId===origin.owner.deliveryId
      || !members.some(item=>item.deliveryId===frozen.deliveryId&&item.slice===frozen.slice))
      fail('OWNER_MISMATCH','Initial other-delivery witness differs');
    if(origin.terminalPreparationUtf8!==undefined && !same(frozen.manifest,current))
      fail('EVIDENCE_STALE','terminal other-delivery product changed');
    const other=verifyWorkObservation('initial-implementation',{
      context:image.context,delivery:leaf,slice:frozen.slice});
    const prior=new Map(frozen.manifest.entries.map(item=>[item.path,item]));
    const now=new Map(current.entries.map(item=>[item.path,item]));
    for(const name of new Set([...prior.keys(),...now.keys()])) {
      if(same(prior.get(name)??null,now.get(name)??null)) continue;
      if(other.areas.some(area=>area.kind==='file'&&area.path===name)
        && ![...other.inputs,...other.refs.filter(ref=>ref.kind==='input')].some(item=>item.path===name)
        && literalAbsence(prior,name)&&literalAbsence(now,name))continue;
      if(prior.get(name)?.kind==='directory' || now.get(name)?.kind==='directory') continue;
      const selected=selectedInfo.areas.some(area=>area.path===name
        || area.kind==='directory' && name.startsWith(`${area.path}/`));
      if(!selected || [...other.inputs,...other.refs].some(item=>item.path===name))
        fail('EVIDENCE_STALE',`another Initial delivery changed outside selected output: ${name}`);
    }
  }
}
function privateProductDrift(before,after,info) {
  const old=new Map(before.entries.map(item=>[item.path,item]));
  const next=new Map(after.entries.map(item=>[item.path,item]));
  const changed=[...new Set([...old.keys(),...next.keys()])].filter(name=>
    !same(old.get(name)??null,next.get(name)??null));
  const leaves=changed.filter(name=>old.get(name)?.kind!=='directory'
    && next.get(name)?.kind!=='directory');
  if(!leaves.length) fail('NORMALIZATION_NOT_ELIGIBLE','no changed private output exists');
  for(const name of changed) {
    const prior=old.get(name),current=next.get(name);
    if(prior?.kind==='directory' || current?.kind==='directory') {
      if(prior?.kind!=='directory' || current?.kind!=='directory'
        || !same(prior.children,current.children))
        fail('EVIDENCE_STALE',`product structure changed: ${name}`);
      continue;
    }
    if(prior?.kind!=='file' || current?.kind!=='file'
      || !info.areas.some(area=>area.path===name
        || area.kind==='directory' && name.startsWith(`${area.path}/`))
      || [...info.inputs,...info.refs].some(item=>item.path===name))
      fail('EVIDENCE_STALE',`drift is not an existing private output: ${name}`);
  }
  return leaves.sort(order);
}
async function checkedProductDrift(op,image,observation) {
  const snapshot=parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'));
  const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
  const current=continuity.deliveries.find(item=>item.deliveryId===op.owner.deliveryId);
  const leaf=snapshot.normativeProjection.deliveries.find(item=>item.deliveryId===op.owner.deliveryId);
  const info=verifyWorkObservation('initial-implementation',{
    context:op.context,delivery:leaf,slice:op.owner.slice});
  const observed=image.observedByDelivery.get(op.owner.deliveryId);
  if(!current || !observed || current.validation==='uncertain'
    || !same(image.activation.activeAttempt?.operationAttemptId,op.owner.operationAttemptId))
    fail('NORMALIZATION_NOT_ELIGIBLE','current APPLY owner is not eligible');
  const paths=privateProductDrift(observation.after,observed.manifest,info);
  for(const other of continuity.deliveries.filter(item=>item.deliveryId!==op.owner.deliveryId)) {
    const otherLeaf=snapshot.normativeProjection.deliveries.find(item=>item.deliveryId===other.deliveryId);
    const otherInfo=verifyWorkObservation('initial-implementation',{
      context:op.context,delivery:otherLeaf,slice:other.slice});
    if(!same(image.observedByDelivery.get(other.deliveryId)?.manifest,other.baseline)
      || paths.some(name=>[...otherInfo.areas,...otherInfo.inputs,...otherInfo.refs].some(claim=>
        claim.path===name || claim.kind==='directory' && name.startsWith(`${claim.path}/`))))
      fail('EVIDENCE_STALE','drift affects another delivery');
  }
  return {observed,paths};
}
async function nativeCorrectionFeedback(op,image,round) {
  let capture,diagnostic;
  if(round>1) {
    if((await readJson(path.join(op.root,`round-${round-1}.receipt.json`))).captureFailure==='EVIDENCE_STALE')
      return null;
    const previous=await verifiedPreviousChecks(op,image,round-1);
    capture=previous.cap;
    const receipt=parseCurrentJson(Buffer.from(capture.receipt).toString('utf8'));
    const response=parseCurrentJson(Buffer.from(capture.rawResponse).toString('utf8'));
    const result=response.result??response;
    diagnostic=previous.result.testCoverageClarification
      ?`testCoverageOmissions proof is missing; clarify only these approved obligations: ${JSON.stringify(previous.result.testCoverageClarification.missingWork)}`
      :receipt.captureFailure??`${result.status}: ${result.failures??result.blockers??result.evidence}`;
  } else if(op.binding.normalization) {
    const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
    const current=continuity.deliveries.find(item=>item.deliveryId===op.owner.deliveryId);
    const bundle=parseCurrentJson(Buffer.from(image.files.get(current.evidence.path)).toString('utf8'));
    const prior=bundle.support.find(item=>item.kind==='rejection'
      &&item.origin.operation===op.owner.operation
      &&item.operationAttemptId===op.binding.normalization.sourceOperationAttemptId);
    if(!prior)fail('OWNER_MISMATCH','corrective feedback predecessor is absent');
    const profile=op.owner.operation==='EXECUTE_SLICE'?'initial-implementation'
      :op.owner.operation==='APPLY_FINDINGS'?'current-findings':'current-validation';
    capture=restoreCaptureSources(profile,prior,new Map(bundle.objects.map(item=>[item.id,Buffer.from(item.bytesBase64,'base64')])));
    diagnostic=prior.diagnostic;
  } else return null;
  if(typeof diagnostic!=='string'||!diagnostic.trim())fail('EVIDENCE_INCOMPLETE','corrective feedback diagnostic is absent');
  const bytes=Buffer.from(capture.rawResponse);
  return {operation:op.owner.operation,diagnostic,previousResponse:bytes.toString('utf8'),previousResponseSha256:sha(bytes)};
}

export async function verifyNative(originFile,{bindWaitUntil=null}={}) {
  return measureNative(originFile,bindWaitUntil,false);
}
async function measureNative(originFile,bindWaitUntil,consultative) {
  const supplied=originFile;
  if(bindWaitUntil!==null&&(!Number.isSafeInteger(bindWaitUntil)||bindWaitUntil<1))fail('INVALID_ARGUMENTS','invalid absolute native bind wait deadline');
  // CLI and API callers may use cwd-relative paths; ownership still uses the
  // absolute lexical path, never realpath (symlink aliases remain rejected).
  if(typeof originFile==='string') originFile=path.resolve(originFile);
  const {op,origin,round}=await opFromOrigin(originFile);
  assertOriginalFormalAuthority(op);
  const continuation=op.record.preVerificationContinuation?.round===round?op.record.preVerificationContinuation:null;
  const generation=op.record.preVerificationContinuation?.id??null;
  const agentId=await boundAgent(op,originFile,round,bindWaitUntil);
  if(origin.privateDraft) {
    requireDraft(supplied===originFile,'absolute private origin required','DRAFT_PATH');
    const version=await draftStat(op.binding,origin.privateDraft);
    if(!consultative)requireDraft(version.size===0&&!await maybe(path.join(op.root,'round-1.verification.json')),
      'private verification already started or draft is occupied','DRAFT_FENCED');
  }
  const image=await requireA1(op);
  if(op.owner.operation==='VALIDATE_SLICE'&&image.inspection.deliveries.find(item=>item.deliveryId===op.owner.deliveryId)?.formalStatus==='BLOCKED')
    blockedRevalidation(image,op.owner.slice,op.owner.operation,{activeOwner:op.owner});
  if(!same(image.activation,origin.admission.reservedActivation))
    fail('STALE_BASE','native reservation changed before recipe');
  const requestFile=path.join(op.root,`round-${round}.request.json`);
  const requestBefore=(await readOwnedFile(requestFile)).bytes;
  if(origin.responseVariant===NATIVE_JUDGMENT_VARIANT && origin.requestSha256!==sha(requestBefore))
    fail('EVIDENCE_STALE','native request changed before recipe');
  const request=parseCurrentJson(requestBefore.toString('utf8'));
  if(Object.hasOwn(request,'terminal') || origin.terminalPreparationUtf8!==undefined) {
    if(op.owner.operation!=='VALIDATE_SLICE') fail('INVALID_CURRENT_IMAGE','auxiliary terminal request');
    verifyCurrentTerminalRequest(request,{transport:'native',origin:json(origin)},op.context);
  }
  const baseline=await readJson(path.join(op.root,`round-${round}.baseline.json`));
  const before=image.observedByDelivery.get(op.owner.deliveryId);
  if(!before) fail('EVIDENCE_INCOMPLETE','product observation is absent');
  if(continuation&&boundNativeWorkSha256(before)!==continuation.workStateSha256)
    fail('EVIDENCE_STALE','native continuation bound work changed');
  const leaf=parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'))
    .normativeProjection.deliveries.find(item=>item.deliveryId===op.owner.deliveryId);
  const recipe=verifyWorkObservation('initial-implementation',{
    context:op.context,delivery:leaf,slice:op.owner.slice});
  assertOtherInitialWork(image,origin);
  await assertInitialStructuralInventory(image,op.owner,baseline.manifest);
  if(origin.productDrift && round===origin.productDrift.sourceRound+1) {
    if(!same(origin.productDrift,op.record.runner?.productDrift)
      || currentEvidenceValueSha256(before.manifest)!==origin.productDrift.expectedWorkSha256)
      fail('EVIDENCE_STALE','product differs from reserved recheck state');
    const prior=await readJson(path.join(op.root,`round-${origin.productDrift.sourceRound}.observation.json`));
    await checkedProductDrift(op,image,prior);
  }
  if(op.owner.operation!=='VALIDATE_SLICE') preflightCorrection(baseline.manifest,before.manifest,recipe);
  else if(!same(before.manifest,baseline.manifest))
    fail('EVIDENCE_STALE','product changed before native recipe');
  const observeState=async()=>{
    const current=await requireA1(op);
    if(!same(current.activation,origin.admission.reservedActivation))
      fail('STALE_BASE','native owner or activation changed during recipe');
    await assertInitialStructuralInventory(current,op.owner,baseline.manifest);
    return current.observedByDelivery.get(op.owner.deliveryId)?.manifest;
  };
  const measuredHead=async()=>{
    const {stdout}=await run('git',['-C',op.context.productRoot,'rev-parse','HEAD'],{timeout:10000});
    const head=stdout.endsWith('\n')?stdout.slice(0,-1):null;
    if(!/^[a-f0-9]{40}$/u.test(head??'')) fail('EVIDENCE_INCOMPLETE','product Git HEAD unavailable');
    return head;
  };
  const headBefore=origin.responseVariant===NATIVE_JUDGMENT_VARIANT?await measuredHead():null;
  const correctionFeedback=await nativeCorrectionFeedback(op,image,round);
  let result;
  try { result=await executeRunnerVerification({verification:origin.verification,
    outputFile:path.join(op.root,`round-${round}.verification.json`),observeState,
    invocationBinding:{owner:op.owner,round,dispatchId:origin.dispatchId,agentId,
      requestSha256:sha(requestBefore),originSha256:sha((await readOwnedFile(originFile)).bytes)},
    captureChangedState:async()=>workState((await requireA1(op)).observedByDelivery.get(op.owner.deliveryId)),
    startGuard:action=>withExecutionPublicationLock(op.workspace,async()=>{
      if(consultative)fail('EVIDENCE_INCOMPLETE','preflight cannot start verification');
      const current=await load(op.handle);
      assertOriginalFormalAuthority(current);
      if(bindWaitUntil!==null&&Date.now()>=bindWaitUntil)
        fail('OWNER_UNCERTAIN','native verification cannot start after the authorized wait deadline');
      if(current.record.phase!=='working'||current.record.terminalTransition?.outcome==='aborted')
        fail('OWNER_UNCERTAIN','verification producer is closed or aborting');
      if((current.record.preVerificationContinuation?.id??null)!==generation)
        fail('OWNER_UNCERTAIN','verification producer predates continuation admission');
      const currentImage=await requireA1(current);
      if(continuation&&boundNativeWorkSha256(currentImage.observedByDelivery.get(op.owner.deliveryId))!==continuation.workStateSha256)
        fail('EVIDENCE_STALE','native continuation bound work changed before start');
      return action();
    })}); }
  catch(error) {
    const verificationFile=path.join(op.root,`round-${round}.verification.json`);
    if(consultative)throw error;
    const saved=await maybe(verificationFile)?await readJson(verificationFile):null;
    if(saved?.status!=='inputs-changed'||!same(saved.verification,origin.verification)
      ||!saved.workStateBefore||!saved.workStateAfter||!Array.isArray(saved.checks))throw error;
    const savedBefore=saved.workStateBefore,savedAfter=saved.workStateAfter;
    if(!same(savedBefore,workState(before)))fail('EVIDENCE_STALE','verification divergence baseline differs');
    const current=await requireA1(op),currentWork=workState(current.observedByDelivery.get(op.owner.deliveryId));
    if(!same(current.activation,origin.admission.reservedActivation))fail('STALE_BASE','native owner changed after stale recipe');
    const divergenceFile=await preserveNativeDivergence(op,origin,round,recipe.recipe,savedBefore,
      same(savedAfter,currentWork)?savedAfter:currentWork,saved.checks,origin.verification.recipeSha256);
    fail('EVIDENCE_STALE',`product changed during native recipe; divergence preserved at ${divergenceFile}`);
  }
  const after=await requireA1(op);
  assertOtherInitialWork(after,origin);
  await assertInitialStructuralInventory(after,op.owner,baseline.manifest);
  const final=after.observedByDelivery.get(op.owner.deliveryId);
  if(!final)fail('EVIDENCE_INCOMPLETE','product observation is absent after native recipe');
  if(!same(before.manifest,final.manifest)||!same([...before.identities],[...final.identities])) {
    if(consultative)fail('EVIDENCE_STALE','preflight work changed');
    const divergenceFile=await preserveNativeDivergence(op,origin,round,recipe.recipe,workState(before),workState(final),
      result.checks,origin.verification.recipeSha256);
    fail('EVIDENCE_STALE',`product changed during native recipe; divergence preserved at ${divergenceFile}`);
  }
  const requestBytes=(await readOwnedFile(requestFile)).bytes;
  if(!requestBytes.equals(requestBefore)) fail('EVIDENCE_STALE','native request changed during recipe');
  if(origin.responseVariant===NATIVE_JUDGMENT_VARIANT && origin.requestSha256!==sha(requestBytes))
    fail('EVIDENCE_STALE','native request changed before observation');
  const head=origin.responseVariant===NATIVE_JUDGMENT_VARIANT?await measuredHead():null;
  if(headBefore!==head) fail('EVIDENCE_STALE','product Git HEAD changed during native recipe');
  const observation={format:'stnl-runner-verification-v2',status:'completed',owner:op.owner,round,
    recipe:recipe.recipe,
    resolved:origin.verification,before:before.manifest,after:final.manifest,checks:result.checks,
    ...(result.executionContext?{executionContext:result.executionContext}:{})};
  if(origin.responseVariant===NATIVE_JUDGMENT_VARIANT) {
    observation.format='stnl-runner-verification-v3';
    observation.binding={head,requestSha256:origin.requestSha256,dispatchId:origin.dispatchId,agentId};
    if(continuation)observation.binding.continuationSha256=nativeContinuationSha256(continuation);
  }
  const observationFile=path.join(op.root,`round-${round}.observation.json`);
  if(consultative) {
    if(!same(await readJson(observationFile),observation))fail('EVIDENCE_STALE','preflight observation differs');
  } else await withExecutionPublicationLock(op.workspace,async()=>{
    assertOriginalFormalAuthority(await load(op.handle));
    if(await maybe(observationFile)) {
      if(!same(await readJson(observationFile),observation)) fail('OWNER_UNCERTAIN','native recipe observation differs on replay');
    } else await put(observationFile,observation);
  });
  // Offer the independent verifier a compact reference to the existing
  // observed hashes; this is not an attestation that coverage is missing.
  const coverageProofFiles=op.owner.operation==='EXECUTE_SLICE'&&request.format==='stnl-current-initial-dispatch-v1'
    ? removalCandidates(observation.after,recipe).filter(file=>recipe.recipe.checks.some((check,index)=>
      check.args.some((arg,argIndex)=>arg.file?.kind==='product'&&path.resolve(recipe.resolved.checks[index].cwd,
        recipe.resolved.checks[index].args[argIndex])===path.resolve(op.context.productRoot,file.path))))
      .map(({path,sha256})=>({testPath:path,testedFileSha256:sha256}))
    : null;
  // Tool output only: put the remaining action beside the recipe result.
  // This authenticates no reading and does not alter persisted proof or authority.
  const independentReview=origin.responseVariant===NATIVE_JUDGMENT_VARIANT?{
    requestFile,
    instruction:'Recipe completion is not a verdict. Before responding, finish authorized reads that remain: the bound request, approved Plan/Tasks and SPEC criteria, scoped product diff, code and tests. Do not repeat the recipe. Report BLOCKED only for a concrete impediment, not a read you have not attempted.',
  }:null;
  return {status:'completed',agentId,commands:result.checks.map(item=>({command:verificationCommand(item.request),exit:item.exit})),
    budgets:result.checks.filter(check=>check.budget).map(check=>({id:check.request.id,...check.budget})),
    observationFile,...(independentReview?{independentReview}:{}),...(coverageProofFiles?{coverageProofFiles}:{}),...(result.format==='stnl-runner-verification-v1'?{replayContext:'legacy-unbound',diagnostic:'Legacy completed verification has no environment/executable fingerprint. Continue only the original same-operation capture with its original observed result, or preserve and diagnose; do not delete output or rerun checks.'}:{}),...(correctionFeedback?{correctionFeedback}:{})};
}

// Local draft-envelope check BEFORE the agent's first concluded response.
// It neither captures a response nor grants a second conclusion/continuation.
export async function validateNativeResponse(originFile,rawText) {
  if(arguments.length!==2)fail('INVALID_ARGUMENTS','only origin and literal are admitted');
  return preflightNativeResponse(originFile,rawText,null);
}
async function preflightNativeResponse(originFile,rawText,designated) {
  // CLI and API callers may use cwd-relative paths; ownership still uses the
  // absolute lexical path, never realpath (symlink aliases remain rejected).
  if(typeof originFile==='string') originFile=path.resolve(originFile);
  const {op,origin,round}=await opFromOrigin(originFile);
  assertOriginalFormalAuthority(op);
  requireDraft(same(origin.privateDraft??null,designated),'draft transport cannot be switched');
  if(origin.responseVariant!==NATIVE_JUDGMENT_VARIANT)fail('UNSUPPORTED_FORMAT','draft response preflight requires selected native judgment variant');
  if(op.record.runner?.status!=='running'||await maybe(op.record.runner.responseFile))
    fail('OWNER_MISMATCH','captured response is immutable; draft preflight is only before first conclusion');
  if(typeof rawText!=='string'||!rawText||Buffer.byteLength(rawText)>1024*1024)
    fail('INVALID_ARGUMENTS','bounded raw draft response required');
  const verificationFile=path.join(op.root,`round-${round}.verification.json`);
  const observationFile=path.join(op.root,`round-${round}.observation.json`);
  if(!await maybe(verificationFile)||!await maybe(observationFile))
    fail('EVIDENCE_INCOMPLETE','complete verify-native before draft response preflight');
  if((await readJson(verificationFile)).format==='stnl-runner-verification-v1')
    fail('LEGACY_VERIFICATION_CONTEXT_UNAVAILABLE','Legacy verification has no context fingerprint. This new draft helper is unavailable; preserve the original proof and use the original same-operation verify/capture flow without claiming context-bound replay. Never delete output or rerun checks.');
  // Existing complete output is replayed, never a new verification execution.
  const measured=await measureNative(originFile,null,true);
  const requestBytes=(await readOwnedFile(path.join(op.root,`round-${round}.request.json`))).bytes;
  const observation=await readJson(observationFile);
  const projected=projectNativeJudgment({origin,observation,requestBytes,agentId:measured.agentId,
    rawText,operation:op.owner.operation});
  let payload;
  if(op.owner.operation==='VALIDATE_SLICE') {
    const parsed=parseCurrentValidationResponse(projected);if(parsed.error)throw parsed.error;
    payload=parsed.payload;
  } else {
    const envelope=parseCurrentJson(projected);
    payload=parseSemanticExecutionPayload(JSON.stringify(op.owner.operation==='EXECUTE_SLICE'?envelope:envelope.result),op.owner.operation);
  }
  if(!same(payload.commands,measured.commands))fail('RUNNER_SEMANTIC_RESULT_INVALID','draft commands/exits differ from the completed observation');
  assertRunnerVerdictConsistency(op.owner.operation,payload.status,payload.commands);
  if(op.owner.operation==='EXECUTE_SLICE'&&payload.testCoverageOmissions){
    // This is a drafting diagnostic, never permission to edit the product or a finalized result.
    const files=new Map(observation.after.entries.map(file=>[file.path,file]));
    for(const omission of payload.testCoverageOmissions){
      const file=files.get(omission.testPath);
      if(file?.kind!=='file'||file.sha256!==omission.testedFileSha256)
        fail('COVERAGE_DRAFT_OBSERVATION_MISMATCH',`Draft coverage proof for ${omission.testPath} must use the SHA-256 of that same file in the completed observation`);
    }
  }
  for(const [key,value] of Object.entries(payload))if(typeof value==='string'&&hasTemplatePlaceholder(value))
    fail('RUNNER_SEMANTIC_RESULT_INVALID',`draft ${key} contains an unresolved template marker`);
  return {status:'valid-envelope',operation:op.owner.operation,responseSha256:sha(Buffer.from(rawText)),captured:false};
}

async function capturedSources(op,round=1) {
  const root=op.root;
  const get=async suffix=>(await readOwnedFile(path.join(root,`round-${round}.${suffix}.json`))).bytes;
  const agent=await get('agent');
  const tool=await get('tool-result');
  const toolValue=parseCurrentJson(tool.toString('utf8'));
  if(toolValue.independentReview!==undefined) {
    const owned=await ownedIndependentReviewTool(op,op.record.interruptedFormalReviewDraft?.reviewId);
    if(!tool.equals(json(owned)))fail('OWNER_MISMATCH','captured independent review differs from its owned marker');
  }
  const before=parseCurrentJson((await get('baseline')).toString('utf8')).manifest;
  const receipt=parseCurrentJson((await get('receipt')).toString('utf8'));
  const observedName=receipt.captureFailure==='EVIDENCE_STALE'?'divergence':'observation';
  const observed=parseCurrentJson((await get(observedName)).toString('utf8'));
  const after=receipt.captureFailure==='EVIDENCE_STALE'?observed.after.manifest:observed.after;
  const removalProofs=[];
  for(const entry of before.entries.filter(item=>item.kind==='file'
    && after.entries.some(value=>value.path===item.path&&value.kind==='absent')))
    removalProofs.push((await readOwnedFile(removalPath(root,round,entry.path))).bytes);
  return {transport:'native',
    ...(op.owner.operation==='EXECUTE_SLICE'?{}
      :{[op.owner.operation==='APPLY_FINDINGS'?'applyRequest':'validationRequest']:await get('request')}),
    rawResponse:await get('response'),receipt:await get('receipt'),
    baselineCapture:await get('baseline'),
    verificationObservation:await get(observedName),removalProofs,
    origin:await get('origin'),dispatch:await get('origin'),
    agentBinding:agent,agentClaim:await get('claim'),concludedToolResult:tool};
}
async function capturedImplementationPrefix(op,image=null) {
  image??=await requireA1(op);
  const rounds=[];
  for(let round=1;round<=op.record.runner.round;round++)rounds.push(await capturedSources(op,round));
  const request=await readJson(path.join(op.root,`round-${op.record.runner.round}.request.json`));
  const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
  const current=continuity.deliveries.find(item=>item.deliveryId===op.owner.deliveryId);
  return composeInitialImplementationEvidence({context:op.context,authority:request.authority,owner:op.owner,
    currentEvidence:current.evidence?image.files.get(current.evidence.path):null,counters:current.counters,rounds});
}
const OWNED_INDEPENDENT_REVIEW=Symbol('owned independent review settlement');

export function settleInterruptedFormalReview(handle,reviewId,{checkpoint=null}={}) {
  return captureNative(handle,null,{checkpoint,[OWNED_INDEPENDENT_REVIEW]:reviewId});
}

export async function captureNative(handle,toolResultFile,{reviewTriageFile=null,checkpoint=null,draftReview=null,[OWNED_INDEPENDENT_REVIEW]:reviewId=null}={}) {
  const op=await load(handle);
  const provided=reviewId===null?await readJson(toolResultFile):null;
  if(provided?.independentReview!==undefined)
    fail('OWNER_MISMATCH','independent review must be settled from its owned marker');
  const reviewTriage=reviewTriageFile===null?null:await readJson(reviewTriageFile);
  if(reviewTriage!==null&&!['VALIDATE_SLICE','EXECUTE_SLICE'].includes(op.owner.operation))
    fail('FORMAL_RECOVERY_NOT_ELIGIBLE','review triage belongs only to formal validation or EXECUTE coverage clarification');
  return withExecutionPublicationLock(op.workspace,async()=>{
    const now=await load(handle);
    if(reviewId===null)assertOriginalFormalAuthority(now);
    const round=now.record.runner?.round;
    if(now.record.terminalTransition?.outcome==='aborted')fail('OWNER_UNCERTAIN','native invocation is aborting');
    const auxiliary=now.owner.operation!=='VALIDATE_SLICE';
    const agent=await readJson(path.join(now.root,`round-${round}.agent.json`));
    const tool=reviewId===null?provided:await ownedIndependentReviewTool(now,reviewId);
    if(typeof tool?.agentId!=='string'||tool.status!=='completed'||typeof tool.finalResponse!=='string')
      fail('OWNER_UNCERTAIN','official concluded tool result is required');
    if(now.binding.privateDraft&&now.record.runner?.status==='uncertain')
      fail('DRAFT_FENCED','preserve the first terminal after an uncertain draft comparison');
    if(!['running','captured','stale'].includes(now.record.runner?.status)
      ||now.record.runner.agentId!==agent.agentId||(!tool.independentReview&&agent.agentId!==tool.agentId))
      fail('OWNER_MISMATCH','concluded agent differs from bound dispatch');
    const divergenceFile=path.join(now.root,`round-${round}.divergence.json`);
    if(now.record.runner.status==='stale') {
      const resultFile=path.join(now.root,`round-${round}.divergence-result.json`);
      const prior=await readOwnedFile(resultFile);
      if(!prior.bytes.equals(json(tool)))fail('OWNER_MISMATCH','same stale dispatch supplied different concluded bytes');
      return {phase:'stale',captureClass:'verification-divergence',replayed:true,
        divergenceSha256:sha((await readOwnedFile(divergenceFile)).bytes)};
    }
    const responseFile=now.record.runner.responseFile;
    const raw=Buffer.from(tool.finalResponse,'utf8');
    const fileMode=Boolean(now.binding.privateDraft||now.record.runner.draftSeal);
    if(fileMode)requireDraft(!reviewId&&!reviewTriage&&!tool.preVerificationContinuation
      &&now.record.runner.status==='running'&&!await maybe(responseFile),'private terminal already consumed or ineligible','DRAFT_FENCED');
    else requireDraft(draftReview===null,'literal capture cannot use file review');
    const intent=now.record.formalCaptureIntent??null;
    const canStage=!fileMode && !auxiliary && now.record.phase==='working' && now.record.runner.status==='running'
      && now.record.responseVariant===NATIVE_JUDGMENT_VARIANT && reviewTriage===null
      && !now.record.preVerificationContinuation && !await maybe(divergenceFile);
    if(intent&&!canStage)fail('OWNER_UNCERTAIN','formal capture intent cannot be used in another capture mode');
    if(await maybe(responseFile)) {
      const previous=(await readOwnedFile(responseFile)).bytes;
      if(!previous.equals(raw)) fail('OWNER_MISMATCH','same owner supplied different final bytes');
      if(now.record.runner.status==='captured') {
        const priorReceipt=await readJson(path.join(now.root,`round-${round}.receipt.json`));
        if(!same(priorReceipt.reviewTriage??null,reviewTriage))fail('OWNER_MISMATCH','same capture supplied different review triage');
        return {phase:'captured',rawResponseSha256:sha(previous),replayed:true};
      }
      if(!intent)fail('OWNER_UNCERTAIN','partial native capture exists without bound capture intent; preserve it');
    }
    if(fileMode)await retainDraftTerminal(now,tool,raw,draftReview);
    const image=await requireA1(now);
    const originBytes=(await readOwnedFile(path.join(now.root,`round-${round}.origin.json`))).bytes;
    const origin=parseCurrentJson(originBytes.toString('utf8'));
    await draftBinding(now,origin,originBytes);
    if((origin.responseVariant??null)!==(now.record.responseVariant??null))
      fail('OWNER_MISMATCH','native response variant differs from reserved dispatch');
    if(!same(image.activation,origin.admission.reservedActivation))
      fail('STALE_BASE','A1 changed before native conclusion');
    assertOtherInitialWork(image,origin);
    if(await maybe(divergenceFile)) {
      if(reviewTriage!==null||tool.preVerificationContinuation!=null)
        fail('OWNER_MISMATCH','stale verification cannot carry review triage or continuation');
      const divergence=await readJson(divergenceFile);
      const verificationFile=path.join(now.root,`round-${round}.verification.json`);
      const producer=await readJson(verificationFile);
      const baseline=await readJson(path.join(now.root,`round-${round}.baseline.json`));
      const observation=await readJson(path.join(now.root,`round-${round}.observation.json`));
      const observed=image.observedByDelivery.get(now.owner.deliveryId);
      if(divergence.status!=='stale'||divergence.format!=='stnl-native-verification-divergence-v1'
        ||divergence.diagnostic!=='EVIDENCE_STALE'
        ||!same(divergence.owner,now.owner)||divergence.round!==round||divergence.dispatchId!==origin.dispatchId
        ||divergence.originSha256!==sha(json(origin))||!same(divergence.observation,observation)
        ||observation.format!=='stnl-runner-verification-divergence-v1'||observation.status!=='stale'
        ||!same(observation.owner,now.owner)||observation.round!==round
        ||!same(divergence.before,evidenceWorkState(producer.workStateBefore))
        ||!same(divergence.before.manifest,baseline.manifest)||!same(divergence.diff,workStateDiff(divergence.before,divergence.after))
        ||!same(divergence.checks,producer.checks)||!same(producer.verification,origin.verification)
        ||!['completed','inputs-changed'].includes(producer.status)||!Array.isArray(producer.checks)
        ||!observed||!same(observed.manifest,divergence.after.manifest)
        ||!same(evidenceWorkState(observed).identities,divergence.after.identities))
        fail('OWNER_UNCERTAIN','stale verification divergence is incomplete or no longer current');
      await writeNew(responseFile,raw);
      const toolResultFile=path.join(now.root,`round-${round}.tool-result.json`);
      await put(toolResultFile,tool);
      const receipt={transport:'native',originFile:path.join(now.root,`round-${round}.origin.json`),owner:now.owner,
        operation:now.owner.operation,slice:now.owner.slice,workspace:now.context.productRoot,attempt:round,
        threadId:tool.agentId,receiptFile:path.join(now.root,`round-${round}.receipt.json`),
        semanticResponseFile:responseFile,semanticResponseSha256:hex(raw),semanticResponseStatus:null,
        status:'RUNNER_RESULT_BLOCKED',captureFailure:'EVIDENCE_STALE',error:null,testedState:null,verification:divergence};
      await put(receipt.receiptFile,receipt);
      now.record.runner.status='captured';
      now.record.runner.captureClass='verification-divergence';
      now.record.runner.resultStatus=null;
      now.record.runner.divergenceFile=divergenceFile;
      now.record.runner.divergenceResultFile=toolResultFile;
      now.record.runner.divergenceResultSha256=sha(json(tool));
      await persistAllocation(now.marker,now.record);
      return {phase:'captured',status:null,captureClass:'verification-divergence',
        rawResponseSha256:sha(raw),divergenceSha256:sha((await readOwnedFile(divergenceFile)).bytes),
        nextAction:round+(now.binding.normalization?.consumedInvocations??0)<invocationLimit(now)
          ?'reserve-dispatch':'stop-and-diagnose',replayed:false};
    }
    const observationBytes=(await readOwnedFile(path.join(now.root,`round-${round}.observation.json`))).bytes;
    const observation=parseCurrentJson(observationBytes.toString('utf8'));
    if(observation.status!=='completed') fail('OWNER_UNCERTAIN','native recipe did not complete');
    const continuation=now.record.preVerificationContinuation?.round===round?now.record.preVerificationContinuation:null;
    if(!same(tool.preVerificationContinuation??null,continuation)
      ||(continuation&&observation.binding?.continuationSha256!==nativeContinuationSha256(continuation)))
      fail('OWNER_MISMATCH','native continuation capture differs');
    const observed=image.observedByDelivery.get(now.owner.deliveryId);
    if(!observed || !same(observed.manifest,observation.after))
      fail('EVIDENCE_STALE','product changed before native conclusion');
    if(!canStage&&!fileMode) {
      await writeNew(responseFile,raw);
      await put(path.join(now.root,`round-${round}.tool-result.json`),tool);
    }
    let parsed=null,parseFailure=null;
    const initialExecute=now.owner.operation==='EXECUTE_SLICE';
    const requestBytes=(await readOwnedFile(path.join(now.root,`round-${round}.request.json`))).bytes;
    let projected=tool.finalResponse,projectionFailure=false;
    if(origin.responseVariant===NATIVE_JUDGMENT_VARIANT) {
      try {projected=projectNativeJudgment({origin,observation,requestBytes,agentId:agent.agentId,
        rawText:tool.finalResponse,operation:now.owner.operation});}
      catch(error) {parseFailure=error.message;projectionFailure=recoverableRunnerResultDiagnostic(error)===null;}
    }
    if(auxiliary && !parseFailure) {
      try {parsed=parseCurrentJson(projected);}
      catch(error) {parseFailure=error.message;}
    } else if(!auxiliary && !parseFailure) {
      const semantic=parseCurrentValidationResponse(projected);
      parsed=semantic.response??semantic.loose??null;
      parseFailure=semantic.error?.message??null;
    }
    const request=parseCurrentJson(requestBytes.toString('utf8'));
    const status=initialExecute?parsed?.status:parsed?.result?.status;
    const requestSha256=sha(requestBytes);
    const bindingFailure=parsed?.requestSha256!==undefined && parsed.requestSha256!==requestSha256;
    if((!initialExecute && (parsed?.format!==(auxiliary?'stnl-current-findings-response-v1':'stnl-current-validation-response-v1')
      || parsed?.requestSha256!==requestSha256))
      || !(auxiliary?['TESTS_PASS','TESTS_FAIL','BLOCKED']:['PASS','NEEDS_FIX','BLOCKED']).includes(status))
      parseFailure??='native final response envelope/status differs';
    let productHead=null;
    const measuredFormalHead=!auxiliary&&origin.responseVariant===NATIVE_JUDGMENT_VARIANT;
    if(measuredFormalHead || !parseFailure || (initialExecute?parsed?.head:parsed?.result?.head)!==undefined) {
      try {
        const result=await run('git',['-C',now.context.productRoot,'rev-parse','HEAD'],{timeout:10000});
        productHead=result.stdout.endsWith('\n')?result.stdout.slice(0,-1):null;
      } catch {productHead=null;}
      if(!parseFailure && (!/^[a-f0-9]{40}$/u.test(productHead??'')
        || (initialExecute?parsed.head:parsed.result.head)!==productHead))
        parseFailure='native result HEAD differs from verified product Git HEAD';
    }
    const expectedHead=measuredFormalHead?observation.binding?.head:(initialExecute?parsed?.head:parsed?.result?.head);
    const headBindingFailure=expectedHead!==undefined
      && (!/^[a-f0-9]{40}$/u.test(productHead??'')
        || expectedHead!==productHead);
    const taskRoot=path.dirname(path.join(now.context.logicalExecutionRoot,`tasks/${now.owner.slice}.md`));
    const baselineManifest=(await readJson(path.join(now.root,`round-${round}.baseline.json`))).manifest;
    const byPath=new Map(observation.after.entries.map(item=>[item.path,item]));
    const priorRemovals=new Set();
    if(auxiliary) {
      for(const item of baselineManifest.entries)if(item.kind==='file')priorRemovals.add(item.path);
      if(round>1) {
        const previous=await readJson(path.join(now.root,`round-${round-1}.receipt.json`));
        for(const item of previous.testedState?.entries??[])if(item.value==='REMOVED')
          priorRemovals.add(path.relative(now.context.productRoot,path.resolve(taskRoot,item.path)).split(path.sep).join('/'));
      }
      if(now.owner.operation==='APPLY_FINDINGS')for(const name of request.base.priorScopePaths)
        if(baselineManifest.entries.some(item=>item.path===name&&item.kind==='absent'))priorRemovals.add(name);
    }
    const effectivePaths=auxiliary?currentOutputPaths(observation.after,
      verifyWorkObservation('initial-implementation',{context:now.context,delivery:request.authority.delivery,slice:now.owner.slice}).areas,
      [...priorRemovals]):request.scope.paths;
    const testedState=parseFailure?null:{workspace:now.context.productRoot,
      sourceTaskPath:path.join(now.context.logicalExecutionRoot,`tasks/${now.owner.slice}.md`),
      entries:effectivePaths.map(name=>({path:path.relative(taskRoot,path.join(now.context.productRoot,name)).split(path.sep).join('/'),
        value:byPath.get(name)?.sha256??'REMOVED'})).sort((a,b)=>order(a.path,b.path))};
    const receipt={transport:'native',originFile:path.join(now.root,`round-${round}.origin.json`),owner:now.owner,
      operation:now.owner.operation,slice:now.owner.slice,workspace:now.context.productRoot,attempt:round,
      threadId:tool.agentId,receiptFile:path.join(now.root,`round-${round}.receipt.json`),
      semanticResponseFile:responseFile,semanticResponseSha256:hex(raw),
      semanticResponseStatus:parseFailure?null:status,
      status:parseFailure?'RUNNER_RESULT_BLOCKED':'RUNNER_RESPONSE_CAPTURED',
      captureFailure:parseFailure,error:null,testedState,verification:observation,
      ...(reviewTriage===null?{}:{reviewTriage})};
    if(tool.independentReview&&(!['BLOCKED','PASS'].includes(status)||parseFailure||bindingFailure||headBindingFailure||projectionFailure||!canStage))
      fail('EVIDENCE_STALE','independent outcome cannot be settled against the current review inputs');
    if(canStage) {
      if(intent&&(bindingFailure||headBindingFailure||projectionFailure))
        fail('EVIDENCE_STALE','formal capture evidence changed before settlement');
      const files=[[responseFile,raw],[path.join(now.root,`round-${round}.tool-result.json`),json(tool)],
        [receipt.receiptFile,json(receipt)]];
      const next={format:'stnl-formal-capture-intent-v1',operationId:now.binding.operationId,
        round,dispatchId:origin.dispatchId,agentId:agent.agentId,originSha256:sha(originBytes),
        requestSha256:sha(requestBytes),observationSha256:sha(observationBytes),
        recipeReceiptSha256:sha((await readOwnedFile(path.join(now.root,`round-${round}.verification.json`))).bytes),
        outputs:files.map(([,bytes])=>sha(bytes))};
      if(intent&&!same(intent,next))fail('OWNER_MISMATCH','formal capture intent differs from original evidence or result');
      const missing=[];
      for(const [file,bytes] of files) {
        if(!await maybe(file))missing.push([file,bytes]);
        else if(!intent||!(await readOwnedFile(file)).bytes.equals(bytes))
          fail('OWNER_MISMATCH','existing formal capture bytes differ from staged output');
      }
      if(!intent) {
        now.record.formalCaptureIntent=next;
        await persistAllocation(now.marker,now.record);
      }
      for(const [file,bytes] of missing) {
        await writeNew(file,bytes);
        await syncLockParent(path.dirname(file));
        if(checkpoint) await checkpoint(path.basename(file));
      }
    } else await put(receipt.receiptFile,receipt);
    const priorWasStale=round>1
      &&(await readJson(path.join(now.root,`round-${round-1}.receipt.json`))).captureFailure==='EVIDENCE_STALE';
    const previousClarification=initialExecute&&round>1&&!priorWasStale
      ?(await capturedImplementationPrefix({...now,record:{...now.record,runner:{...now.record.runner,round:round-1}}},image)).testCoverageClarification:null;
    const refuseClarification=async diagnostic=>{
      now.record.runner.status='captured';now.record.runner.captureClass='coverage-clarification-rejected';
      await persistAllocation(now.marker,now.record);
      return {phase:'captured',rawResponseSha256:sha(raw),status:null,nextAction:'blocked',
        captureClass:'coverage-clarification-rejected',diagnostic,replayed:false};
    };
    if(previousClarification&&parseFailure&&!projectionFailure&&!bindingFailure&&!headBindingFailure
      &&parseFailure!=='native result HEAD differs from verified product Git HEAD')
      return refuseClarification(parseFailure);
    let initialRejection=false,coverageCorrection=null,coverageClarification=null;
    if(!parseFailure && auxiliary) {
      try {
        const rounds=[];
        for(let index=1;index<=round;index+=1) rounds.push(await capturedSources(now,index));
        const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
        const current=continuity.deliveries.find(item=>item.deliveryId===now.owner.deliveryId);
        if(usesCurrentChecks(image,now.owner)) {
          const authority=request.authority;
          const composed=initialExecute?composeInitialImplementationEvidence({context:now.context,authority,
            owner:now.owner,currentEvidence:current.evidence?image.files.get(current.evidence.path):null,counters:current.counters,rounds})
            :inspectCurrentFindingsPrefix({context:now.context,authority,owner:now.owner,
              previous:{bundleBytes:image.files.get(current.evidence.path),counters:current.counters},rounds});
          initialRejection=composed.outcome==='rejected';
          coverageCorrection=initialExecute?composed.testCoverageCorrection??null:null;
          coverageClarification=initialExecute?composed.testCoverageClarification??null:null;
        } else {
          const verified=await inspectPostConversionFindingsPrefix({context:now.context,
            snapshotBytes:Buffer.from(image.files.get('approved-preparation.json')),current,
            bundleBytes:Buffer.from(image.files.get(current.evidence.path)),owner:now.owner,rounds});
          if(verified.status!==status || verified.rounds!==round
            +(now.binding.normalization?.consumedInvocations??0))
            fail('EVIDENCE_STALE','captured findings prefix differs from native response');
        }
      } catch(error) {
        if(previousClarification&&error.code==='FORMAL_RECOVERY_NOT_ELIGIBLE')return refuseClarification(error.message);
        if(error.code==='RUNNER_RESULT_REJECTED' && !bindingFailure && !headBindingFailure) {
          now.record.runner.status='captured';
          now.record.runner.captureClass='findings-rejection';
          await persistAllocation(now.marker,now.record);
          return {phase:'captured',rawResponseSha256:sha(raw),status:null,
            nextAction:'publish',captureClass:'findings-rejection',replayed:false};
        }
        now.record.runner.status='uncertain';
        await persistAllocation(now.marker,now.record);
        throw error;
      }
    }
    const completedProfile=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8')).completed.length>0;
    const concludedFormalRejection=!auxiliary && Boolean(parseFailure) && !projectionFailure && !bindingFailure
      && !headBindingFailure
      && parseFailure!=='native result HEAD differs from verified product Git HEAD';
    const concludedFindingsRejection=auxiliary
      && Boolean(parseFailure) && !projectionFailure && !bindingFailure
      && !headBindingFailure
      && parseFailure!=='native result HEAD differs from verified product Git HEAD';
    now.record.runner.status=parseFailure && !concludedFormalRejection && !concludedFindingsRejection
      ?'uncertain':'captured';
    now.record.runner.captureClass=initialRejection?(now.owner.operation==='APPLY_FINDINGS'?'findings-rejection':'initial-rejection'):concludedFormalRejection?'formal-rejection'
      :concludedFindingsRejection?(now.owner.operation==='EXECUTE_SLICE'?'initial-rejection':'findings-rejection'):parseFailure?'uncertain':'formal-response';
    if(!parseFailure) now.record.runner.resultStatus=status;
    if(canStage)delete now.record.formalCaptureIntent;
    await persistAllocation(now.marker,now.record);
    if(auxiliary && !parseFailure && !initialRejection && (status==='TESTS_FAIL' || coverageCorrection)
      && round+(now.binding.normalization?.consumedInvocations??0)<invocationLimit(now)) {
      const info=verifyWorkObservation('initial-implementation',{context:now.context,delivery:request.authority.delivery,slice:now.owner.slice});
      await captureRemovalBefore({root:now.root,context:now.context,owner:now.owner,round:round+1,
        manifest:observation.after,info});
    }
    if(parseFailure && !concludedFormalRejection && !concludedFindingsRejection)
      fail('RUNNER_RESULT_REJECTED',`native final response preserved but rejected: ${parseFailure}`);
    // Syntax alone cannot establish a completed-profile judgment. In particular
    // NEEDS_FIX must carry its active blocker before this capture can publish.
    if((completedProfile && !parseFailure && !auxiliary)||reviewTriage!==null&&!initialExecute)await capturedComposition(now);
    if(reviewTriage!==null) {
      now.record.runner.captureClass=initialExecute?'coverage-proof-incomplete':'formal-review-incomplete';await persistAllocation(now.marker,now.record);
    }
    return {phase:'captured',rawResponseSha256:sha(raw),status,
      nextAction:initialRejection?'publish'
        :initialExecute && parseFailure?'publish':auxiliary && (status==='TESTS_FAIL' || coverageCorrection || coverageClarification)
        && round+(now.binding.normalization?.consumedInvocations??0)<invocationLimit(now)?'reserve-dispatch'
        :initialExecute && now.owner.preparationRevision===1 && status==='BLOCKED'?'blocked':'publish',
      ...(coverageCorrection?{testCoverageCorrection:coverageCorrection,capturedResponseFile:responseFile}:{}),
      ...(coverageClarification?{testCoverageClarification:coverageClarification}:{}),captureClass:now.record.runner.captureClass,replayed:false};
  });
}

async function candidateFiles(root,names) {
  const entries=new Map();
  for(const name of names) entries.set(name,(await readOwnedFile(path.join(root,...name.split('/')))).bytes);
  return entries;
}
async function preparedCandidate(op,composed,image,{checkpoint=null}={}) {
  const candidatePath=path.join(op.root,op.binding.candidatePath);
  const previous=op.record.preparation?.candidateComposition??null;
  if(!await maybe(candidatePath)) {
    if(previous) fail('OWNER_UNCERTAIN','identified candidate disappeared before completion');
    await copyCurrentCandidateTree(op.context.logicalExecutionRoot,candidatePath);
    const copied=await captureExecutionTree(candidatePath);
    if(!copied || !same(copied.files,(await captureExecutionTree(op.context.logicalExecutionRoot)).files))
      fail('EVIDENCE_STALE','candidate base copy differs before composition');
    op.record.preparation={...(op.record.preparation??{}),candidateComposition:{identity:copied.identity,
      baseTree:copied.files}};
    await persistAllocation(op.marker,op.record);
  } else if(!previous) fail('OWNER_UNCERTAIN','unidentified candidate cannot be completed');
  const proof=op.record.preparation.candidateComposition;
  const tree=await captureExecutionTree(candidatePath);
  if(!tree || !same(tree.identity,proof.identity)) fail('OWNER_MISMATCH','candidate physical identity differs');
  const base=new Map(proof.baseTree.map(item=>[item.path,item]));
  const allowed=new Set([...base.keys(),...composed.files.keys()]);
  for(const name of composed.files.keys()) {
    for(let parent=path.posix.dirname(name);parent!=='.';parent=path.posix.dirname(parent)) allowed.add(parent);
  }
  for(const entry of tree.files) {
    if(!allowed.has(entry.path)) fail('EVIDENCE_STALE',`foreign candidate path: ${entry.path}`);
    const original=base.get(entry.path);
    if(entry.type==='directory') {
      if(original && !same(entry,original)) fail('EVIDENCE_STALE',`candidate directory changed: ${entry.path}`);
      continue;
    }
    if(entry.type!=='file' || original && original.type!=='file')
      fail('EVIDENCE_STALE',`candidate path changed type: ${entry.path}`);
    const target=composed.files.get(entry.path);
    if(target===undefined && !same(entry,original))
      fail('EVIDENCE_STALE',`candidate base file changed: ${entry.path}`);
    if(target!==undefined && !same(entry,original)
      && (entry.sha256!==sha(target) || entry.mode!==(original?.mode??0o644)))
      fail('EVIDENCE_STALE',`candidate file has ambiguous bytes: ${entry.path}`);
  }
  let writes=0;
  for(const [name,bytes] of composed.files) {
    const current=await maybe(path.join(candidatePath,...name.split('/')));
    if(!current || !(await readOwnedFile(path.join(candidatePath,...name.split('/')))).bytes.equals(bytes)) {
      const target=path.join(candidatePath,...name.split('/'));
      await fs.mkdir(path.dirname(target),{recursive:true});
      await fs.writeFile(target,bytes);
      writes+=1;
      if(checkpoint && writes===1) await checkpoint('after-candidate-file');
    }
  }
  for(const entry of [...proof.baseTree].sort((a,b)=>b.path.length-a.path.length)) {
    if(initialMetadata(entry) || entry.path==='activation.json' || composed.files.has(entry.path)) continue;
    const target=path.join(candidatePath,...entry.path.split('/'));
    if(entry.type==='file' && tree.files.some(item=>item.path===entry.path)) await fs.unlink(target);
    else if(entry.type==='directory' && tree.files.some(item=>item.path===entry.path)
      && ![...composed.files.keys()].some(name=>name.startsWith(`${entry.path}/`)))
      await fs.rmdir(target);
  }
  const finalTree=await captureExecutionTree(candidatePath);
  const required=new Set(['activation.json',...proof.baseTree.filter(initialMetadata).map(item=>item.path),...composed.files.keys()]);
  for(const name of composed.files.keys())
    for(let parent=path.posix.dirname(name);parent!=='.';parent=path.posix.dirname(parent))
      required.add(parent);
  if(!finalTree || finalTree.files.length!==required.size
    || finalTree.files.some(entry=>!required.has(entry.path)))
    fail('EVIDENCE_STALE','candidate has material outside captured composition');
  const actual=await candidateFiles(candidatePath,[...composed.files.keys()]);
  if(actual.size!==composed.files.size || [...composed.files].some(([name,bytes])=>!actual.get(name)?.equals(bytes)))
    fail('EVIDENCE_STALE','owned candidate differs from captured composition');
  const marker=(await readOwnedFile(path.join(candidatePath,'activation.json'))).bytes;
  if(!marker.equals(Buffer.from(image.activationBytes)))
    fail('OWNER_MISMATCH','candidate activation is not admitted A1');
  validateCurrentCandidate({files:actual});
  return candidatePath;
}

async function completeRegistry(op) {
  const registry=await registryAt(op.location,op.context.logicalExecutionRoot);
  if(registry.operations.length>1 || registry.operations.length===1
    && registry.operations[0].marker!==op.marker)
    fail('OWNER_UNCERTAIN','operation registry changed before cleanup');
  const names=['base.activation.json',...(op.owner.operation!=='VALIDATE_SLICE'?['base.work.json']:[])];
  for(let round=1;round<=op.record.runner.round;round+=1)
    names.push(...['request','baseline','origin','agent','claim','verification','observation',
      'response','tool-result','receipt'].map(name=>`round-${round}.${name}.json`));
  for(const name of names) await readOwnedFile(path.join(op.root,name));
  if(registry.operations.length) {
    registry.operations=[];
    await saveRegistry(op.location,registry);
  }
}


// The remote completion is supplied through the same official-tool-result
// boundary as capture-native. A missing/started local verification is decided
// under the common lease shared with its exclusive start marker.
export async function abort(handle,toolResultFile=null,{checkpoint=null}={}) {
  const equal=isDeepStrictEqual;
  const readText=async file=>{
    const bytes=(await readOwnedFile(file)).bytes,text=bytes.toString('utf8');
    if(!Buffer.from(text,'utf8').equals(bytes))fail('INVALID_CURRENT_IMAGE','native abort source is not faithful UTF-8');
    return text;
  };
  const op=await load(handle,{requireRegistry:false});
  const supplied=toolResultFile?await readText(toolResultFile):null;
  const prepareDisposition=async allocated=>{
    const now=await load(handle,{requireRegistry:false}),runner=now.record.runner;
    if(now.owner.operation!=='VALIDATE_SLICE'
      ||runner?.round!==1||runner.consumedInvocations!==1||!['running','aborted'].includes(runner.status)
      ||now.binding.normalization||now.record.normalization||now.record.preVerificationContinuation)
      fail('UNSUPPORTED_FORMAT','abort supports only one concluded unstarted Initial or private-review validation');
    const names=['base.activation.json','owner.json',...['request','baseline','origin','agent','claim'].map(name=>`round-1.${name}.json`)];
    const present=await fs.readdir(now.root);
    if(present.some(name=>!names.includes(name))||present.length!==names.length)
      fail('OWNER_UNCERTAIN','verification producer, publication or foreign controls prevent abort');
    const sources={};
    for(const name of ['origin','request','baseline','agent','claim'])
      sources[name+'Utf8']=await readText(path.join(now.root,`round-1.${name}.json`));
    const retained=allocated.expectedInstalledActivation?.lastAttempt?.abort;
    const toolResultUtf8=supplied??retained?.toolResultUtf8;
    if(!toolResultUtf8)fail('EVIDENCE_INCOMPLETE','official concluded producer result required for abort');
    const tool=parseCurrentJson(toolResultUtf8);
    if(tool.status!=='completed'||typeof tool.finalResponse!=='string'||!tool.finalResponse.trim())
      fail('OWNER_UNCERTAIN','native producer has not conclusively ended');
    if(tool.agentId!==runner.agentId)fail('OWNER_MISMATCH','aborted conclusion differs from bound agent');
    const proof={...sources,toolResultUtf8,consumedInvocations:1,
      diagnostic:{code:'EVIDENCE_INCOMPLETE',operationAttemptId:now.owner.operationAttemptId,
        reason:tool.finalResponse,affectedPaths:[],nextAction:'validate'}};
    const owner={...now.owner,operationRef:{operationId:now.binding.operationId,
      allocationSha256:currentOperationBindingSha256(now.binding)}};
    const parsed=validateCurrentAbortDisposition({...now.owner,operationRef:owner.operationRef,
      outcome:'aborted',abort:proof});
    if(parsed.origin.dispatchId!==runner.dispatchId)
      fail('OWNER_MISMATCH','abort origin differs from bound dispatch');
    if(retained&&!equal(retained,proof))fail('OWNER_MISMATCH','sealed aborted conclusion or controls changed');
    const base=await readJson(path.join(now.root,'base.activation.json'));
    if(!equal(base,parsed.origin.admission.baseActivation)||!equal(parsed.origin.admission.binding,now.binding))
      fail('OWNER_MISMATCH','abort original base or allocation differs');
    const currentActivation=await readJson(path.join(now.context.logicalExecutionRoot,'activation.json'));
    const image=currentActivation.activeAttempt!==null?await requireA1(now):await quiet(handle.specPath);
    if(!equal(image.activation,parsed.origin.admission.reservedActivation)
      &&!equal(image.activation,allocated.expectedInstalledActivation))
      fail('STALE_BASE','abort source is neither its reservation nor terminal activation');
    const registry=await registryAt(now.location,now.context.logicalExecutionRoot);
    const ownAssociation=registry.operations.length===1
      &&registry.operations[0].operationId===now.binding.operationId&&registry.operations[0].marker===now.marker;
    const confirmedRetirement=registry.operations.length===0&&allocated.phase==='aborted'
      &&equal(image.activation,allocated.expectedInstalledActivation)
      &&allocated.confirmation?.activationId===image.activation.activationId
      &&allocated.confirmation.artifactManifestSha256===sha(JSON.stringify(image.activation.artifacts));
    if(!ownAssociation&&!confirmedRetirement)
      fail('OWNER_UNCERTAIN','abort requires its exclusive registry association or confirmed retirement');
    const tree=await captureExecutionTree(now.context.logicalExecutionRoot),without=entries=>entries.filter(item=>item.path!=='activation.json');
    if(!equal(tree.identity,now.binding.baseTree.identity)||!equal(without(tree.files),without(now.binding.baseTree.files)))
      fail('STALE_BASE','abort source physical artifacts differ');
    const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
    const delivery=continuity.deliveries.find(item=>item.deliveryId===now.owner.deliveryId);
    const bundle=delivery?.evidence?parseCurrentJson(Buffer.from(image.files.get(delivery.evidence.path)).toString('utf8')):null;
    const initial=parsed.request.format==='stnl-current-validation-request-v1';
    if(!delivery||delivery.normalization!==null||delivery.lastDiagnostic!==null||!bundle
      ||(initial?delivery.validation!=='unvalidated'||delivery.localRevision!==1||bundle.validation!==null
          ||bundle.findingsChecks.length!==0||bundle.implementation.length===0
        :delivery.validation!=='revalidation-required'||!bundle.validation
          ||bundle.validation.origin.localRevision>=delivery.localRevision)
      ||bundle.openFindings.length||bundle.openDivergences.length
      ||!equal(delivery.counters,parsed.request.base.counters)
      ||sha(Buffer.from(image.files.get(delivery.evidence.path)))!==parsed.request.base.evidenceSha256
      ||!equal(initial?bundle.implementation.at(-1)?.testedWork:delivery.baseline,parsed.baseline.manifest)
      ||!equal(image.observedByDelivery.get(delivery.deliveryId)?.manifest,parsed.baseline.manifest))
      fail('EVIDENCE_STALE','abort requires the unchanged admitted validation base');
    const snapshot=parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'));
    const leaf=snapshot.normativeProjection.deliveries.find(item=>item.deliveryId===now.owner.deliveryId);
    if(!equal(parsed.request.authority.delivery,leaf)
      ||parsed.request.authority.context?.objective!==snapshot.normativeProjection.global.objective
      ||parsed.request.authority.context?.strategy!==snapshot.normativeProjection.global.strategy
      ||!equal(parsed.request.authority.context?.risks,snapshot.normativeProjection.global.risks))
      fail('EVIDENCE_STALE','abort request authority differs from approved preparation');
    verifyCurrentTerminalRequest(parsed.request,{transport:'native',origin:Buffer.from(proof.originUtf8)},now.context);
    assertOtherInitialWork(image,parsed.origin);
    return {owner,proof};
  };
  const result=await abortCurrentExecutionOperation({workspace:op.workspace,marker:op.marker,binding:op.binding,
    readActive:owner=>active(handle.specPath,owner),readQuiet:()=>quiet(handle.specPath),prepareDisposition,
    registryCompletion:async allocated=>{
      await prepareDisposition(allocated);
      const registry=await registryAt(op.location,op.context.logicalExecutionRoot);
      if(registry.operations.length>1||registry.operations.length===1&&registry.operations[0].marker!==op.marker)
        fail('OWNER_UNCERTAIN','abort registry association differs');
      if(registry.operations.length){registry.operations=[];await saveRegistry(op.location,registry);}
      // Retain all original controls and the sealed disposition; no unique
      // native conclusion or product/capture path is discarded by this entry.
    },checkpoint});
  return {...result,consumedInvocations:1,nextAction:result.cleanup==='complete'?'inspect':'resume-abort'};
}

export async function cleanup(handle) {
  const op=await load(handle,{requireRegistry:false});
  if(op.record.phase==='aborted'&&op.record.cleanup?.status==='pending')return abort(handle);
  if(op.record.phase!=='committed' || op.record.cleanup?.status!=='pending')
    fail('CLEANUP_PENDING','this operation has no confirmed pending cleanup');
  return finishCurrentExecutionCleanup({workspace:op.workspace,marker:op.marker,binding:op.binding,
    previousPath:path.join(op.root,op.binding.previousPath),owner:op.owner,
    readQuiet:()=>quiet(handle.specPath),registryCompletion:()=>completeRegistry(op)});
}

// A rejected conclusion may claim TESTS_FAIL while its observed recipe passed.
// Only a recorded failure can spend another round of this same owner.
const recordedTestsFail=runner=>runner?.resultStatus==='TESTS_FAIL'
  && !['initial-rejection','findings-rejection'].includes(runner.captureClass);

async function capturedComposition(op,{historicalEvidenceBytes=null}={}) {
  if(op.record.runner?.captureClass==='coverage-clarification-rejected')
    fail('FORMAL_RECOVERY_NOT_ELIGIBLE','coverage clarification did not supply admissible proof; publication and normalization are blocked');
  const auxiliary=op.owner.operation!=='VALIDATE_SLICE';
  if(op.owner.preparationRevision===1 && op.owner.operation==='VALIDATE_SLICE'
    && op.record.runner?.captureClass==='initial-rejection')
    fail('RUNNER_RESULT_REJECTED','Initial VALIDATE refusal normalization is outside this profile');
  const round=op.record.runner?.round;
  const resumed=resumptionOf(await requireA1(op))!==null;
  if(op.record.runner?.status!=='captured'
    || auxiliary && recordedTestsFail(op.record.runner)
      && !resumed && round+(op.binding.normalization?.consumedInvocations??0)<invocationLimit(op))
    fail('OWNER_UNCERTAIN','native terminal result has not been captured');
  const image=await requireA1(op);
  if(historicalEvidenceBytes!==null&&!usesCurrentChecks(image,op.owner))
    fail('UNSUPPORTED_FORMAT','historical evidence recovery requires the current checks profile');
  if(op.owner.operation==='EXECUTE_SLICE' && op.record.runner.resultStatus==='BLOCKED'
    && (await capturedImplementationPrefix(op,image)).testCoverageCorrection)
    fail('EVIDENCE_INCOMPLETE','captured test coverage omission requires correction before publication');
  const origin=await readJson(path.join(op.root,'round-1.origin.json'));
  if(!same(image.activation,origin.admission.reservedActivation))
    fail('STALE_BASE','official A1 differs before composition');
  assertOtherInitialWork(image,origin);
  await assertInitialStructuralInventory(image,op.owner,(await readJson(path.join(op.root,'round-1.baseline.json'))).manifest);
  const observation=await readJson(path.join(op.root,`round-${round}.observation.json`));
  if(!same(image.observedByDelivery.get(op.owner.deliveryId)?.manifest,observation.after))
    fail('EVIDENCE_STALE','product changed after native capture');
  const baseActivationBytes=(await readOwnedFile(path.join(op.root,'base.activation.json'))).bytes;
  const previous={activationBytes:baseActivationBytes,files:baseFiles(image)};
  const rounds=[];
  for(let index=1;index<=round;index+=1) rounds.push(await capturedSources(op,index));
  const inputs={context:op.context,requirementsAuthority:image.requirementsAuthority,previous,
    admission:{activationBytes:image.activationBytes,files:baseFiles(image)},
    deliveryId:op.owner.deliveryId};
  let composed;
  try {
    composed=usesCurrentChecks(image,op.owner)
      ?await composeInitialCurrentOperation({...inputs,owner:op.owner,rounds,
        observedByDelivery:image.observedByDelivery,historicalEvidenceBytes})
      :auxiliary?await composePostConversionFindings({...inputs,rounds})
        :await composePostConversionValidation({...inputs,capture:rounds[0]});
  } catch(error) {
    const completed=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8')).completed.length;
    if(completed && ['INVALID_CURRENT_IMAGE','RUNNER_RESULT_REJECTED','EVIDENCE_INCOMPLETE','OWNER_MISMATCH'].includes(error.code)) {
      op.record.runner.status='uncertain';op.record.runner.captureClass='uncertain';
      await persistAllocation(op.marker,op.record);
      fail('RUNNER_RESULT_REJECTED',`native final bytes preserved; completed judgment cannot incorporate: ${error.message}`);
    }
    throw error;
  }
  return {image,observation,composed};
}

export async function normalize(handle) {
  const op=await load(handle);
  if(op.binding.documentaryRequest&&!op.record.preparation?.candidateComposition)fail('RESUMPTION_ATTEMPT_CONSUMED','normalization cannot grant another invocation for the current user request');
  if(op.owner.preparationRevision===1 && !op.record.preparation?.candidateComposition)
    fail('NORMALIZATION_NOT_ELIGIBLE','Initial excludes product-drift and rejected-result normalization');
  if(['EXECUTE_SLICE','APPLY_FINDINGS'].includes(op.owner.operation) && op.record.phase==='working'
    && op.record.runner?.status==='captured'
    && op.record.runner.resultStatus==='TESTS_PASS'
    && !op.record.preparation?.candidateComposition) {
    if(op.binding.normalization || op.record.runner.productDrift
      || op.record.runner.round>=MAX_NATIVE_PRODUCER_TURNS)
      fail('NORMALIZATION_EXHAUSTED','product drift episode or invocation budget is exhausted');
    const round=op.record.runner.round;
    const image=await requireA1(op);
    const observation=await readJson(path.join(op.root,`round-${round}.observation.json`));
    const {observed}=await checkedProductDrift(op,image,observation);
    const rounds=[];
    for(let index=1;index<=round;index+=1) rounds.push(await capturedSources(op,index));
    const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
    const current=continuity.deliveries.find(item=>item.deliveryId===op.owner.deliveryId);
    const implementation=op.owner.operation==='EXECUTE_SLICE';
    const request=await readJson(path.join(op.root,'round-1.request.json'));
    const summary=implementation?composeInitialImplementationEvidence({context:op.context,authority:request.authority,
      owner:op.owner,currentEvidence:null,counters:current.counters,rounds})
      :await inspectPostConversionFindingsPrefix({context:op.context,
        snapshotBytes:Buffer.from(image.files.get('approved-preparation.json')),current,
        bundleBytes:Buffer.from(image.files.get(current.evidence.path)),owner:op.owner,rounds});
    if(implementation){
      if(summary.outcome!=='recorded')fail('NORMALIZATION_NOT_ELIGIBLE','rejected implementation cannot grant a drift episode');
      summary.status='TESTS_PASS';summary.rounds=summary.consumedInvocations;
    }
    if(summary.status!=='TESTS_PASS' || summary.rounds!==round)
      fail('NORMALIZATION_NOT_ELIGIBLE','prior PASS is not a valid captured prefix');
    const sourceCaptureSha256=findingsRoundCaptureSha256(rounds.at(-1));
    const expectedWorkSha256=currentEvidenceValueSha256(observed.manifest);
    const episodeId=sha(json({class:'product-drift',owner:op.owner.operationAttemptId,
      sourceRound:round,sourceCaptureSha256,expectedWorkSha256}));
    const witness={class:'product-drift',episodeId,
      sourceOperationAttemptId:op.owner.operationAttemptId,sourceRound:round,
      sourceCaptureSha256,expectedWorkSha256,used:1};
    return withExecutionPublicationLock(op.workspace,async()=>{
      const now=await load(handle);
      if(now.record.phase!=='working' || now.record.runner?.status!=='captured'
        || now.record.runner.round!==round || now.record.runner.resultStatus!=='TESTS_PASS'
        || now.record.runner.productDrift || now.record.preparation?.candidateComposition)
        fail('NORMALIZATION_EXHAUSTED','product drift episode is no longer available');
      const latest=await requireA1(now);
      if(!same(latest.activation,image.activation)
        || !same((await checkedProductDrift(now,latest,observation)).observed.manifest,observed.manifest))
        fail('EVIDENCE_STALE','product changed before drift reservation');
      now.record.runner.productDrift=witness;
      await persistAllocation(now.marker,now.record);
      return {phase:'captured',owner:now.owner,episodeId,expectedWorkSha256,
        nextAction:'reserve-dispatch'};
    });
  }
  if(op.record.phase!=='working' || op.record.runner?.status!=='captured'
    || !op.record.preparation?.candidateComposition)
    fail('NORMALIZATION_NOT_ELIGIBLE','no identified partial composition belongs to this captured owner');
  const {image,composed}=await capturedComposition(op);
  const response=(await readOwnedFile(op.record.runner.responseFile)).bytes;
  const proof=op.record.preparation.candidateComposition;
  const causeSha256=sha(json({class:'private-composition',operationAttemptId:op.owner.operationAttemptId,
    responseSha256:sha(response),candidateIdentity:proof.identity}));
  const candidatePath=await withExecutionPublicationLock(op.workspace,async()=>{
    const now=await load(handle);
    if(now.record.phase!=='working' || now.record.runner?.status!=='captured'
      || !same(now.record.preparation?.candidateComposition,proof))
      fail('OWNER_UNCERTAIN','partial composition changed before normalization reservation');
    const existing=now.record.normalization;
    if(existing && (existing.class!=='private-composition' || existing.causeSha256!==causeSha256
      || existing.operationAttemptId!==op.owner.operationAttemptId))
      fail('OWNER_MISMATCH','normalization reservation differs');
    if(!existing) {
      now.record.normalization={class:'private-composition',causeSha256,
        operationAttemptId:op.owner.operationAttemptId,responseSha256:sha(response),status:'reserved'};
      await persistAllocation(now.marker,now.record);
    }
    const candidate=await preparedCandidate(now,composed,image);
    now.record.normalization.status='settled';
    await persistAllocation(now.marker,now.record);
    return candidate;
  });
  return {phase:'prepared',owner:op.owner,causeSha256,candidatePath,
    rawResponseSha256:sha(response),nextAction:'publish'};
}
export async function normalizeSuccessor({specPath,slice,expectedActivationId}) {
  const image=await quiet(specPath);
  if(image.activation.activationId!==expectedActivationId) fail('STALE_BASE','normalization activation differs');
  const current=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'))
    .deliveries.find(item=>item.slice===slice);
  if(!current?.normalization || !['EXECUTE_SLICE','VALIDATE_SLICE','APPLY_FINDINGS'].includes(current.normalization.operation))
    fail('NORMALIZATION_NOT_ELIGIBLE','current slice has no supported normalization successor');
  return begin({specPath,slice,expectedActivationId,operation:current.normalization.operation,successor:true});
}

export async function publish(handle,{checkpoint=null,historicalEvidenceFile=null}={}) {
  const op=await load(handle);
  if(['candidate_promoted','backup_created'].includes(op.record.phase)) {
    if(historicalEvidenceFile!==null)
      fail('INVALID_ARGUMENTS','restore the interrupted swap before supplying historical evidence');
    return restorePreActivationExecutionOperation({workspace:op.workspace,marker:op.marker,binding:op.binding,
      previousPath:path.join(op.root,op.binding.previousPath),
      expectedActivationId:(await readJson(path.join(op.root,'round-1.origin.json'))).admission.reservedActivation.activationId,
      owner:{...op.owner,operationRef:{operationId:op.binding.operationId,
        allocationSha256:currentOperationBindingSha256(op.binding)}},checkpoint});
  }
  const resumed=(await readJson(path.join(op.context.logicalExecutionRoot,'approved-preparation.json'))).resumption!==undefined;
  const auxiliary=op.owner.operation!=='VALIDATE_SLICE';
  const round=op.record.runner?.round;
  if(op.record.runner?.status!=='captured'
    || auxiliary && recordedTestsFail(op.record.runner)
      && !resumed && round+(op.binding.normalization?.consumedInvocations??0)<invocationLimit(op))
    fail('OWNER_UNCERTAIN','native terminal result has not been captured');
  if(historicalEvidenceFile!==null&&op.owner.operation!=='APPLY_FINDINGS')
    fail('INVALID_ARGUMENTS','historical evidence recovery requires captured APPLY before publication');
  if(op.record.phase==='activation_written') {
    const result=await recoverCurrentExecutionOperation({workspace:op.workspace,marker:op.marker,
      binding:op.binding,previousPath:path.join(op.root,op.binding.previousPath),
      expectedActivationId:(await readJson(path.join(op.root,'round-1.origin.json'))).admission.reservedActivation.activationId,
      owner:{...op.owner,operationRef:{operationId:op.binding.operationId,
        allocationSha256:currentOperationBindingSha256(op.binding)}},
      readActive:expected=>active(handle.specPath,expected),readQuiet:()=>quiet(handle.specPath),
      registryCompletion:()=>completeRegistry(op)});
    return {...result,nextAction:result.cleanup==='complete'?'inspect':'resume-cleanup'};
  }
  if(historicalEvidenceFile!==null && (op.owner.operation!=='APPLY_FINDINGS'
    ||op.record.runner?.status!=='captured'||!['working','prepared'].includes(op.record.phase)))
    fail('INVALID_ARGUMENTS','historical evidence recovery requires captured APPLY before publication');
  const historical=historicalEvidenceFile===null?null:await readOwnedFile(path.resolve(historicalEvidenceFile));
  if(op.binding.privateDraft) {
    const bytes=(await readOwnedFile(op.record.runner.originFile)).bytes;
    await draftBinding(op,parseCurrentJson(bytes.toString('utf8')),bytes);
    requireDraft(op.record.runner.resultStatus==='BLOCKED'||op.record.runner.draftSeal.reviewedVersion,
      'a favorable capture needs the original reviewed document');
  }
  const {image,observation,composed}=await capturedComposition(op,{historicalEvidenceBytes:historical?.bytes??null});
  if(historical) {
    const checked=await readOwnedFile(path.resolve(historicalEvidenceFile));
    if(!same(checked.identity,historical.identity)||!checked.bytes.equals(historical.bytes))
      fail('EVIDENCE_STALE','historical evidence changed during composition');
  }
  const candidatePath=await withExecutionPublicationLock(op.workspace,async()=>{
    const now=await load(handle);
    const transition={operationAttemptId:now.owner.operationAttemptId,
      outcome:composed.transition.outcome,
      normalization:composed.transition.normalization??null};
    if(!['recorded','rejected'].includes(transition.outcome)
      || transition.outcome==='rejected' && !transition.normalization)
      fail('INVALID_CURRENT_IMAGE','composed terminal transition is invalid');
    if(now.record.terminalTransition && !same(now.record.terminalTransition,transition))
      fail('OWNER_MISMATCH','terminal transition changed before publication');
    if(!now.record.terminalTransition) {
      now.record.terminalTransition=transition;
      await persistAllocation(now.marker,now.record);
    }
    const proof=now.record.preparation?.candidateComposition;
    if(proof && now.record.normalization?.status!=='settled') {
      const tree=await captureExecutionTree(path.join(now.root,now.binding.candidatePath));
      const base=new Map(proof.baseTree.map(item=>[item.path,item]));
      const required=new Set(['activation.json',...proof.baseTree.filter(initialMetadata).map(item=>item.path),...composed.files.keys()]);
      for(const name of composed.files.keys())
        for(let parent=path.posix.dirname(name);parent!=='.';parent=path.posix.dirname(parent))
          required.add(parent);
      const complete=tree && same(tree.identity,proof.identity)
        && tree.files.length===required.size && tree.files.every(entry=>{
          if(!required.has(entry.path)) return false;
          if(entry.type==='directory') return true;
          if(initialMetadata(entry))return same(entry,base.get(entry.path));
          const target=entry.path==='activation.json'?image.activationBytes:composed.files.get(entry.path);
          return entry.type==='file' && target!==undefined && entry.sha256===sha(target)
            && entry.mode===(base.get(entry.path)?.mode??0o644);
        });
      if(!complete) fail('NORMALIZATION_NOT_ELIGIBLE',
        'identified partial candidate requires normalize --handle before publication');
    }
    return preparedCandidate(now,composed,image,{checkpoint});
  });
  const previousPath=path.join(op.root,op.binding.previousPath);
  const authorizeCurrent=async current=>{
    if(op.record.interruptedFormalReviewSource)await ownedIndependentReviewTool(await load(handle),op.record.interruptedFormalReviewSource.draft.reviewId);
    if(!same(current.activation,image.activation)
      || current.files.size!==image.files.size
      || [...image.files].some(([name,bytes])=>!Buffer.from(current.files.get(name)??[]).equals(Buffer.from(bytes))))
      fail('STALE_BASE','publication base changed after capture');
    if(!same(current.observedByDelivery.get(op.owner.deliveryId)?.manifest,observation.after))
      fail('EVIDENCE_STALE','product changed before publication swap');
    assertOtherInitialWork(current,await readJson(path.join(op.root,'round-1.origin.json')));
    await assertInitialStructuralInventory(current,op.owner,(await readJson(path.join(op.root,'round-1.baseline.json'))).manifest);
  };
  const result=await publishCurrentExecutionOperation({workspace:op.workspace,marker:op.marker,
    binding:op.binding,candidatePath,previousPath,
    expectedActivationId:image.activation.activationId,
    owner:image.activation.activeAttempt,
    readActive:expected=>active(handle.specPath,expected),readQuiet:()=>quiet(handle.specPath),
    validateCandidate:async root=>{
      const actual=await candidateFiles(root,[...composed.files.keys()]);
      if([...composed.files].some(([name,bytes])=>!actual.get(name)?.equals(bytes)))
        fail('EVIDENCE_STALE','publication candidate differs from captured composition');
      validateCurrentCandidate({files:actual});
    },
    authorizeCandidate:authorizeCurrent,
    registryCompletion:()=>completeRegistry(op),checkpoint:async phase=>{
      if(checkpoint)await checkpoint(phase);
      if(phase==='before-backup')await authorizeCurrent(await requireA1(op));
    }});
  return {...result,transition:composed.transition,
    counters:composed.transition.counters,
    nextAction:result.cleanup==='complete'?'inspect':'resume-cleanup'};
}

// Read-only assessment for a human or controller deciding how to recover.
// Neither presence nor absence of a file establishes native agent liveness.
async function inspectInterruptedFormalEvidence(op,round) {
  const result=state=>({state,verdict:'not-captured',mayReplay:false});
  const file=suffix=>path.join(op.root,`round-${round}.${suffix}.json`);
  const read=async suffix=>{
    try {return await readOwnedFile(file(suffix));}
    catch(error){if(error.code==='ENOENT')return null;throw error;}
  };
  try {
    if(await read('divergence'))return result('divergent');
    const receipt=await read('verification'),observed=await read('observation');
    if(!receipt)return result(observed?'conflicting-proof':'not-observed');
    const proof=parseCurrentJson(receipt.bytes.toString('utf8'));
    if(proof.status==='started')return result(observed?'conflicting-proof':'incomplete-or-running');
    if(proof.status==='interrupted'||proof.status==='blocked')
      return result(observed?'conflicting-proof':proof.status==='blocked'?'verification-blocked':'verification-interrupted');
    if(['inputs-changed','context-changed'].includes(proof.status))return result('divergent');
    if(proof.status!=='completed')return result('unverified-proof');
    if(!observed)return result('receipt-without-observation');
    const observation=parseCurrentJson(observed.bytes.toString('utf8'));
    const {origin,op:current}=await opFromOrigin(file('origin'));
    const [originSource,request,agentFile]=await Promise.all(['origin','request','agent'].map(read));
    if(!originSource||!request||!agentFile||!same(parseCurrentJson(originSource.bytes.toString('utf8')),origin))
      return result('conflicting-proof');
    const agent=parseCurrentJson(agentFile.bytes.toString('utf8'));
    const agentId=op.record.runner.agentId;
    if(agent.agentId!==agentId||agent.originFile!==file('origin')||!same(current.record.runner,op.record.runner)
      ||current.record.phase!=='working'||current.record.preVerificationContinuation
      ||origin.responseVariant!==NATIVE_JUDGMENT_VARIANT||origin.requestSha256!==sha(request.bytes))
      return result('unverified-proof');
    const image=await requireA1(current);
    const work=image.observedByDelivery.get(current.owner.deliveryId)?.manifest;
    if(!work||!same(image.activation,origin.admission.reservedActivation)
      ||!same(work,observation.before)||!same(work,observation.after))return result('stale-proof');
    const baseline=await readJson(file('baseline'));
    if(!same(work,baseline.manifest))return result('stale-proof');
    const leaf=parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'))
      .normativeProjection.deliveries.find(item=>item.deliveryId===current.owner.deliveryId);
    const recipe=verifyWorkObservation('initial-implementation',{
      context:current.context,delivery:leaf,slice:current.owner.slice});
    if(!same(recipe.recipe,observation.recipe)||!same(recipe.resolved,origin.verification))
      return result('unverified-proof');
    assertOtherInitialWork(image,origin);
    await assertInitialStructuralInventory(image,current.owner,baseline.manifest);
    const {stdout}=await run('git',['-C',current.context.productRoot,'rev-parse','HEAD'],{timeout:10000});
    const head=stdout.endsWith('\n')?stdout.slice(0,-1):null;
    if(!/^[a-f0-9]{40}$/u.test(head??'')||head!==observation.binding?.head)return result('stale-proof');
    if(observation.format!=='stnl-runner-verification-v3'||observation.status!=='completed'
      ||!same(observation.owner,current.owner)||observation.round!==round
      ||!same(observation.binding,{head,requestSha256:origin.requestSha256,dispatchId:origin.dispatchId,agentId})
      ||!same(observation.resolved,origin.verification)||!same(observation.checks,proof.checks)
      ||!same(observation.executionContext,proof.executionContext))return result('unverified-proof');
    assertCompletedRunnerReceipt(proof,{verification:origin.verification,outputFile:file('verification'),
      invocationBinding:{owner:current.owner,round,dispatchId:origin.dispatchId,agentId,
        requestSha256:origin.requestSha256,originSha256:sha(originSource.bytes)},workState:work});
    const again=await load(op.handle);
    const latest=await Promise.all(['verification','observation','origin','request','agent'].map(read));
    if(again.record.phase!=='working'||!same(again.record.runner,current.record.runner)||again.record.formalCaptureIntent
      ||await read('divergence')||await read('response')||await read('tool-result')
      ||latest.some((item,index)=>!item||!item.bytes.equals([receipt,observed,originSource,request,agentFile][index].bytes)))
      return result('changing-proof');
    return {...result('review-pending'),checkCount:proof.checks.length,
      failedCheckCount:proof.checks.filter(item=>item.exit!==0).length,
      receiptSha256:sha(receipt.bytes),observationSha256:sha(observed.bytes)};
  } catch {
    // Diagnose, never promote a partial, stale, unreadable or malformed source.
    return result('unverified-proof');
  }
}

// The marker belongs to the existing operation; it is not a new reviewer,
// a verdict, or authority to run commands. Verification and capture
// check it under the publication lease.
function formalReviewFence(op) {
  const fence=op.record.interruptedFormalReviewFence;
  if(fence===undefined)return null;
  const runner=op.record.runner;
  if(!fence||fence.format!=='stnl-interrupted-formal-review-fence-v1'
    ||op.owner.operation!=='VALIDATE_SLICE'||!['running','captured'].includes(runner?.status)
    ||fence.operationAttemptId!==op.owner.operationAttemptId||fence.agentId!==runner.agentId
    ||fence.round!==runner.round||fence.dispatchId!==runner.dispatchId
    ||!runner.hostBinding||!same(fence.hostBinding,runner.hostBinding)
    ||![fence.receiptSha256,fence.observationSha256].every(digest=>/^sha256:[a-f0-9]{64}$/u.test(digest??'')))
    fail('OWNER_MISMATCH','invalid interrupted formal owner fence');
  return fence;
}
function assertOriginalFormalAuthority(op) {
  if(formalReviewFence(op))fail('OWNER_UNCERTAIN','original formal reviewer is fenced; preserve its proof without replay or capture');
}
function requireInterruptedFormalOwner(now,{agentId,round,dispatchId,operationAttemptId,cwd,providerBinding}) {
  const runner=now.record.runner;
  if(now.owner.operation!=='VALIDATE_SLICE'||now.record.phase!=='working'||runner?.status!=='running'
    ||now.owner.operationAttemptId!==operationAttemptId||now.context.productRoot!==cwd
    ||runner.agentId!==agentId||runner.round!==round||runner.dispatchId!==dispatchId
    ||!runner.hostBinding||!same(runner.hostBinding,exactNativeHostBinding(providerBinding,agentId,cwd))
    ||now.record.formalCaptureIntent||now.record.preVerificationContinuation
    ||now.record.terminalTransition?.outcome==='aborted')
    fail('OWNER_MISMATCH','interruption readback is not the exact uncaptured formal owner');
}
export async function fenceInterruptedFormalReviewer(args,readOwnedTerminal) {
  // A privileged host API only, not a CLI flag or JSON assertion. The owned
  // host must read authentic provider state while this operation holds its lease.
  if(typeof readOwnedTerminal!=='function')fail('INVALID_ARGUMENTS','owned native terminal read is required');
  const {handle,agentId,round,dispatchId,operationAttemptId}=args;
  const op=await load(handle);
  return withExecutionPublicationLock(op.workspace,async()=>{
    const now=await load(handle);
    requireInterruptedFormalOwner(now,args);
    const proof=await inspectInterruptedFormalEvidence(now,round);
    const prior=formalReviewFence(now);
    if(proof.state!=='review-pending')fail('EVIDENCE_INCOMPLETE','completed original verification proof is required');
    const fence={format:'stnl-interrupted-formal-review-fence-v1',operationAttemptId,agentId,round,dispatchId,
      hostBinding:now.record.runner.hostBinding,receiptSha256:proof.receiptSha256,observationSha256:proof.observationSha256};
    if(prior&&!same(prior,fence))fail('EVIDENCE_STALE','original verification proof changed after fencing');
    if(!prior) {
      const terminal=await readOwnedTerminal(fence.hostBinding);
      if(terminal?.state!=='interrupted-without-final'
        ||!nativeHostFields.filter(key=>key!=='cwd').every(key=>terminal[key]===fence.hostBinding[key])) {
        // Name only bounded host states; never echo provider text or relax authority.
        let explanation;
        if(terminal?.state==='unproven'||terminal?.state==='original-result-present') {
          switch(terminal.reason) {
            case 'originating-parent-may-still-act': explanation='the originating Codex turn is still active'; break;
            case 'unexpected-child-turn-history': explanation='the reviewer history does not identify one exact original turn'; break;
            case 'preserve-original-response': explanation='the original reviewer has a response; use normal capture'; break;
          }
        }
        fail('OWNER_UNCERTAIN',explanation
          ? `owned provider did not confirm exact terminal interruption without a verdict: ${explanation}`
          : 'owned provider did not confirm exact terminal interruption without a verdict');
      }
      const again=await inspectInterruptedFormalEvidence(now,round);
      if(!same(again,proof))fail('EVIDENCE_STALE','original verification proof changed before fencing');
      now.record.interruptedFormalReviewFence=fence;
      await persistAllocation(now.marker,now.record);
      await syncLockParent(now.root);
    }
    return {state:'original-reviewer-fenced',agentId,round,receiptSha256:fence.receiptSha256,
      observationSha256:fence.observationSha256,mayReplay:false,mayRedispatch:false,mayPublish:false};
  });
}

// Prepare one read-only scope for a future independent reviewer. The host
// has not dispatched it and neither this descriptor nor its ID grants a
// verdict. The original participant and its evidence stay untouched.
export async function prepareInterruptedFormalReview(args) {
  const {handle,round}=args;
  const op=await load(handle);
  return withExecutionPublicationLock(op.workspace,async()=>{
    const now=await load(handle);
    requireInterruptedFormalOwner(now,args);
    const fence=formalReviewFence(now);
    if(!fence)fail('OWNER_UNCERTAIN','the original formal reviewer has not been fenced');
    const proof=await inspectInterruptedFormalEvidence(now,round);
    if(proof.state!=='review-pending'||proof.receiptSha256!==fence.receiptSha256
      ||proof.observationSha256!==fence.observationSha256)
      fail('EVIDENCE_STALE','original formal evidence does not match the review fence');
    const file=suffix=>path.join(now.root,`round-${round}.${suffix}.json`);
    const request=await readOwnedFile(file('request'));
    const origin=await readOwnedFile(file('origin'));
    const before=await inspectInterruptedFormalEvidence(now,round);
    if(!same(before,proof)
      ||!request.bytes.equals((await readOwnedFile(file('request'))).bytes)
      ||!origin.bytes.equals((await readOwnedFile(file('origin'))).bytes))
      fail('EVIDENCE_STALE','original formal review inputs changed before preparation');
    const previous=now.record.interruptedFormalReviewDraft;
    const draft={format:previous?.format??'stnl-interrupted-formal-review-draft-v2',reviewId:previous?.reviewId??randomUUID(),
      operationAttemptId:fence.operationAttemptId,dispatchId:fence.dispatchId,round,agentId:fence.agentId,
      requestSha256:sha(request.bytes),originSha256:sha(origin.bytes),
      receiptSha256:fence.receiptSha256,observationSha256:fence.observationSha256};
    if(previous&&(!/^[a-f0-9-]{36}$/u.test(draft.reviewId)||!same(previous,draft)))
      fail('OWNER_MISMATCH','prepared formal review differs from the retained original');
    const verification=(await readOwnedFile(file('verification'))).bytes;
    const observed=(await readOwnedFile(file('observation'))).bytes;
    if(sha(verification)!==draft.receiptSha256||sha(observed)!==draft.observationSha256)
      fail('EVIDENCE_STALE','original complete evidence changed before review preparation');
    const reviewPrompt=isolatedFormalReviewPrompt({draft,request:request.bytes,verification,observed});
    if(!previous) {
      now.record.interruptedFormalReviewDraft=draft;
      await persistAllocation(now.marker,now.record);
      await syncLockParent(now.root);
    }
    return {state:'read-only-review-scope-prepared',reviewId:draft.reviewId,
      operationAttemptId:draft.operationAttemptId,originalAgentId:draft.agentId,round,cwd:now.context.productRoot,
      request:{file:file('request'),sha256:draft.requestSha256},
      verification:{file:file('verification'),sha256:draft.receiptSha256},
      observation:{file:file('observation'),sha256:draft.observationSha256},
      reviewPrompt,mayReplay:false,mayRedispatch:false,mayPublish:false};
  });
}

// The review handoff reads only the paths already admitted in the frozen
// request. Git is a read-only source for the before image; neither git diff
// drivers nor worktree commands can run. A missing before blob is represented
// explicitly, never silently replaced by an unscoped diff.
export async function prepareIndependentFormalReviewMaterial(args) {
  const {handle,round,reviewId}=args;
  const op=await load(handle);
  return withExecutionPublicationLock(op.workspace,async()=>{
    const now=await load(handle);
    requireInterruptedFormalOwner(now,args);
    const fence=formalReviewFence(now),draft=now.record.interruptedFormalReviewDraft;
    if(!fence||!draft||draft.reviewId!==reviewId||draft.agentId!==fence.agentId
      ||draft.operationAttemptId!==fence.operationAttemptId||draft.dispatchId!==fence.dispatchId)
      fail('OWNER_MISMATCH','read-only material must bind the exact prepared reviewer scope');
    const proof=await inspectInterruptedFormalEvidence(now,round);
    if(proof.state!=='review-pending'||proof.receiptSha256!==draft.receiptSha256
      ||proof.observationSha256!==draft.observationSha256)
      fail('EVIDENCE_STALE','the source under review has changed');
    const get=async suffix=>(await readOwnedFile(path.join(now.root,`round-${round}.${suffix}.json`))).bytes;
    const [requestBytes,observationBytes,originBytes]=await Promise.all(['request','observation','origin'].map(get));
    if(sha(requestBytes)!==draft.requestSha256||sha(observationBytes)!==draft.observationSha256
      ||sha(originBytes)!==draft.originSha256)
      fail('EVIDENCE_STALE','read-only material differs from the original prepared inputs');
    const request=parseCurrentJson(requestBytes.toString('utf8'));
    const observation=parseCurrentJson(observationBytes.toString('utf8'));
    const head=observation.binding?.head,scope=request.scope?.paths;
    const tree=await requireA1(now),root=now.context.productRoot;
    if(!/^[a-f0-9]{40}$/u.test(head??'')||!Array.isArray(scope)||!scope.length||scope.length>64)
      fail('EVIDENCE_INCOMPLETE','review requires an exact HEAD and bounded nonempty product scope');
    const authorized=await requestInputs(tree,now,draft.dispatchId,round,null,Object.hasOwn(request,'terminal'));
    if(!same(authorized.request,request))
      fail('EVIDENCE_STALE','approved request no longer binds the original product review scope');
    const manifests=new Map(observation.after.entries.map(item=>[item.path,item]));
    const deadline=Date.now()+8_000;
    const git=async args=>{
      const remaining=deadline-Date.now();
      if(remaining<1)fail('EVIDENCE_INCOMPLETE','scoped review read window expired; keep the review blocked');
      try{return (await run('git',['-C',root,'--literal-pathspecs',...args],{
        encoding:'buffer',timeout:Math.min(remaining,2_000),maxBuffer:64*1024,
      })).stdout;}
      catch{fail('EVIDENCE_INCOMPLETE','the bounded Git source is unavailable; leave review blocked');}
    };
    const utf8=bytes=>{
      const text=Buffer.from(bytes).toString('utf8');
      if(text.includes('\0')||!Buffer.from(text).equals(Buffer.from(bytes))||Buffer.byteLength(text)>32*1024)
        fail('EVIDENCE_INCOMPLETE','binary, oversized or non-UTF-8 review source; keep the review blocked');
      return text;
    };
    const sameHead=async()=>utf8(await git(['rev-parse','--verify','HEAD'])).trim()===head;
    if(!await sameHead())fail('EVIDENCE_STALE','review source Git HEAD changed');
    const documents=[];
    for(const name of [`plans/${now.owner.slice}.md`,`tasks/${now.owner.slice}.md`]) {
      const bytes=tree.files.get(name);
      if(!bytes)fail('EVIDENCE_INCOMPLETE','approved slice plan or tasks text is absent');
      documents.push({name,sha256:sha(bytes),text:utf8(bytes)});
    }
    const paths=[];
    for(const name of scope) {
      if(typeof name!=='string'||!name||name.split('/').some(part=>!part||part==='.'||part==='..'||part.toLowerCase()==='.git')
        ||name.includes('\\')||/[\x00-\x1f]/u.test(name))
        fail('EVIDENCE_INCOMPLETE','ambiguous review path');
      const entry=manifests.get(name);
      if(!entry||!['file','absent'].includes(entry.kind))
        fail('EVIDENCE_INCOMPLETE','the approved review path is not an observed source file');
      const treeEntry=utf8(await git(['ls-tree','-z',head,'--',name]).then(bytes=>{
        if(!bytes.length)return bytes;
        const parsed=bytes.toString('utf8');
        if(!parsed.endsWith('\0')||parsed.indexOf('\0')!==parsed.length-1)
          fail('EVIDENCE_INCOMPLETE','ambiguous Git before image');
        return bytes.subarray(0,bytes.length-1);
      }));
      let before=null;
      if(treeEntry) {
        const match=/^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/u.exec(treeEntry);
        if(!match||match[3]!==name)fail('EVIDENCE_INCOMPLETE','unsupported Git source entry');
        const bytes=await git(['cat-file','blob',match[2]]);
        const blob=createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
        if(blob!==match[2])fail('EVIDENCE_STALE','Git before image differs from its object identity');
        before={blob,mode:match[1],sha256:sha(bytes),text:utf8(bytes)};
      }
      let after=null;
      if(entry.kind==='file') {
        const file=path.join(root,name);
        if(await fs.realpath(file)!==file)fail('EVIDENCE_STALE','review source path was redirected');
        const stat=await fs.lstat(file);
        if(!stat.isFile()||stat.size>32*1024)fail('EVIDENCE_INCOMPLETE','review source is not a bounded regular file');
        const current=await readOwnedFile(file);
        if(sha(current.bytes)!==entry.sha256||current.mode!==entry.mode)
          fail('EVIDENCE_STALE','review source text differs from the tested manifest');
        after={mode:entry.mode,sha256:entry.sha256,text:utf8(current.bytes)};
      }
      paths.push({path:name,before,after});
      if(Buffer.byteLength(JSON.stringify({documents,paths}))>128*1024)
        fail('EVIDENCE_INCOMPLETE','scoped review text exceeds the supported capsule; leave review blocked');
    }
    const again=await inspectInterruptedFormalEvidence(now,round);
    if(!same(again,proof)||!await sameHead())
      fail('EVIDENCE_STALE','original review scope changed while collecting its material');
    const material={format:'stnl-independent-formal-material-v1',reviewId,head,
      requestSha256:draft.requestSha256,observationSha256:draft.observationSha256,
      approvedRequirements:request.authority.delivery.requirements,documents,paths};
    if(typeof material.approvedRequirements!=='string'||Buffer.byteLength(JSON.stringify(material))>128*1024)
      fail('EVIDENCE_INCOMPLETE','approved requirements are missing or exceed the supported capsule');
    return {state:'scoped-review-material-prepared',material,materialSha256:sha(json(material)),
      mayReplay:false,mayRedispatch:false,mayPublish:false};
  });
}

// Bind the material before any independent native review. Never accept
// material passed by the caller: repeat local measured collection.
export async function bindIndependentFormalReviewMaterial(args) {
  const prepared=await prepareIndependentFormalReviewMaterial(args);
  const scoped={material:prepared.material,materialSha256:prepared.materialSha256};
  const {handle,round}=args,op=await load(handle);
  return withExecutionPublicationLock(op.workspace,async()=>{
    const now=await load(handle);
    requireInterruptedFormalOwner(now,args);
    const draft=now.record.interruptedFormalReviewDraft,previous=now.record.interruptedFormalReviewMaterial;
    if(!draft||draft.reviewId!==args.reviewId||now.record.interruptedFormalReviewSource)
      fail('OWNER_MISMATCH','independent review was not prepared or already began recording a result');
    const current=await inspectInterruptedFormalEvidence(now,round);
    if(current.state!=='review-pending'||current.observationSha256!==draft.observationSha256
      ||current.receiptSha256!==draft.receiptSha256)fail('EVIDENCE_STALE','scoped material changed before binding');
    const get=async suffix=>(await readOwnedFile(path.join(now.root,`round-${round}.${suffix}.json`))).bytes;
    const [request,observed,verification,origin]=await Promise.all(['request','observation','verification','origin'].map(get));
    checkOwnedScopedMaterial({scoped,draft,request,observed,verification,origin});
    const reviewPrompt=isolatedFormalReviewPrompt({draft,request,verification,observed,scoped});
    if(previous&&!same(previous,scoped))fail('EVIDENCE_STALE','retained independent material differs');
    if(!previous) {
      now.record.interruptedFormalReviewMaterial=scoped;
      await persistAllocation(now.marker,now.record);
      await syncLockParent(now.root);
    }
    return {state:'scoped-material-bound',reviewId:draft.reviewId,reviewPrompt,
      materialSha256:scoped.materialSha256,mayReplay:false,mayRedispatch:false,mayPublish:false};
  });
}

function checkOwnedScopedMaterial({scoped,draft,request,observed,verification,origin}) {
  if(sha(request)!==draft.requestSha256||sha(observed)!==draft.observationSha256
    ||sha(verification)!==draft.receiptSha256||sha(origin)!==draft.originSha256)
    fail('EVIDENCE_STALE','read-only review inputs differ from the original prepared scope');
  if(scoped)assertIndependentFormalMaterial(scoped,{draft,request:parseCurrentJson(request.toString('utf8')),
    observed:parseCurrentJson(observed.toString('utf8')),origin:parseCurrentJson(origin.toString('utf8'))});
}

// Persist a separate native review source for a future settlement route.
// This is an internal host entry point, not a CLI verdict or publication path.
export async function retainInterruptedFormalReview(args,readOwnedReview) {
  if(typeof readOwnedReview!=='function')fail('INVALID_ARGUMENTS','owned independent review read is required');
  const {handle,round,reviewId}=args;
  const op=await load(handle);
  return withExecutionPublicationLock(op.workspace,async()=>{
    const now=await load(handle);
    requireInterruptedFormalOwner(now,args);
    const fence=formalReviewFence(now),draft=now.record.interruptedFormalReviewDraft;
    if(!fence||!draft||!['stnl-interrupted-formal-review-draft-v1','stnl-interrupted-formal-review-draft-v2'].includes(draft.format)
      ||!reviewId||draft.reviewId!==reviewId||draft.operationAttemptId!==fence.operationAttemptId
      ||draft.dispatchId!==fence.dispatchId||draft.round!==round||draft.agentId!==fence.agentId
      ||draft.receiptSha256!==fence.receiptSha256||draft.observationSha256!==fence.observationSha256)
      fail('OWNER_MISMATCH','independent review does not match the one prepared scope');
    const file=suffix=>path.join(now.root,`round-${round}.${suffix}.json`);
    const request=(await readOwnedFile(file('request'))).bytes;
    const origin=(await readOwnedFile(file('origin'))).bytes;
    const observed=(await readOwnedFile(file('observation'))).bytes;
    const proof=await inspectInterruptedFormalEvidence(now,round);
    if(proof.state!=='review-pending'||proof.receiptSha256!==draft.receiptSha256
      ||proof.observationSha256!==draft.observationSha256||sha(observed)!==draft.observationSha256
      ||sha(request)!==draft.requestSha256||sha(origin)!==draft.originSha256)
      fail('EVIDENCE_STALE','prepared independent review source has changed');
    const verification=(await readOwnedFile(file('verification'))).bytes;
    if(sha(verification)!==draft.receiptSha256)fail('EVIDENCE_STALE','original verification receipt changed');
    const original=fence.hostBinding,scoped=now.record.interruptedFormalReviewMaterial??null;
    checkOwnedScopedMaterial({scoped,draft,request,observed,verification,origin});
    const reviewPrompt=isolatedFormalReviewPrompt({draft,request,verification,observed,scoped});
    const reviewPromptSha256=sha(Buffer.from(reviewPrompt));
    const launch=now.record.interruptedFormalReplacementDispatch;
    if(launch&&(!same(Object.fromEntries(Object.entries(launch).filter(([key])=>key!=='reviewer')),
      {format:'stnl-owned-formal-replacement-dispatch-v1',reviewId,operationAttemptId:draft.operationAttemptId,
        promptSha256:reviewPromptSha256})||!validOwnedReplacement(launch.reviewer,original)))
      fail('OWNER_UNCERTAIN','owned replacement launch is not confirmed');
    const source=await readOwnedReview({original,reviewPrompt});
    if(launch&&(!source||!same(launch.reviewer,{threadId:source.threadId,turnId:source.turnId,cwd:source.cwd})))
      fail('OWNER_MISMATCH','reviewer does not match the launched replacement');
    if(source?.state!=='independent-review-observed'||source.cwd!==original.cwd
      ||![source.threadId,source.turnId].every(id=>typeof id==='string'&&id.length>0&&id.length<=256)
      ||[original.parentThreadId,original.agentThreadId].includes(source.threadId)
      ||[original.parentTurnId,original.childTurnId].includes(source.turnId)
      ||typeof source.finalResponse!=='string'||!source.finalResponse.trim()
      ||Buffer.byteLength(source.finalResponse)>256*1024)
      fail('OWNER_UNCERTAIN','owned provider did not confirm a distinct concluded review');
    const finalProof=await inspectInterruptedFormalEvidence(now,round);
    if(!same(finalProof,proof)||!(await readOwnedFile(file('request'))).bytes.equals(request)
      ||!(await readOwnedFile(file('origin'))).bytes.equals(origin))
      fail('EVIDENCE_STALE','original verification changed during independent readback');
    // Original identity here validates the original observation and request,
    // not the author of the new verdict. The literal and its distinct native
    // author are retained separately and never written as an original result.
    const observation=parseCurrentJson(observed.toString('utf8'));
    const projected=projectNativeJudgment({origin:parseCurrentJson(origin.toString('utf8')),
      observation,requestBytes:request,agentId:fence.agentId,
      rawText:source.finalResponse,operation:'VALIDATE_SLICE'});
    const semantic=parseCurrentValidationResponse(projected);
    if(semantic.error)throw semantic.error;
    const verdict=semantic.payload.status;
    const commands=observation.checks.map(item=>({command:verificationCommand(item.request),exit:item.exit}));
    if(!same(semantic.payload.commands,commands))
      fail('RUNNER_SEMANTIC_RESULT_INVALID','independent review commands/exits differ from the original observation');
    assertRunnerVerdictConsistency('VALIDATE_SLICE',verdict,commands);
    if(verdict==='PASS'&&!scoped)fail('EVIDENCE_INCOMPLETE','an independent PASS requires complete bound source material');
    const value={format:'stnl-interrupted-formal-review-source-v1',draft,
      reviewer:{threadId:source.threadId,turnId:source.turnId,cwd:source.cwd},
      reviewPromptSha256,materialSha256:scoped?.materialSha256??null,finalResponseUtf8:source.finalResponse,
      finalResponseSha256:sha(Buffer.from(source.finalResponse)),verdict};
    const previous=now.record.interruptedFormalReviewSource;
    if(previous&&!same(previous,value))fail('OWNER_MISMATCH','retained independent review source differs');
    if(!previous) {
      now.record.interruptedFormalReviewSource=value;
      await persistAllocation(now.marker,now.record);
      await syncLockParent(now.root);
    }
    return {state:'independent-review-retained',reviewId,reviewer:value.reviewer,
      finalResponseSha256:value.finalResponseSha256,mayReplay:false,mayRedispatch:false,mayPublish:false};
  });
}

async function ownedIndependentReviewTool(op,reviewId) {
  const fence=formalReviewFence(op),draft=op.record.interruptedFormalReviewDraft;
  const source=op.record.interruptedFormalReviewSource;
  if(!fence||!draft||!source||source.format!=='stnl-interrupted-formal-review-source-v1'
    ||draft.reviewId!==reviewId||!same(source.draft,draft)||!['BLOCKED','PASS'].includes(source.verdict)
    ||source.finalResponseSha256!==sha(Buffer.from(source.finalResponseUtf8??''))
    ||source.reviewer?.cwd!==fence.hostBinding.cwd)
    fail('OWNER_MISMATCH','only the exact retained independent conclusion can settle');
  const round=fence.round;
  const file=suffix=>path.join(op.root,`round-${round}.${suffix}.json`);
  const [request,origin,observation,verification]=await Promise.all(['request','origin','observation','verification']
    .map(async suffix=>(await readOwnedFile(file(suffix))).bytes));
  const scoped=op.record.interruptedFormalReviewMaterial??null;
  checkOwnedScopedMaterial({scoped,draft,request,observed:observation,verification,origin});
  const proof=parseCurrentJson(verification.toString('utf8'));
  if(source.verdict==='PASS'&&(!scoped||proof.checks.some(check=>check.exit!==0)))
    fail('EVIDENCE_INCOMPLETE','an independent PASS needs full approved material and passing original tests');
  if(source.materialSha256!==(scoped?.materialSha256??null)
    ||sha(Buffer.from(isolatedFormalReviewPrompt({draft,request,verification,observed:observation,scoped})))!==source.reviewPromptSha256)
    fail('EVIDENCE_STALE','independent review no longer matches original sealed inputs');
  const {stdout}=await run('git',['-C',op.context.productRoot,'rev-parse','HEAD'],{timeout:10000});
  if(stdout.trim()!==parseCurrentJson(observation.toString('utf8')).binding?.head)
    fail('EVIDENCE_STALE','independent source HEAD changed before settlement');
  if(op.record.runner.status==='running'&&!op.record.formalCaptureIntent) {
    const proof=await inspectInterruptedFormalEvidence(op,round);
    if(proof.state!=='review-pending'||proof.receiptSha256!==fence.receiptSha256||proof.observationSha256!==fence.observationSha256)
      fail('EVIDENCE_STALE','independent review cannot settle without exact current completed verification');
  }
  return {agentId:source.reviewer.threadId,status:'completed',finalResponse:source.finalResponseUtf8,
    independentReview:{format:scoped?'stnl-native-independent-scoped-v1':'stnl-native-independent-blocked-v1',fence,draft,
      reviewer:source.reviewer,reviewPromptSha256:source.reviewPromptSha256,...(scoped?{scoped}:{}),
      verificationUtf8:verification.toString('utf8')}};
}

// Only an owning host can call this adapter. The stored original binding is
// read off the exact official handle, not a supplied transcript or probe.
export async function readOwnedFormalRecoveryOwner(handle) {
  const op=await load(handle);
  const runner=op.record.runner;
  if(op.owner.operation!=='VALIDATE_SLICE'||!runner?.hostBinding)
    fail('OWNER_UNCERTAIN','no owned formal host binding on this attempt');
  const providerBinding=exactNativeHostBinding(runner.hostBinding,runner.agentId,op.context.productRoot);
  return {providerBinding,operation:{agentId:runner.agentId,round:runner.round,
    operationAttemptId:op.owner.operationAttemptId,dispatchId:runner.dispatchId,cwd:op.context.productRoot}};
}

// Claim one replacement launch before sending anything to the provider. A
// lost acknowledgement leaves an explicit unknown launch and never permits
// another spend, reviewer, or recipe on this owner.
export async function dispatchOwnedFormalReplacement(args,launchOwnedReview) {
  if(typeof launchOwnedReview!=='function')fail('INVALID_ARGUMENTS','owned replacement launch is required');
  const {handle,round,reviewId}=args;
  const op=await load(handle);
  return withExecutionPublicationLock(op.workspace,async()=>{
    const now=await load(handle);
    requireInterruptedFormalOwner(now,args);
    const fence=formalReviewFence(now),draft=now.record.interruptedFormalReviewDraft;
    const scoped=now.record.interruptedFormalReviewMaterial;
    if(!fence||!draft||!scoped||draft.reviewId!==reviewId||
      draft.operationAttemptId!==now.owner.operationAttemptId||draft.dispatchId!==fence.dispatchId)
      fail('OWNER_MISMATCH','replacement launch needs the exact sealed review request');
    const proof=await inspectInterruptedFormalEvidence(now,round);
    if(proof.state!=='review-pending'||proof.receiptSha256!==draft.receiptSha256
      ||proof.observationSha256!==draft.observationSha256)
      fail('EVIDENCE_STALE','original proof changed before the replacement launch');
    const read=async name=>(await readOwnedFile(path.join(now.root,`round-${round}.${name}.json`))).bytes;
    const [request,verification,observed,origin]=await Promise.all(
      ['request','verification','observation','origin'].map(read));
    checkOwnedScopedMaterial({scoped,draft,request,observed,verification,origin});
    const reviewPrompt=isolatedFormalReviewPrompt({draft,request,verification,observed,scoped});
    const claim={format:'stnl-owned-formal-replacement-dispatch-v1',reviewId,
      operationAttemptId:draft.operationAttemptId,promptSha256:sha(Buffer.from(reviewPrompt))};
    const prior=now.record.interruptedFormalReplacementDispatch;
    if(prior) {
      const {reviewer,...base}=prior;
      if(!same(base,claim))fail('OWNER_MISMATCH','replacement dispatch does not match sealed review');
      if(reviewer&&!validOwnedReplacement(reviewer,fence.hostBinding))
        fail('OWNER_MISMATCH','stored replacement identity differs from the owned dispatch');
      return reviewer?{state:'replacement-dispatched',reviewer}:{state:'replacement-dispatch-unconfirmed'};
    }
    now.record.interruptedFormalReplacementDispatch=claim;
    await persistAllocation(now.marker,now.record);
    await syncLockParent(now.root);
    let reviewer;
    try{reviewer=await launchOwnedReview({reviewPrompt,cwd:now.context.productRoot,original:fence.hostBinding});}
    catch{return {state:'replacement-dispatch-unconfirmed'};}
    if(!validOwnedReplacement(reviewer,fence.hostBinding))return {state:'replacement-dispatch-unconfirmed'};
    now.record.interruptedFormalReplacementDispatch={...claim,reviewer};
    await persistAllocation(now.marker,now.record);
    await syncLockParent(now.root);
    return {state:'replacement-dispatched',reviewer};
  });
}

function validOwnedReplacement(reviewer,original) {
  return reviewer&&Object.keys(reviewer).length===3&&reviewer.cwd===original.cwd
    &&[reviewer.threadId,reviewer.turnId].every(id=>typeof id==='string'&&id.length>0&&id.length<=256)
    &&![original.parentThreadId,original.agentThreadId].includes(reviewer.threadId)
    &&![original.parentTurnId,original.childTurnId].includes(reviewer.turnId);
}

// This read-only host view validates producer evidence under the same lease
// as capture. It does not accept or persist a provider assertion.
export async function readInterruptedFormalReviewInputs({handle,agentId,round,dispatchId,operationAttemptId,cwd,providerBinding}) {
  const op=await load(handle);
  return withExecutionPublicationLock(op.workspace,async()=>{
    const now=await load(handle);
    requireInterruptedFormalOwner(now,{agentId,round,dispatchId,operationAttemptId,cwd,providerBinding});
    const receipt=await inspectInterruptedFormalEvidence(now,round);
    return {...receipt,agentId,round,dispatchId,operationAttemptId,cwd};
  });
}

export async function resume(handle,{agentProbe=null}={}) {
  const op=await load(handle,{requireRegistry:false});
  const phase=op.record.phase;
  const runner=op.record.runner;
  if(phase==='aborted'||op.record.terminalTransition?.outcome==='aborted')return {phase,publication:phase==='aborted'?'aborted':'not-started',
    cleanup:op.record.cleanup.status,nextAction:phase==='aborted'&&op.record.cleanup.status==='complete'?'none':'resume-abort',
    consumedInvocations:runner.consumedInvocations,agentId:runner.agentId};
  if(phase==='committed' && op.record.confirmation) {
    const current=await quiet(handle.specPath);
    if(current.activation.activationId!==op.record.confirmation.activationId)
      fail('PUBLICATION_UNCERTAIN','confirmed terminal activation differs');
    return {phase:'committed',nextAction:op.record.cleanup.status==='complete'?'none':'cleanup',
      activationId:current.activation.activationId};
  }
  if(phase==='activation_written')
    return {phase,nextAction:'publish',owner:op.owner};
  if(['candidate_promoted','backup_created'].includes(phase))
    return {phase,nextAction:'publish',owner:op.owner,
      reason:'Publication must first recover the exact owned trees and original activation. Do not rerun verification.'};
  if(runner?.status==='captured'&&runner.captureClass==='coverage-clarification-rejected')
    return {phase:'captured',nextAction:'blocked',captureClass:runner.captureClass,
      responseSha256:sha((await readOwnedFile(runner.responseFile)).bytes)};
  const priorWasStale=runner?.round>1
    &&(await readJson(path.join(op.root,`round-${runner.round-1}.receipt.json`))).captureFailure==='EVIDENCE_STALE';
  const previousClarification=op.owner.operation==='EXECUTE_SLICE'&&runner?.round>1&&!priorWasStale
    &&['running','captured'].includes(runner.status)
    ?(await capturedImplementationPrefix({...op,record:{...op.record,runner:{...runner,round:runner.round-1}}})).testCoverageClarification:null;
  const clarificationSource=previousClarification?{priorTestCoverageClarification:previousClarification}:{};
  if(runner?.status==='captured' && op.owner.operation==='EXECUTE_SLICE' && runner.resultStatus==='BLOCKED'
    && runner.captureClass!=='initial-rejection') {
    const prefix=await capturedImplementationPrefix(op),correction=prefix.testCoverageCorrection,clarification=prefix.testCoverageClarification;
    return {phase:'captured',status:'BLOCKED',nextAction:correction||clarification?invocationLimit(op)>runner.round?'reserve-dispatch':'stop-and-diagnose':op.owner.preparationRevision===1?'blocked':'publish',
      owner:op.owner,...clarificationSource,...(correction?{testCoverageCorrection:correction,capturedResponseFile:runner.responseFile}:{}),...(clarification?{testCoverageClarification:clarification}:{}),
      responseSha256:sha((await readOwnedFile(runner.responseFile)).bytes)};
  }
  if(runner?.status==='captured'&&runner.captureClass==='verification-divergence') {
    const image=await requireA1(op);
    await checkedStaleDivergence(op,image,runner.round);
    return {phase:'captured',outcome:'verification-stale',nextAction:
      runner.round+(op.binding.normalization?.consumedInvocations??0)<invocationLimit(op)
        ?'reserve-dispatch':'stop-and-diagnose',owner:op.owner,round:runner.round,
      divergenceSha256:sha((await readOwnedFile(runner.divergenceFile)).bytes)};
  }
  if(runner?.status==='captured') return {phase:'captured',nextAction:op.owner.preparationRevision===1
      && (op.owner.operation==='VALIDATE_SLICE' && runner.captureClass==='initial-rejection'
        || op.owner.operation==='EXECUTE_SLICE' && runner.captureClass==='findings-rejection')
      ?'blocked':op.record.preparation?.candidateComposition
        && op.record.normalization?.status!=='settled'?'normalize':'publish',owner:op.owner,
    responseSha256:sha((await readOwnedFile(runner.responseFile)).bytes),
    ...(['EXECUTE_SLICE','APPLY_FINDINGS'].includes(op.owner.operation) && recordedTestsFail(runner)
      && runner.round+(op.binding.normalization?.consumedInvocations??0)<invocationLimit(op)
      ?{nextAction:'reserve-dispatch'}:{}),
    ...(['EXECUTE_SLICE','APPLY_FINDINGS'].includes(op.owner.operation) && runner.productDrift
      && runner.resultStatus==='TESTS_PASS' && runner.round===runner.productDrift.sourceRound
      ?{nextAction:'reserve-dispatch'}:{})};
  if(runner?.status==='running') {
    const fence=formalReviewFence(op);
    if(fence&&op.record.interruptedFormalReviewSource) {
      try {
        const reviewId=op.record.interruptedFormalReviewSource.draft.reviewId;
        await ownedIndependentReviewTool(op,reviewId);
        return {phase:op.record.formalCaptureIntent?'independent-review-capture-pending':'independent-review-ready',
          nextAction:'settle-retained-review',reviewId,mayReplay:false};
      } catch(error) {
        return {phase:'review-interrupted',nextAction:'stop-and-diagnose',agentId:runner.agentId,
          round:runner.round,mayReplay:false,reason:error.message};
      }
    }
    if(fence)return {phase:'review-interrupted',nextAction:'stop-and-diagnose',agentId:runner.agentId,round:runner.round,
      evidence:await inspectInterruptedFormalEvidence(op,runner.round),
      reason:'The original formal reviewer is fenced. Preserve its proof and do not replay or use it as a verdict.'};
    // Presence is a routing hint, not verification. Capture authenticates the full source.
    const has=name=>maybe(path.join(op.root,`round-${runner.round}.${name}.json`));
    const captureSource=await has('divergence')?'divergence':await has('observation')?'observation':null;
    const intent=op.record.formalCaptureIntent;
    if(intent) {
      if(intent.format!=='stnl-formal-capture-intent-v1'||intent.operationId!==op.binding.operationId
        ||intent.round!==runner.round||intent.dispatchId!==runner.dispatchId||intent.agentId!==runner.agentId)
        fail('OWNER_MISMATCH','pending formal capture intent differs from current owner');
      const retained=path.join(op.root,`round-${runner.round}.tool-result.json`);
      const hasRetained=await maybe(retained);
      if(hasRetained&&sha((await readOwnedFile(retained)).bytes)!==intent.outputs?.[1])
        fail('OWNER_MISMATCH','retained formal tool result differs from capture intent');
      return {phase:'capture-pending',nextAction:'capture-native',
        agentId:runner.agentId,round:runner.round,captureSource,...(hasRetained?{toolResultFile:retained}:{}),
        reason:'Repeat capture with the same official result after the write obstruction is resolved. Do not run another recipe or reviewer.'};
    }
    if(agentProbe!==null) {
      // The caller's bounded host lookup is advisory. It cannot terminate the
      // owner, authenticate command outputs, or grant another invocation.
      if(!agentProbe || typeof agentProbe!=='object' || Array.isArray(agentProbe)
        || Object.keys(agentProbe).length!==3 || !Object.hasOwn(agentProbe,'agentId')
        || !Object.hasOwn(agentProbe,'status') || !Number.isInteger(agentProbe.round) || !['live','unreachable','ended-without-verdict','verdict-available'].includes(agentProbe.status))
        fail('INVALID_ARGUMENTS','resume requires a bounded lookup of the exact native agent');
      if(agentProbe.agentId!==runner.agentId || agentProbe.round!==runner.round)
        fail('OWNER_MISMATCH','host lookup differs from the current bound agent or round');
      const nextAction={live:'await-same-agent',unreachable:'stop-and-diagnose',
        'ended-without-verdict':'stop-and-diagnose','verdict-available':'capture-native'}[agentProbe.status];
      const reason={
        unreachable:'The bound agent could not be located. Recover its original host context or official result; do not rerun the recipe.',
        'ended-without-verdict':'The host reported no verdict for the bound agent. Recover its authenticated terminal state or official result. Preserve this attempt and its evidence; no replay or PASS is authorized.',
      }[agentProbe.status];
      const evidence=reason&&op.owner.operation==='VALIDATE_SLICE'
        ?await inspectInterruptedFormalEvidence(op,runner.round):null;
      // Pausing the controller is not proof that the worker stopped. Keep
      // ownership and command evidence untouched, even in repeated diagnostics.
      return {phase:reason?'native-diagnosis-required':'running',nextAction,agentId:runner.agentId,round:runner.round,captureSource,
        agentProbeStatus:agentProbe.status,...(reason?{reason,mayReplay:false}:{}),...(evidence?{evidence}:{}),...clarificationSource};
    }
    if(op.owner.operation==='VALIDATE_SLICE'&&await has('verification')) {
      const evidence=await inspectInterruptedFormalEvidence(op,runner.round);
      if(evidence.state==='verification-blocked'||evidence.state==='verification-interrupted')
        return {phase:'verification-stopped',nextAction:'stop-and-diagnose',agentId:runner.agentId,round:runner.round,
          evidence,reason:'The local checks stopped without a complete result. Preserve partial evidence and inspect the exact interruption; do not rerun this attempt.'};
    }
    return {phase:'running',nextAction:'await-same-agent',agentId:runner.agentId,round:runner.round,captureSource,...clarificationSource};
  }
  if(runner?.status==='reserved') {
    const file=suffix=>path.join(op.root,`round-${runner.round}.${suffix}.json`);
    const hasAgent=await maybe(file('agent')),hasClaim=await maybe(file('claim'));
    const state={phase:'dispatch-reserved',nextAction:'bind-same-agent-or-block'};
    if(!hasAgent&&!hasClaim) {
      const owned=op.record.ownedNativeLaunch;
      if(owned?.state==='provider-not-requested')
        return {phase:'owned-dispatch-pending',nextAction:'resume-owned-launch',mayReplay:false};
      if(owned?.state==='provider-request-uncertain')
        return {phase:'owned-dispatch-uncertain',nextAction:'stop-and-diagnose',mayReplay:false,
          reason:'Provider launch intent is sealed. Recover the exact original reviewer; never dispatch again on this owner.'};
      return state;
    }
    if(!hasAgent||!hasClaim) return {...state,nextAction:'stop-and-diagnose',
      reason:'Native identity was only partially written. Preserve this dispatch; do not spawn a replacement.'};
    const [agent,claim]=await Promise.all(['agent','claim'].map(suffix=>readJson(file(suffix))));
    if(typeof agent.agentId!=='string'||!agent.agentId||agent.originFile!==runner.originFile
      ||claim.agentId!==agent.agentId||claim.originFile!==agent.originFile||!same(claim.owner,op.owner))
      return {...state,nextAction:'stop-and-diagnose',reason:'Native identity and claim disagree; preserve this dispatch.'};
    return {...state,agentId:agent.agentId,round:runner.round,
      reason:'Finish the interrupted bind only for the recorded agent; do not spawn or rerun checks.'};
  }
  if(runner?.status==='uncertain') return {phase:'uncertain',nextAction:'stop-and-diagnose'};
  return {phase,nextAction:'reserve-dispatch'};
}

export async function inspect(specPath) {
  try{return (await captureCurrentExecution(specPath)).inspection;}
  catch(error){
    if(error.code!=='CURRENT_FORMAT_REQUIRED')throw error;
    const unactivated=await inspectCurrentExecution(specPath);
    // Report a proven unactivated draft without opening any operation. Keep
    // the existing strict behavior for foreign/absent execution roots.
    if(unactivated.state==='NO_EXECUTION'&&unactivated.executionDraft===true&&unactivated.normalHandoff===null)
      return unactivated;
    throw error;
  }
}

/** Read an authenticated current evidence carrier, never arbitrary filesystem input. */
export async function inspectEvidence({specPath=null,originFile=null,deliveryId,recordId=null,objectId=null}={}) {
  if(Boolean(specPath)===Boolean(originFile) || typeof deliveryId!=='string' || !deliveryId
    || recordId!==null && (typeof recordId!=='string'||!recordId)
    || objectId!==null && (typeof objectId!=='string'||!objectId)
    || recordId!==null && objectId!==null)
    fail('INVALID_ARGUMENTS','select spec or native origin, delivery, and at most one record or object');
  let image;
  if(originFile) {
    const {op,origin}=await opFromOrigin(path.resolve(originFile));
    if(deliveryId!==op.owner.deliveryId)fail('OWNER_MISMATCH','active evidence selection differs from reserved delivery');
    image=await requireA1(op);
    if(!same(image.activation,origin.admission.reservedActivation))
      fail('STALE_BASE','native evidence reservation changed');
  } else image=await quiet(specPath);
  const continuity=parseCurrentJson(Buffer.from(image.files.get('continuity.json')).toString('utf8'));
  const delivery=[...continuity.deliveries,...continuity.completed].find(item=>item.deliveryId===deliveryId);
  if(!delivery)fail('EVIDENCE_SELECTION_NOT_FOUND','delivery is absent from authenticated continuity');
  const evidencePath=delivery.evidence?.path,bytes=image.files.get(evidencePath);
  if(!bytes)fail('EVIDENCE_SELECTION_NOT_FOUND','selected delivery has no current evidence');
  const evidenceBytes=Buffer.from(bytes),bundle=parseCurrentJson(evidenceBytes.toString('utf8'));
  validateCurrentEvidence(bundle);
  if(bundle.deliveryId!==deliveryId || bundle.slice!==delivery.slice)
    fail('EVIDENCE_STALE','evidence selection differs from continuity');
  const records=[...bundle.implementation,...bundle.findingsChecks,...(bundle.validation?[bundle.validation]:[]),...bundle.support];
  const inspected=[...(image.inspection.deliveries??[]),...(image.inspection.completed??[])].find(item=>item.deliveryId===deliveryId);
  const deliveryInspection=Object.fromEntries(['formalStatus','auxiliaryStatus','persistedValidation'].filter(key=>inspected && Object.hasOwn(inspected,key)).map(key=>[key,inspected[key]]));
  const header={format:'stnl-evidence-inspection-v1',activationId:image.activation.activationId,
    deliveryId,slice:delivery.slice,evidencePath,evidenceSha256:sha(evidenceBytes),
    inspectionState:image.inspection.state,deliveryInspection};
  if(recordId!==null) {
    const selected=records.filter(item=>item.id===recordId);
    if(selected.length!==1)fail('EVIDENCE_SELECTION_NOT_FOUND','record ID absent or ambiguous; rejection support has no record ID');
    const item=selected[0];
    if(typeof item.recordUtf8!=='string')fail('RECORD_TEXT_UNAVAILABLE','selected record has no literal text');
    return {...header,selection:'record',recordId,kind:item.kind,origin:item.origin,
      recordSha256:sha(Buffer.from(item.recordUtf8,'utf8')),recordUtf8:item.recordUtf8};
  }
  if(objectId!==null) {
    const item=bundle.objects.find(item=>item.id===objectId);
    if(!item)fail('EVIDENCE_SELECTION_NOT_FOUND','object ID absent from selected evidence');
    return {...header,selection:'object',objectId:item.id,size:Buffer.from(item.bytesBase64,'base64').length,bytesBase64:item.bytesBase64};
  }
  const handoff=image.inspection.normalHandoff,normalization=delivery.normalization,attempt=image.activation.lastAttempt;
  // Report only the settled refusal selected by the current quiet handoff.
  // Admission still belongs to normalizeSuccessor, including native budgets and ownership.
  const successor=!originFile && handoff?.deliveryId===deliveryId && handoff.operation===normalization?.operation
    && normalization.status==='settled' && attempt?.outcome==='rejected'
    && attempt.operationAttemptId===delivery.lastDiagnostic?.operationAttemptId
    ?{operationAttemptId:attempt.operationAttemptId,episodeId:normalization.episodeId,operation:handoff.operation}
    :null;
  return {...header,selection:'index',...(successor?{successor}:{}),records:records.map(item=>({id:item.id??null,kind:item.kind,
    origin:item.origin,...(item.kind==='rejection'?{operationAttemptId:item.operationAttemptId,round:item.round,recordTextAvailable:false}
      :{recordTextAvailable:true,recordSha256:sha(Buffer.from(item.recordUtf8,'utf8')),size:Buffer.byteLength(item.recordUtf8,'utf8')}),
    sources:item.sources})),objects:bundle.objects.map(item=>({id:item.id,size:Buffer.from(item.bytesBase64,'base64').length}))};
}


// A requested operation can recover its *current scope* without treating the
// three control files, Markdown status, or old proof as an approval oracle.
const resumeControls=['activation.json','approved-preparation.json','continuity.json'];
function requestedOperation(slice,operation) {
  if(!/^slice-(?:0[1-9]|[1-9][0-9]+)$/u.test(slice)
    ||!['EXECUTE_SLICE','VALIDATE_SLICE','APPLY_FINDINGS'].includes(operation))
    fail('INVALID_ARGUMENTS','documentary resumption requires an exact EXECUTE_SLICE or VALIDATE_SLICE selection');
}
async function assertDocumentaryQuiet(context,workspace,ignoreRoot=null,publicationMarker=null) {
  if(publicationMarker===null)await assertNoPendingExecutionPublication(workspace);
  const activationFile=path.join(context.logicalExecutionRoot,'activation.json');
  if(await maybe(activationFile)) {
    const activation=await readJson(activationFile);
    // Even an otherwise incomplete activation must never hide a live owner.
    if(!Object.hasOwn(activation,'activeAttempt')||activation.activeAttempt!==null)
      fail('OWNER_ACTIVE','activation ownership is active or unknown; preserve it');
  }
  const location=await namespaceFor(context,{filesystemContext:workspace.filesystemContext??null});
  if(publicationMarker!==null) {
    const record=await readJson(publicationMarker);
    const activePath=path.join(location.namespace,`.stnl-execution-publication-${record.allocationId}.json`);
    const archivePath=path.join(record.retentionRoot??'','publication.json');
    if(record.currentResumption!==true||record.owner!==null||record.executionRoot!==context.logicalExecutionRoot
      ||publicationMarker!==activePath&&publicationMarker!==archivePath||path.dirname(record.retentionRoot)!==location.namespace)
      fail('OWNER_MISMATCH','own documentary publication marker does not bind this namespace');
  }
  if(location.exists) {
    if(publicationMarker!==null&&(await fs.readdir(location.namespace)).some(name=>name.startsWith('.stnl-execution-publication-')&&path.join(location.namespace,name)!==publicationMarker))fail('OWNER_ACTIVE','another publication is pending');
    const registry=await registryAt(location,context.logicalExecutionRoot);
    if(registry.operations.length)fail('OWNER_ACTIVE','an operation or cleanup remains pending');
    // No recovery owner is taken over, even after a restart or host change.
    for(const name of await fs.readdir(location.namespace))if(name.startsWith('documentary-')&&path.join(location.namespace,name)!==ignoreRoot) {
      const owner=await readJson(path.join(location.namespace,name,'owner.json'));
      if(owner.phase!=='completed')fail('OWNER_ACTIVE','documentary operation is active or uncertain');
    }
  }
}
async function documentaryRelocation(context,source) {
  const files=new Map();for(const entry of source.files)if(entry.type==='file')
    files.set(entry.path,(await readOwnedFile(path.join(context.logicalExecutionRoot,entry.path))).bytes);
  const activationBytes=files.get('activation.json');if(!activationBytes)return null;files.delete('activation.json');
  // This proves only internal integrity and a different recorded location. It
  // does not make any old check current or authorize takeover of an owner.
  const checked=validateCurrentImage({activationBytes,files});
  if(checked.activation.activeAttempt!==null)fail('OWNER_ACTIVE','copied activation still owns an operation');
  let relocated=null;
  for(const current of [...checked.continuity.deliveries,...checked.continuity.completed]) {
    if(!current.evidence)continue;
    const bundle=parseCurrentJson(Buffer.from(files.get(current.evidence.path)).toString('utf8'));
    const record=bundle.validation??bundle.findingsChecks.at(-1)??bundle.implementation.at(-1);
    if(!record)continue;
    const object=bundle.objects.find(item=>item.id===record.sources.origin);
    const capsule=parseCurrentJson(Buffer.from(object.bytesBase64,'base64').toString('utf8'));
    const origin=parseCurrentJson(capsule.originUtf8);
    if(typeof origin.workspace!=='string'||typeof origin.specPath!=='string'||!path.isAbsolute(origin.workspace)||!path.isAbsolute(origin.specPath))return null;
    if(origin.workspace===context.productRoot)continue;
    const relative=path.relative(origin.workspace,origin.specPath);
    if(relative.startsWith('..')||path.isAbsolute(relative)||relative!==path.relative(context.productRoot,context.logicalAuthorityPath))return null;
    if(relocated!==null&&relocated!==origin.workspace)return null;
    relocated=origin.workspace;
  }
  return relocated;
}

async function documentaryScope({specPath,slice,operation}) {
  requestedOperation(slice,operation);
  if(operation==='APPLY_FINDINGS')fail('EVIDENCE_INCOMPLETE','missing controls cannot restore findings authority; request a new validation first');
  const {workspace:resolved,context}=await resolveCurrentExecutionContext(specPath);
  const workspace=executionWorkspaceFromContext(context,resolved);
  await assertDocumentaryQuiet(context,workspace);
  const source=await captureExecutionTree(context.logicalExecutionRoot);
  if(!source)fail('CURRENT_FORMAT_REQUIRED','documentary resumption requires the existing Plan and Tasks');
  const artifacts=new Map();
  for(const entry of source.files)if(entry.type==='file'&&/^(?:plan|tasks)\.md$|^(?:plans|tasks)\/slice-[0-9]{2,}\.md$/u.test(entry.path))
    artifacts.set(entry.path,(await readOwnedFile(path.join(context.logicalExecutionRoot,entry.path))).bytes);
  const requirementsAuthority='sha256:'+await computeRequirementsAuthority(specPath);
  const restored=restoreDocumentaryPreparationArtifacts({context,requirementsAuthority,artifacts});
  artifacts.clear();for(const [name,bytes] of restored)artifacts.set(name,bytes);
  const authority=projectDocumentaryPreparation({context,requirementsAuthority,artifacts});
  const selected=authority.deliveries.find(item=>item.slice===slice);
  if(!selected)fail('INVALID_ARGUMENTS','requested slice is absent from current documentary scope');
  const byId=new Map(authority.normativeProjection.deliveries.map(item=>[item.deliveryId,item]));
  const needed=new Set();
  function include(id) {if(needed.has(id))return;for(const dep of byId.get(id).dependencies)include(dep);needed.add(id);}
  include(selected.deliveryId);
  const deliveries=authority.deliveries.filter(item=>needed.has(item.deliveryId));
  const scopedAuthority={...authority,deliveries};
  const preflight=await preflightCurrentPreparationPaths({context,authority:scopedAuthority,artifacts});
  if(!same(source,await captureExecutionTree(context.logicalExecutionRoot))
    ||requirementsAuthority!=='sha256:'+await computeRequirementsAuthority(specPath))
    fail('STALE_BASE','documentary source changed during inspection');
  const missingControls=resumeControls.filter(name=>!source.files.some(entry=>entry.path===name));
  const relocatedFrom=missingControls.length?null:await documentaryRelocation(context,source);
  if(!missingControls.length&&relocatedFrom===null)fail('CURRENT_FORMAT_REQUIRED','an integral local context must use its normal admission');
  const basis={format:'stnl-documentary-operation-v1',operation,slice,
    requirementsAuthority,artifactHashes:authority.artifactHashes,
    sourceFiles:source.files,observations:preflight.observations,
    historicalBudget:'unknown',historicalProof:'unverified',historicalApproval:'unverified',
    newAttemptLimit:1,deliveries:deliveries.map(item=>({slice:item.slice,deliveryId:item.deliveryId})),
    missingControls,...(relocatedFrom===null?{}:{relocatedFrom})};
  // This hash deliberately excludes physical paths/inodes/hostname. New checks
  // still fingerprint the actual local executable/environment and product.
  const decisionSha256=sha(json(basis));
  return {workspace,context,authority,artifacts,source,basis,decisionSha256};
}
export async function inspectRequestedOperation({specPath,slice,operation,requestId=null,terminal=false}) {
  requestedOperation(slice,operation);
  const {context}=await resolveCurrentExecutionContext(specPath);
  const present=await Promise.all(resumeControls.map(name=>maybe(path.join(context.logicalExecutionRoot,name))));
  if(present.every(Boolean)) {
    // Integral current state keeps the original strict semantics and results.
    let current;
    try {current=await quiet(specPath,slice);}
    catch(error) {
      await assertDocumentaryQuiet(context,executionWorkspaceFromContext(context));
      const source=await captureExecutionTree(context.logicalExecutionRoot);
      if(source===null||await documentaryRelocation(context,source)===null)throw error;
      const scope=await documentaryScope({specPath,slice,operation});
      return {mode:'documentary-resumption',...scope.basis,decisionSha256:scope.decisionSha256,nextAction:'prepare-documentary-resumption',formalStatus:'not-established'};
    }
    const provenance=resumptionOf(current);
    return {mode:'current',inspection:current.inspection,...(provenance&&current.inspection.normalHandoff
      ?{documentaryRequest:documentaryDecision(current,{requestId:requestId??provenance.decisionSha256,requestedSlice:slice,requestedOperation:operation,terminal})}:{})};
  }
  const scope=await documentaryScope({specPath,slice,operation});
  return {mode:'documentary-resumption',...scope.basis,decisionSha256:scope.decisionSha256,
    nextAction:'prepare-documentary-resumption',formalStatus:'not-established'};
}
// Normalization creates NEW carriers for a new locally reviewed context. The
// old tree is retained byte-for-byte by publication, never edited in place.
function resumedCarriers(artifacts) {
  const result=new Map();
  const section=(text,name,body)=>text.replace(new RegExp('(^## '+name+'\\r?\\n)[\\s\\S]*?(?=^## |$(?![\\s\\S]))','mu'),'$1\n'+body+'\n\n');
  for(const [name,bytes] of artifacts) {
    let text=Buffer.from(bytes).toString('utf8');
    if(!/^status: ready$/mu.test(text))fail('RESUMPTION_DECISION_REQUIRED','a draft document requires a current scope decision before admission');
    text=text.replace(/^- Plan revision: .+$/gmu,'- Plan revision: 1').replace(/^- Local revision: .+$/gmu,'- Local revision: 1');
    if(name==='tasks.md')text=text.split('\n').map(line=>{
      if(!/^\| \[[ x]\] \|/u.test(line))return line;
      const cols=line.split('|');cols[1]=' [ ] ';cols[6]=' pending ';cols[7]=' pending ';return cols.join('|');
    }).join('\n');
    if(/^tasks\//u.test(name)) {
      const checklist=/^## Checklist\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/mu.exec(text);
      if(!checklist)fail('INVALID_CURRENT_IMAGE','Task checklist missing');
      text=section(text,'Checklist',checklist[1].trim().replace(/^- \[x\]/gmu,'- [ ]'));
      text=section(text,'Continuity','- Current validation: unvalidated\n- Current evidence: none\n- Current action: implement approved delivery');
      for(const name of ['Operational Changes','Scope Expansion','Prior Validation Overlap','Divergences','Delegation Blocker',
        'Implementation Test Evidence','Findings Test Evidence','Validation Attempts','Validation Findings','Corrections Applied','Effective Validation Base'])
        text=section(text,name,'- none');
      for(const name of ['Changed Areas','Diff Summary','Final Result'])text=section(text,name,'- pending');
    }
    result.set(name,Buffer.from(text));
  }
  return result;
}
export async function prepareDocumentaryResumption({specPath,slice,operation,expectedDecisionSha256}) {
  const scope=await documentaryScope({specPath,slice,operation});
  if(!scope.basis.missingControls.length&&!scope.basis.relocatedFrom)fail('CURRENT_FORMAT_REQUIRED','the integral controller must retain its normal admission');
  if(scope.decisionSha256!==expectedDecisionSha256)fail('STALE_APPROVAL','documentary decision differs; inspect current scope');
  // The first supported ingress keeps every documentary delivery and lets the
  // existing dependency/serial admission select the first new proof.
  const artifacts=resumedCarriers(scope.artifacts);
  const authority=projectInitialPreparation({context:scope.context,requirementsAuthority:scope.basis.requirementsAuthority,artifacts});
  const location=await namespaceFor(scope.context,{create:true,filesystemContext:scope.workspace.filesystemContext??null});
  return withExecutionPublicationLock(scope.workspace,async()=>{
    await assertDocumentaryQuiet(scope.context,scope.workspace);
    if(!same(scope.source,await captureExecutionTree(scope.context.logicalExecutionRoot)))fail('STALE_BASE','documentary tree changed');
    const root=await fs.mkdtemp(path.join(location.namespace,'documentary-preparation-'));
    const candidate=path.join(root,'candidate'),token=randomUUID();await fs.mkdir(candidate,{mode:0o700});
    const resumption={format:'stnl-documentary-resumption-v1',sourceSha256:sha(json(scope.source.files)),
      decisionSha256:scope.decisionSha256,operation,slice,historicalBudget:'unknown',historicalProof:'unverified',historicalApproval:'unverified',newAttemptLimit:1};
    await put(path.join(root,'owner.json'),{format:'stnl-documentary-preparation-v1',phase:'awaiting-review',token,
      specPath:scope.context.logicalAuthorityPath,source:scope.source,decisionBasis:scope.basis,resumption,artifactHashes:authority.artifactHashes});
    for(const [name,bytes] of artifacts) {const target=path.join(candidate,name);await fs.mkdir(path.dirname(target),{recursive:true});await writeNew(target,bytes,0o644);}
    return {status:'AWAITING_CURRENT_REVIEW',candidateExecutionRoot:candidate,authority,resumption,
      handle:{format:'stnl-documentary-preparation-handle-v1',specPath:scope.context.logicalAuthorityPath,root,token},
      nextAction:'install-documentary-resumption',historicalApproval:'unverified'};
  });
}
export async function installDocumentaryResumption({handle,review,checkpoint=null}) {
  if(handle?.format!=='stnl-documentary-preparation-handle-v1')fail('OWNER_MISMATCH','invalid documentary preparation handle');
  const {workspace:resolved,context}=await resolveCurrentExecutionContext(handle.specPath);
  const workspace=executionWorkspaceFromContext(context,resolved),location=await namespaceFor(context);
  if(path.dirname(handle.root)!==location.namespace||!path.basename(handle.root).startsWith('documentary-preparation-'))
    fail('OWNER_MISMATCH','documentary preparation belongs to another namespace');
  const ownerFile=path.join(handle.root,'owner.json'),owner=await readJson(ownerFile);
  if(owner.format!=='stnl-documentary-preparation-v1'||owner.token!==handle.token||owner.specPath!==context.logicalAuthorityPath||owner.phase!=='awaiting-review')
    fail('OWNER_MISMATCH','documentary preparation is not awaiting this current review');
  if(owner.resumption.sourceSha256!==sha(json(owner.source.files))||owner.resumption.decisionSha256!==sha(json(owner.decisionBasis))
    ||!same(owner.source.files,owner.decisionBasis.sourceFiles)||owner.resumption.slice!==owner.decisionBasis.slice||owner.resumption.operation!==owner.decisionBasis.operation)
    fail('STALE_APPROVAL','new decision is not bound to its retained documentary source');
  await assertDocumentaryQuiet(context,workspace,handle.root);
  const candidate=path.join(handle.root,'candidate'),artifacts=new Map();
  for(const item of owner.artifactHashes) {
    const bytes=(await readOwnedFile(path.join(candidate,item.path))).bytes;
    if(sha(bytes)!==item.sha256)fail('STALE_APPROVAL','new documentary carriers changed before review publication');
    artifacts.set(item.path,bytes);
  }
  const requirementsAuthority='sha256:'+await computeRequirementsAuthority(handle.specPath);
  const approved=approveInitialPreparation({context,requirementsAuthority,artifacts,review});
  // The caller supplies a real current review. Neither historical JSON nor a
  // Markdown "approved" label manufactures this decision.
  approved.snapshot.resumption=owner.resumption;
  const snapshotBytes=json(approved.snapshot);
  const prepared=validateCurrentPreparation({context,requirementsAuthority,snapshotBytes,artifacts});
  const observed=await preflightCurrentPreparationPaths({context,authority:approved.authority,artifacts});
  const snapshot=approved.snapshot;
  const continuity={format:'stnl-delivery-continuity-v2',nextSliceOrdinal:Number(snapshot.deliveries.at(-1).slice.slice(6))+1,
    deliveries:snapshot.deliveries.map((item,index)=>({slice:item.slice,deliveryId:item.deliveryId,localRevision:1,
      authoritySha256:item.review.authoritySha256,validation:'unvalidated',evidence:null,
      counters:{implementationChecks:0,findingsChecks:0,validationAttempts:0,findings:0},baseline:observed.observations[index].manifest,
      normalization:null,lastDiagnostic:null})),completed:[]};
  const files=new Map([...artifacts,['approved-preparation.json',snapshotBytes],['continuity.json',json(continuity)]]);
  validateCurrentCandidate({files});
  for(const name of ['approved-preparation.json','continuity.json']) {
    const target=path.join(candidate,name);
    if(await maybe(target)) {if(!(await readOwnedFile(target)).bytes.equals(files.get(name)))fail('STALE_APPROVAL','generated resumed candidate differs');}
    else await writeNew(target,files.get(name),0o644);
  }
  const recheck=async()=>{
    if(requirementsAuthority!=='sha256:'+await computeRequirementsAuthority(handle.specPath))fail('REQUIREMENTS_CHANGED','requirements changed before resumption');
    const now=await preflightCurrentPreparationPaths({context,authority:approved.authority,artifacts});
    if(!same(now.observations,observed.observations))fail('EVIDENCE_STALE','product changed before new local admission');
  };
  const publication=await publishExecutionUpdate({workspace,candidateExecutionRoot:candidate,expectedTree:owner.source,
    expectedActivationId:null,currentResumption:true,checkpoint,
    readActivated:async()=>{const image=await quiet(handle.specPath);return {activation:image.activation};},
    authorizeDiff:recheck,
    assertResumptionQuiet:({marker})=>assertDocumentaryQuiet(context,workspace,handle.root,marker),
    recheckRequirements:recheck,recheckProducts:recheck,
    validateCandidate:async stage=>{
      const tree=await captureExecutionTree(stage);
      if(tree.files.filter(item=>item.type==='file').length!==files.size)fail('STALE_APPROVAL','resumed candidate layout changed');
      for(const [name,bytes] of files)if(!(await readOwnedFile(path.join(stage,name))).bytes.equals(bytes))fail('STALE_APPROVAL','resumed candidate changed');
      return {preparationRevision:1,requirementsAuthority,normativeSha256:snapshot.normativeSha256};
    }});
  await persistAllocation(ownerFile,{...owner,phase:'completed',publication});
  return {...publication,inspection:await inspect(handle.specPath),resumption:owner.resumption,nextAction:'begin'};
}

export async function recoverDocumentaryResumption({handle,allocation,checkpoint=null}) {
  if(handle?.format!=='stnl-documentary-preparation-handle-v1')fail('OWNER_MISMATCH','invalid documentary preparation handle');
  const {workspace:resolved,context}=await resolveCurrentExecutionContext(handle.specPath);
  const workspace=executionWorkspaceFromContext(context,resolved),location=await namespaceFor(context);
  if(path.dirname(handle.root)!==location.namespace||!path.basename(handle.root).startsWith('documentary-preparation-'))
    fail('OWNER_MISMATCH','documentary recovery belongs to another namespace');
  const ownerFile=path.join(handle.root,'owner.json'),owner=await readJson(ownerFile);
  let recordPath=allocation;
  if(!await maybe(recordPath)) {
    const match=/^\.stnl-execution-publication-([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.json$/u.exec(path.basename(recordPath));
    if(path.dirname(recordPath)!==location.namespace||!match)fail('OWNER_MISMATCH','documentary recovery marker is absent');
    recordPath=path.join(location.namespace,`.stnl-execution-backup-${match[1]}`,'publication.json');
  }
  const record=await readJson(recordPath);
  if(owner.token!==handle.token||owner.specPath!==context.logicalAuthorityPath||record.candidate!==path.join(handle.root,'candidate')
    ||!isDeepStrictEqual(record.expectedTree,owner.source))fail('OWNER_MISMATCH','documentary recovery differs from admitted source and candidate');
  const result=await recoverDocumentaryResumptionPublication({workspace,marker:allocation,checkpoint,
    readActivated:async()=>{const image=await quiet(handle.specPath);return {activation:image.activation};},
    validateInstalledActivation:validateCurrentActivation,
    assertResumptionQuiet:({marker})=>assertDocumentaryQuiet(context,workspace,handle.root,marker)});
  await persistAllocation(ownerFile,{...owner,phase:'completed',publication:result});
  return result;
}

async function finalQaTestedWork(current) {
  const {stdout}=await run('git',['-C',current.context.productRoot,'rev-parse','--show-toplevel','HEAD'],{timeout:10000,maxBuffer:16384});
  const [repository,revision]=stdout.trimEnd().split('\n');
  if(repository!==current.context.productRoot||!/^[0-9a-f]{40,64}$/u.test(revision))
    fail('EVIDENCE_STALE','final QA repository or revision is unavailable');
  const observed=[...current.observedByDelivery].map(([id,value])=>[id,currentEvidenceValueSha256(value.manifest)]);
  if(!observed.length)fail('EVIDENCE_STALE','final QA has no observable approved work');
  const approvedWork=current.activation.normativeSha256;
  const preparation=parseCurrentJson(Buffer.from(current.files.get('approved-preparation.json')).toString('utf8'));
  const companionGit=async(root,args)=>(await run('/usr/bin/git',['--no-optional-locks','--literal-pathspecs',
    '-c','protocol.allow=never','-c','core.hooksPath=/dev/null','-C',root,...args],
    {encoding:'buffer',timeout:6000,maxBuffer:2*1024*1024+4096,env:{PATH:'/usr/bin:/bin',LC_ALL:'C',
      GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_NO_REPLACE_OBJECTS:'1',
      GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}})).stdout;
  const work=await captureFinalQaCompanions(repository,readFinalQaCompanions(preparation),approvedWork,companionGit);
  if(work.length) {
    const {stdout:again}=await run('git',['-C',repository,'rev-parse','--verify','HEAD^{commit}'],{timeout:10000,maxBuffer:16384});
    if(again.trim()!==revision)fail('EVIDENCE_STALE','Primary repository changed while observing companion work');
  }
  return [{repository,revision,approvedWork,inputs:observed},...work];
}

function validFinalQaRepairPath(file) {
  return typeof file==='string'&&file.length>0&&file.length<=512
    &&!/[\\:\x00-\x1f\x7f]/u.test(file)
    &&file.split('/').every(segment=>segment&&segment!=='.'&&segment!=='..'
      &&!['.git','.agents','.codex','.claude'].includes(segment.toLowerCase()));
}
function approvedFinalQaCases(image) {
  const preparation=parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'));
  return resolveFinalQaSelectors(preparation).map(({item,member,delivery,repairDeclared,manual,builtin})=>{
    if(builtin)return {...byteQaSelector({item,member}),byteQa:true};
    if(manual)return {scenario:item.scenario,criterion:item.criterion,manual:true};
    const {resolved,areas,inputs}=verifyWorkObservation('initial-implementation',{context:image.context,delivery,slice:member.slice});
    const observed=image.observedByDelivery.get(member.deliveryId)?.manifest.entries??[];
    const approvedInputs=new Set(inputs.map(ref=>ref.path));
    const permitted=file=>areas.some(area=>area.kind==='file'&&file===area.path
      ||area.kind==='directory'&&file.startsWith(area.path+'/'));
    const check=resolved.checks.find(entry=>entry.id===item.check);
    const recipePaths=new Set(resolved.checks.flatMap(command=>[command.executable,...command.args]
      .filter(value=>!value.startsWith('-'))
      .map(value=>path.relative(image.context.productRoot,path.resolve(command.cwd,value)).split(path.sep).join('/'))));
    const repairFiles=repairDeclared?item.repairFiles:[];
    if(!Array.isArray(repairFiles)||repairFiles.length>(repairDeclared?8:0)
      ||repairDeclared&&!repairFiles.length
      ||new Set(repairFiles).size!==repairFiles.length
      ||repairFiles.some(file=>!validFinalQaRepairPath(file)||!permitted(file)||approvedInputs.has(file)
        ||recipePaths.has(file)
        ||!observed.some(entry=>entry.path===file&&entry.kind==='file')))
      fail('INVALID_ARGUMENTS','final QA repair paths must identify existing approved output files, not test entry points or protected inputs');
    if(!check)fail('INVALID_ARGUMENTS','Final QA check is missing from the resolved recipe');
    return {scenario:item.scenario,criterion:item.criterion,deliveryId:member.deliveryId,repairFiles,verification:{...resolved,checks:[check]}};
  });
}

async function existingByteQaMatches(args,cases,names){
  for(const name of names.filter(name=>/^TR-[0-9]{3,}\.bytes\.json$/u.test(name))){
    const own=cases.find(item=>item.byteQa&&byteQaFilename(item.scenario)===name);
    if(!own)return false;
    const prior=await readByteQa({...args,selector:byteQaSelector({item:own,member:own})});
    if(!['observed','failed'].includes(prior.status))return false;
  }
  return true;
}

// A typed original must be established on the first stable QA basis.
async function mayStartOriginalFinalQa(location,args,cases){
  const {directory,work}=args;
  const names=await fs.readdir(location.namespace);
  if(names.some(name=>/^(?:final-qa-(?:repair|review)-|\.sentinel-repair-)/u.test(name)))return false;
  const receipts=await fs.readdir(directory);
  if(!await existingByteQaMatches(args,cases,receipts))return false;
  for(const name of receipts){
    if(/^TR-[0-9]{3,}\.bytes\.json$/u.test(name))continue;
    if(!/^TR-[0-9]{3,}\.json$/u.test(name))return false;
    // A Final QA recipe has one check. Its two 4 MiB streams can expand
    // up to sixfold in JSON; reuse the receipt without a smaller read cap.
    const prior=parseCurrentJson((await readBoundedOwnedFile(path.join(directory,name),64*1024*1024)).bytes.toString('utf8'));
    const binding=prior.executionContext?.invocation?.binding;
    if(prior.format!=='stnl-runner-execution-v2'||prior.status!=='completed'
      ||binding?.purpose!=='approved-final-qa'||binding.scenario+'.json'!==name||!same(binding.testedWork,work))return false;
  }
  return true;
}
// Final QA is a separate continuation of the completed approved plan. It
// selects only existing reviewed checks, not commands from the caller/Runbook.
export async function continueFinalQa(specPath,{readOnly=false}={}) {
  const image=await quiet(specPath);
  if(image.inspection.state!=='COMPLETE'||image.activation.activeAttempt!==null)
    return {state:'PENDING',reason:'FINAL_PASS_REQUIRED',checks:[]};
  const cases=approvedFinalQaCases(image);
  if(!cases.length)return {state:'NOT_PLANNED',checks:[]};
  const repairSources=cases.filter(item=>item.repairFiles?.length);
  const preparation=parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'));
  const multi=readFinalQaCompanions(preparation).length>0;
  if(hasUntrustedGitAuthorityOverride(process.env))
    fail('TEMP_ROOT_UNPROVEN','Git repository/index/configuration overrides are not accepted. Retry this same worktree from a fresh trusted project terminal that does not inject Git overrides; if the host adds them again, contact its operator. Do not change global Git settings.');
  const unavailable=()=>({...(readOnly?{format:'stnl-final-qa-report-v1'}:{}),state:'QA_UNRESOLVED',
    reason:'FINAL_QA_REPOSITORY_UNPROVEN',checks:[]});
  let pinned=null;
  if(multi){
    try{pinned=await finalQaTestedWork(image);}catch{return unavailable();}
  }
  const location=await namespaceFor(image.context,{create:!readOnly});
  const workspace=executionWorkspaceFromContext(image.context,{filesystemContext:location.filesystemContext});
  await assertNoPendingExecutionPublication(workspace);
  const directory=path.join(location.namespace,'final-qa-v1');
  if(!readOnly) {try {await fs.mkdir(directory,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}}
  const directoryIdentity=await maybe(directory)?identity(await realDirectory(directory)):null;
  const hasByteQa=cases.some(item=>item.byteQa);
  const testedWork=readOnly||hasByteQa?(pinned??await finalQaTestedWork(image)):null;
  const results=[];
  for(const item of cases){
    const {scenario,criterion}=item;
    let {verification}=item;
    if(item.manual){results.push({scenario,criterion,status:'pending',reason:'MANUAL_QA_REQUIRED',...(readOnly?{testedWork}:{})});continue;}
    if(readOnly&&!directoryIdentity){results.push({scenario,criterion,status:'pending',reason:'FINAL_QA_NOT_RUN',testedWork});continue;}
    const work=testedWork??pinned??await finalQaTestedWork(image);
    if(item.byteQa){
      const selector=byteQaSelector({item,member:item});
      const args={directory,image,activation:image.activation,work,selector};
      let result=await readByteQa(args,repairSources);
      if(!readOnly&&result.reason==='FINAL_QA_NOT_RUN'){
        result=await withExecutionPublicationLock(workspace,async()=>{
          const assertCurrent=async()=>{
            await assertNoPendingExecutionPublication(workspace);
            const active=await quiet(specPath);
            const found=await namespaceFor(active.context,{filesystemContext:location.filesystemContext});
            if(!same(found.filesystemBinding,location.filesystemBinding)
              ||!same(identity(await realDirectory(directory)),directoryIdentity)
              ||active.inspection.state!=='COMPLETE'||active.activation.activeAttempt!==null
              ||!same(active.activationBytes,image.activationBytes)||!same(await finalQaTestedWork(active),work))
              fail('EVIDENCE_STALE','Final QA byte input changed');
          };
          try{
            await assertCurrent();
            const latest=await readByteQa(args,repairSources);
            if(latest.reason!=='FINAL_QA_NOT_RUN')return latest;
            if(!await mayStartOriginalFinalQa(location,args,cases))
              return {status:'pending',reason:'FINAL_QA_BYTE_ORIGINAL_REQUIRED'};
            const observation=await observeByteQa(args);
            if(!observation||json(observation).length>4*1024*1024)return {status:'pending',reason:'FINAL_QA_BYTE_INPUT_UNPROVEN'};
            await assertCurrent();
            if(!await mayStartOriginalFinalQa(location,args,cases))
              return {status:'pending',reason:'FINAL_QA_BYTE_ORIGINAL_REQUIRED'};
            await put(path.join(directory,byteQaFilename(scenario)),observation);
            return readByteQa(args,repairSources);
          }catch{return {status:'pending',reason:'FINAL_QA_BYTE_INPUT_UNPROVEN'};}
        });
      }
      results.push({scenario,criterion,...result,testedWork:work});
      continue;
    }
    if(multi){
      try{verification=await restrictFinalQaVerification({verification,primary:image.context.productRoot,
        entries:image.observedByDelivery.get(item.deliveryId)?.manifest.entries??[],companions:work.slice(1),nodeExecutable:process.execPath});}
      catch{results.push({scenario,criterion,status:'pending',reason:'FINAL_QA_REPOSITORY_UNPROVEN',...(readOnly?{testedWork}:{})});continue;}
    }
    const successor=await deriveFinalQaSuccessor({directory,image,activation:image.activation,scenario,criterion,work},repairSources);
    if(successor) {
      try {assertCompletedRunnerReceipt(successor.prior,{verification,outputFile:successor.priorFile,
        invocationBinding:successor.priorBinding,workState:successor.priorBinding.testedWork});
        if(successor.repair) {
          const repair=successor.repair;
          assertCompletedRunnerReceipt(repair.prior,{verification:repair.source.verification,outputFile:repair.priorFile,
            invocationBinding:repair.priorBinding,workState:repair.priorBinding.testedWork});
        }
      }
      catch {results.push({scenario,criterion,status:'pending',reason:'FINAL_QA_RECEIPT_UNRESOLVED',...(readOnly?{testedWork}:{})});continue;}
    }
    const receipt=successor?.receipt??path.join(directory,scenario+'.json');
    const result=await continueFinalQaCheck({
      outputFile:receipt,readOnly,restrictedNode:multi,
      // Only fence the executable start, never the duration of the check.
      // Both producers settle their initial basis under the same lease.
      ...(hasByteQa?{startGuard:action=>withExecutionPublicationLock(workspace,async()=>{
        if(!successor&&!await mayStartOriginalFinalQa(location,{directory,image,activation:image.activation,work},cases))
          fail('EVIDENCE_STALE','Existing Final QA receipt pins another QA basis');
        return action();
      })}:{}),
      async readAdmission(){
        await assertNoPendingExecutionPublication(workspace);
        const current=await quiet(specPath);
        const found=await namespaceFor(current.context,{filesystemContext:location.filesystemContext});
        if(!same(found.filesystemBinding,location.filesystemBinding)||!same(identity(await realDirectory(directory)),directoryIdentity))
          fail('OWNER_UNCERTAIN','final QA receipt directory changed');
        if(current.inspection.state!=='COMPLETE'||current.activation.activeAttempt!==null
          ||!same(current.activationBytes,image.activationBytes))return {state:'PENDING'};
        let now;
        try{now=await finalQaTestedWork(current);}
        catch(error){if(multi)return {state:'PENDING',reason:'FINAL_QA_REPOSITORY_UNPROVEN'};throw error;}
        if(pinned&&!same(now,pinned))return {state:'PENDING',reason:'FINAL_QA_REPOSITORY_UNPROVEN'};
        if(hasByteQa&&!same(now,work))return {state:'PENDING',reason:'FINAL_QA_WORK_CHANGED'};
        if(successor) {
          const currentSuccessor=await deriveFinalQaSuccessor({directory,image:current,activation:current.activation,scenario,criterion,work:now},repairSources);
          if(currentSuccessor?.receipt!==receipt||!same(now,work))return {state:'PENDING'};
        }
        return {state:'COMPLETE',coveredByApprovedPlan:true,scenario,criterion,verification,testedWork:now};
      },
    });
    if(result.status!=='observed'){results.push({scenario,criterion,status:'pending',reason:result.reason,...(readOnly?{testedWork}:{})});continue;}
    const exit=result.observation.checks[0].exit;
    results.push({scenario,criterion,exit,status:exit===0?'observed':'failed',receipt,
      testedWork:result.observation.executionContext.invocation.binding.testedWork,
      ...(readOnly?{receiptSha256:currentEvidenceValueSha256(result.observation)}:{})});
  }
  if(readOnly||hasByteQa){
    const current=await quiet(specPath);
    const found=await namespaceFor(current.context,{filesystemContext:location.filesystemContext});
    let currentWork;
    try{currentWork=await finalQaTestedWork(current);}catch(error){if(multi)return unavailable();throw error;}
    if(current.inspection.state!=='COMPLETE'||!same(current.activationBytes,image.activationBytes)
      ||!same(found.filesystemBinding,location.filesystemBinding)
      ||!same(currentWork,testedWork))
      return {state:'QA_UNRESOLVED',reason:'FINAL_QA_WORK_CHANGED',checks:[]};
  }
  return {...(readOnly?{format:'stnl-final-qa-report-v1'}:{}),state:results.some(result=>!['observed','reused'].includes(result.status))?'QA_UNRESOLVED':'QA_OBSERVED',checks:results};
}

// Read-only source for a later repair decision. A nonzero exit proves an
// observed check failure, not a product diagnosis or permission to edit.
export async function inspectFinalQaFailure(specPath, scenario) {
  if(!/^TR-[0-9]{3,}$/u.test(scenario))fail('INVALID_ARGUMENTS','invalid final QA scenario');
  const unavailable=reason=>({state:'NO_REPAIR_SOURCE',reason,scenario});
  const before=await quiet(specPath);
  if(before.inspection.state!=='COMPLETE'||before.activation.activeAttempt!==null)
    return unavailable('FINAL_PASS_REQUIRED');
  const report=await continueFinalQa(specPath,{readOnly:true});
  const checked=report.checks.find(item=>item.scenario===scenario);
  if(!checked)return unavailable(report.reason??'FINAL_QA_SCENARIO_NOT_PLANNED');
  if(checked.status!=='failed'||!Number.isInteger(checked.exit)||checked.exit===0
    ||!/^sha256:[a-f0-9]{64}$/u.test(checked.receiptSha256??''))
    return unavailable(checked.reason??'FINAL_QA_CHECK_DID_NOT_FAIL');
  const after=await quiet(specPath);
  if(after.inspection.state!=='COMPLETE'||!same(after.activationBytes,before.activationBytes)
    ||!isDeepStrictEqual(after.observedByDelivery,before.observedByDelivery)
    ||!same(await finalQaTestedWork(after),checked.testedWork))
    return unavailable('FINAL_QA_WORK_CHANGED');
  return {state:'FAILED_CHECK_REQUIRES_TRIAGE',scenario,criterion:checked.criterion,
    exit:checked.exit,receiptSha256:checked.receiptSha256,
    activationId:after.activation.activationId,testedWork:checked.testedWork};
}

// This preflight binds a proposed path set to an exact approved failure and
// does not produce a write handoff. Publication still requires its own
// transaction, independent review, and an identical verified preimage.
export async function preflightFinalQaRepair(specPath, scenario, requestedFiles) {
  const unavailable=reason=>({state:'REPAIR_NOT_ELIGIBLE',reason,scenario});
  if(!Array.isArray(requestedFiles)||!requestedFiles.length||requestedFiles.length>8
    ||new Set(requestedFiles).size!==requestedFiles.length||requestedFiles.some(file=>!validFinalQaRepairPath(file)))
    return unavailable('REPAIR_PATHS_INVALID');
  const failed=await inspectFinalQaFailure(specPath,scenario);
  if(failed.state!=='FAILED_CHECK_REQUIRES_TRIAGE')return unavailable(failed.reason);
  const image=await quiet(specPath);
  if(image.inspection.state!=='COMPLETE'||image.activation.activeAttempt!==null
    ||image.activation.activationId!==failed.activationId||!same(await finalQaTestedWork(image),failed.testedWork))
    return unavailable('FINAL_QA_WORK_CHANGED');
  const cases=approvedFinalQaCases(image);
  const approved=cases.find(item=>item.scenario===scenario);
  if(!approved?.repairFiles?.length)return unavailable('REPAIR_NOT_APPROVED_IN_PLAN');
  // Do not create a repair owner that would strand a typed original which
  // has not yet concluded on this QA basis (for example after interruption).
  if(cases.some(item=>item.byteQa)){
    const location=await namespaceFor(image.context,{create:false});
    const directory=path.join(location.namespace,'final-qa-v1');
    for(const item of cases.filter(item=>item.byteQa)){
      const result=await readByteQa({directory,image,activation:image.activation,work:failed.testedWork,
        selector:byteQaSelector({item,member:item})});
      if(!['observed','failed'].includes(result.status))return unavailable('FINAL_QA_BYTE_ORIGINAL_REQUIRED');
    }
  }
  if(requestedFiles.some(file=>!approved.repairFiles.includes(file)))return unavailable('REPAIR_PATH_OUTSIDE_APPROVED_SCOPE');
  const manifest=image.observedByDelivery.get(approved.deliveryId)?.manifest;
  const preimage=requestedFiles.slice().sort(order).map(file=>manifest?.entries.find(entry=>entry.path===file));
  if(preimage.some(entry=>entry?.kind!=='file'))return unavailable('REPAIR_PATH_PREIMAGE_UNVERIFIED');
  return {...failed,state:'REPAIR_SCOPE_VERIFIED',deliveryId:approved.deliveryId,
    files:preimage.map(({path,sha256})=>({path,sha256}))};
}

// A repair proposal is an inert review packet in the owned temporary
// namespace. Staging never starts a test or writes to the product or SPEC.
export async function stageFinalQaRepair(specPath, scenario, proposalFile,proposerId) {
  if(!validRepairAgent(proposerId))fail('INVALID_ARGUMENTS','repair proposal requires its official producer identity');
  const invalid=()=>fail('INVALID_ARGUMENTS','repair proposal must specify bounded edits and a concrete diagnosis');
  const metadata=await fs.lstat(proposalFile);
  if(!metadata.isFile()||metadata.size>1024*1024)invalid();
  const proposalBytes=(await readOwnedFile(proposalFile)).bytes;
  if(proposalBytes.length>1024*1024)invalid();
  const proposal=parseCurrentJson(proposalBytes.toString('utf8'));
  if(!proposal||!same(Object.keys(proposal).sort(),['diagnosis','edits'])
    ||typeof proposal.diagnosis!=='string'||!proposal.diagnosis.trim()||proposal.diagnosis.length>4000
    ||!Array.isArray(proposal.edits)||!proposal.edits.length||proposal.edits.length>8)invalid();
  const edits=proposal.edits.map(edit=>{
    if(!edit||!same(Object.keys(edit).sort(),['bytesBase64','path'])||!validFinalQaRepairPath(edit.path)
      ||typeof edit.bytesBase64!=='string')invalid();
    const bytes=Buffer.from(edit.bytesBase64,'base64');
    if(edit.bytesBase64!==bytes.toString('base64')||bytes.length>64*1024)invalid();
    return {path:edit.path,afterSha256:sha(bytes),bytesBase64:edit.bytesBase64};
  }).sort((a,b)=>order(a.path,b.path));
  const {context}=await resolveCurrentExecutionContext(specPath);
  const location=await namespaceFor(context);
  const workspace=executionWorkspaceFromContext(context,{filesystemContext:location.filesystemContext});
  return withExecutionPublicationLock(workspace,async()=>{
    await assertNoPendingExecutionPublication(workspace);
    const source=await preflightFinalQaRepair(specPath,scenario,edits.map(edit=>edit.path));
    if(source.state!=='REPAIR_SCOPE_VERIFIED')return source;
    const current=await namespaceFor(context,{filesystemContext:location.filesystemContext});
    if(!current.exists||!same(current.filesystemBinding,location.filesystemBinding))
      fail('OWNER_UNCERTAIN','repair proposal namespace changed');
    const changes=edits.map((edit,index)=>({...edit,beforeSha256:source.files[index].sha256}));
    if(changes.some(change=>change.afterSha256===change.beforeSha256))invalid();
    const packet={format:'stnl-final-qa-repair-candidate-v1',specPath:context.logicalAuthorityPath,proposerId,
      source,diagnosis:proposal.diagnosis.trim(),changes};
    const bytes=json(packet),candidateSha256=sha(bytes);
    const packetPath=path.join(current.namespace,'final-qa-repair-'+candidateSha256.slice(7)+'.json');
    const existing=await maybe(packetPath);
    if(existing) {
      if(!(await readOwnedFile(packetPath)).bytes.equals(bytes))
        fail('OWNER_UNCERTAIN','existing repair proposal differs from exact reviewed candidate');
    } else await put(packetPath,packet);
    return {state:'AWAITING_REPAIR_REVIEW',candidateSha256,packetPath,source,
      changes:changes.map(({path,beforeSha256,afterSha256})=>({path,beforeSha256,afterSha256}))};
  });
}

// Verify the exact staged packet again for review, independently of the CLI
// caller's paths and the editable proposal. This still never admits a write.
export async function inspectFinalQaRepairCandidate(specPath,candidateSha256) {
  if(typeof candidateSha256!=='string'||!/^sha256:[a-f0-9]{64}$/u.test(candidateSha256))
    fail('INVALID_ARGUMENTS','repair review requires an exact candidate digest');
  const {context}=await resolveCurrentExecutionContext(specPath);
  const location=await namespaceFor(context);
  const packetPath=path.join(location.namespace,'final-qa-repair-'+candidateSha256.slice(7)+'.json');
  const unavailable=reason=>({state:'REPAIR_CANDIDATE_UNRESOLVED',reason,candidateSha256});
  const file=await maybe(packetPath);
  if(!file?.isFile()||file.size>1024*1024)return unavailable('REPAIR_CANDIDATE_NOT_AVAILABLE');
  const before=await readOwnedFile(packetPath);
  if(sha(before.bytes)!==candidateSha256)return unavailable('REPAIR_CANDIDATE_CHANGED');
  const packet=parseCurrentJson(before.bytes.toString('utf8'));
  if(packet?.format!=='stnl-final-qa-repair-candidate-v1'
    ||packet.specPath!==context.logicalAuthorityPath||!validRepairAgent(packet.proposerId)||!Array.isArray(packet.changes)
    ||typeof packet.source?.scenario!=='string'||typeof packet.diagnosis!=='string'||!packet.diagnosis.trim())
    return unavailable('REPAIR_CANDIDATE_INVALID');
  if(packet.changes.some(change=>!change||typeof change.bytesBase64!=='string'
    ||Buffer.from(change.bytesBase64,'base64').toString('base64')!==change.bytesBase64
    ||sha(Buffer.from(change.bytesBase64,'base64'))!==change.afterSha256
    ||change.afterSha256===change.beforeSha256))return unavailable('REPAIR_CANDIDATE_INVALID');
  const current=await preflightFinalQaRepair(specPath,packet.source.scenario,packet.changes.map(change=>change.path));
  if(current.state!=='REPAIR_SCOPE_VERIFIED')return unavailable(current.reason);
  if(!same(current,packet.source)||!same(current.files,packet.changes.map(change=>({path:change.path,sha256:change.beforeSha256}))))
    return unavailable('REPAIR_SOURCE_CHANGED');
  if(!(await readOwnedFile(packetPath)).bytes.equals(before.bytes))return unavailable('REPAIR_CANDIDATE_CHANGED');
  return {state:'AWAITING_REPAIR_REVIEW',candidateSha256,packetPath,source:current,diagnosis:packet.diagnosis,
    changes:packet.changes.map(({path,beforeSha256,afterSha256})=>({path,beforeSha256,afterSha256}))};
}

// Use the native coordinator's same identity/concluded-result contract as
// bind-native and capture-native; the review child does not own these controls.
const validRepairAgent=id=>typeof id==='string'&&id===id.trim()&&id.length>0&&id.length<=1024&&!/[\x00-\x1f\x7f]/u.test(id);
async function withFinalQaRepairReview(specPath,candidateSha256,action) {
  const {context}=await resolveCurrentExecutionContext(specPath),location=await namespaceFor(context);
  const workspace=executionWorkspaceFromContext(context,{filesystemContext:location.filesystemContext});
  return withExecutionPublicationLock(workspace,async lease=>{
    await assertNoPendingExecutionPublication(workspace);
    const candidate=await inspectFinalQaRepairCandidate(specPath,candidateSha256);
    if(candidate.state!=='AWAITING_REPAIR_REVIEW')return candidate;
    const packet=await readOwnedFile(candidate.packetPath);
    if(sha(packet.bytes)!==candidateSha256)fail('OWNER_MISMATCH','repair candidate changed');
    const proposerId=parseCurrentJson(packet.bytes.toString('utf8')).proposerId;
    const base=path.join(location.namespace,'final-qa-review-'+candidateSha256.slice(7));
    const requestFile=base+'.request.json',bindingFile=base+'.binding.json',receiptFile=base+'.receipt.json';
    return action({context,location,workspace,lease,candidate,proposerId,requestFile,bindingFile,receiptFile});
  });
}

function validateRepairReviewRequest(request,candidate,proposerId) {
  if(request?.format!=='stnl-final-qa-repair-review-request-v1'||!validRepairAgent(proposerId)
    ||!validRepairAgent(request.dispatchId)||request.candidateSha256!==candidate.candidateSha256
    ||request.proposerId!==proposerId||request.activationId!==candidate.source.activationId
    ||request.failureReceiptSha256!==candidate.source.receiptSha256)
    fail('OWNER_MISMATCH','native review request does not match the staged candidate');
}

export async function reserveFinalQaRepairReview(specPath,candidateSha256) {
  return withFinalQaRepairReview(specPath,candidateSha256,async({candidate,proposerId,requestFile})=>{
    const request={format:'stnl-final-qa-repair-review-request-v1',dispatchId:randomUUID(),candidateSha256,proposerId,
      activationId:candidate.source.activationId,failureReceiptSha256:candidate.source.receiptSha256};
    if(await maybe(requestFile))fail('OWNER_UNCERTAIN','repair review is already reserved; do not dispatch again');
    await put(requestFile,request);
    return {state:'REPAIR_REVIEW_RESERVED',requestFile,request};
  });
}

export async function bindFinalQaRepairReview(specPath,candidateSha256,dispatchId,agentId) {
  return withFinalQaRepairReview(specPath,candidateSha256,async({candidate,proposerId,requestFile,bindingFile})=>{
    const frozen=await readOwnedFile(requestFile),request=parseCurrentJson(frozen.bytes.toString('utf8'));
    validateRepairReviewRequest(request,candidate,proposerId);
    if(dispatchId!==request.dispatchId||!validRepairAgent(agentId)||agentId===proposerId)
      fail('OWNER_MISMATCH','repair review requires the fresh agent for the exact reserved dispatch');
    if(await maybe(bindingFile))fail('OWNER_UNCERTAIN','repair review agent is already bound; do not replace it');
    await put(bindingFile,{format:'stnl-final-qa-repair-review-binding-v1',requestSha256:sha(frozen.bytes),dispatchId,agentId});
    return {state:'REPAIR_REVIEW_BOUND',dispatchId,agentId};
  });
}

function projectFinalQaRepairReview(frozen,bound,tool,candidate,proposerId) {
  const request=parseCurrentJson(frozen.bytes.toString('utf8'));
  const binding=parseCurrentJson(bound.bytes.toString('utf8'));
  validateRepairReviewRequest(request,candidate,proposerId);
  if(binding?.format!=='stnl-final-qa-repair-review-binding-v1'||binding.requestSha256!==sha(frozen.bytes)
    ||binding.dispatchId!==request.dispatchId||!validRepairAgent(binding.agentId)||binding.agentId===proposerId
    ||tool?.agentId!==binding.agentId||tool.status!=='completed'||typeof tool.finalResponse!=='string'
    ||Buffer.byteLength(tool.finalResponse)>16*1024)
    fail('OWNER_MISMATCH','the bound independent agent must have a completed native result');
  const review=parseCurrentJson(tool.finalResponse);
  if(!review||!same(Object.keys(review).sort(),['activationId','candidateSha256','decision','dispatchId','failureReceiptSha256','format','rationale'])
    ||review.format!=='stnl-final-qa-repair-review-v2'||!['approved','rejected'].includes(review.decision)
    ||review.dispatchId!==request.dispatchId||review.candidateSha256!==request.candidateSha256
    ||review.activationId!==request.activationId||review.failureReceiptSha256!==request.failureReceiptSha256
    ||typeof review.rationale!=='string'||!review.rationale.trim())
    fail('STALE_APPROVAL','repair review must conclude the exact reserved candidate, failure and activation');
  return {format:'stnl-final-qa-repair-review-receipt-v1',requestSha256:sha(frozen.bytes),
    bindingSha256:sha(bound.bytes),tool,review};
}

export async function captureFinalQaRepairReview(specPath,candidateSha256,toolResultFile) {
  const envelope=await readOwnedFile(toolResultFile);
  if(envelope.bytes.length>64*1024)fail('INVALID_ARGUMENTS','repair review envelope exceeds its size limit');
  const tool=parseCurrentJson(envelope.bytes.toString('utf8'));
  return withFinalQaRepairReview(specPath,candidateSha256,async({candidate,proposerId,requestFile,bindingFile,receiptFile})=>{
    const receipt=projectFinalQaRepairReview(await readOwnedFile(requestFile),await readOwnedFile(bindingFile),tool,candidate,proposerId);
    if(await maybe(receiptFile)){
      if(!(await readOwnedFile(receiptFile)).bytes.equals(json(receipt)))fail('OWNER_MISMATCH','first native repair conclusion is immutable');
    }else await put(receiptFile,receipt);
    return {state:receipt.review.decision==='approved'?'REPAIR_REVIEW_APPROVED':'REPAIR_REVIEW_REJECTED',receiptFile};
  });
}

async function readFinalQaRepairApproval({requestFile,bindingFile,receiptFile,candidate,proposerId}) {
  if(!await maybe(receiptFile))fail('STALE_APPROVAL','capture an independent native review before publishing a repair');
  const owned=await readOwnedFile(receiptFile),saved=parseCurrentJson(owned.bytes.toString('utf8'));
  const receipt=projectFinalQaRepairReview(await readOwnedFile(requestFile),await readOwnedFile(bindingFile),saved?.tool,candidate,proposerId);
  if(!owned.bytes.equals(json(receipt))||receipt.review.decision!=='approved')
    fail('STALE_APPROVAL','the bound independent review did not approve this repair');
  return {receipt,sha256:sha(owned.bytes)};
}

// Publish precisely one reviewed existing file; a caller-supplied approval
// document is not publication authority.
export async function applyFinalQaRepair(specPath,candidateSha256) {
  const invalid=()=>fail('STALE_APPROVAL','repair review must approve the exact frozen candidate, failure and activation');
  return withFinalQaRepairReview(specPath,candidateSha256,async scope=>{
    const {context,location,lease,candidate}=scope;
    const approval=await readFinalQaRepairApproval(scope);
    const review=approval.receipt.review,source=candidate.source;
    if(candidate.changes.length!==1)return {state:'REPAIR_NOT_ELIGIBLE',reason:'ATOMIC_SINGLE_PATH_REQUIRED'};
    const {path:file,beforeSha256,afterSha256}=candidate.changes[0];
    const image=await quiet(specPath);
    const check=approvedFinalQaCases(image).find(entry=>entry.scenario===source.scenario);
    const item=image.inspection.deliveries.find(entry=>entry.deliveryId===source.deliveryId);
    if(!item||!check||item.formalStatus!=='PASS'||image.inspection.state!=='COMPLETE'
      ||image.activation.activationId!==source.activationId||!same(await finalQaTestedWork(image),source.testedWork))
      fail('EVIDENCE_STALE','repair requires a current PASS on the affected active-plan delivery');
    if([...image.observedByDelivery].some(([id,observation])=>id!==source.deliveryId
      && observation.manifest.entries.some(entry=>entry.path===file)))
      return {state:'REPAIR_NOT_ELIGIBLE',reason:'REPAIR_TOUCHES_ANOTHER_DELIVERY'};
    const current=await namespaceFor(context,{filesystemContext:location.filesystemContext});
    if(!same(current.filesystemBinding,location.filesystemBinding)||!current.exists)
      fail('OWNER_UNCERTAIN','repair namespace changed');
    const registered=await registryAt(current,context.logicalExecutionRoot);
    if(registered.operations.length)fail('OWNER_ACTIVE','an execution operation or cleanup is pending');
    const packetBytes=(await readOwnedFile(candidate.packetPath)).bytes;
    if(sha(packetBytes)!==candidateSha256)invalid();
    const replacement=Buffer.from(parseCurrentJson(packetBytes.toString('utf8')).changes[0].bytesBase64,'base64');
    if(sha(replacement)!==afterSha256)invalid();
    const target=path.join(context.productRoot,...file.split('/'));
    const parent=path.dirname(target),parentIdentity=identity(await realDirectory(parent));
    const original=await readOwnedFile(target);
    if(sha(original.bytes)!==beforeSha256)fail('EVIDENCE_STALE','repair target changed');
    const key=source.receiptSha256.slice(7),intent=repairIntentPath(current,key);
    const physicalNamespace=identity(await realDirectory(current.namespace));
    if(physicalNamespace.dev!==parentIdentity.dev)fail('CROSS_FILESYSTEM','repair target and its publication namespace differ');
    const scratchName='.sentinel-repair-'+randomUUID();
    const temporary=path.join(current.namespace,scratchName);
    let pending=await writeNew(temporary,replacement,original.mode);
    if(pending.mode!==original.mode){
      await fs.chmod(temporary,original.mode);
      const handle=await fs.open(temporary,'r');
      try {await handle.sync();} finally {await handle.close();}
      pending=await readOwnedFile(temporary);
    }
    await syncLockParent(current.namespace);
    const nextAction={operation:'VALIDATE_SLICE',slice:item.slice,deliveryId:source.deliveryId};
    const expectedWork=structuredClone(source.testedWork);
    const expectedManifest=structuredClone(image.observedByDelivery.get(source.deliveryId).manifest);
    expectedManifest.entries.find(entry=>entry.path===file).sha256=afterSha256;
    expectedWork[0].inputs.find(([deliveryId])=>deliveryId===source.deliveryId)[1]=currentEvidenceValueSha256(expectedManifest);
    const journal={format:'stnl-final-qa-repair-intent-v2',candidateSha256,review,source,
      file,beforeSha256,afterSha256,mode:original.mode,slice:item.slice,sourceSequence:image.activation.sequence,
      reviewReceiptSha256:approval.sha256,
      activationSha256:sha(Buffer.from(image.activationBytes)),expectedWork,nextAction,
      physical:{parentIdentity,physicalNamespace,originalIdentity:original.identity,stagedIdentity:pending.identity,scratchName},
      leaseBinding:await lifecycleCommonLeaseBinding(lease)};
    await sealRepairRecord(intent,journal);
    return settleFinalQaRepair(specPath,current,key,journal,lease);
  });
}

const repairIntentPath=(location,key)=>path.join(location.namespace,'final-qa-repair-intent-'+key+'.json');

// These records are read after process loss. Do not expose partial JSON as
// canonical authority if the process is interrupted while writing it.
async function sealRepairRecord(file,value) {
  const parent=path.dirname(file),name=path.join(parent,'.sentinel-repair-record-'+randomUUID());
  const bytes=json(value),owned=await writeNew(name,bytes);
  await syncLockParent(parent);
  const verified=await readOwnedFile(name);
  if(!same(owned.identity,verified.identity)||!bytes.equals(verified.bytes)||await maybe(file))
    fail('OWNER_UNCERTAIN','repair record changed before sealing');
  await fs.rename(name,file);
  await syncLockParent(parent);
}

async function settleFinalQaRepair(specPath,location,key,journal,lease) {
  const unresolved=reason=>fail('OWNER_UNCERTAIN',reason);
  const intent=await readOwnedFile(repairIntentPath(location,key));
  if(!intent.bytes.equals(json(journal)))unresolved('repair intent changed');
  if(journal.format!=='stnl-final-qa-repair-intent-v2'||journal.source?.receiptSha256!=='sha256:'+key
    ||!validFinalQaRepairPath(journal.file)||!/^\.sentinel-repair-[a-f0-9-]{36}$/u.test(journal.physical?.scratchName)
    ||!/^sha256:[a-f0-9]{64}$/u.test(journal.candidateSha256))
    unresolved('repair intent does not match this recovery');
  const image=await quiet(specPath);
  const {physical:p,source,file,beforeSha256,afterSha256,mode,candidateSha256,nextAction}=journal;
  const target=path.join(image.context.productRoot,...file.split('/'));
  const parent=path.dirname(target),temporary=path.join(location.namespace,p.scratchName);
  const publicationPath=path.join(location.namespace,'final-qa-repair-applied-'+key+'.json');
  const publication={format:'stnl-final-qa-repair-applied-v1',intentSha256:sha(intent.bytes),
    candidateSha256,source,changedWork:journal.expectedWork,nextAction,file,beforeSha256,afterSha256,sourceSequence:journal.sourceSequence};
  if(await maybe(publicationPath)){
    if(!(await readOwnedFile(publicationPath)).bytes.equals(json(publication)))unresolved('repair settlement differs');
    return {state:'REPAIR_ALREADY_SETTLED',publicationPath};
  }
  const assertGeometry=async()=>{
    await assertExecutionPublicationLock(lease);
    if(!same(p.parentIdentity,identity(await realDirectory(parent)))
      ||!same(p.physicalNamespace,identity(await realDirectory(location.namespace))))
      unresolved('repair publication directories changed');
    const verified=await readOwnedFile(repairIntentPath(location,key));
    if(!same(verified.identity,intent.identity)||!verified.bytes.equals(intent.bytes))unresolved('repair intent ownership changed');
  };
  await assertGeometry();
  if(sha(Buffer.from(image.activationBytes))!==journal.activationSha256||image.activation.activationId!==source.activationId
    ||image.activation.activeAttempt!==null||(await registryAt(location,image.context.logicalExecutionRoot)).operations.length)
    unresolved('repair activation or operation owner changed');
  const packetPath=path.join(location.namespace,'final-qa-repair-'+candidateSha256.slice(7)+'.json');
  const packet=await readOwnedFile(packetPath);
  if(sha(packet.bytes)!==candidateSha256)unresolved('repair candidate changed');
  const base=path.join(location.namespace,'final-qa-review-'+candidateSha256.slice(7));
  const proposal=parseCurrentJson(packet.bytes.toString('utf8'));
  if(proposal.specPath!==image.context.logicalAuthorityPath||!same(proposal.source,source)||proposal.changes?.length!==1
    ||proposal.changes[0].path!==file||proposal.changes[0].beforeSha256!==beforeSha256||proposal.changes[0].afterSha256!==afterSha256)
    unresolved('repair intent differs from the staged proposal');
  const approval=await readFinalQaRepairApproval({requestFile:base+'.request.json',bindingFile:base+'.binding.json',
    receiptFile:base+'.receipt.json',candidate:{candidateSha256,source},proposerId:proposal.proposerId});
  if(approval.sha256!==journal.reviewReceiptSha256||!same(approval.receipt.review,journal.review))
    unresolved('repair review changed after publication was admitted');
  const current=await readOwnedFile(target);
  const matches=(owned,expected,hash)=>same(owned.identity,expected)&&sha(owned.bytes)===hash&&owned.mode===mode;
  if(matches(current,p.originalIdentity,beforeSha256)){
    if(image.inspection.state!=='COMPLETE'||!same(await finalQaTestedWork(image),source.testedWork))
      unresolved('repair pre-image no longer matches the approved work');
    const staged=await readOwnedFile(temporary);
    if(!matches(staged,p.stagedIdentity,afterSha256))unresolved('prepared repair identity changed');
    await assertGeometry();
    if(!matches(await readOwnedFile(target),p.originalIdentity,beforeSha256)
      ||!matches(await readOwnedFile(temporary),p.stagedIdentity,afterSha256))
      unresolved('repair pre-image changed before rename');
    await fs.rename(temporary,target);
  } else if(!matches(current,p.stagedIdentity,afterSha256)||await maybe(temporary))
    unresolved('repair destination is neither the owned pre-image nor the owned publication');
  await syncLockParent(parent);
  await syncLockParent(location.namespace);
  const refreshed=await quiet(specPath);
  if(sha(Buffer.from(refreshed.activationBytes))!==journal.activationSha256
    ||!same(await finalQaTestedWork(refreshed),journal.expectedWork)
    ||!isDeepStrictEqual(refreshed.inspection.normalHandoff,nextAction))
    unresolved('repair publication does not prove targeted validation');
  await assertGeometry();
  if(!matches(await readOwnedFile(target),p.stagedIdentity,afterSha256))
    unresolved('repair destination changed before settlement');
  await sealRepairRecord(publicationPath,publication);
  return {state:'REPAIR_APPLIED_AWAITING_VALIDATION',publicationPath,nextAction};
}

export async function recoverFinalQaRepair(specPath,failureReceiptSha256) {
  if(!/^sha256:[a-f0-9]{64}$/u.test(failureReceiptSha256))fail('INVALID_ARGUMENTS','recovery requires a failure receipt digest');
  const {context}=await resolveCurrentExecutionContext(specPath),location=await namespaceFor(context);
  const workspace=executionWorkspaceFromContext(context,{filesystemContext:location.filesystemContext});
  const key=failureReceiptSha256.slice(7),intentPath=repairIntentPath(location,key);
  const source=await readOwnedFile(intentPath);
  const journal=parseCurrentJson(source.bytes.toString('utf8'));
  const action=async lease=>{
    await assertNoPendingExecutionPublication(workspace,{recoverRepairKey:key});
    const current=await readOwnedFile(intentPath);
    if(!same(current.identity,source.identity)||!current.bytes.equals(source.bytes))
      fail('OWNER_UNCERTAIN','repair intent changed before recovery');
    return settleFinalQaRepair(specPath,location,key,journal,lease);
  };
  try {return await withExecutionPublicationLock(workspace,action);}
  catch(error){
    if(error.existingExecutionLock!==true||journal.format!=='stnl-final-qa-repair-intent-v2'
      ||journal.source?.receiptSha256!==failureReceiptSha256)throw error;
    const roots=await resolveExecutionFilesystemRoots(workspace);
    const proof={format:'stnl-lifecycle-common-recovery-v2',binding:journal.leaseBinding,
      controls:[{file:intentPath,identity:source.identity,sha256:sha(source.bytes),links:1}],absent:[],
      filesystemContext:{format:'stnl-lifecycle-filesystem-context-v1',specRoot:roots.specRoot,executionRoot:roots.executionRoot,
        policy:location.filesystemContext,targetParent:{path:roots.targetParent,identity:roots.targetParentIdentity},
        leaseParent:{path:roots.leaseParent,identity:roots.leaseParentIdentity},materialParent:{path:roots.materialRoot,identity:roots.materialRootIdentity}}};
    return withLifecycleRecoveryPublicationLock(workspace,proof,action);
  }
}

function commandArguments(argv) {
  const rules={'recover-final-qa-repair':[['--spec-path','--failure-receipt-sha256'],[]],'apply-final-qa-repair':[['--spec-path','--candidate-sha256'],[]],'reserve-final-qa-repair-review':[['--spec-path','--candidate-sha256'],[]],'bind-final-qa-repair-review':[['--spec-path','--candidate-sha256','--dispatch-id','--agent-id'],[]],'capture-final-qa-repair-review':[['--spec-path','--candidate-sha256','--tool-result-file'],[]],'inspect-final-qa-repair-candidate':[['--spec-path','--candidate-sha256'],[]],'stage-final-qa-repair':[['--spec-path','--scenario','--proposal-file','--proposer-id'],[]],'preflight-final-qa-repair':[['--spec-path','--scenario','--files-json'],[]],'inspect-final-qa-failure':[['--spec-path','--scenario'],[]],'final-qa':[['--spec-path'],['--report-only']],'inspect-evidence':[['--delivery-id'],['--spec-path','--origin-file','--record-id','--object-id']],
    'inspect-request':[['--spec-path','--slice','--operation'],['--request-id','--terminal']],
    'prepare-documentary-resumption':[['--spec-path','--slice','--operation','--expected-decision-sha256'],[]],
    'install-documentary-resumption':[['--handle','--review-file'],[]],
    'recover-documentary-resumption':[['--handle','--allocation'],[]],inspect:[['--spec-path'],[]],begin:[['--spec-path','--slice','--expected-activation-id','--operation'],['--documentary-request-file','--retry-blocked']],
    'reserve-dispatch':[['--handle'],['--response-variant','--terminal']],
    'bind-native':[['--handle','--agent-id'],[]],'verify-native':[['--origin-file'],['--bind-wait-until']],
    'validate-native-response':[['--origin-file','--response-json'],[]],
    'validate-native-response-file':[['--origin-file','--response-file'],[]],
    'capture-native':[['--handle','--tool-result-file'],['--review-triage-file','--draft-review-json']],
    'settle-retained-review':[['--handle','--review-id'],[]],abort:[['--handle'],['--tool-result-file']],
    publish:[['--handle'],['--historical-evidence-file']],cleanup:[['--handle'],[]],resume:[[],['--handle','--agent-probe-file','--spec-path','--slice','--operation']],
    normalize:[[],['--handle','--spec-path','--slice','--expected-activation-id']]};
  const reject=reason=>fail('INVALID_ARGUMENTS',reason),rule=Object.hasOwn(rules,argv[0])?rules[argv[0]]:null;
  if(!rule) reject('Unknown current-operation command');
  const [required,optional]=rule,allowed=new Set([...required,...optional]),options=Object.create(null);
  for(let i=1;i<argv.length;i++) {
    const key=argv[i];
    if(!allowed.has(key)||Object.hasOwn(options,key))reject(`Unknown, duplicate or positional argument: ${key}`);
    if(key==='--terminal'||key==='--retry-blocked'||key==='--report-only'){options[key]=true;continue;}
    const value=argv[++i];
    if(typeof value!=='string'||!value||value.startsWith('--'))reject(`Missing value for ${key}`);
    options[key]=value;
  }
  if(required.some(key=>!Object.hasOwn(options,key)))reject('Missing required current-operation arguments');
  if(argv[0]==='settle-retained-review'&&!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(options['--review-id']))
    reject('settle-retained-review requires the current retained review ID');
  if(argv[0]==='inspect-evidence' && (Boolean(options['--spec-path'])===Boolean(options['--origin-file']) || options['--record-id'] && options['--object-id'])) reject('inspect-evidence requires one spec/origin and at most one record/object selector');
  if(argv[0]==='resume') {
    const selection=['--spec-path','--slice','--operation'];
    if(options['--handle']?selection.some(key=>options[key]):options['--agent-probe-file']||selection.some(key=>!options[key]))
      reject('resume requires a handle (optionally with an agent probe), or the complete local spec/slice/operation selection');
  }
  if(argv[0]==='normalize') {
    const keys=Object.keys(options);
    if(options['--handle']?keys.length!==1:!['--spec-path','--slice','--expected-activation-id'].every(key=>options[key]))
      reject('normalize requires only --handle, or the complete spec/slice/activation selection');
  }
  return options;
}
export async function main(argv=process.argv.slice(2)) {
  const [command]=argv;
  try {
    // Validate the complete argv before reading a handle or admitting effects.
    const options=commandArguments(argv),flag=name=>options[name]??null;
    const handleFile=flag('--handle');
    const handle=handleFile?await readJson(handleFile):null;
    let result;
    if(command==='final-qa') result=await continueFinalQa(flag('--spec-path'),{readOnly:options['--report-only']??false});
    else if(command==='inspect-final-qa-repair-candidate') result=await inspectFinalQaRepairCandidate(flag('--spec-path'),flag('--candidate-sha256'));
    else if(command==='recover-final-qa-repair') result=await recoverFinalQaRepair(flag('--spec-path'),flag('--failure-receipt-sha256'));
    else if(command==='apply-final-qa-repair') result=await applyFinalQaRepair(flag('--spec-path'),flag('--candidate-sha256'));
    else if(command==='reserve-final-qa-repair-review') result=await reserveFinalQaRepairReview(flag('--spec-path'),flag('--candidate-sha256'));
    else if(command==='bind-final-qa-repair-review') result=await bindFinalQaRepairReview(flag('--spec-path'),flag('--candidate-sha256'),flag('--dispatch-id'),flag('--agent-id'));
    else if(command==='capture-final-qa-repair-review') result=await captureFinalQaRepairReview(flag('--spec-path'),flag('--candidate-sha256'),flag('--tool-result-file'));
    else if(command==='stage-final-qa-repair') result=await stageFinalQaRepair(flag('--spec-path'),flag('--scenario'),flag('--proposal-file'),flag('--proposer-id'));
    else if(command==='preflight-final-qa-repair') result=await preflightFinalQaRepair(flag('--spec-path'),flag('--scenario'),parseCurrentJson(flag('--files-json')));
    else if(command==='inspect-final-qa-failure') result=await inspectFinalQaFailure(flag('--spec-path'),flag('--scenario'));
    else if(command==='inspect-evidence') result=await inspectEvidence({specPath:flag('--spec-path'),originFile:flag('--origin-file'),deliveryId:flag('--delivery-id'),recordId:flag('--record-id'),objectId:flag('--object-id')});
    else if(command==='inspect-request') result=await inspectRequestedOperation({specPath:flag('--spec-path'),slice:flag('--slice'),operation:flag('--operation'),requestId:flag('--request-id'),terminal:options['--terminal']??false});
    else if(command==='prepare-documentary-resumption') result=await prepareDocumentaryResumption({specPath:flag('--spec-path'),slice:flag('--slice'),operation:flag('--operation'),expectedDecisionSha256:flag('--expected-decision-sha256')});
    else if(command==='recover-documentary-resumption') result=await recoverDocumentaryResumption({handle,allocation:flag('--allocation')});
    else if(command==='install-documentary-resumption') result=await installDocumentaryResumption({handle,review:await readJson(flag('--review-file'))});
    else if(command==='inspect') result=await inspect(flag('--spec-path'));
    else if(command==='begin') result=await begin({specPath:flag('--spec-path'),
      slice:flag('--slice'),expectedActivationId:flag('--expected-activation-id'),operation:flag('--operation'),documentaryRequest:flag('--documentary-request-file')?await readJson(flag('--documentary-request-file')):null,retryBlocked:options['--retry-blocked']??false});
    else if(command==='reserve-dispatch') {
      result=await reserveDispatch(handle,{responseVariant:flag('--response-variant'),terminal:options['--terminal']??false});
      if(result.phase==='dispatch-reserved'&&result.originFile&&result.verificationHelper){
        const quote=value=>"'"+String(value).replaceAll("'", "'\\''")+"'";
        result.verifyNativeCommand=[process.execPath,result.verificationHelper,'verify-native','--origin-file',result.originFile].map(quote).join(' ');
      }
    }
    else if(command==='bind-native') result=await bindNative(handle,flag('--agent-id'));
    else if(command==='verify-native') {
      const until=flag('--bind-wait-until');
      if(until!==null&&!/^\d{13}$/u.test(until))fail('INVALID_ARGUMENTS','invalid absolute native bind wait deadline');
      result=await verifyNative(flag('--origin-file'),{bindWaitUntil:until===null?null:Number(until)});
    }
    else if(command==='validate-native-response') result=await validateNativeResponse(flag('--origin-file'),flag('--response-json'));
    else if(command==='validate-native-response-file') result=await validateNativeResponseFile(flag('--origin-file'),flag('--response-file'));
    else if(command==='capture-native') result=await captureNative(handle,flag('--tool-result-file'),{reviewTriageFile:flag('--review-triage-file'),
      draftReview:flag('--draft-review-json')?parseCurrentJson(flag('--draft-review-json')):null});
    else if(command==='settle-retained-review') result=await settleInterruptedFormalReview(handle,flag('--review-id'));
    else if(command==='normalize' && handle) result=await normalize(handle);
    else if(command==='normalize') result=await normalizeSuccessor({specPath:flag('--spec-path'),
      slice:flag('--slice'),expectedActivationId:flag('--expected-activation-id')});
    else if(command==='publish') result=await publish(handle,{historicalEvidenceFile:flag('--historical-evidence-file')});
    else if(command==='abort') result=await abort(handle,flag('--tool-result-file'));
    else if(command==='cleanup') result=await cleanup(handle);
    else if(command==='resume'&&!handleFile) {
      // A new checkout has no authority to name or settle a previous host's
      // owner. Explicit local selection only classifies approved sources.
      result=await inspectRequestedOperation({specPath:flag('--spec-path'),slice:flag('--slice'),operation:flag('--operation')});
    }
    else if(command==='resume') {
      const probeFile=flag('--agent-probe-file');
      const agentProbe=probeFile?await readJson(probeFile):null;
      if(probeFile&&agentProbe===null)fail('INVALID_ARGUMENTS','agent probe must be a JSON object');
      result=await resume(handle,{agentProbe});
    }
    else {process.stderr.write('Usage: execution-current-operation.mjs inspect|begin|reserve-dispatch|bind-native|verify-native|validate-native-response|capture-native|settle-retained-review|normalize|publish|abort|cleanup|resume ...\n');return 2;}
    process.stdout.write(JSON.stringify(result)+'\n');return 0;
  } catch(error) {
    process.stdout.write(JSON.stringify({code:error.code??'CURRENT_OPERATION_BLOCKED',reason:error.message})+'\n');
    return 1;
  }
}
if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)
  process.exitCode=await main();

import {buildTrajectoryReport,canonicalSpec} from './trajectory-report.mjs';

const nonempty = value => typeof value === 'string' && value.length > 0;
const validHash = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
const validCount = value => Number.isSafeInteger(value) && value >= 0;
const turnKey = row => nonempty(row?.threadId) && nonempty(row?.turnId)
  ? JSON.stringify([row.threadId,row.turnId]) : null;
const sameProof = (a,b) => a?.slice === b?.slice && a?.deliveryId === b?.deliveryId &&
  typeof a?.evidenceSha256 === 'string' && typeof b?.evidenceSha256 === 'string' &&
  a.evidenceSha256.replace(/^sha256:/,'') === b.evidenceSha256.replace(/^sha256:/,'');
const ready = authority => authority?.current?.exitCode === 0 ? authority.current.output : null;
const fingerprint = value => JSON.stringify(value);

function indexRecords(rows, keyFor, gaps, label) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyFor(row);
    if (key === null) {
      gaps.push({source:label,code:'IDENTITY_MISSING'});
      continue;
    }
    if (!groups.has(key)) groups.set(key,new Map());
    groups.get(key).set(fingerprint(row),row);
  }
  for (const [key,group] of groups) {
    if (group.size !== 1) gaps.push({source:label,key,code:'IDENTITY_CONFLICT'});
  }
  return groups;
}

const one = (groups,key) => groups.get(key)?.size === 1 ? groups.get(key).values().next().value : null;
const READ_ONLY = new Set(['RECHECK_AUTHORITY','REREAD_STAGE_INPUT']);
const diagnosticCode = value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{1,79}$/.test(value) ? value : null;
const DISPATCH = new Set(['dispatched','wait-dispatched','settlement-dispatched']);
const REJECTION = row => nonempty(row?.itemId) && turnKey(row)
  ? JSON.stringify([row.threadId,row.turnId,row.itemId]) : null;
const ACTION = row => nonempty(row?.action) && turnKey(row)
  ? JSON.stringify([row.threadId,row.turnId,row.action]) : null;

/** A diagnostic read of existing records, not a workflow or qualification verdict. */
export function buildCorrectionTimeline({caseId,cycles=[],snapshots=[],recovery=[],rejections=[],threads=[]}={}) {
  const gaps = [];
  const scopedCycles = cycles.filter(c=>c?.caseId == null || c.caseId === caseId);
  const byCycle = indexRecords(scopedCycles,turnKey,gaps,'cycle');
  const bySnapshotTurn = indexRecords(snapshots,turnKey,gaps,'snapshot-turn');
  const bySnapshotIndex = indexRecords(snapshots,r=>validCount(r?.index)?r.index:null,gaps,'snapshot-index');
  const recoveryDispatches=recovery.filter(r=>DISPATCH.has(r?.event));
  const byRecovery = indexRecords(recoveryDispatches,ACTION,gaps,'recovery-dispatch');
  // Conflicting details cannot establish the attempt, but dropping them must not
  // transform a known readback turn into a supposedly fresh validation.
  const waitTurns=new Set(recoveryDispatches.filter(r=>r.event==='wait-dispatched').map(turnKey).filter(Boolean));
  const settlementTurns=new Set(recoveryDispatches.filter(r=>r.event==='settlement-dispatched').map(turnKey).filter(Boolean));
  const byRejection = indexRecords(rejections,REJECTION,gaps,'native-rejection');
  const reads = indexRecords(recovery.filter(r=>r?.event==='observed'&&READ_ONLY.has(r.action)),
    r=>nonempty(r.checkpoint)?JSON.stringify([r.action,r.checkpoint]):null,gaps,'checkpoint-read');
  const checkpointReads = [...reads.keys()].flatMap(key=>{
    const row = one(reads,key);
    return row?[{action:row.action,checkpoint:row.checkpoint,code:diagnosticCode(row.code),outcome:diagnosticCode(row.outcome)}]:[];
  });
  const validSnapshots = snapshots.filter(r=>one(bySnapshotTurn,turnKey(r))&&one(bySnapshotIndex,r.index));
  const trajectory = buildTrajectoryReport({caseId,trajectory:{minSlices:1},snapshots:validSnapshots});
  const verifiedAttempts = new Map();
  for (const thread of threads) {
    if (thread?.roleProvenance !== 'observed-public-native-reservation-and-binding') continue;
    for (const evidence of thread.roleEvidence??[]) {
      const {parentThreadId,parentTurnId,operation,slice,operationAttemptId,dispatchId,requestSha256,agentPath} = evidence;
      const key = turnKey({threadId:parentThreadId,turnId:parentTurnId});
      const snapshot = one(bySnapshotTurn,key);
      const cycle = one(byCycle,key);
      if (!key || (snapshot ? snapshot.stage !== operation || snapshot.slice !== slice : cycle?.stage !== operation) ||
          !nonempty(slice) || !nonempty(agentPath) || !nonempty(operationAttemptId) || !nonempty(dispatchId) || !validHash(requestSha256)) continue;
      const attempt = {operationAttemptId,dispatchId,requestSha256};
      if (!verifiedAttempts.has(key)) verifiedAttempts.set(key,new Map());
      verifiedAttempts.get(key).set(fingerprint({agentPath,attempt}),{agentPath,attempt});
    }
  }

  const groups = new Map();
  for (const key of [...byCycle.keys(),...bySnapshotTurn.keys(),...waitTurns,...settlementTurns]) groups.set(key,{rejections:[],dispatches:[]});
  for (const [source,field] of [[byRejection,'rejections'],[byRecovery,'dispatches']]) {
    for (const [key] of source) {
      const row = one(source,key);
      if (!row) continue;
      const turn = turnKey(row);
      if (!groups.has(turn)) groups.set(turn,{rejections:[],dispatches:[]});
      groups.get(turn)[field].push(row);
    }
  }
  const rows = [];
  for (const [key,linked] of groups) {
    const [threadId,turnId] = JSON.parse(key);
    const cycle = one(byCycle,key);
    const snapshotCandidate = one(bySnapshotTurn,key);
    const snap = snapshotCandidate && one(bySnapshotIndex,snapshotCandidate.index) ? snapshotCandidate : null;
    const contextConflicts = Boolean(cycle?.stage && snap?.stage && cycle.stage !== snap.stage);
    if (contextConflicts) gaps.push({source:'cycle/snapshot',key,code:'STAGE_CONFLICT'});
    const dispatch = linked.dispatches.length === 1 ? linked.dispatches[0] : null;
    if (linked.dispatches.length > 1) gaps.push({source:'recovery-dispatch',key,code:'TURN_HAS_MULTIPLE_ACTIONS'});
    const handoff = ready(snap?.beforeAuthority)?.normalHandoff;
    const stage = contextConflicts ? null : snap?.stage ?? cycle?.stage ?? null;
    const nativeSource = snap?.nativeSourceIndex == null ? null : one(bySnapshotIndex,snap.nativeSourceIndex);
    const nativeOrigin = ready(nativeSource?.beforeAuthority);
    const correctiveValidation = stage==='VALIDATE_SLICE' && dispatch?.event==='dispatched' &&
      dispatch.action==='RESUME_NATIVE_OWNER' && dispatch.nextAction==='reserve-dispatch' && nativeSource &&
      dispatch.sourceIndex===snap.nativeSourceIndex && dispatch.slice===snap.slice &&
      nonempty(dispatch.activationId) && dispatch.activationId===nativeOrigin?.activationId &&
      nonempty(dispatch.deliveryId) && dispatch.deliveryId===nativeOrigin?.normalHandoff?.deliveryId;
    const readback = (snap?.nativeSourceIndex != null && !correctiveValidation) ||
      waitTurns.has(key) || settlementTurns.has(key);
    const previouslySeen = (proof,index,specPath) => snapshots.some(row=>validCount(row?.index)&&row.index<index&&
      [row.beforeAuthority,row.afterAuthority].some(a=>canonicalSpec(a?.specPath)===specPath&&['deliveries','completed'].some(k=>
        (ready(a)?.[k]??[]).some(d=>d.formalStatus==='PASS'&&sameProof(d,proof)))));
    const proofs = contextConflicts || readback || !snap ? [] : trajectory.linkedValidationProofs.filter(p=>
      p.observedAfter === snap.index && p.source.threadId === threadId && p.source.turnId === turnId &&
      !previouslySeen(p,snap.index,canonicalSpec(snap.beforeAuthority?.specPath)));
    const proof = proofs.length === 1 ? proofs[0] : null;
    if (proofs.length > 1) gaps.push({source:'formal-verdict',key,code:'TURN_HAS_MULTIPLE_PROOFS'});
    const bindings = [...(verifiedAttempts.get(key)?.values()??[])];
    let nativeAttempts = bindings.map(b=>b.attempt);
    let sameAttemptSource = null;
    if (dispatch?.event === 'wait-dispatched' && dispatch.action === 'WAIT_NATIVE_RESULT') {
      const source = one(bySnapshotIndex,dispatch.sourceIndex);
      const sourceHandoff = ready(source?.beforeAuthority)?.normalHandoff;
      const sourceKey = turnKey(source);
      if (snap?.nativeSourceIndex === dispatch.sourceIndex && source && source.index < snap.index &&
          sourceKey && one(bySnapshotTurn,sourceKey) && source.threadId === threadId && source.stage === stage &&
          snap.beforeAuthority?.current?.output?.code === 'OWNER_UNCERTAIN' &&
          sourceHandoff?.operation === stage && sourceHandoff.slice === snap.slice &&
          dispatch.slice === snap.slice && nonempty(dispatch.deliveryId) && dispatch.deliveryId === sourceHandoff.deliveryId &&
          nonempty(dispatch.activationId) && dispatch.activationId === ready(source.beforeAuthority)?.activationId &&
          nonempty(dispatch.agentId) &&
          canonicalSpec(source.beforeAuthority?.specPath) &&
          [source.afterAuthority,snap.beforeAuthority,snap.afterAuthority].every(a=>canonicalSpec(a?.specPath)===canonicalSpec(source.beforeAuthority.specPath))) {
        const candidates = [...(verifiedAttempts.get(sourceKey)?.values()??[])].filter(b=>b.agentPath===dispatch.agentId);
        if (candidates.length === 1 && (bindings.length === 0 ||
            bindings.length === 1 && fingerprint(bindings[0]) === fingerprint(candidates[0]))) {
          sameAttemptSource = {index:source.index,threadId:source.threadId,turnId:source.turnId};
          nativeAttempts = [candidates[0].attempt];
        }
      }
      if (!sameAttemptSource) gaps.push({source:'recovery-dispatch',key,code:'WAIT_ATTEMPT_UNPROVEN'});
    }
    const formalEvidence = proof ? {slice:proof.slice,deliveryId:proof.deliveryId,evidenceSha256:proof.evidenceSha256} : null;
    const usage = contextConflicts ? null : cycle?.usage?.totalTokens;
    const observedUsage = {
      value:validCount(usage?.value)?usage.value:null,
      completeness:validCount(usage?.value)?(usage.complete===true&&cycle?.completeness==='complete'?'complete':'partial'):'unknown'
    };
    const kind = formalEvidence ? 'formal-pass-observed'
      : waitTurns.has(key) ? (sameAttemptSource?'same-attempt-wait':'wait-observed')
      : settlementTurns.has(key) ? 'settlement-dispatched'
      : linked.rejections.length ? 'native-rejection'
      : stage === 'APPLY_FINDINGS' && handoff?.operation === stage && handoff.slice === snap?.slice && nonempty(handoff.deliveryId) ? 'findings-application'
      : dispatch ? 'recovery-dispatched' : 'provider-cycle';
    rows.push({threadId,turnId,index:snap?.index??null,stage,role:contextConflicts?null:cycle?.role??null,
      slice:formalEvidence?.slice??snap?.slice??null,deliveryId:formalEvidence?.deliveryId??(sameAttemptSource?dispatch.deliveryId:null)??handoff?.deliveryId??null,
      kind,providerStatus:cycle?.status??null,durationMs:!contextConflicts&&validCount(cycle?.durationMs)?cycle.durationMs:null,
      observedUsage,cycleGaps:cycle?.gaps??[],action:dispatch?.action??null,sameAttemptSource,nativeAttempts,
      rejections:linked.rejections.map(r=>({itemId:r.itemId,operation:r.operation??null,code:diagnosticCode(r.code)})),formalEvidence});
  }
  rows.sort((a,b)=>(a.index??Infinity)-(b.index??Infinity));
  return {schemaVersion:1,caseId,rows,checkpointReads,gaps,semantics:{providerCompletionIsFormalPass:false,usage:'reported-turn-only-not-billing',duration:'local-turn-observation-not-additive'}};
}

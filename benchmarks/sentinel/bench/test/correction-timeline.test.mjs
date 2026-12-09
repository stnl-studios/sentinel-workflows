import assert from 'node:assert/strict';
import test from 'node:test';
import {buildCorrectionTimeline} from '../correction-timeline.mjs';

const slice = 'slice-01';
const deliveryId = 'delivery-1';
const activationId = 'activation-1';
const agentPath = '/root/verifier';
const specPath = '/fixture/docs/specs/change';
const scope = {slice, deliveryId};
const attempt = {operationAttemptId:'attempt-1',dispatchId:'dispatch-1',requestSha256:'sha256:'+'1'.repeat(64)};
const id = (turnId,threadId='coordinator') => ({threadId,turnId});
const current = (operation, deliveries=[]) => ({
  specPath, current:{exitCode:0,output:{activationId,normalHandoff:{operation,...scope},deliveries,completed:[]}}
});
const uncertain = {specPath,current:{exitCode:1,output:{code:'OWNER_UNCERTAIN'}}};
const pass = {...scope,formalStatus:'PASS',evidenceSha256:'sha256:'+'2'.repeat(64)};
const cycle = (turnId, stage, usage, threadId) => ({
  ...id(turnId,threadId),caseId:'import',stage,role:'coordinator',
  status:'completed',durationMs:42,usage:{totalTokens:{value:usage,complete:usage!==null}},
  completeness:usage===null?'missing':'complete'
});

function trace() {
  const recovery = {event:'wait-dispatched',action:'WAIT_NATIVE_RESULT',sourceIndex:0,activationId,agentId:agentPath,...scope,...id('wait')};
  return {
    caseId:'import',
    cycles:[cycle('fail','EXECUTE_SLICE',12),cycle('wait','EXECUTE_SLICE',null),cycle('correction','APPLY_FINDINGS',5),cycle('pass','VALIDATE_SLICE',8)],
    snapshots:[
      {index:0,...id('fail'),stage:'EXECUTE_SLICE',slice,beforeAuthority:current('EXECUTE_SLICE'),afterAuthority:uncertain},
      {index:1,...id('wait'),stage:'EXECUTE_SLICE',slice,nativeSourceIndex:0,beforeAuthority:uncertain,afterAuthority:uncertain},
      {index:2,...id('correction'),stage:'APPLY_FINDINGS',slice,beforeAuthority:current('APPLY_FINDINGS'),afterAuthority:current('VALIDATE_SLICE')},
      {index:3,...id('pass'),stage:'VALIDATE_SLICE',slice,beforeAuthority:current('VALIDATE_SLICE'),afterAuthority:current('CLOSE',[pass])}
    ],
    recovery:[recovery,recovery],
    rejections:[{...id('fail'),operation:'verify-native',code:'BUSINESS_CHECK_FAILED',itemId:'native-check'}],
    threads:[{threadId:'verifier',roleProvenance:'observed-public-native-reservation-and-binding',roleEvidence:[{
      ...attempt,parentThreadId:'coordinator',parentTurnId:'fail',operation:'EXECUTE_SLICE',slice,agentPath,role:'execute_check'
    }]}]
  };
}

test('one diagnostic timeline separates a failed check from waiting, correction and new formal PASS', () => {
  const input=trace(), before=structuredClone(input), r=buildCorrectionTimeline(input);
  assert.deepEqual(input,before);
  assert.deepEqual(r.rows.map(x=>[x.turnId,x.kind]),[
    ['fail','native-rejection'],['wait','same-attempt-wait'],['correction','findings-application'],['pass','formal-pass-observed']
  ]);
  assert.deepEqual(r.rows[1].nativeAttempts,[attempt]);
  assert.equal(r.rows[1].observedUsage.value,null);
  assert.equal(r.rows[3].formalEvidence.evidenceSha256,pass.evidenceSha256);
  assert.equal(r.rows[0].formalEvidence,null);
});

test('cross-thread lookalikes, conflicting timings and stale PASS do not create proof',()=>{
  const input=trace();
  input.cycles.push(cycle('fail','EXECUTE_SLICE',777,'other-thread'));
  input.cycles.push({...input.cycles[0],durationMs:1000});
  input.snapshots[3].beforeAuthority=current('VALIDATE_SLICE',[pass]);
  input.threads[0].roleEvidence[0].parentThreadId='other-thread';
  const r=buildCorrectionTimeline(input);
  assert.equal(r.rows.find(x=>x.turnId==='fail'&&x.threadId==='coordinator').observedUsage.value,null);
  assert.equal(r.rows.find(x=>x.turnId==='wait').nativeAttempts.length,0);
  assert.equal(r.rows.find(x=>x.turnId==='pass').formalEvidence,null);
  assert.ok(r.gaps.length);
});

test('a prior formal receipt is not fresh even if the last before image omits it',()=>{
  const input=trace();
  input.snapshots[2].afterAuthority=current('VALIDATE_SLICE',[pass]);
  const r=buildCorrectionTimeline(input);
  assert.equal(r.rows.find(x=>x.turnId==='pass').formalEvidence,null);
});

test('partial zero is preserved while an unrelated wait remains unlinked',()=>{
  const input=trace();
  input.recovery=input.recovery.map(row=>({...row,deliveryId:'another-delivery'}));
  input.cycles[1].usage.totalTokens={value:0,complete:false};
  input.cycles[1].completeness='partial';
  const wait=buildCorrectionTimeline(input).rows.find(x=>x.turnId==='wait');
  assert.equal(wait.kind,'wait-observed');
  assert.equal(wait.sameAttemptSource,null);
  assert.deepEqual(wait.observedUsage,{value:0,completeness:'partial'});
});


test('wait must refer to the original activation and the observed native agent',()=>{
  for(const override of [{agentId:'/root/other'},{activationId:'other-activation'}]){
    const input=trace();
    input.recovery=input.recovery.map(r=>({...r,...override}));
    const wait=buildCorrectionTimeline(input).rows.find(x=>x.turnId==='wait');
    assert.equal(wait.kind,'wait-observed');
    assert.deepEqual(wait.nativeAttempts,[]);
  }
});

test('an earlier before image defeats a supposedly fresh PASS even if later omitted',()=>{
  const input=trace();
  input.snapshots[2].beforeAuthority=current('APPLY_FINDINGS',[pass]);
  assert.equal(buildCorrectionTimeline(input).rows.find(x=>x.turnId==='pass').formalEvidence,null);
});

test('readback is not a fresh validation, and cycle gap codes survive projection',()=>{
  const input=trace();
  input.recovery.push({event:'wait-dispatched',action:'WAIT_NATIVE_RESULT',...id('pass')});
  input.cycles[3].gaps=[{code:'CONFLICTING_CYCLE_USAGE',field:'totalTokens'}];
  const row=buildCorrectionTimeline(input).rows.find(x=>x.turnId==='pass');
  assert.equal(row.formalEvidence,null);
  assert.deepEqual(row.cycleGaps,input.cycles[3].gaps);
});

test('checkpoint-only observations stay separate and are not counted as provider turns',()=>{
  const input=trace();
  const read={event:'observed',action:'RECHECK_AUTHORITY',checkpoint:'checkpoint-1',code:'OWNER_UNCERTAIN',outcome:'BLOCKED'};
  input.recovery.push(read,read);
  const r=buildCorrectionTimeline(input);
  assert.equal(r.rows.length,4);
  assert.deepEqual(r.checkpointReads,[{action:read.action,checkpoint:read.checkpoint,code:read.code,outcome:read.outcome}]);
});

test('conflicting old history cannot hide a previously observed validation receipt',()=>{
  const input=trace();
  input.snapshots.push({...input.snapshots[2],beforeAuthority:current('APPLY_FINDINGS',[pass])});
  const r=buildCorrectionTimeline(input);
  assert.equal(r.rows.find(x=>x.turnId==='pass').formalEvidence,null);
  assert.ok(r.gaps.some(g=>g.code==='IDENTITY_CONFLICT'));
});

test('an exact corrective validation is not a wait and can produce the fresh formal receipt',()=>{
  const input=trace();
  input.snapshots[3]={...input.snapshots[3],index:4,nativeSourceIndex:3,beforeAuthority:uncertain};
  input.snapshots.splice(3,0,{index:3,...id('validation-initial'),stage:'VALIDATE_SLICE',slice,
    beforeAuthority:current('VALIDATE_SLICE'),afterAuthority:uncertain});
  input.recovery.push({event:'dispatched',action:'RESUME_NATIVE_OWNER',nextAction:'reserve-dispatch',...id('pass'),...scope,activationId,sourceIndex:3});
  const r=buildCorrectionTimeline(input);
  assert.equal(r.rows.find(x=>x.turnId==='pass').formalEvidence?.evidenceSha256,pass.evidenceSha256);
  input.recovery.at(-1).deliveryId='different-delivery';
  assert.equal(buildCorrectionTimeline(input).rows.find(x=>x.turnId==='pass').formalEvidence,null);
});

test('the lifecycle file and its canonical SPEC directory cannot hide an earlier receipt',()=>{
  const input=trace();
  const prior={...current('APPLY_FINDINGS',[pass]),specPath:specPath+'/feature_spec.md'};
  input.snapshots.push({...input.snapshots[2],beforeAuthority:prior});
  assert.equal(buildCorrectionTimeline(input).rows.find(x=>x.turnId==='pass').formalEvidence,null);
});

test('conflicting wait or settlement details cannot turn a readback into a fresh PASS',()=>{
  for (const event of ['wait-dispatched','settlement-dispatched']) {
    const input=trace();
    const action=event==='wait-dispatched'?'WAIT_NATIVE_RESULT':'SETTLE_NATIVE_RESULT';
    input.recovery.push({event,action,agentId:'/root/one',...id('pass')},{event,action,agentId:'/root/two',...id('pass')});
    const timeline=buildCorrectionTimeline(input);
    const row=timeline.rows.find(x=>x.turnId==='pass');
    assert.equal(row.kind,event==='wait-dispatched'?'wait-observed':'settlement-dispatched');
    assert.equal(row.formalEvidence,null);
    assert.equal(row.sameAttemptSource,null);
    assert.ok(timeline.gaps.some(g=>g.code==='IDENTITY_CONFLICT'));
  }
});

test('a valid wait cannot borrow an attempt when the same exact turn also has conflicting settlement',()=>{
  const input=trace();
  for (const agentId of ['/root/one','/root/two']) {
    input.recovery.push({...id('wait'),event:'settlement-dispatched',action:'SETTLE_NATIVE_RESULT',agentId});
  }
  const timeline=buildCorrectionTimeline(input);
  const row=timeline.rows.find(x=>x.turnId==='wait');
  assert.equal(row.kind,'wait-observed');
  assert.equal(row.sameAttemptSource,null);
  assert.deepEqual(row.nativeAttempts,[]);
  assert.ok(timeline.gaps.some(g=>g.code==='IDENTITY_CONFLICT'));
});

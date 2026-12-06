// Repo-local orchestration for one already-approved formal validation. The
// normal workflow and its verifier remain the owners of all product decisions.
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import * as controller from '../../../skills/workflows/stnl-slice-quality-manager/runtime/execution-current-operation.mjs';
import {inspectCurrentExecution} from '../../../skills/workflows/stnl-slice-quality-manager/runtime/execution-current-reader.mjs';
import {writeNativeToolResult} from './app-server-transport.mjs';
import {createOwnedCodexFormalRecoveryMode} from './optional-formal-recovery-mode.mjs';

const contract=fileURLToPath(new URL('../../../skills/workflows/stnl-slice-quality-manager/references/runner-invocation.md',import.meta.url));
const runnerContract=fileURLToPath(new URL('../.codex/agents/stnl_validation_runner.toml',import.meta.url));
const sha=text=>createHash('sha256').update(text).digest('hex');
const result=(reason,extra={})=>({state:'stopped',reason,nextAction:'stop-and-diagnose',mayReplay:false,...extra});
const quote=s=>"'"+String(s).replaceAll("'","'\\''")+"'";
const cleanText=t=>typeof t==='string'&&t.trim()&&Buffer.byteLength(t)<256*1024;
const terminal=new Set(['completed','interrupted','failed']);
const historyFull=t=>Array.isArray(t?.items)&&(t.itemsView??'full')==='full';
const frame=(parent,turn,agent)=>({
  parentThreadId:parent.id,parentTurnId:turn.id,agentThreadId:agent.agentThreadId,agentPath:agent.agentPath,
});
const firstFormalCommand=(dispatch,deadline)=>[process.execPath,dispatch.verificationHelper,'verify-native','--origin-file',
  dispatch.originFile,'--bind-wait-until',String(deadline)].map(quote).join(' ');
function reviewerOrder(dispatch,deadline,runnerSha) {
  return [
    'Use the installed Codex spawn_agent tool exactly once, with fork_turns explicitly set to "none".',
    'Task name: stnl_formal_reviewer. Do not run commands or inspect product code yourself.',
    'Send the child the full order below. Do not steer, close or replace the child. Wait for only that child; return no verdict yourself.',
    'BEGIN CHILD ORDER',
    `Before scope reads or checks, read the complete candidate runner contract at ${runnerContract} (SHA-256 ${runnerSha}); stop on missing, altered or incomplete contract.`,
    `Follow its full invocation guide at ${contract} and the exact reviewed request at ${dispatch.requestFile}.`,
    'Do not modify product or execution files. Assess only the approved scope from the request.',
    `Run this exact frozen verification helper once after its owned bind: ${firstFormalCommand(dispatch,deadline)}`,
    'Use the actual command receipt and the approved scope to return one literal stnl-current-native-judgment-v1 response. Do not retry a command or manufacture a verdict.',
    'END CHILD ORDER',
  ].join('\n');
}
async function readThread(rpc,threadId,{initial=false}={}) {
  try{
    const t=(await rpc.request('thread/read',{threadId,includeTurns:true}))?.thread;
    return t?.id===threadId?t:null;
  }catch(error){
    // A fresh authorized rollout can exist before its metadata arrives. Only
    // the exact current thread's initial publication race permits a read retry.
    const prefix='failed to read thread: thread-store internal error: failed to read session metadata ';
    const message=String(error?.message??'');
    const rollout=message.slice(prefix.length).split(': rollout at ')[0];
    const emptyOwn=message.startsWith(prefix)&&path.isAbsolute(rollout)
      &&path.basename(rollout).endsWith('-'+threadId+'.jsonl')
      &&message===prefix+rollout+': rollout at '+rollout+' is empty';
    if(initial&&(error.initialHistoryUnavailable===true||emptyOwn))return undefined;
    throw error;
  }
}

const initialRefusal=(boundary, extra={})=>({boundary,...extra});
const rpcCode=error=>{
  if(['INTERACTION_REQUIRED','PERMISSION_REQUIRED'].includes(error?.code))throw error;
  return Number.isSafeInteger(error?.rpcError?.code)?error.rpcError.code:null;
};

async function findBinding(rpc,{parent,turn,cwd,until}) {
  let boundary='parent-history-pending',historyProbes=0,seenEdge=null;
  while(Date.now()<until){
    let p;
    try {p=await readThread(rpc,parent,{initial:true});}
    catch(error) {return {diagnostic:initialRefusal('parent-history-refused',{rpcCode:rpcCode(error)})};}
    if(p===undefined){await delay(150);continue;}
    const t=p?.turns?.at(-1);
    if(!p||p.cwd!==cwd||t&&t.id!==turn)return {diagnostic:initialRefusal('parent-identity-mismatch')};
    if(!historyFull(t)){await delay(150);continue;}
    const starts=t.items.filter(i=>i.type==='subAgentActivity'&&i.kind==='started');
    if(starts.length>1)return {diagnostic:initialRefusal('multiple-reviewers')};
    if(!starts.length&&seenEdge)return {diagnostic:initialRefusal('reviewer-identity-mismatch')};
    if(starts.length===1){
      const b=frame(p,t,starts[0]);
      if(!cleanText(b.agentThreadId)||!cleanText(b.agentPath))return {diagnostic:initialRefusal('reviewer-identity-mismatch')};
      if(seenEdge&&(seenEdge.agentPath!==b.agentPath||seenEdge.agentThreadId!==b.agentThreadId))
        return {diagnostic:initialRefusal('reviewer-identity-mismatch')};
      seenEdge=b;
      let c;
      try {c=await readThread(rpc,b.agentThreadId,{initial:true});}
      catch(error) {
        // An exact paginated-index refusal is distinguishable from a generic
        // -32601. Confirm the same native child metadata before any read delay.
        // Never substitute metadata for the complete active turn or dispatch again.
        if(error.paginatedIndexUnavailable!==true)return {diagnostic:initialRefusal('reviewer-history-refused',{rpcCode:rpcCode(error)})};
        if(historyProbes>=3)return {diagnostic:initialRefusal('reviewer-history-index-unavailable',{rpcCode:rpcCode(error)})};
        historyProbes++;
        let metadata;
        try {metadata=(await rpc.request('thread/read',{threadId:b.agentThreadId,includeTurns:false}))?.thread;}
        catch(probeError) {return {diagnostic:initialRefusal('reviewer-metadata-refused',{rpcCode:rpcCode(probeError)})};}
        if(!metadata||metadata.id!==b.agentThreadId||metadata.parentThreadId!==parent||metadata.cwd!==cwd
          ||metadata.historyMode!=='paginated'||metadata.forkedFromId!=null
          ||typeof p.cliVersion!=='string'||metadata.cliVersion!==p.cliVersion)
          return {diagnostic:initialRefusal('reviewer-identity-mismatch')};
        boundary='reviewer-history-index-pending';
        await delay(150);continue;
      }
      if(c===undefined){boundary='reviewer-history-pending';await delay(150);continue;}
      if(!c||c.parentThreadId!==parent||c.cwd!==cwd||c.forkedFromId!=null||c.turns?.length>1)
        return {diagnostic:initialRefusal('reviewer-identity-mismatch')};
      const child=c.turns?.[0];
      if(child?.id&&child.status==='inProgress')return {binding:{...b,childTurnId:child.id,cwd}};
      if(child&&terminal.has(child.status))
        return {diagnostic:initialRefusal('reviewer-ended-before-bind',{turnStatus:child.status,
          itemsObserved:historyFull(child)?child.items.length:null})};
      boundary='reviewer-turn-pending';
    }else if(terminal.has(t.status))return {diagnostic:initialRefusal('parent-ended-without-reviewer',{turnStatus:t.status})};
    else boundary='parent-has-no-reviewer';
    await delay(150);
  }
  return {diagnostic:initialRefusal(boundary,{observationDeadlineReached:true})};
}
async function readChild(rpc,b) {
  const c=await readThread(rpc,b.agentThreadId);
  if(!c||c.parentThreadId!==b.parentThreadId||c.cwd!==b.cwd||c.forkedFromId!=null||c.turns?.length!==1)return null;
  const t=c.turns[0];
  return t?.id===b.childTurnId&&historyFull(t)&&(!t.rootTurnId||t.rootTurnId===b.parentTurnId)?t:null;
}
async function originalParentState(rpc,b) {
  const parent=await readThread(rpc,b.parentThreadId);
  const turn=parent?.turns?.at(-1);
  if(parent?.cwd!==b.cwd||turn?.id!==b.parentTurnId||!historyFull(turn))return 'unproven';
  const starts=turn.items.filter(i=>i.type==='subAgentActivity'&&i.kind==='started');
  if(starts.length!==1||starts[0].agentPath!==b.agentPath||starts[0].agentThreadId!==b.agentThreadId
    ||turn.items.some(i=>i.type==='commandExecution'))return 'unproven';
  return ['completed','interrupted'].includes(turn.status)?'settled'
    :turn.status==='inProgress'?'pending':'unproven';
}
function literalFinal(turn) {
  if(turn?.status!=='completed')return null;
  const answers=turn.items.filter(i=>i.type==='agentMessage'&&(i.phase==='final_answer'||i.phase==null)&&cleanText(i.text));
  return answers.length===1?answers[0].text:null;
}
async function captureOriginal(rpc,{handle,binding,turn,dispatch}) {
  const latest=await readChild(rpc,binding),text=literalFinal(turn);
  if(!text||text!==literalFinal(latest))return result('original-verdict-unproven');
  const file=path.join(path.dirname(dispatch.originFile),`round-${dispatch.round}.owned-source.json`);
  await writeNativeToolResult(file,{agentId:binding.agentPath,status:'completed',finalResponse:text});
  const captured=await controller.captureNative(handle,file);
  if(captured.nextAction!=='publish')return {state:'original-capture-retained',...captured};
  const published=await controller.publish(handle);
  return {state:'original-verdict-published',status:captured.status,publication:published.publication,mayReplay:false};
}

// Internal observer is for owned test/client telemetry, never synthetic status
// or user-provided JSON. Only readback from this connection can settle a review.
export async function runOwnedFormalValidation(rpc,{specPath,slice,expectedActivationId,onReserved=null,...options}={}) {
  const approved=await inspectCurrentExecution(specPath);
  if(approved.activationId!==expectedActivationId||approved.normalHandoff?.slice!==slice
    ||approved.normalHandoff.operation!=='VALIDATE_SLICE')return result('approved-formal-handoff-required');
  const {handle}=await controller.begin({specPath,slice,expectedActivationId,operation:'VALIDATE_SLICE'});
  await onReserved?.(handle);
  return resumeOwnedFormalValidation(rpc,{handle,...options});
}

export async function resumeOwnedFormalValidation(rpc,{handle,totalWaitMs=65*60*1000,
  threadEnvironment=null,onBound=null}={}) {
  if(!Number.isSafeInteger(totalWaitMs)||totalWaitMs<1000||totalWaitMs>24*60*60*1000)throw new RangeError('Invalid owned launch wait budget');
  const end=Date.now()+totalWaitMs;
  const rawContract=await fs.readFile(runnerContract);
  if(rawContract.length===0||rawContract.length>64*1024)return result('runner-contract-unavailable');
  const runnerSha=sha(rawContract),contractSha256='sha256:'+runnerSha;
  const mode=createOwnedCodexFormalRecoveryMode(rpc,{enabled:true});
  const local=await controller.resume(handle);
  if(local.phase==='verification-stopped')return local;
  if(local.nextAction==='none'||local.nextAction==='settle-retained-review'||local.nextAction==='publish')
    return mode.resume(handle);
  let state=await controller.ownedFormalInitialDispatch(handle,{contractSha256});
  if(state.state==='reserve-owned-initial') {
    await controller.reserveDispatch(handle,{responseVariant:'stnl-current-native-judgment-v1',ownedLaunchContractSha256:contractSha256});
    state=await controller.ownedFormalInitialDispatch(handle,{contractSha256});
  }
  let binding,dispatch;
  if(state.state==='original-reviewer-bound'){
    ({binding,dispatch}=state);
  }else{
    if(state.state!=='resume-owned-before-send')return result(state.state);
    const claim=await controller.ownedFormalInitialDispatch(handle,{contractSha256,claim:true});
    if(!claim.mayDispatch)return result(claim.state);
    ({dispatch}=claim);
    const cwd=claim.cwd;
    const newThread=await rpc.request('thread/start',{cwd,ephemeral:false,historyMode:'legacy',
      approvalPolicy:'never',sandbox:'workspace-write',...(threadEnvironment?{environments:threadEnvironment}:{})});
    const parent=newThread?.thread;
    if(!parent?.id||parent?.cwd!==cwd||parent.ephemeral!==false||parent.forkedFromId!=null
      ||parent.parentThreadId!=null||parent.turns?.length!==0)return result('fresh-parent-not-proven');
    const bindDeadline=Math.min(end,Date.now()+2*60*1000);
    const started=await rpc.request('turn/start',{threadId:parent.id,input:[{type:'text',text:reviewerOrder(dispatch,bindDeadline,runnerSha)}]});
    if(!started?.turn?.id)return result('original-dispatch-unconfirmed');
    const observed=await findBinding(rpc,{parent:parent.id,turn:started.turn.id,cwd,until:bindDeadline});
    if(!observed.binding)return result('original-reviewer-not-proven',{diagnostic:observed.diagnostic,mayRedispatch:false});
    binding=observed.binding;
    const bound=await mode.bindOriginal(handle,binding);
    if(bound.phase!=='running')return result(bound.reason??'exact-bind-refused');
    await onBound?.({binding,handle,dispatch});
  }
  while(Date.now()<end){
    const child=await readChild(rpc,binding);
    if(!child)return result('bound-reviewer-history-unavailable');
    if(child.status==='failed')return result('original-reviewer-failed');
    if(child.status==='completed'||child.status==='interrupted'){
      const parent=await originalParentState(rpc,binding);
      if(parent==='unproven')return result('originating-parent-changed');
      if(parent==='settled'){
        if(sha(await fs.readFile(runnerContract))!==runnerSha)return result('runner-contract-changed');
        if(child.status==='completed')return captureOriginal(rpc,{handle,binding,turn:child,dispatch});
        return mode.resume(handle,{waitMs:Math.max(1,Math.min(45000,end-Date.now()))});
      }
    }
    await delay(250);
  }
  return result('host-observation-budget-expired');
}

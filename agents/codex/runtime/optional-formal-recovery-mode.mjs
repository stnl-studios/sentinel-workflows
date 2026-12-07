// Optional launcher orchestration lives outside both installed skill trees.
// The Codex host owns its connection; Claude and the stock CLI never use this.
import {setTimeout as delay} from 'node:timers/promises';
import {
  inspectNativeInterruptedFormalInputs,fenceOwnedNativeInterruptedReviewer,
  retainOwnedIndependentReview,bindOwnedCodexFormalReviewer,
} from './native-interrupted-formal-inputs.mjs';
import {
  readOwnedFormalRecoveryOwner,dispatchOwnedFormalReplacement,prepareInterruptedFormalReview,
  bindIndependentFormalReviewMaterial,settleInterruptedFormalReview,resume,publish,
} from '../../../skills/workflows/stnl-slice-quality-manager/runtime/execution-current-operation.mjs';

const pending=reason=>({state:'not-accepted',reason,mayRedispatch:false,mayReplay:false,mayPublish:false});
async function boundedRead(read,deadlineMs) {
  if(!Number.isSafeInteger(deadlineMs)||deadlineMs<1||deadlineMs>10000)
    throw new RangeError('Owned Codex call requires a bounded deadline');
  const controller=new AbortController();
  const timeout=Promise.withResolvers();
  const timer=setTimeout(()=>{
    controller.abort();
    timeout.resolve(pending('native-readback-deadline'));
  },deadlineMs);
  try{return await Promise.race([timeout.promise,read(controller.signal)]);}
  finally{clearTimeout(timer);}
}

// Immediately after the acknowledged turn/start, Codex may have a thread
// handle but no readable history. Observe only that sealed replacement, never
// dispatch, and never use a numeric RPC code as a retry signal.
async function observeReplacement(rpc,reviewer,signal) {
  for(let poll=0;poll<4;poll++){
    signal.throwIfAborted();
    let response;
    try {response=await rpc.request('thread/read',{threadId:reviewer.threadId,includeTurns:true});}
    catch(error) {
      if(['INTERACTION_REQUIRED','PERMISSION_REQUIRED'].includes(error?.code))throw error;
      const rpcCode=Number.isSafeInteger(error?.rpcError?.code)?error.rpcError.code:null;
      if(error?.initialHistoryUnavailable!==true)
        return {...pending('replacement-readback-unavailable'),diagnostic:{boundary:'replacement-history-refused',rpcCode}};
      if(poll===3)
        return {...pending('replacement-readback-unavailable'),diagnostic:{boundary:'replacement-history-not-materialized',rpcCode}};
      await delay(150,undefined,{signal});continue;
    }
    signal.throwIfAborted();
    const thread=response?.thread;
    if(thread?.id!==reviewer.threadId||thread.cwd!==reviewer.cwd||thread.ephemeral!==false
      ||thread.parentThreadId!=null||thread.forkedFromId!=null||!Array.isArray(thread.turns))
      return pending('replacement-history-unproven');
    if(thread.turns.length===0&&poll<3){await delay(150,undefined,{signal});continue;}
    if(thread.turns.length!==1||thread.turns[0].id!==reviewer.turnId
      ||!Array.isArray(thread.turns[0].items)||thread.turns[0].itemsView&&thread.turns[0].itemsView!=='full')
      return pending('replacement-history-unproven');
    return {state:thread.turns[0].status};
  }
  return pending('replacement-readback-unavailable');
}

// Opt-in, for a client that owns the original App Server connection and bound
// the operation before its first check. No launcher, SDK, or live Claude
// dependency. This advances at most one verified transition per call.
export async function advanceOwnedCodexFormalRecovery(rpc,{handle,deadlineMs=8000}) {
  const local=await resume(handle);
  if(local.nextAction==='none')return local;
  const {operation,providerBinding}=await readOwnedFormalRecoveryOwner(handle);
  if(local.nextAction==='settle-retained-review') {
    const captured=await settleInterruptedFormalReview(handle,local.reviewId);
    return {state:'replacement-settled',status:captured.status,nextAction:'publish',mayReplay:false};
  }
  if(local.nextAction==='publish')return local;
  const args={handle,providerBinding,operation};
  if(local.phase!=='review-interrupted') {
    const source=await boundedRead(signal=>inspectNativeInterruptedFormalInputs({
      async request(method,params){
        signal.throwIfAborted();
        const value=await rpc.request(method,params);
        signal.throwIfAborted();
        return value;
      },
    },args),deadlineMs);
    if(source.state!=='verified-handoff-inputs')return source;
  }
  await fenceOwnedNativeInterruptedReviewer(rpc,{...args,deadlineMs});
  const draft=await prepareInterruptedFormalReview({...operation,handle,providerBinding});
  const context={...operation,handle,providerBinding,reviewId:draft.reviewId};
  await bindIndependentFormalReviewMaterial(context);
  const launch=await dispatchOwnedFormalReplacement(context,async({reviewPrompt,cwd,original})=>{
    const result=await boundedRead(async signal=>{
      const request=async(method,params)=>{
        signal.throwIfAborted();
        const response=await rpc.request(method,params);
        signal.throwIfAborted();
        return response;
      };
      const {thread}=await request('thread/start',{
        cwd,ephemeral:false,historyMode:'legacy',environments:[],sandbox:'read-only',approvalPolicy:'never',
      });
      if(!thread||thread.cwd!==cwd||thread.ephemeral!==false||thread.forkedFromId!=null||thread.parentThreadId!=null
        ||[original.parentThreadId,original.agentThreadId].includes(thread.id)
        ||typeof thread.id!=='string'||!thread.id||thread.turns?.length!==0)return null;
      const {turn}=await request('turn/start',{threadId:thread.id,input:[{type:'text',text:reviewPrompt}]});
      return {threadId:thread.id,turnId:turn?.id,cwd};
    },deadlineMs);
    return result;
  });
  if(launch.state!=='replacement-dispatched')return {
    ...launch,nextAction:'stop-and-diagnose',mayReplay:false,mayRedispatch:false,
  };
  const reviewer=launch.reviewer;
  const observed=await boundedRead(signal=>observeReplacement(rpc,reviewer,signal),deadlineMs);
  if(observed.state!=='completed')return observed.state==='inProgress'
    ?{state:'replacement-running',nextAction:'check-exact-reviewer',mayReplay:false,mayRedispatch:false}
    :{...observed,nextAction:'stop-and-diagnose',mayReplay:false,mayRedispatch:false};
  await retainOwnedIndependentReview(rpc,{...args,reviewId:draft.reviewId,reviewer,deadlineMs});
  const captured=await settleInterruptedFormalReview(handle,draft.reviewId);
  return {state:'replacement-settled',status:captured.status,nextAction:'publish',mayReplay:false};
}

// Existing owned clients opt in explicitly; the stock CLI never calls this.
// The client still owns provider startup and coordinates the original runner.
export function createOwnedCodexFormalRecoveryMode(rpc,{enabled=false}={}) {
  if(enabled!==true||typeof rpc?.request!=='function')throw new TypeError('Owned Codex recovery must be explicitly enabled on an owned connection');
  return Object.freeze({
    bindOriginal(handle,providerBinding) {
      return bindOwnedCodexFormalReviewer(rpc,{handle,providerBinding});
    },
    async resume(handle,{waitMs=45000}={}) {
      if(!Number.isSafeInteger(waitMs)||waitMs<1||waitMs>45000)throw new RangeError('Invalid recovery wait budget');
      const until=Date.now()+waitMs;
      do {
        const remaining=until-Date.now();
        if(remaining<1)break;
        const result=await advanceOwnedCodexFormalRecovery(rpc,{handle,deadlineMs:Math.min(8000,remaining)});
        if(result.nextAction==='publish'){
          const published=await publish(handle);
          return {...result,publication:published.publication};
        }
        if(result.state!=='replacement-running')return result;
        const pause=Math.min(200,until-Date.now());
        if(pause>0)await new Promise(resolve=>setTimeout(resolve,pause));
      }while(Date.now()<until);
      return {state:'replacement-still-running',nextAction:'check-exact-reviewer',mayReplay:false,mayRedispatch:false};
    },
  });
}

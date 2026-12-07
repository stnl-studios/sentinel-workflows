import {readPersistentNativeInterruption} from './native-interruption-readback.mjs';
import {readNativeIndependentReview} from './native-independent-review-readback.mjs';
import {bindNative,fenceInterruptedFormalReviewer,readInterruptedFormalReviewInputs,retainInterruptedFormalReview} from './execution-current-operation.mjs';

const pending=reason=>({state:'not-accepted',reason,mayRedispatch:false,mayReplay:false,mayPublish:false});

// Host-side read only. Resolve the terminal signal on the owned RPC; never
// accept a serialized interruption claim. Recheck original proof before and
// after the host read so that an already captured or changed result is not used.
export async function inspectNativeInterruptedFormalInputs(rpc,{handle,providerBinding,operation}) {
  if(!providerBinding||!operation||providerBinding.agentPath!==operation.agentId
    ||providerBinding.cwd!==operation.cwd)return pending('provider-and-operation-identity-differ');
  try {
    const read=()=>readInterruptedFormalReviewInputs({...operation,handle,providerBinding});
    const original=await read();
    if(original.state!=='review-pending')return pending(original.state);
    const terminal=await readPersistentNativeInterruption(rpc,providerBinding);
    if(terminal.state!=='interrupted-without-final')return pending(terminal.reason);
    const final=await read();
    if(JSON.stringify(original)!==JSON.stringify(final))return pending('operation-proof-changed');
    return {state:'verified-handoff-inputs',terminal,proof:final,mayRedispatch:false,mayReplay:false,mayPublish:false};
  } catch {
    return pending('canonical-operation-unavailable');
  }
}

async function boundedRead(read,deadlineMs) {
  if(!Number.isSafeInteger(deadlineMs)||deadlineMs<1||deadlineMs>10_000)
    throw new RangeError('native formal review requires a bounded read deadline');
  const controller=new AbortController();
  const timeout=Promise.withResolvers();
  const timer=setTimeout(()=>{
    controller.abort();
    timeout.resolve(pending('native-readback-deadline'));
  },deadlineMs);
  try {
    return await Promise.race([timeout.promise,read(controller.signal)]);
  } finally {clearTimeout(timer);}
}

// Seal the exact native relationship before the first recipe can start.
// The runner is already spawned by its host; this bridge never creates one.
export async function bindOwnedCodexFormalReviewer(rpc,{handle,providerBinding,deadlineMs=8_000}) {
  const fields=['parentThreadId','parentTurnId','agentThreadId','childTurnId','agentPath','cwd'];
  if(!providerBinding||Object.keys(providerBinding).length!==fields.length
    ||!fields.every(key=>typeof providerBinding[key]==='string'&&providerBinding[key].length>0)
    ||providerBinding.parentThreadId===providerBinding.agentThreadId)
    return pending('exact-codex-reviewer-binding-required');
  const binding=Object.fromEntries(fields.map(key=>[key,providerBinding[key]]));
  const matched=await boundedRead(async signal=>{
    try {
      const check=async()=>{
        const read=async threadId=>{
          signal.throwIfAborted();
          const reply=await rpc.request('thread/read',{threadId,includeTurns:true});
          signal.throwIfAborted();
          return reply?.thread;
        };
        const parent=await read(binding.parentThreadId);
        const turn=parent?.turns?.at(-1);
        if(parent?.id!==binding.parentThreadId||parent.cwd!==binding.cwd||turn?.id!==binding.parentTurnId
          ||!['inProgress','completed'].includes(turn.status)||!Array.isArray(turn.items)
          ||turn.itemsView&&turn.itemsView!=='full')return 'parent-history-unavailable';
        const starts=turn.items.filter(item=>item?.type==='subAgentActivity'&&item.kind==='started'
          &&(item.agentPath===binding.agentPath||item.agentThreadId===binding.agentThreadId));
        if(starts.length!==1||starts[0].agentPath!==binding.agentPath||starts[0].agentThreadId!==binding.agentThreadId)
          return 'ambiguous-child-spawn';
        const child=await read(binding.agentThreadId);
        if(child?.id!==binding.agentThreadId||child.parentThreadId!==binding.parentThreadId
          ||child.cwd!==binding.cwd||child.forkedFromId!=null)return 'child-history-unavailable';
        if(child.turns?.length!==1||child.turns[0]?.id!==binding.childTurnId)return 'unexpected-child-turn-history';
        return child.turns[0].status==='inProgress'?null:'bound-child-not-active';
      };
      const first=await check();
      if(first)return pending(first);
      const second=await check();
      return second?pending(second):{state:'bound-native-relationship-observed'};
    } catch {return pending('native-bind-readback-unavailable');}
  },deadlineMs);
  if(matched.state!=='bound-native-relationship-observed')return matched;
  return bindNative(handle,binding.agentPath,{providerBinding:binding});
}

// Affect only the Sentinel owner marker. This is not an App Server global
// fence: another connection may act in the host but cannot capture through it.
export function fenceOwnedNativeInterruptedReviewer(rpc,{handle,providerBinding,operation,deadlineMs=8_000}) {
  return fenceInterruptedFormalReviewer({...operation,handle,providerBinding},
    bound=>boundedRead(signal=>readPersistentNativeInterruption(rpc,bound,{signal}),deadlineMs));
}

export function retainOwnedIndependentReview(rpc,{handle,providerBinding,operation,reviewId,reviewer,deadlineMs=8_000}) {
  return retainInterruptedFormalReview({...operation,handle,providerBinding,reviewId},
    captured=>boundedRead(signal=>readNativeIndependentReview(rpc,{...captured,reviewer,signal}),deadlineMs));
}

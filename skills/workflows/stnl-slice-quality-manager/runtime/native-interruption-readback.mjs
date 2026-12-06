// This readback is for an already owned, authenticated App Server transport.
// It does not parse user-supplied evidence files, bind a Sentinel operation,
// grant a new reviewer, or certify any verification.
const identity=value=>typeof value==='string'&&value.length>0&&value.length<=256;
const closedSet=(records,filter)=>Array.isArray(records)?records.filter(filter):[];

export async function readPersistentNativeInterruption(rpc,binding,{signal=null}={}) {
  const out=(state,reason)=>({state,reason,mayRedispatch:false,mayReplay:false});
  const {parentThreadId,parentTurnId,agentPath,agentThreadId,childTurnId,cwd}=binding??{};
  if(![parentThreadId,parentTurnId,agentPath,agentThreadId,childTurnId].every(identity)
    ||typeof cwd!=='string'||!cwd.startsWith('/')||parentThreadId===agentThreadId)
    return out('unproven','invalid-bound-identity');
  const read=async threadId=>{
    signal?.throwIfAborted();
    const result=await rpc.request('thread/read',{threadId,includeTurns:true});
    signal?.throwIfAborted();
    return result?.thread;
  };
  try {
    const inspectParent=async()=>{
      const parent=await read(parentThreadId);
      if(parent?.id!==parentThreadId||parent.cwd!==cwd||!Array.isArray(parent.turns))
        return out('unproven','parent-history-unavailable');
      const parents=parent.turns.filter(turn=>turn?.id===parentTurnId);
      if(parents.length!==1||parent.turns.at(-1)?.id!==parentTurnId||!Array.isArray(parents[0].items))
        return out('unproven','ambiguous-parent-turn');
      const starts=parents[0].items.filter(item=>item?.type==='subAgentActivity'&&item.kind==='started'
        &&(item.agentPath===agentPath||item.agentThreadId===agentThreadId));
      if(starts.length!==1||starts[0].agentPath!==agentPath||starts[0].agentThreadId!==agentThreadId)
        return out('unproven','ambiguous-child-spawn');
      if(parents[0].status!=='completed'&&parents[0].status!=='interrupted')
        return out('unproven','originating-parent-may-still-act');
      if(parents[0].itemsView&&parents[0].itemsView!=='full')
        return out('unproven','incomplete-parent-items');
      return null;
    };
    const firstParent=await inspectParent();
    if(firstParent)return firstParent;
    const inspect=async()=>{
      const child=await read(agentThreadId);
      if(child?.id!==agentThreadId||child.parentThreadId!==parentThreadId||child.cwd!==cwd
        ||child.forkedFromId!=null||!Array.isArray(child.turns))
        return out('unproven','child-history-unavailable');
      // This is an initial-dispatch-only view. A later turn needs new authority
      // and can never inherit a previous turn's termination.
      if(child.turns.length!==1||child.turns[0]?.id!==childTurnId)
        return out('unproven','unexpected-child-turn-history');
      const turn=child.turns[0];
      if(!Array.isArray(turn.items)||turn.itemsView&&turn.itemsView!=='full')
        return out('unproven','incomplete-child-items');
      const answers=closedSet(turn.items,item=>item?.type==='agentMessage'
        &&(item.phase==='final_answer'||item.phase==null)&&typeof item.text==='string'&&item.text.length);
      if(answers.length)return out('original-result-present','preserve-original-response');
      if(turn.status!=='interrupted')return out('unproven','no-positive-interruption');
      return {...out('interrupted-without-final','exact-provider-turn-interrupted'),
        parentThreadId,parentTurnId,agentPath,agentThreadId,childTurnId};
    };
    const first=await inspect();
    if(first.state!=='interrupted-without-final')return first;
    const second=await inspect();
    if(second.state==='original-result-present')return second;
    if(second.state!==first.state)return out('unproven','child-history-changed-during-readback');
    if(await inspectParent())return out('unproven','parent-history-changed-during-readback');
    return second;
  } catch {
    return out('unproven','native-read-failed');
  }
}

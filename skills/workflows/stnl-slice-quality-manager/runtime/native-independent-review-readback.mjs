// Development host adapter: observe the exact fresh read-only turn. The
// caller must already own the RPC connection and the expected native IDs.
// This adapter does not start turns, issue commands or accept raw result files.
const identity=value=>typeof value==='string'&&value.length>0&&value.length<=256;
const notAccepted=reason=>({state:'not-accepted',reason});
export async function readNativeIndependentReview(rpc,{reviewer,original,reviewPrompt,signal=null}) {
  const {threadId,turnId,cwd}=reviewer??{};
  if(!identity(threadId)||!identity(turnId)||!original||typeof cwd!=='string'||cwd!==original.cwd
    ||[original.parentThreadId,original.agentThreadId].includes(threadId)
    ||[original.parentTurnId,original.childTurnId].includes(turnId)
    ||typeof reviewPrompt!=='string'||!reviewPrompt.length)
    return notAccepted('reviewer-is-not-independent');
  const read=async()=>{
    signal?.throwIfAborted();
    const reply=await rpc.request('thread/read',{threadId,includeTurns:true});
    signal?.throwIfAborted();
    const thread=reply?.thread;
    if(thread?.id!==threadId||thread.cwd!==cwd||thread.parentThreadId!==null||thread.forkedFromId!==null
      ||thread.turns?.length!==1||thread.turns[0]?.id!==turnId)
      return notAccepted('different-or-nonfresh-review-thread');
    const turn=thread.turns[0],items=turn.items;
    if(turn.status!=='completed'||turn.error!=null||turn.itemsView!=='full'
      ||!Array.isArray(items))return notAccepted('review-is-not-concluded-with-full-history');
    // This deliberately narrow first adapter accepts only an in-context
    // review of material supplied in the prompt, never a shell/tool replay.
    if(items.some(item=>!['userMessage','reasoning','agentMessage'].includes(item?.type)))
      return notAccepted('review-used-a-tool-or-had-an-unproven-effect');
    const user=items.filter(item=>item.type==='userMessage');
    if(user.length!==1||items[0]!==user[0]||user[0].content?.length!==1
      ||user[0].content[0]?.type!=='text'||user[0].content[0].text!==reviewPrompt)
      return notAccepted('review-prompt-is-not-the-exact-prepared-input');
    const finals=items.filter(item=>item.type==='agentMessage'&&item.phase==='final_answer');
    if(finals.length!==1||items.at(-1)!==finals[0]||typeof finals[0].text!=='string'||!finals[0].text.trim()
      ||Buffer.byteLength(finals[0].text)>256*1024)
      return notAccepted('review-has-no-single-terminal-verdict');
    return {state:'independent-review-observed',threadId,turnId,cwd,finalResponse:finals[0].text};
  };
  try {
    const before=await read();
    if(before.state!=='independent-review-observed')return before;
    const after=await read();
    return JSON.stringify(before)===JSON.stringify(after)?after:notAccepted('review-history-changed');
  } catch {return notAccepted('review-readback-unavailable');}
}

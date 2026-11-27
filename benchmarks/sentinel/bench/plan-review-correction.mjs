import {selectNativeCompletion} from './native-completion.mjs';

export const planReviewAgentName=plan=>'plan_review_'+((plan.corrections??0)+1);

/** Only the exact independent child's concluded review may return a plan to authorship. */
export function planReviewCorrection(events,turn,plan,role){
 if(turn.status!=='completed'||turn.providerWindow?.threadId!==turn.threadId||
    turn.providerWindow?.turnId!==turn.turnId)return null;
 const agentId='/root/'+planReviewAgentName(plan);
 const start=events.filter(e=>e.method==='item/completed'&&e.params?.threadId===turn.threadId&&
   e.params.turnId===turn.turnId&&e.params.item?.type==='subAgentActivity'&&
   e.params.item.kind==='started'&&e.params.item.agentPath===agentId);
 if(!start.length||start.some(e=>e.params.item.model!==role.model||e.params.item.reasoningEffort!==role.effort))return null;
 const completion=selectNativeCompletion(events,{parentThreadId:turn.threadId,parentTurnId:turn.turnId,agentId});
 if(!completion||Buffer.byteLength(completion.text)>12000)return null;
 let verdict;
 try{verdict=JSON.parse(completion.text);}catch{return null;}
 if(!verdict||Array.isArray(verdict)||Object.keys(verdict).sort().join(',')!=='captureSha256,decision,format,reason'||
    verdict.format!=='stnl-bench-plan-correction-v1'||verdict.decision!=='REVISE_DRAFT'||
    verdict.captureSha256!==plan.captureSha256||typeof verdict.reason!=='string'||!verdict.reason.trim())return null;
 // The bounded, flat schema has no nested structure. Refuse duplicate fields even when values agree.
 const keys=[...completion.text.matchAll(/"(?:[^"\\]|\\[\s\S])*"/gu)]
  .filter(row=>/^\s*:/u.test(completion.text.slice(row.index+row[0].length))).map(row=>JSON.parse(row[0]));
 if(keys.length!==4||new Set(keys).size!==4)return null;
 return {verdict,completion};
}

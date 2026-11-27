const positive = value => Number.isSafeInteger(value) && value >= 0;

function tokensFor(event, usage) {
 const rows=(usage?.responses??[]).filter(r=>r.rootTurnId===event.turnId ||
   r.threadId===event.threadId&&r.turnId===event.turnId);
 const known=rows.map(r=>r.usage?.totalTokens).filter(positive);
 return {value:known.length?known.reduce((n,v)=>n+v,0):null,knownResponses:known.length,
  missingResponses:rows.length-known.length,exhaustive:false};
}

export function recoveryAccounting(events,usage,status) {
 const attempts=events.filter(e=>['dispatched','wait-dispatched','settlement-dispatched'].includes(e.event))
  .map(e=>{
   const timer=events.find(t=>t.event==='cost-observed'&&t.action===e.action&&t.turnId===e.turnId);
   const settled=events.find(t=>['settled','wait-settled','settlement-finished'].includes(t.event)&&t.action===e.action&&t.turnId===e.turnId);
   return {action:e.action,checkpoint:e.checkpoint,threadId:e.threadId,turnId:e.turnId,
    origin:e.feedback?.source??'inconclusive',durationMs:timer?.durationMs??null,
    observedTokens:tokensFor(e,usage),outcome:settled?.outcome??null};
  });
 const obstacles=events.filter(e=>e.event==='observed'&&e.action==='CORRECT_PLAN')
  .map(({source,code,checkpoint,occurrences,limit})=>({source,code,checkpoint,occurrences,limit}));
 const recovered=attempts.some(a=>a.action!=='WAIT_NATIVE_RESULT'&&
   ['AUTHORITY_READABLE','CHECKPOINT_CHANGED'].includes(a.outcome))||
   events.some(e=>e.event==='successor-reserved'||e.event==='observed'&&e.action==='REREAD_STAGE_INPUT'&&e.outcome==='EVIDENCE_READ')||
   obstacles.length>0;
 return {outcome:status==='PASS'?(recovered?'PASS_WITH_RECOVERY':'PASS'):status,
  attempts,obstacles,usageScope:'reported responses linked to the exact root turn; may be incomplete'};
}

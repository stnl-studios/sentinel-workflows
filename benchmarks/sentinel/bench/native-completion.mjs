import path from 'node:path';
import {confined,sha256,writeOnce} from './core.mjs';

/** Select the exact final answer from live provider events, never from parent prose. */
export function selectNativeCompletion(events,{parentThreadId,parentTurnId,agentId}){
 return observeNativeConclusion(events,{parentThreadId,parentTurnId,agentId}).completion??null;
}

/** A concluded but ambiguous result is not a running child. */
export function observeNativeConclusion(events,{parentThreadId,parentTurnId,agentId}){
 const pending={status:'pending'},uncertain={status:'uncertain'};
 if(![parentThreadId,parentTurnId,agentId].every(s=>typeof s==='string'&&s.length>0))return pending;
 const completed=events.filter(e=>e.method==='item/completed').map(e=>e.params);
 const relations=completed.filter(p=>p.threadId===parentThreadId&&p.turnId===parentTurnId&&
   p.item?.type==='subAgentActivity'&&p.item.agentPath===agentId).map(p=>p.item);
 const ids=new Set(relations.map(i=>i.agentThreadId));
 if(ids.size!==1)return ids.size>1?uncertain:pending;
 const [threadId]=ids;
 if(typeof threadId!=='string'||!threadId||threadId===parentThreadId||
    !relations.some(i=>i.kind==='started'))return uncertain;
 const terms=events.filter(e=>e.method==='turn/completed'&&e.params?.threadId===threadId).map(e=>e.params.turn);
 const outcomes=new Set(terms.map(t=>JSON.stringify([t?.id,t?.status])));
 if(!outcomes.size)return pending;
 if(outcomes.size!==1||terms[0]?.status!=='completed'||!terms[0]?.id)return uncertain;
 if(!relations.some(i=>i.kind==='completed'))return pending;
 const turnId=terms[0].id;
 const answers=completed.filter(p=>p.threadId===threadId&&p.turnId===turnId&&p.item?.type==='agentMessage'&&
   p.item.phase==='final_answer').map(p=>p.item);
 const literals=new Set(answers.map(a=>JSON.stringify([a.id,a.text])));
 if(literals.size!==1)return uncertain;
 const {id:itemId,text}=answers[0];
 if(typeof itemId!=='string'||!itemId||typeof text!=='string'||!text.length||
    Buffer.byteLength(text)>2*1024*1024||Buffer.from(text,'utf8').toString('utf8')!==text)return uncertain;
 return {status:'concluded',completion:{threadId,turnId,itemId,agentId,text,sha256:sha256(text)}};
}

export function nativeCompletionPath(scope,completion){
 const revision=sha256(JSON.stringify([completion.threadId,completion.turnId,completion.sha256]));
 return confined(scope.root,path.basename(scope.handleFile)+'.'+revision+'.completion.json');
}

export function stageNativeCompletion(scope,completion){
 const file=nativeCompletionPath(scope,completion);
 const {text,...source}=completion;
 writeOnce(file,{agentId:source.agentId,status:'completed',finalResponse:text});
 return {...source,file};
}

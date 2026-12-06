import test from 'node:test';
import assert from 'node:assert/strict';
import {readPersistentNativeInterruption} from '../agents/codex/runtime/native-interruption-readback.mjs';

const binding={parentThreadId:'parent',parentTurnId:'p1',agentPath:'/root/check',
  agentThreadId:'child',childTurnId:'c1',cwd:'/isolated'};
function fixture(change=()=>{}) {
  const parent={id:'parent',cwd:'/isolated',turns:[{id:'p1',status:'completed',items:[
    {type:'subAgentActivity',kind:'started',agentPath:'/root/check',agentThreadId:'child'}]}]};
  const child={id:'child',cwd:'/isolated',parentThreadId:'parent',turns:[{
    id:'c1',status:'interrupted',items:[{type:'commandExecution',status:'completed',exitCode:0}]}]};
  let calls=0;
  return {request:async(method,{threadId,includeTurns})=>{
    assert.equal(method,'thread/read'); assert.equal(includeTurns,true); calls++;
    change(parent,child,calls);
    return {thread:threadId==='parent'?parent:child};
  }};
}
test('persistent exact interrupted readback only diagnoses; no PASS or dispatch',async()=>{
  const result=await readPersistentNativeInterruption(fixture(),binding);
  assert.equal(result.state,'interrupted-without-final');
  assert.equal(result.childTurnId,'c1');
  assert.equal(result.mayRedispatch,false);assert.equal(result.mayReplay,false);
});
for(const [name,change,reason] of [
  ['missing spawn',p=>p.turns[0].items=[],'ambiguous-child-spawn'],
  ['live original parent',p=>p.turns[0].status='inProgress','originating-parent-may-still-act'],
  ['later parent turn',p=>p.turns.push({id:'p2',status:'inProgress'}),'ambiguous-parent-turn'],
  ['wrong parent',(p,c)=>c.parentThreadId='foreign','child-history-unavailable'],
  ['a later turn',(p,c)=>c.turns.push({id:'c2',status:'inProgress'}),'unexpected-child-turn-history'],
  ['no terminal interrupted turn',(p,c)=>c.turns[0].status='completed','no-positive-interruption'],
  ['partial items',(p,c)=>c.turns[0].itemsView='summary','incomplete-child-items'],
  ['partial parent items',p=>p.turns[0].itemsView='summary','incomplete-parent-items'],
  ['parent gets a new turn while the child is read',(p,c,n)=>{if(n===2)p.turns.push({id:'p2',status:'inProgress'});},'parent-history-changed-during-readback'],
  ['an original literal appears on reread',(p,c,n)=>{if(n===3)c.turns[0].items.push({type:'agentMessage',phase:'final_answer',text:'late original'});},'preserve-original-response'],
  ['child changes during read',(p,c,n)=>{if(n===3)c.turns.push({id:'c2'});},'child-history-changed-during-readback'],
  ['an original literal exists',(p,c)=>c.turns[0].items.push({type:'agentMessage',phase:'final_answer',text:'original'}),'preserve-original-response'],
]) test(name,async()=>{
  const result=await readPersistentNativeInterruption(fixture(change),binding);
  assert.equal(result.reason,reason);
  assert.equal(result.mayRedispatch,false);
});
test('provider error is not a terminal conclusion',async()=>{
  const result=await readPersistentNativeInterruption({request:async()=>{throw new Error('not available')}},binding);
  assert.equal(result.reason,'native-read-failed');
});

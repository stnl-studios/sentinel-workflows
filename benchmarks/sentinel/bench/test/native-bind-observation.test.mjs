import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectFreshNativeBind} from '../native-bind-observation.mjs';
const parentThreadId='parent',parentTurnId='turn',operation='EXECUTE_SLICE',reservation={itemId:'reserve'};
const scope={parentThreadId,parentTurnId,operation,reservation};
const row=(method,params,context)=>({payload:{method,params:{threadId:'parent',turnId:'turn',...params}},context});
const dispatch=row('benchmark/dispatch',{}, {stage:operation});
const reserve=row('item/completed',{item:{id:'reserve',type:'commandExecution',exitCode:0}});
const spawn=(kind='started',fields={})=>row('item/completed',{item:{id:'child-event',type:'subAgentActivity',kind,agentPath:'/root/real_slice01',agentThreadId:'child',...fields}});
test('selects only the observed child, not the coordinator-transcribed name',()=>{
 assert.deepEqual(selectFreshNativeBind([dispatch,reserve,spawn()],scope),{status:'observed',agentId:'/root/real_slice01',childThreadId:'child',itemId:'child-event'});
});
test('does not guess absent, foreign, early, untrusted, or ambiguous activities',()=>{
 const foreign=spawn();foreign.payload.params.turnId='another';
 const badStage={...dispatch,context:{stage:'VALIDATE_SLICE'}};
 for(const [rows,status] of [
  [[dispatch,reserve],'pending'],[[dispatch,spawn(),reserve],'pending'],[[dispatch,reserve,foreign],'pending'],
  [[dispatch,reserve,spawn(),spawn()],'uncertain'],[[badStage,reserve,spawn()],'uncertain'],
  [[dispatch,reserve,spawn('started',{agentPath:'/root/../foreign'})],'uncertain'],
  [[dispatch,reserve,spawn('started',{agentThreadId:'parent'})],'uncertain'],
  [[dispatch,reserve,reserve,spawn()],'uncertain'],[[dispatch,reserve,spawn(),spawn('completed')],'ended'],
  [[dispatch,reserve,spawn(),row('turn/completed',{turn:{id:'turn'}})],'ended']
 ])assert.deepEqual(selectFreshNativeBind(rows,scope),{status});
});

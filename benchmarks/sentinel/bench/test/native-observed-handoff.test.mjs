import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {observeBinding,replayObservedBinding,selectObservedCompletion} from '../native-observed-bind.mjs';

const id=n=>n.repeat(8)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(12);
const workspace='/isolated/workspace',root='/isolated/temp',operation='EXECUTE_SLICE',slice='slice-02';
const handleFile=path.join(root,'handle.json'),runtime='/isolated/home/runtime.mjs';
const helper='/isolated/engine/native-observed-bind.mjs',file='/isolated/evidence/turn-2-native-bind-scope.json';
const scope={workspace,root,operation,slice,handleFile,runtime,activationId:id('a'),deliveryId:id('b')};
const owner={operation,slice,originActivationId:scope.activationId,deliveryId:scope.deliveryId,operationAttemptId:id('c')};
const allocationSha256='sha256:'+'d'.repeat(64),operationId=id('e'),dispatchId=id('f');
const identity={owner,handle:{operationId},operationRef:{operationId,allocationSha256}};
const requestSha256='sha256:'+'a'.repeat(64),originFile=path.join(workspace,'tmp/sentinel',id('2'),operationId,'round-1.origin.json');
const config={scope,workspace,parentThreadId:'parent'};
const row=(method,data={},context=null)=>({payload:{method,params:{threadId:'parent',turnId:'turn',...data}},context});
const dispatch=row('benchmark/dispatch',{}, {stage:operation});
const command=(id,command,value)=>row('item/completed',{item:{id,type:'commandExecution',command,cwd:workspace,exitCode:0,aggregatedOutput:JSON.stringify(value)}});
const reserveValue={phase:'dispatch-reserved',nextAction:'spawn-and-bind',owner,originFile,dispatchId,requestSha256,requestFile:originFile.replace('.origin.','.request.')};
const reserve=command('reserve',`node ${runtime} reserve-dispatch --handle ${handleFile}`,reserveValue);
const activity=(kind='started',agentThreadId='child')=>row('item/completed',{item:{id:'start',type:'subAgentActivity',kind,agentPath:'/root/actual',agentThreadId}});
const initial=[dispatch,reserve,activity()];
const proof={phase:'running',agentId:'/root/actual',originFile,benchmarkObservation:{reservationItemId:'reserve',startItemId:'start',parentTurnId:'turn',childThreadId:'child',requestSha256,dispatchId}};
const bind=command('bind',`'${process.execPath}' '${helper}' '--scope' '${file}'`,proof);
const term=row('turn/completed',{threadId:'child',turn:{id:'child-turn',status:'completed'}});
const answer=text=>row('item/completed',{threadId:'child',turnId:'child-turn',item:{id:'final',type:'agentMessage',phase:'final_answer',text}});

test('fresh handoff binds exact reserve and provider identity, not same-agent or a false owner',()=>{
 assert.equal(observeBinding(config,initial,identity).agentId,'/root/actual');
 assert.equal(observeBinding(config,initial,{...identity,owner:{...owner,slice:'slice-01'}}).status,'pending');
 assert.equal(observeBinding(config,initial,{...identity,operationRef:{operationId:id('2'),allocationSha256}}).status,'uncertain');
 const altered=structuredClone(reserve);altered.payload.params.item.aggregatedOutput=JSON.stringify({...reserveValue,nextAction:'bind-same-agent'});
 assert.equal(observeBinding(config,[dispatch,altered,activity()],identity).status,'pending');
});
test('historical role proof survives cleanup but refuses a rewritten child or digest',()=>{
 assert.equal(replayObservedBinding(config,initial,proof).childThreadId,'child');
 assert.equal(replayObservedBinding(config,initial,{...proof,agentId:'/root/copied_typo'}),null);
 assert.equal(replayObservedBinding(config,initial,{...proof,benchmarkObservation:{...proof.benchmarkObservation,requestSha256:allocationSha256}}),null);
});
test('capture selects the exact literal, even if malformed; neither coordinator prose nor pending results are captured',()=>{
 const malformed='{"result":{}}}';
 const select=rows=>selectObservedCompletion(config,rows,helper,file);
 assert.equal(select([...initial,bind,answer(malformed),term,activity('completed')]).completion.text,malformed);
 assert.equal(select([...initial,bind,answer(malformed)]).status,'pending');
 assert.equal(select([...initial,bind,answer(malformed),term,activity('completed'),answer('{}')]).status,'uncertain');
 assert.equal(select([...initial,answer(malformed),term,activity('completed')]).status,'pending');
});

test('an observed stock bind can be followed by alias capture, but a copied or ambiguous identity cannot',()=>{
 const stock=(agentId,overrides={})=>command('stock',`node ${runtime} bind-native --handle ${handleFile} --agent-id ${agentId}`,{
  phase:'running',nextAction:'await-same-agent',agentId,originFile,...overrides});
 const select=rows=>selectObservedCompletion(config,rows,helper,file);
 const verdict=answer('{"result":{"status":"TESTS_PASS"}}');
 const end=[verdict,term,activity('completed')];
 assert.equal(select([...initial,stock('/root/actual')]).status,'pending');
 assert.equal(select([...initial,stock('/root/actual'),...end]).completion.text,verdict.payload.params.item.text);
 assert.equal(select([...initial,stock('/root/wrong'),...end]).status,'uncertain');
 assert.equal(select([...initial,stock('/root/actual',{originFile:'/wrong'}),...end]).status,'uncertain');
 assert.equal(select([...initial,stock('/root/actual'),bind,...end]).status,'uncertain');
 const foreign=structuredClone(stock('/root/actual'));foreign.payload.params.item.command+=' && echo fake';
 assert.equal(select([...initial,foreign,...end]).status,'pending');
});

test('a separately admitted round in the same turn uses its own child and stock result',()=>{
 const secondRequest='sha256:'+'b'.repeat(64);
 const secondOrigin=originFile.replace('round-1.','round-2.');
 const reserve2=command('reserve-2',`node ${runtime} reserve-dispatch --handle ${handleFile}`,{
  ...reserveValue,originFile:secondOrigin,requestFile:secondOrigin.replace('.origin.','.request.'),requestSha256:secondRequest});
 const activity2=kind=>row('item/completed',{item:{id:'second-'+kind,type:'subAgentActivity',kind,agentPath:'/root/second',agentThreadId:'child-2'}});
 const stock2=command('bind-2',`node ${runtime} bind-native --handle ${handleFile} --agent-id /root/second`,{
  phase:'running',nextAction:'await-same-agent',agentId:'/root/second',originFile:secondOrigin});
 const past=[...initial,bind,term,activity('completed')],next=[...past,reserve2,activity2('started')];
 assert.equal(observeBinding(config,next,identity).agentId,'/root/second');
 assert.equal(observeBinding(config,[...initial,bind,reserve2,activity2('started')],identity).status,'uncertain');
 assert.equal(observeBinding(config,[...past,{...reserve2,payload:{...reserve2.payload,params:{...reserve2.payload.params,item:{...reserve2.payload.params.item,aggregatedOutput:JSON.stringify({...reserveValue,originFile:secondOrigin,requestFile:secondOrigin.replace('.origin.','.request.')})}}}},activity2('started')],identity).status,'uncertain');
 const final=row('item/completed',{threadId:'child-2',turnId:'child-2-turn',item:{id:'final-2',type:'agentMessage',phase:'final_answer',text:'{"status":"new"}'}});
 const late=row('turn/completed',{threadId:'child-2',turn:{id:'child-2-turn',status:'completed'}});
 const completed=selectObservedCompletion(config,[...next,stock2,final,late,activity2('completed')],helper,file);
 assert.equal(completed.completion.text,final.payload.params.item.text);
});

test('same stock reservation output cannot authenticate a copied handle path',()=>{
 const exact=command('reserve',`node ${runtime} reserve-dispatch --handle ${handleFile} --response-variant stnl-current-native-judgment-v1`,reserveValue);
 const copy=structuredClone(exact);
 copy.payload.params.item.command=copy.payload.params.item.command.replace(handleFile,path.join(root,'copied-handle.json'));
 assert.equal(observeBinding(config,[dispatch,exact,activity()],identity).status,'observed');
 assert.deepEqual(observeBinding(config,[dispatch,copy,activity()],identity),{status:'pending'});
 assert.equal(replayObservedBinding(config,[dispatch,copy,activity()],proof),null);
});

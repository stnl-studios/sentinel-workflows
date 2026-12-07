// Opt-in host regression. The App Server is real; its model replies are scripted
// on loopback. No credentials, global config, default test dependency or QA claim.
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {spawn,execFileSync,ChildProcess} from 'node:child_process';
import {PassThrough} from 'node:stream';
import {appServerRpc} from '../agents/codex/runtime/app-server-transport.mjs';
import {createInterface} from 'node:readline';
import {setTimeout as sleep} from 'node:timers/promises';
import {realpathSync,mkdtempSync} from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {fixture,implement} from './fixtures/portable-resume-independent.mjs';
import {runOwnedFormalValidation,resumeOwnedFormalValidation} from '../agents/codex/runtime/optional-formal-validation.mjs';
import {advanceOwnedCodexFormalRecovery,createOwnedCodexFormalRecoveryMode} from '../agents/codex/runtime/optional-formal-recovery-mode.mjs';
import {buildInstallPlan,applyInstallPlan} from './sentinel-install.mjs';
const executable=process.env.STNL_CODEX_APP_SERVER_BIN;
if(!executable||!path.isAbsolute(executable)) {
 throw new Error('Set STNL_CODEX_APP_SERVER_BIN to an absolute Codex executable path (App Server V2).');
}
await fs.access(executable);
const tmp=path.resolve('tmp');
await fs.mkdir(tmp,{recursive:true});
const cleanups=[];
try {
const f=await fixture({after:cleanup=>cleanups.push(cleanup)},true);
await implement(f,{slice:'slice-01'});
const installHome=await fs.mkdtemp(path.join(tmp,'native-install-'));
cleanups.push(()=>fs.rm(installHome,{recursive:true,force:true}));
assert.equal((await applyInstallPlan(await buildInstallPlan({repositoryRoot:process.cwd(),home:installHome,targets:['codex','claude']}))).blocked,false);
// Verify both distributions here; Claude Code is not executed.
const skills=host=>path.join(installHome,'.'+host,'skills');
const walk=async(dir,relative='')=>{
 const result=[];
 for(const item of await fs.readdir(path.join(dir,relative),{withFileTypes:true})){
  const name=path.join(relative,item.name);
  if(item.isDirectory())result.push(...await walk(dir,name));
  else {
   assert.ok(item.isFile(),'shared skills should contain regular files');
   result.push(name);
  }
 }
 return result.sort();
};
const common=await walk(skills('codex'));
assert.ok(common.length>0);
assert.deepEqual(common,await walk(skills('claude')));
for(const name of common)assert.deepEqual(
 await fs.readFile(path.join(skills('codex'),name)),
 await fs.readFile(path.join(skills('claude'),name)),name);
const baseDir=path.join(installHome,'.codex/skills/stnl-slice-quality-manager/runtime');
const ctrl=await import(pathToFileURL(path.join(baseDir,'execution-current-operation.mjs')).href);
const bridge=await import(pathToFileURL(path.join(baseDir,'native-interrupted-formal-inputs.mjs')).href);
const inspect=()=>JSON.parse(execFileSync(process.execPath,[path.join(baseDir,'execution-current-operation.mjs'),'inspect','--spec-path',f.specPath],{encoding:'utf8'}));
const launchCase=process.env.STNL_FIXTURE_OWNED_LAUNCH??null;
const activationId=inspect().activationId;
const open=launchCase?null:await ctrl.begin({specPath:f.specPath,slice:'slice-01',operation:'VALIDATE_SLICE',expectedActivationId:activationId});
const dispatch=open?await ctrl.reserveDispatch(open.handle,{responseVariant:'stnl-current-native-judgment-v1'}):null;
let shots=0;
const originalSpawn=ChildProcess.prototype.spawn;
ChildProcess.prototype.spawn=function(options){
 if(options.cwd===f.root && options.args?.some(a=>String(a).endsWith('src/pay.test.mjs')))shots++;
 return originalSpawn.call(this,options);
};
cleanups.push(()=>{ChildProcess.prototype.spawn=originalSpawn;});
let reviewReply, reviewRequests=0, finishOriginal=null;
const cwd=realpathSync(f.root);
const home=mkdtempSync(path.join(tmp,'native-mock-home-'));
cleanups.push(()=>fs.rm(home,{recursive:true,force:true}));
const sockets=new Set();
let requests=0;
const created=id=>({type:'response.created',response:{id}});
const completed=id=>({type:'response.completed',response:{id,usage:{input_tokens:1,output_tokens:1,total_tokens:2}}});

const output=(id,text)=>({type:'response.output_item.done',item:{type:'message',role:'assistant',id,phase:'final_answer',content:[{type:'output_text',text,annotations:[]}]}});
const server=createServer(async(req,res)=>{
 const chunks=[];for await(const str of req)chunks.push(str);let body;try{body=JSON.parse(Buffer.concat(chunks));}catch{body={};}
 if(req.method!=='POST'||!req.url.endsWith('/responses')){res.writeHead(404).end();return;}
 const num=++requests,id='resp_synthetic_'+num;
 const tools=(body.tools??[]).flatMap(t=>[t.name,...(t.tools??[]).map(x=>x.name)]).filter(Boolean);
 const inputs=body.input??[];
 const child=!tools.includes('spawn_agent');
 const rootContinued=inputs.some(i=>i.type==='function_call_output');
 res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});
 const send=event=>res.write('data: '+JSON.stringify(event)+'\n\n');
 send(created(id));
 if(reviewReply&&inputs.some(i=>i.role==='user'&&JSON.stringify(i.content).includes('reviewMaterial'))){reviewRequests++;send(output('msg_fixture_review',reviewReply));send(completed(id));res.end();return;}
 if(child){
  if(launchCase==='reviewer-terminal-before-bind'){
   send(output('msg_fixture_early','Synthetic reviewer finished before any formal verification.'));send(completed(id));res.end();return;
  }
  finishOriginal=text=>{send(output('msg_fixture_original',text));send(completed(id));res.end();};
  return;
 }
 if(launchCase==='no-reviewer'){send(output('msg_missing','Fixture host did not dispatch a reviewer.'));send(completed(id));res.end();return;}
 if(rootContinued){send(output('msg_fixture_root','Synthetic parent stopped without a verdict.'));send(completed(id));res.end();return;}
 const g=body.tools?.find(t=>t.tools?.some(q=>q.name==='spawn_agent'));
 const fork=inputs.some(i=>i.role==='user'&&JSON.stringify(i.content).includes('FIXTURE_INHERITED_HISTORY'));
 if(!g){res.end();return;}
 send({type:'response.output_item.done',item:{type:'function_call',id:'fc_fixture_'+num,
   call_id:'call_fixture_'+num,namespace:g.name,name:'spawn_agent',
   arguments:JSON.stringify({task_name:'fixture_'+num,message:'FIXTURE_CHILD_HOLD',fork_turns:fork?'all':'none'})}});
 send(completed(id));res.end();
});
server.on('connection',s=>{sockets.add(s);s.once('close',()=>sockets.delete(s));});
await new Promise((resolve,reject)=>{
 server.once('error',reject);
 server.listen(0,'127.0.0.1',resolve);
});
const port=server.address().port;

const client=spawn(executable,['app-server','--stdio','-c','analytics.enabled=false','-c','features.multi_agent_v2=true',
 '-c','model_provider="fixture"','-c','model="fixture-model"','-c','model_providers.fixture.name="Fixture"',
 '-c','model_providers.fixture.wire_api="responses"','-c',`model_providers.fixture.base_url="http://127.0.0.1:${port}/v1"`],
 {cwd,env:{PATH:process.env.PATH,HOME:home,CODEX_HOME:home,XDG_RUNTIME_DIR:home},stdio:['pipe','pipe','inherit']});
const exited=Promise.withResolvers();
client.once('exit',exited.resolve);
client.once('error',exited.resolve);
const lines=createInterface({input:client.stdout});const pending=new Map();const events=[];let id=0;
lines.on('line',line=>{let m;try{m=JSON.parse(line);}catch{return;}
 if(m.id&&pending.has(m.id)){const {resolve,reject}=pending.get(m.id);m.error?reject(Error(m.error.message)):resolve(m.result);}
 else if(m.method&&!m.id)events.push(m);
});
const request=(method,params)=>{const key=++id;let timer;return new Promise((resolve,reject)=>{
 pending.set(key,{resolve,reject});client.stdin.write(JSON.stringify({id:key,method,params})+'\n');
 timer=setTimeout(()=>reject(Error('RPC timeout '+method)),3500);
 }).finally(()=>{clearTimeout(timer);pending.delete(key);});};
try{
 await request('initialize',{clientInfo:{name:'synthetic_sentinel_fixture',version:'0.1.0'},capabilities:{experimentalApi:true}});
 client.stdin.write(JSON.stringify({method:'initialized'})+'\n');
 const read=async threadId=>(await request('thread/read',{threadId,includeTurns:true})).thread;
 const poll=async fn=>{
  for(let i=0;i<100;i++){
   const v=await fn().catch(e=>{if(!String(e.message).includes('is empty'))throw e;return null;});
   if(v)return v;
   await sleep(100);
  }
  throw Error('owned native state not observed');
 };
 const start=async()=>(await request('thread/start',{
  ephemeral:false,historyMode:'legacy',environments:[],cwd,sandbox:'read-only',approvalPolicy:'never',
 })).thread;
 const spawnReviewer=async inherited=>{
  const parent=await start();
  const {turn}=await request('turn/start',{threadId:parent.id,input:[{
   type:'text',text:inherited?'FIXTURE_INHERITED_HISTORY':'FIXTURE_PARENT_SPAWN',
  }]});
  const a=await poll(()=>Promise.resolve(events.find(m=>m.params?.threadId===parent.id
   &&m.params.item?.type==='subAgentActivity'&&m.params.item.kind==='started')?.params.item));
  const thread=await poll(async()=>{
   const child=await read(a.agentThreadId);
   return child.turns?.at(-1)?.status==='inProgress'?child:null;
  });
  assert.equal(thread.turns.length,inherited?2:1);
  const active=thread.turns.at(-1);
  assert.equal(active.rootTurnId,turn.id);
  return {forked:thread.forkedFromId!=null, binding:{parentThreadId:parent.id,parentTurnId:turn.id,agentThreadId:a.agentThreadId,childTurnId:active.id,agentPath:a.agentPath,cwd}};
 };
 const rpc={request};
 if(launchCase) {
  let boundReceipt=null,retainedBefore=null;
  const launchOptions={totalWaitMs:45000,threadEnvironment:[],
   onBound:async({binding,dispatch})=>{
    const verified=await ctrl.verifyNative(dispatch.originFile);
    assert.equal(verified.commands.length,1);
    assert.equal(verified.commands[0].exit,0);
    boundReceipt=path.join(path.dirname(dispatch.originFile),'round-1.verification.json');
    retainedBefore=await fs.readFile(boundReceipt);
    const answer=JSON.stringify({format:'stnl-current-native-judgment-v1',newFindings:[],result:{
     status:'PASS',commands:verified.commands.map(({command,exit})=>({command,exit})),
     evidence:'Synthetic AC-001 and the exact origin-bound verification passed.',
     findingReferences:'none',findingDispositions:'none',blockers:'none',
     unexpectedWorkspaceEffects:'none',persistenceSummary:'No runner edits.',
    }});
    if(launchCase==='interrupted'){
     reviewReply=answer;
     await request('turn/interrupt',{threadId:binding.agentThreadId,turnId:binding.childTurnId});
    }else{
     const finish=await poll(()=>Promise.resolve(finishOriginal));
     finish(answer);
    }
   },
  };
  let outcome;
  const historyCases=['reviewer-index-pending','reviewer-history-generic','reviewer-foreign-metadata','reviewer-index-exhausted','reviewer-terminal-before-bind','reviewer-interrupted-before-bind'];
  if(historyCases.includes(launchCase)){
   let clientStarts=0,originalTurns=0,faults=0,metadataReads=0;
   const fault=async(params,message)=>{
    const input=new PassThrough(),output=new PassThrough(),wire=appServerRpc({input,output});
    output.once('data',bytes=>{
     const frame=JSON.parse(String(bytes));
     input.write(JSON.stringify({id:frame.id,error:{code:-32601,message}})+'\n');
    });
    try {return await wire.request('thread/read',params);}
    finally {wire.close();input.destroy();output.destroy();}
   };
   const lane={async request(method,params){
    if(method==='thread/start')clientStarts++;
    if(method==='turn/start')originalTurns++;
    const presence=events.find(m=>m.params?.item?.type==='subAgentActivity'
      &&m.params.item.kind==='started'&&m.params.item.agentThreadId===params?.threadId)?.params.item;
    if(method==='thread/read'&&presence&&clientStarts===1){
     if(launchCase==='reviewer-terminal-before-bind'&&params.includeTurns) {
      // Use genuine terminal history from the real App Server before returning it.
      return poll(async()=>{const x=await request(method,params);
       return x.thread?.turns?.[0]?.status==='completed'?x:null;});
     }
     if(launchCase==='reviewer-interrupted-before-bind'&&params.includeTurns){
      const active=await poll(async()=>{const x=await request(method,params);
       return x.thread?.turns?.[0]?.status==='inProgress'?x.thread.turns[0]:null;});
      await request('turn/interrupt',{threadId:params.threadId,turnId:active.id});
      return poll(async()=>{const x=await request(method,params);
       return x.thread?.turns?.[0]?.status==='interrupted'?x:null;});
     }
     if(params.includeTurns&&(faults===0||launchCase==='reviewer-index-exhausted')){
      faults++;
      return fault(params,launchCase==='reviewer-history-generic'?'Unrecognized synthetic refusal':'list_turns is not supported yet');
     }
     if(!params.includeTurns&&faults>0) {
      metadataReads++;
      const x=await request(method,params);
      return {thread:{...x.thread,historyMode:'paginated',
       ...(launchCase==='reviewer-foreign-metadata'?{cwd:cwd+'/foreign'}:{})}};
     }
    }
    return request(method,params);
   }};
   outcome=await runOwnedFormalValidation(lane,{specPath:f.specPath,slice:'slice-01',expectedActivationId:activationId,...launchOptions});
   assert.equal(clientStarts,1);
   assert.equal(originalTurns,1);
   if(launchCase==='reviewer-index-pending'){assert.equal(faults,1);assert.equal(metadataReads,1);}
   else {
    const reasons={'reviewer-history-generic':'reviewer-history-refused','reviewer-foreign-metadata':'reviewer-identity-mismatch',
     'reviewer-index-exhausted':'reviewer-history-index-unavailable','reviewer-terminal-before-bind':'reviewer-ended-before-bind',
     'reviewer-interrupted-before-bind':'reviewer-ended-before-bind'};
    assert.equal(outcome.reason,'original-reviewer-not-proven',JSON.stringify(outcome));
    assert.equal(outcome.diagnostic.boundary,reasons[launchCase]);
    assert.equal(outcome.mayReplay,false);
    assert.equal(outcome.mayRedispatch,false);
    assert.throws(inspect,error=>JSON.parse(error.stdout).code==='OWNER_UNCERTAIN');
    assert.equal(shots,0);
    assert.equal(reviewRequests,0);
    if(launchCase==='reviewer-history-generic'){assert.equal(faults,1);assert.equal(metadataReads,0);}
    if(launchCase==='reviewer-foreign-metadata'){assert.equal(faults,1);assert.equal(metadataReads,1);}
    if(launchCase==='reviewer-index-exhausted'){assert.equal(faults,4);assert.equal(metadataReads,3);}
    if(launchCase==='reviewer-interrupted-before-bind')assert.equal(outcome.diagnostic.turnStatus,'interrupted');
   }
   console.log(JSON.stringify({attachment:launchCase,clientStarts,originalTurns,faults,metadataReads,diagnostic:outcome.diagnostic??null}));
  }else if(['resume-before-reserve','resume-before-send','lost-original-ack'].includes(launchCase)){
   const {handle}=await ctrl.begin({specPath:f.specPath,slice:'slice-01',operation:'VALIDATE_SLICE',
    expectedActivationId:activationId});
   const runner=await fs.readFile('agents/codex/.codex/agents/stnl_validation_runner.toml');
   const hash='sha256:'+createHash('sha256').update(runner).digest('hex');
   if(launchCase!=='resume-before-reserve')
    await ctrl.reserveDispatch(handle,{responseVariant:'stnl-current-native-judgment-v1',ownedLaunchContractSha256:hash});
   if(launchCase==='lost-original-ack'){
    let sends=0;
    const lossy={async request(method,params){
     if(method==='thread/start')sends++;
     const actual=await rpc.request(method,params);
     if(method==='thread/start')throw Error('discarded genuine owned provider acknowledgement');
     return actual;
    }};
    await assert.rejects(resumeOwnedFormalValidation(lossy,{handle,...launchOptions}),/discarded genuine/u);
    for(let i=0;i<2;i++){
     outcome=await resumeOwnedFormalValidation(lossy,{handle,...launchOptions});
     assert.equal(outcome.reason,'provider-request-uncertain');
    }
    assert.equal(sends,1);
   }else outcome=await resumeOwnedFormalValidation(rpc,{handle,...launchOptions});
  }else outcome=await runOwnedFormalValidation(rpc,{specPath:f.specPath,slice:'slice-01',
    expectedActivationId:activationId,...launchOptions});
  if(launchCase==='lost-original-ack'){
   assert.equal(outcome.reason,'provider-request-uncertain');
   assert.equal(shots,0);
   assert.equal(reviewRequests,0);
  }else if(launchCase==='no-reviewer'){
   assert.equal(outcome.reason,'original-reviewer-not-proven');
   assert.equal(shots,0);
   assert.equal(reviewRequests,0);
  }else if(!historyCases.includes(launchCase)||launchCase==='reviewer-index-pending'){
   assert.equal(outcome.status,'PASS',JSON.stringify(outcome));
   assert.equal(outcome.publication,'confirmed');
   assert.equal(shots,1);
   assert.equal(reviewRequests,launchCase==='interrupted'?1:0);
   assert.deepEqual(await fs.readFile(boundReceipt),retainedBefore);
   const final=inspect();
   assert.equal(final.deliveries[0].formalStatus,'PASS');
   assert.equal(final.deliveries[1].formalStatus,null);
   assert.equal(final.normalHandoff?.slice,'slice-02');
  }
  console.log(JSON.stringify({launcher:launchCase,outcome:outcome.state,realVerificationSubprocesses:shots,
    replacementReviewRequests:reviewRequests,scriptedProvider:true,identicalSharedSkillFiles:common.length}));
 } else {
 assert.throws(()=>createOwnedCodexFormalRecoveryMode(rpc),/explicitly enabled/u);
 const mode=createOwnedCodexFormalRecoveryMode(rpc,{enabled:true});
 const inherited=await spawnReviewer(true);
 const rejection=await bridge.bindOwnedCodexFormalReviewer(rpc,{handle:open.handle,providerBinding:inherited.binding});
 assert.equal(rejection.reason,inherited.forked?'child-history-unavailable':'unexpected-child-turn-history');
 assert.equal(rejection.mayReplay,false);
 assert.equal(shots,0);
 await request('turn/interrupt',{threadId:inherited.binding.agentThreadId,turnId:inherited.binding.childTurnId});
 const fresh=await spawnReviewer(false);
 assert.equal(fresh.forked,false);
 const providerBinding=fresh.binding;
 const {parentThreadId,parentTurnId,agentThreadId,childTurnId,agentPath}=providerBinding;
 const operation={agentId:agentPath,round:1,dispatchId:dispatch.dispatchId,operationAttemptId:open.owner.operationAttemptId,cwd};
 const args={handle:open.handle,providerBinding,operation};
 assert.equal((await mode.bindOriginal(open.handle,providerBinding)).phase,'running');
 const verified=await ctrl.verifyNative(dispatch.originFile);
 assert.equal(verified.commands.length,1);
 assert.equal(verified.commands[0].exit,0);
 assert.equal(shots,1,'observed exactly one real verification subprocess');
 const receipt=path.join(path.dirname(dispatch.originFile),'round-1.verification.json');
 const bytes=await fs.readFile(receipt);
 await request('turn/interrupt',{threadId:agentThreadId,turnId:childTurnId});
 await poll(async()=>{const q=await read(agentThreadId);return q.turns.at(-1)?.id===childTurnId&&q.turns.at(-1)?.status==='interrupted';});
 await poll(async()=>{const now=(await read(parentThreadId)).turns.at(-1);return now?.id===parentTurnId&&['completed','interrupted'].includes(now.status);});
 const fenced=await bridge.fenceOwnedNativeInterruptedReviewer(rpc,args);
 assert.equal(fenced.state,'original-reviewer-fenced');
 const pending=await ctrl.resume(open.handle);
 assert.equal(pending.nextAction,'stop-and-diagnose');
 assert.equal(pending.phase,'review-interrupted');
 assert.equal(pending.evidence.state,'review-pending');
 await assert.rejects(ctrl.publish(open.handle));
 const dropAck=process.env.STNL_FIXTURE_DROP_REVIEW_ACK==='1';
 let freshThreads=0,replacementTurns=0,replacementThreadId=null,readFaults=0;
 const readbackCase=process.env.STNL_FIXTURE_REPLACEMENT_READBACK??null;
 const flakyRead=async(params)=>{
  const input=new PassThrough(),output=new PassThrough(),wire=appServerRpc({input,output});
  const file=`/synthetic/history/rollout-${params.threadId}.jsonl`;
  const message=readbackCase==='generic'
   ?'synthetic generic internal error'
   :`failed to read thread: thread-store internal error: failed to read session metadata ${file}: rollout at ${file} is empty`;
  output.once('data',bytes=>input.write(JSON.stringify({id:JSON.parse(String(bytes)).id,error:{code:-32603,message}})+'\n'));
  try{return await wire.request('thread/read',params);}
  finally{wire.close();input.destroy();output.destroy();}
 };
 const countedRpc={async request(method,params){
  if(method==='thread/start')freshThreads++;
  if(method==='turn/start')replacementTurns++;
  if(method==='thread/read'&&params?.threadId===replacementThreadId&&params.includeTurns
   &&readbackCase&&(readFaults===0||readbackCase==='persistent')){
   readFaults++;return flakyRead(params);
  }
  const value=await request(method,params);
  if(method==='thread/start')replacementThreadId=value.thread.id;
  if(method==='turn/start'&&dropAck)throw Error('controlled lost acknowledgement');
  return value;
 }};
 reviewReply=JSON.stringify({format:'stnl-current-native-judgment-v1',newFindings:[],result:{status:'PASS',
   commands:verified.commands.map(item=>({command:item.command,exit:item.exit})),evidence:'Deterministic synthetic AC-001 returns paid and original checks passed.',
   findingReferences:'none',findingDispositions:'none',blockers:'none',unexpectedWorkspaceEffects:'none',persistenceSummary:'No runner edits.'}});
 const advance=()=>advanceOwnedCodexFormalRecovery(countedRpc,{handle:open.handle});
 if(dropAck){
  for(let i=0;i<2;i++)assert.equal((await advance()).state,'replacement-dispatch-unconfirmed');
  assert.equal(freshThreads,1);
  assert.equal(replacementTurns,1);
  assert.equal(shots,1);
  assert.deepEqual(await fs.readFile(receipt),bytes);
  await assert.rejects(ctrl.publish(open.handle));
  console.log(JSON.stringify({provider:'loopback scripted',lostAcknowledgement:true,
    replacementTurns,realVerificationSubprocesses:shots,receiptUnchanged:true,publicationRefused:true}));
 }else if(['generic','persistent'].includes(readbackCase)){
  const outcome=await advance();
  assert.equal(outcome.reason,'replacement-readback-unavailable');
  assert.equal(outcome.diagnostic.boundary,readbackCase==='generic'?'replacement-history-refused':'replacement-history-not-materialized');
  assert.equal(outcome.diagnostic.rpcCode,-32603);
  assert.equal(readFaults,readbackCase==='generic'?1:4);
  assert.equal(freshThreads,1);
  assert.equal(replacementTurns,1);
  assert.equal(shots,1);
  assert.deepEqual(await fs.readFile(receipt),bytes);
  await assert.rejects(ctrl.publish(open.handle));
  console.log(JSON.stringify({provider:'loopback scripted',readbackCase,readFaults,replacementTurns,realVerificationSubprocesses:shots,receiptUnchanged:true,publicationRefused:true}));
 }else{
 const countedMode=createOwnedCodexFormalRecoveryMode(countedRpc,{enabled:true});
 const captured=await countedMode.resume(open.handle);
 assert.equal(captured.status,'PASS',JSON.stringify(captured));
 assert.equal(readFaults,readbackCase==='once'?1:0);
 assert.equal(freshThreads,1);
 assert.equal(replacementTurns,1);
 assert.notEqual(replacementThreadId,agentThreadId);
 const replacement=await read(replacementThreadId);
 assert.equal(replacement.forkedFromId??null,null);
 assert.equal(replacement.turns.length,1);
 assert.ok(replacement.turns[0].items.every(item=>['userMessage','reasoning','agentMessage'].includes(item.type)),
   'independent reviewer did not report tool activity');
 assert.deepEqual(await fs.readFile(receipt),bytes);
 assert.equal(captured.publication,'confirmed');
 const after=inspect();
 assert.equal(after.deliveries[0].formalStatus,'PASS');
 assert.equal(after.deliveries[1].formalStatus,null);
 assert.equal(after.normalHandoff?.slice,'slice-02');
 assert.equal((await countedMode.resume(open.handle)).nextAction,'none');
 assert.equal(replacementTurns,1);
 console.log(JSON.stringify({provider:'loopback scripted',inheritedHistoryRejected:true,realVerificationSubprocesses:shots,
  settled:'PASS-with-scripted-provider',readbackCase,readFaults,receiptUnchanged:true,nextNotStarted:true,identicalSharedSkillFiles:common.length}));
 assert.equal(shots,1,'no verification replay during recovery or publication');
 }
 }
}finally{
 lines.close();
 client.stdin.end();
 client.kill();
 for(const socket of sockets)socket.destroy();
 server.close();
 await Promise.race([exited.promise,sleep(1000)]);
}
}finally{
 for(const cleanup of cleanups.reverse())await cleanup();
}

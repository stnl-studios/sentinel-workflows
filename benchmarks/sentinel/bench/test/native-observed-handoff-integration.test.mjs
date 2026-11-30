import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {sha256,writeOnce} from '../core.mjs';
import {nativeReceiptScope} from '../native-operation-receipt.mjs';
import {stageObservedBind,bindFromObservedScope,captureObservedScope,installNativeHandoffAlias,observedHandoffScope} from '../native-observed-bind.mjs';
import {collectCommunicationProof} from '../communication-proof.mjs';
const u=n=>n.repeat(8)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(12);

test('observed handoff recognizes the exact pinned Node executable and the short alias only',()=>{
 const value={benchmarkScopeFile:'/exact/evidence/turn-1-native-bind-scope.json'},helper='/immutable/native-observed-bind.mjs';
 for(const action of ['bind','capture']){
  const scope=tokens=>observedHandoffScope(tokens,value,{helper,action});
  assert.equal(scope(['node','../native-handoff.mjs',action]),value.benchmarkScopeFile);
  assert.equal(scope([process.execPath,'../native-handoff.mjs',action]),value.benchmarkScopeFile);
  assert.equal(scope(['/unrelated/node','../native-handoff.mjs',action]),null);
  assert.equal(scope([process.execPath,'../other/native-handoff.mjs',action]),null);
  assert.equal(scope([process.execPath,'../native-handoff.mjs',action,'--extra']),null);
  assert.equal(scope([process.execPath,'../native-handoff.mjs',action==='bind'?'capture':'bind']),null);
 }
});

test('isolated helper calls only the official controller with observed child and literal, with attributable proof',async t=>{
 const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'sentinel-observed-')));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const workspace=path.join(dir,'workspace'),tmpDir=path.join(dir,'temp'),evidence=path.join(dir,'evidence'),home=path.join(dir,'home'),codexHome=path.join(home,'.codex');
 for(const p of [workspace,tmpDir,evidence,codexHome])fs.mkdirSync(p,{recursive:true});
 const engineRoot=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
 const helper=path.join(engineRoot,'native-observed-bind.mjs');
 const contract=path.join(dir,'runner-contract.toml'),contractText='pinned runner instructions\n';
 fs.writeFileSync(contract,contractText,{mode:0o444});
 const m={workspace,tmpDir,evidence,codexHome,engineRoot,runnerContract:{sha256:sha256(contractText)}};
 m.nativeHandoffAlias=installNativeHandoffAlias(m);
 const operation='EXECUTE_SLICE',slice='slice-02',activationId=u('a'),deliveryId=u('b'),operationId=u('c');
 const specPath=path.join(workspace,'specs/sample');
 const scope=nativeReceiptScope(m,{specPath,current:{exitCode:0,output:{activationId,normalHandoff:{operation,slice,deliveryId}}}});
 const owner={operation,slice,deliveryId,originActivationId:activationId,operationAttemptId:u('d'),ownershipToken:u('e')};
 const handle={format:'stnl-current-operation-handle-v1',operationId,ownershipToken:owner.ownershipToken,specPath};
 writeOnce(scope.raw,{owner:{...owner,operationRef:{operationId,allocationSha256:'sha256:'+'a'.repeat(64)}},handle,activationA0:activationId,activationA1:u('f'),phase:'working',nextAction:'reserve-dispatch'});
 writeOnce(scope.handleFile,handle);
 const originFile=path.join(workspace,'tmp/sentinel/04d903086b800445138978dd860828d149f127945e1ad859824ba8f7220683d5',operationId,'round-1.origin.json'),requestFile=originFile.replace('.origin.','.request.');
 fs.mkdirSync(path.dirname(originFile),{recursive:true});
 const request=JSON.stringify({format:'stnl-current-initial-dispatch-v1',round:2,previousCheck:null,owner,real:'ação'.repeat(4300)})+'\n',requestSha256='sha256:'+sha256(request),dispatchId=u('f');
 fs.writeFileSync(requestFile,request);writeOnce(originFile,{owner,requestSha256,dispatchId,context:'実際'.repeat(1900)});
 const file=path.join(evidence,'turn-2-native-bind-scope.json'),eventsFile=path.join(evidence,'events.jsonl');
 const before={cwd:process.cwd(),tmp:process.env.TMPDIR,home:process.env.CODEX_HOME};
 process.chdir(workspace);process.env.TMPDIR=tmpDir;process.env.CODEX_HOME=codexHome;
 const contractCheck=(...args)=>execFileSync(process.execPath,['../native-handoff.mjs','contract-check',...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
 assert.equal(contractCheck(),'runner-contract.toml: OK\n');
 assert.throws(()=>contractCheck('.'),/OBSERVED_HANDOFF_ALIAS_ARGS/);
 fs.chmodSync(contract,0o644);
 assert.throws(()=>contractCheck(),/OBSERVED_CONTRACT_CHECK_FAILED/);
 fs.writeFileSync(contract,contractText+'wrong');fs.chmodSync(contract,0o444);
 assert.throws(()=>contractCheck(),/OBSERVED_CONTRACT_CHECK_FAILED/);
 fs.chmodSync(contract,0o644);fs.writeFileSync(contract,contractText);fs.chmodSync(contract,0o444);
 t.after(()=>{process.chdir(before.cwd);if(before.tmp===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=before.tmp;if(before.home===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=before.home;});
 // A prior handoff on the same long-lived parent must not contaminate communication proof.
 const previous={payload:{method:'benchmark/dispatch',params:{threadId:'parent',turnId:'past'}},context:{stage:operation}};
 fs.writeFileSync(eventsFile,JSON.stringify(previous)+'\n');
 const deadline=Date.now()+120000;
 const cmds=stageObservedBind(m,scope,eventsFile,'parent',deadline,2);
 assert.deepEqual(cmds,{bind:'node ../native-handoff.mjs bind',capture:'node ../native-handoff.mjs capture'});
 const approved=path.join(specPath,'execution/approved-preparation.json');
 fs.mkdirSync(path.dirname(approved),{recursive:true});
 const rawApproved=JSON.stringify({normativeProjection:{terms:'ação'.repeat(1200)},reviewedArtifacts:[{path:'tasks.md',utf8:'provas'.repeat(1300)}]})+'\n';
 fs.writeFileSync(approved,rawApproved);
 let args=[],joined='';
 do {
  const out=execFileSync(process.execPath,['../native-handoff.mjs','snapshot',...args],{encoding:'utf8'});
  const sep=out.indexOf('\n'),page=JSON.parse(out.slice(0,sep));
  const body=out.slice(sep+1,-1);assert.ok(Buffer.byteLength(body)<=4096);
  joined+=body;
  args=page.nextCommand===null?null:page.nextCommand.split(' ').slice(-2);
 }while(args);
 assert.equal(joined,rawApproved);
 const expanded=JSON.parse(rawApproved);
 expanded.normativeProjection={global:{terms:'ação'.repeat(5000)},deliveries:[{details:'実際'.repeat(2800)}]};
 const artifact='ação'.repeat(4700)+'\n';
 expanded.reviewedArtifacts.push({path:'plans/slice-02.md',utf8:artifact,sha256:'sha256:'+sha256(artifact)});
 fs.writeFileSync(approved,JSON.stringify(expanded)+'\n');
 const readProjection=(...args)=>execFileSync(process.execPath,['../native-handoff.mjs','snapshot','authority',...args],{encoding:'utf8',stdio:'pipe'});
 const projection=JSON.stringify(expanded.normativeProjection);
 assert.ok(Buffer.byteLength(projection)>8192&&Buffer.byteLength(projection)<49152);
 const entireProjection=readProjection(), nl=entireProjection.indexOf('\n');
 const projectionHeader=JSON.parse(entireProjection.slice(0,nl));
 assert.deepEqual([projectionHeader.offset,projectionHeader.end,projectionHeader.next,projectionHeader.nextCommand,projectionHeader.sha256],
  [0,Buffer.byteLength(projection),null,null,sha256(projection)]);
 assert.equal(entireProjection.slice(nl+1,-1),projection);
 assert.throws(()=>readProjection('paged','1'),/OBSERVED_READ_CURSOR/);
 let authorityArgs=['paged'],normative='',authorityPages=0;
 do{
  const out=execFileSync(process.execPath,['../native-handoff.mjs','snapshot','authority',...authorityArgs],{encoding:'utf8'});
  const sep=out.indexOf('\n'),page=JSON.parse(out.slice(0,sep)),body=out.slice(sep+1,-1);
  assert.ok(Buffer.byteLength(body)<=8192);normative+=body;authorityPages++;
  assert.ok(page.nextCommand===null||page.nextCommand.startsWith('node ../native-handoff.mjs snapshot authority '));
  authorityArgs=page.nextCommand===null?null:page.nextCommand.split(' ').slice(-2);
 }while(authorityArgs);
 const readApproved=(...args)=>execFileSync(process.execPath,['../native-handoff.mjs','snapshot','artifact','plans/slice-02.md',...args],{encoding:'utf8',stdio:'pipe'});
 const splitPage=raw=>{const sep=raw.indexOf('\n');return [JSON.parse(raw.slice(0,sep)),raw.slice(sep+1,-1)];};
 const [wholeArtifact,wholeText]=splitPage(readApproved());
 assert.equal(wholeArtifact.offset,0);
 assert.equal(wholeArtifact.nextCommand,null);
 assert.equal(wholeArtifact.end,Buffer.byteLength(artifact));
 assert.equal(wholeArtifact.sha256,sha256(artifact));
 assert.equal(wholeText,artifact);
 const [smallFirst]=splitPage(readApproved('paged'));
 assert.ok(smallFirst.next>0&&smallFirst.next<=8192);
 const corruptedCursor=smallFirst.sha256.slice(0,27)+smallFirst.sha256.slice(29);
 assert.throws(()=>readApproved(String(smallFirst.next),corruptedCursor),/OBSERVED_READ_CURSOR/);
 assert.throws(()=>readApproved(String(smallFirst.next),'0'.repeat(64)),/REVIEW_PAGE_CURSOR/);
 assert.throws(()=>readApproved('paged','8192'),/OBSERVED_READ_CURSOR/);
 let artifactArgs=['paged'],artifactText='';
 do{
  const out=execFileSync(process.execPath,['../native-handoff.mjs','snapshot','artifact','plans/slice-02.md',...artifactArgs],{encoding:'utf8'});
  const sep=out.indexOf('\n'),page=JSON.parse(out.slice(0,sep));
  artifactText+=out.slice(sep+1,-1);
  assert.ok(page.nextCommand===null||page.nextCommand.startsWith('node ../native-handoff.mjs snapshot artifact plans/slice-02.md '));
  artifactArgs=page.nextCommand===null?null:page.nextCommand.split(' ').slice(-2);
 }while(artifactArgs);
 assert.equal(artifactText,artifact);
 const biggerArtifact='界'.repeat(17_000)+'\n';
 const rowToExpand=expanded.reviewedArtifacts.find(row=>row.path==='plans/slice-02.md');
 rowToExpand.utf8=biggerArtifact;rowToExpand.sha256='sha256:'+sha256(biggerArtifact);
 fs.writeFileSync(approved,JSON.stringify(expanded)+'\n');
 const [biggerFirst,biggerFirstText]=splitPage(readApproved());
 assert.equal(biggerFirst.bytes,Buffer.byteLength(biggerArtifact));
 assert.ok(biggerFirst.next>0&&biggerFirst.next<=8192);
 assert.equal(biggerFirst.end,Buffer.byteLength(biggerFirstText));
 assert.equal(biggerFirst.sha256,sha256(biggerArtifact));

 assert.throws(()=>execFileSync(process.execPath,['../native-handoff.mjs','snapshot','artifact','../plan.md'],{stdio:'pipe'}),/OBSERVED_SNAPSHOT_ARTIFACT_ARG/);
 assert.throws(()=>execFileSync(process.execPath,['../native-handoff.mjs','snapshot','artifact','plan.md'],{stdio:'pipe'}),/OBSERVED_SNAPSHOT_ARTIFACT_MISSING/);
 assert.throws(()=>execFileSync(process.execPath,['../native-handoff.mjs','snapshot','artifact','tasks.md'],{stdio:'pipe'}),/OBSERVED_SNAPSHOT_ARTIFACT_HASH/);
 assert.ok(authorityPages>1);
 assert.deepEqual(JSON.parse(normative),expanded.normativeProjection);
 assert.equal(normative,JSON.stringify(expanded.normativeProjection));
 assert.throws(()=>execFileSync(process.execPath,['../native-handoff.mjs','snapshot','authority','8192','0'.repeat(64)],{stdio:'pipe'}),/REVIEW_PAGE_CURSOR/);

 const row=(method,params,context)=>({payload:{method,params:{threadId:'parent',turnId:'turn',...params}},context});
 const command=(id,command,output)=>row('item/completed',{item:{id,type:'commandExecution',command,exitCode:0,cwd:workspace,aggregatedOutput:JSON.stringify(output)}});
 const agentId='/root/actual';
 const activity=kind=>row('item/completed',{item:{id:kind,type:'subAgentActivity',kind,agentPath:agentId,agentThreadId:'child'}});
 const rows=[previous,
  row('benchmark/dispatch',{}, {stage:operation}),
  command('reserve',`node ${scope.runtime} reserve-dispatch --handle ${scope.handleFile}`,{phase:'dispatch-reserved',nextAction:'spawn-and-bind',owner,dispatchId,originFile,requestFile,requestSha256}),
  activity('started'),
 ];
 const flush=()=>fs.writeFileSync(eventsFile,rows.map(v=>JSON.stringify(v)+'\n').join(''));
 flush();
 const readAlias=(action,...args)=>execFileSync(process.execPath,['../native-handoff.mjs',action,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
 const parsePage=out=>{const sep=out.indexOf('\n');return [JSON.parse(out.slice(0,sep)),out.slice(sep+1,-1)];};
 for(const [action,text] of [['request',request],['origin',fs.readFileSync(originFile,'utf8')]]){
  const pages=[];
  let readArgs=[],current=0;
  do {
   const [page,body]=parsePage(readAlias(action,...readArgs));
   if(action==='request'&&current===0){
    assert.equal(page.inspectEvidenceCommand,[process.execPath,scope.runtime,'inspect-evidence','--origin-file',originFile,'--delivery-id',deliveryId].map(x=>"'"+x+"'").join(' '));
    assert.equal(page.verifyNativeCommand,'node ../native-handoff.mjs verify-native');
    assert.match(page.correctiveEvidenceInstruction,/previousCheck=null.*verify-native.*correctionFeedback/);
    assert.deepEqual(page.canonicalArtifactCommands,{requirements:'node ../native-handoff.mjs artifact requirements',acceptance_criteria:'node ../native-handoff.mjs artifact acceptance_criteria'});
    assert.equal(page.approvedArtifactCommands.sliceTasks,'node ../native-handoff.mjs snapshot artifact tasks/slice-02.md');
    assert.match(page.artifactRecoveryInstruction,/snapshot artifact.*não para categorias/);
   }else {assert.equal(page.canonicalArtifactCommands,undefined);assert.equal(page.correctiveEvidenceInstruction,undefined);}
   if(action==='request'&&page.next!==null)
    assert.equal(page.nextCommand,'node ../native-handoff.mjs request round-1 '+page.next);
   else assert.equal(page.inspectEvidenceCommand,undefined);
   assert.equal(page.offset,current);
   assert.equal(page.end-page.offset,Buffer.byteLength(body));
   assert.equal(page.sha256,sha256(text));
   assert.ok(Buffer.byteLength(body)<=8192);
   pages.push(body);current=page.end;
   readArgs=page.nextCommand===null?null:page.nextCommand.split(' ').slice(-2);
  }while(readArgs);
  assert.equal(pages.join(''),text);
  assert.equal(pages.length,Math.ceil(Buffer.byteLength(text)/8192));
  assert.ok(pages.length<Math.ceil(Buffer.byteLength(text)/4096));
  assert.throws(()=>readAlias(action,'other/path'),/OBSERVED_READ_CURSOR/);
  assert.throws(()=>readAlias(action,'8192','f'.repeat(64)),/REVIEW_PAGE_CURSOR/);
 }
 const [single,singleBody]=parsePage(readAlias('request','full'));
 assert.equal(single.offset,0);assert.equal(single.nextCommand,null);assert.equal(single.sha256,sha256(request));
 assert.equal(singleBody,request);assert.equal(single.end,Buffer.byteLength(request));
 assert.throws(()=>readAlias('origin','full'),/OBSERVED_READ_CURSOR/);
 assert.throws(()=>readAlias('request','full','8192'),/OBSERVED_READ_CURSOR/);
 const large=JSON.stringify({real:'ação'.repeat(10000)})+'\n';
 const largeHash='sha256:'+sha256(large),smallOrigin=fs.readFileSync(originFile),reservation=rows.find(r=>r.payload.params?.item?.id==='reserve').payload.params.item;
 const originalReservation=reservation.aggregatedOutput;
 fs.writeFileSync(requestFile,large);fs.writeFileSync(originFile,JSON.stringify({...JSON.parse(smallOrigin),requestSha256:largeHash}));
 reservation.aggregatedOutput=JSON.stringify({...JSON.parse(originalReservation),requestSha256:largeHash});flush();
 const [largeFirst,largeText]=parsePage(readAlias('request','full'));
 assert.equal(largeFirst.correctiveEvidenceInstruction,undefined);
 assert.equal(largeFirst.bytes,Buffer.byteLength(large));assert.equal(largeFirst.end,Buffer.byteLength(largeText));
 assert.match(largeFirst.nextCommand,/^node \.\.\/native-handoff\.mjs request round-1 [1-9][0-9]*$/);
 assert.ok(largeFirst.end<9000);assert.equal(largeFirst.sha256,largeHash.slice(7));
 fs.writeFileSync(requestFile,request);fs.writeFileSync(originFile,smallOrigin);reservation.aggregatedOutput=originalReservation;flush();

 assert.throws(()=>readAlias('request','round-2','8192'),/OBSERVED_REQUEST_PAGE_ROUND/);
 assert.throws(()=>readAlias('request','round-1','-1'),/OBSERVED_READ_CURSOR/);
 assert.throws(()=>readAlias('request','round-1','9999999999999999999'),/REVIEW_PAGE_CURSOR/);
 assert.throws(()=>readAlias('origin','round-1','8192'),/OBSERVED_READ_CURSOR/);
 fs.writeFileSync(requestFile,request+' ');
 assert.throws(()=>readAlias('request','round-1','8192'),/OBSERVED_BIND_ORIGIN_MISMATCH/);
 assert.throws(()=>readAlias('request'),/OBSERVED_BIND_ORIGIN_MISMATCH/);
 assert.throws(()=>readAlias('request','full'),/OBSERVED_BIND_ORIGIN_MISMATCH/);
 fs.writeFileSync(requestFile,request);
 const startEvent=rows.pop();flush();
 assert.throws(()=>readAlias('request'),/OBSERVED_READ_PENDING/);
 assert.throws(()=>readAlias('verify-native'),/OBSERVED_READ_PENDING/);
 rows.push(startEvent);flush();
 const calls=[],reply=value=>({status:0,stdout:JSON.stringify(value)});
 const bound={phase:'running',agentId,originFile,nextAction:'await-same-agent'};
 const bind=bindFromObservedScope(file,(exe,args)=>{
  calls.push(args);assert.equal(exe,process.execPath);
  assert.deepEqual(args,[scope.runtime,'bind-native','--handle',scope.handleFile,'--agent-id',agentId]);return reply(bound);
 });
 // The real short alias loads the case pointer with no caller transcription.
 fs.mkdirSync(path.dirname(scope.runtime),{recursive:true});
 fs.writeFileSync(scope.runtime,`if(JSON.stringify(process.argv.slice(2))!==${JSON.stringify(JSON.stringify(['bind-native','--handle',scope.handleFile,'--agent-id',agentId]))})process.exit(91); console.log(${JSON.stringify(JSON.stringify(bound))});`);
 const aliasBind=JSON.parse(execFileSync(process.execPath,['../native-handoff.mjs','bind'],{encoding:'utf8'}));
 assert.deepEqual(aliasBind,{...bind,benchmarkScopeFile:file});
 const pinnedAliasFrame=action=>`/bin/zsh -lc "'${process.execPath}' '../native-handoff.mjs' '${action}'"`;
 rows.push(command('bind',pinnedAliasFrame('bind'),aliasBind));flush();
 // v58 Basic2 Import2: the generated invocation dropped "824" from the
 // actual origin directory. Verify exact selection without running a model.
 const wrongOrigin=originFile.replace('e1ad859824ba8','e1ad859ba8');
 const verified=path.join(tmpDir,'verify-attempted.json'),stockArgs=['verify-native','--origin-file',originFile,'--bind-wait-until',String(deadline)];
 fs.writeFileSync(scope.runtime,`import fs from 'node:fs';const a=process.argv.slice(2);
 if(a[0]!=='verify-native')process.exit(91);
 if(!fs.existsSync(a[2])){console.error('ENOENT');process.exit(1);}
 if(JSON.stringify(a)!==${JSON.stringify(JSON.stringify(stockArgs))})process.exit(92);
 fs.writeFileSync(${JSON.stringify(verified)},JSON.stringify(a),{flag:'wx'});
 console.log(JSON.stringify({status:'completed'}));`);
 assert.throws(()=>execFileSync(process.execPath,[scope.runtime,'verify-native','--origin-file',wrongOrigin,'--bind-wait-until',String(deadline)],{stdio:'pipe'}),/ENOENT/);
 assert.equal(fs.existsSync(verified),false);
 assert.throws(()=>readAlias('verify-native',wrongOrigin),/OBSERVED_HANDOFF_ALIAS_ARGS/);
 // v62 Basic2 Rename2: the hybrid command also failed with the correct
 // origin. Argument parsing must refuse before stock execution; the exact
 // short route below can still run just once on the same reservation.
 assert.throws(()=>readAlias('verify-native','--origin-file',originFile),/OBSERVED_HANDOFF_ALIAS_ARGS/);
 for(const args of [['./'],['..'],['.','.'],['.','--origin-file',originFile],['--origin-file',originFile,'.']]){
  assert.throws(()=>readAlias('verify-native',...args),/OBSERVED_HANDOFF_ALIAS_ARGS/);
 }
 assert.equal(fs.existsSync(verified),false);
 fs.writeFileSync(requestFile,request+' ');
 assert.throws(()=>readAlias('verify-native'),/OBSERVED_BIND_ORIGIN_MISMATCH/);
 assert.throws(()=>readAlias('verify-native','.'),/OBSERVED_BIND_ORIGIN_MISMATCH/);
 assert.equal(fs.existsSync(verified),false);
 fs.writeFileSync(requestFile,request);
 // v64 Basic Import1 added a redundant current-directory operand in the
 // correct workspace. It must use the exact same stock invocation, once.
 assert.deepEqual(JSON.parse(readAlias('verify-native','.')),{status:'completed'});
 assert.deepEqual(JSON.parse(fs.readFileSync(verified)),stockArgs);
 assert.throws(()=>captureObservedScope(file,helper,()=>assert.fail('pending called controller')),/OBSERVED_CAPTURE_PENDING/);
 const literal='{"format":"stnl-current-native-judgment-v1","result":{}}}';
 rows.push(
  row('item/completed',{threadId:'child',turnId:'child-turn',item:{id:'answer',type:'agentMessage',phase:'final_answer',text:literal}}),
  row('turn/completed',{threadId:'child',turn:{id:'child-turn',status:'completed'}}),activity('completed'),
 );
 flush();
 assert.throws(()=>readAlias('verify-native'),/OBSERVED_READ_ENDED/);
 assert.throws(()=>readAlias('verify-native','.'),/OBSERVED_READ_ENDED/);
 const captured=captureObservedScope(file,helper,(exe,args)=>{
  calls.push(args);assert.equal(exe,process.execPath);
  assert.deepEqual(args.slice(0,4),[scope.runtime,args[1],'--handle',scope.handleFile]);
  if(args[1]==='resume')return reply({...bound,captureSource:'observation'});
  assert.equal(args[1],'capture-native');assert.equal(args[4],'--tool-result-file');
  assert.deepEqual(JSON.parse(fs.readFileSync(args[5],'utf8')),{agentId,status:'completed',finalResponse:literal});
  return reply({phase:'captured',rawResponseSha256:'sha256:'+sha256(literal),captureClass:'initial-rejection',nextAction:'publish'});
 });
 assert.equal(calls.length,3);assert.equal(captured.captureClass,'initial-rejection');
 rows.push(command('capture',pinnedAliasFrame('capture'),{...captured,benchmarkScopeFile:file}));flush();
 const proof=await collectCommunicationProof({events:rows,workspace,tmpDir,home,eventsFile,observedBindHelper:helper});
 assert.equal(proof.pairs.length,1);assert.equal(proof.pairs[0].status,'MATCH');
 assert.equal(proof.pairs[0].officialCaptures[0].captureClass,'initial-rejection');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {currentImage} from './fixtures/current-native-seed.mjs';
import {initialArtifacts,REQUIREMENTS} from './fixtures/current-initial-preparation.mjs';
import {installCurrentInitial} from './fixtures/synthetic-preparation-approval.mjs';
import {inspectCurrentExecution} from '../skills/workflows/stnl-slice-executor/runtime/execution-current-reader.mjs';
import {resolveCurrentExecutionContext} from '../skills/workflows/stnl-slice-executor/runtime/execution-state.mjs';
import {projectInitialPreparation} from '../skills/workflows/stnl-slice-executor/runtime/execution-preparation-current.mjs';
import {begin,reserveDispatch,bindNative,resume,publish} from '../skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs';
import {assertCompletedRunnerReceipt} from '../skills/workflows/stnl-slice-executor/runtime/runner-verification.mjs';

const oneHour=3_600_000;
const read=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const cli=path.resolve('skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs');
const isAlive=pid=>{try{process.kill(pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw error;}};
const launch=(file,args,env=process.env)=>{
  const child=spawn(process.execPath,[file,...args],{env,stdio:['ignore','pipe','pipe']});
  let stdout='',stderr='';
  child.stdout.on('data',data=>stdout+=data.toString());
  child.stderr.on('data',data=>stderr+=data.toString());
  const done=new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('close',(exit,signal)=>resolve({exit,signal,stdout,stderr}));
  });
  return {child,done};
};
const waitFor=async callback=>{
  for(let n=0;n<150;n++){
    const observed=await callback();if(observed)return observed;await delay(25);
  }
  assert.fail('fixture checkpoint did not arrive');
};
const childSource=`
  const {spawn}=require('node:child_process');
  const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
  process.on('SIGTERM',()=>{c.once('exit',()=>process.exit(98)); c.kill('SIGTERM');});
  c.once('spawn',()=>{console.log('stdout-B:'+c.pid); console.error('stderr-B');});
  setInterval(()=>{},1000);
`;
const request=(id,code,timeoutMs)=>({id:`verification-0${id}`, executable:{literal:process.execPath},
  args:[{literal:'-e'},{literal:code}],inputs:[],timeoutMs});

async function pristine(t,recipeTransform) {
  await fs.mkdir('tmp',{recursive:true});
  const root=await fs.mkdtemp(path.resolve('tmp','verification-budget-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const specPath=path.join(root,'specs/pay/requirements.md'),preparationRoot=path.join(root,'reviewed');
  await fs.mkdir(path.dirname(specPath),{recursive:true});
  await fs.mkdir(path.join(root,'src'));
  await fs.writeFile(specPath,'# Payment\n\nAC-001: verify the payment export.\n');
  await fs.writeFile(path.join(root,'.gitignore'),'/tmp/\n');
  await fs.writeFile(path.join(root,'src/pay.test.mjs'),'// reserved test area\n');
  const git=(...args)=>execFileSync('git',['-C',root,...args]);
  git('init','-q');
  git('add','.gitignore','src','specs');
  git('-c','user.name=Sentinel','-c','user.email=sentinel@example.invalid','commit','-qm','fixture baseline');
  const {context}=await resolveCurrentExecutionContext(specPath);
  const {requirementsAuthority}=await inspectCurrentExecution(specPath);
  const artifacts=new Map();
  for(const [name,bytes] of initialArtifacts({form:'standalone'})) {
    const content=bytes.toString().replaceAll(REQUIREMENTS,requirementsAuthority).replace(/^(- Recipe: )(.+)$/mu,(_,prefix,json)=>{
      const recipe=JSON.parse(json);recipeTransform(recipe);return prefix+JSON.stringify(recipe);
    });
    artifacts.set(name,Buffer.from(content));
    const file=path.join(preparationRoot,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,content);
  }
  const projected=projectInitialPreparation({context,requirementsAuthority,artifacts});
  const hashes=new Map(projected.artifactHashes.map(item=>[item.path,item.sha256]));
  const approve=(scope,authoritySha256,names)=>({scope,decision:'approved',authoritySha256,
    examinedArtifactHashes:names.map(name=>({path:name,sha256:hashes.get(name)})),evidenceDecisions:[],summary:'Mechanical fixture approval.'});
  const review={globalReview:approve('set',projected.globalReviewAuthoritySha256,['plan.md','tasks.md']),
    deliveries:projected.deliveries.map(({slice,deliveryId,authoritySha256})=>({deliveryId,
      review:approve('slice',authoritySha256,[`plans/${slice}.md`,`tasks/${slice}.md`])}))};
  await installCurrentInitial({specPath,preparationRoot,review});
  return {f:{root,specPath},activation:await inspectCurrentExecution(specPath)};
}

async function prepare(t,operation,mode) {
  const recipeTransform=recipe=>{
    const a=request(1,'console.log("completed-A")',oneHour);
    const c=request(3,'console.log("must-not-run-C")',oneHour);
    recipe.checks=mode==='exits'?[a,request(2,'console.error("normal nonzero"); process.exit(7)',oneHour)]
      :mode==='cap'?[request(1,'require("node:fs").writeFileSync("cap-launch-sentinel","unexpected launch")',oneHour)]:[a,request(2,childSource,mode==='timeout'?1_000:oneHour),c];
  };
  const image=operation==='EXECUTE_SLICE'?await pristine(t,recipeTransform):await currentImage(t,{kind:'managed-s2',recipeTransform});
  const start=await begin({specPath:image.f.specPath,slice:'slice-01',operation,
    expectedActivationId:image.activation.activationId});
  if(operation==='EXECUTE_SLICE')
    await fs.writeFile(path.join(image.f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  const dispatch=await reserveDispatch(start.handle);
  assert.equal(dispatch.phase,'dispatch-reserved');
  const agent='test-issue-76';
  await bindNative(start.handle,agent);
  const output=path.join(path.dirname(dispatch.originFile),'round-1.verification.json');
  const env={...process.env};
  delete env.STNL_VERIFICATION_HOST_CAP_MS;
  if(mode==='cap')env.STNL_VERIFICATION_HOST_CAP_MS='900000';
  return {handle:start.handle,agent,output,root:image.f.root,invocation:()=>launch(cli,['verify-native','--origin-file',dispatch.originFile],env)};
}

for(const operation of ['EXECUTE_SLICE','VALIDATE_SLICE']){
  test(`${operation}: reviewed hour budgets, success/failure and existing evidence publication`,async t=>{
    const {output,invocation}=await prepare(t,operation,'exits');
    const {exit,stdout,stderr}=await invocation().done;assert.equal(exit,0,stderr);
    const measured=JSON.parse(stdout),receipt=await read(output);
    assert.deepEqual(measured.commands.map(x=>x.exit),[0,7]);
    assert.ok(measured.budgets.every(x=>x.approvedMs===oneHour&&x.effectiveMs===oneHour&&x.hostCap==='unknown'));
    assert.equal(receipt.status,'completed');
    assert.deepEqual(receipt.checks.map(x=>x.budget.effectiveMs),[oneHour,oneHour]);
    assert.match(receipt.checks[0].stdout,/completed-A/u);
    assert.match(receipt.checks[1].stderr,/normal nonzero/u);
  });

  test(`${operation}: lower reported host cap prevents command launch`,async t=>{
    const {handle,output,root,invocation}=await prepare(t,operation,'cap');
    const {exit,stderr,stdout}=await invocation().done;
    assert.equal(exit,1);assert.match(stdout+stderr,/900000 ms cannot honor 3600000 ms/u);
    const result=await read(output);
    assert.equal(result.status,'blocked');assert.equal(result.interruption.outcome,'host-cap');
    assert.equal(result.interruption.cleanup,'not-started');
    assert.equal(result.interruption.budget.effectiveMs,null);
    assert.deepEqual(result.checks,[]);
    assert.equal(result.interruption.stdout,'');
    if(operation==='VALIDATE_SLICE') {
      const stopped=await resume(handle);
      assert.equal(stopped.nextAction,'stop-and-diagnose');
      assert.deepEqual(stopped.evidence,{state:'verification-blocked',verdict:'not-captured',mayReplay:false});
      await assert.rejects(publish(handle));
    }

    await assert.rejects(fs.access(path.join(root,'cap-launch-sentinel')),error=>error.code==='ENOENT');
  });

  for(const mode of ['timeout','cancelled','signal','host-loss']){
    test(`${operation}: durable partial evidence for ${mode} and no replay`,{skip:process.platform==='win32'},async t=>{
      const {handle,agent,output,invocation}=await prepare(t,operation,mode);
      const unrelated=launch('-e',['setInterval(()=>{},1000)']);
      t.after(async()=>{unrelated.child.kill();await unrelated.done;});
      const runner=invocation();
      t.after(()=>{if(runner.child.exitCode===null&&runner.child.signalCode===null)runner.child.kill('SIGKILL');});
      const checkpoint=await waitFor(async()=>{
        const receipt=await read(output).catch(error=>{if(error.code==='ENOENT'||error instanceof SyntaxError)return null;throw error;});
        return receipt?.inFlight?.stdout.includes('stdout-B:')&&receipt.inFlight.stderr.includes('stderr-B')?receipt:null;
      });
      assert.equal(checkpoint.checks.length,1);
      assert.match(checkpoint.checks[0].stdout,/completed-A/u);
      assert.equal(checkpoint.inFlight.cleanup,'unconfirmed');
      const parent=checkpoint.inFlight.pid,descendant=Number(/stdout-B:(\d+)/u.exec(checkpoint.inFlight.stdout)[1]);
      assert.equal(isAlive(descendant),true);
      t.after(()=>{if(isAlive(parent)){try{process.kill(-parent,'SIGTERM');}catch(error){if(error.code!=='ESRCH')throw error;}}});
      if(mode==='cancelled')runner.child.kill('SIGINT');
      if(mode==='signal')process.kill(parent,'SIGINT');
      if(mode==='host-loss')runner.child.kill('SIGKILL');
      const end=await runner.done;
      const partial=await read(output);
      assert.equal(partial.checks.length,1);
      assert.match(partial.checks[0].stdout,/completed-A/u);
      const interrupted=mode==='host-loss'?partial.inFlight:partial.interruption;
      assert.equal(interrupted.request.id,'verification-02');
      assert.match(interrupted.stdout,/stdout-B:/u);
      assert.match(interrupted.stderr,/stderr-B/u);
      assert.equal(isAlive(unrelated.child.pid),true);
      if(mode==='host-loss'){
        assert.equal(end.signal,'SIGKILL');assert.equal(partial.status,'started');
        assert.equal(interrupted.cleanup,'unconfirmed');
        assert.equal(Object.hasOwn(interrupted,'exit'),false);
      }else{
        assert.equal(end.exit,1,end.stderr);assert.equal(partial.status,'interrupted');
        assert.equal(interrupted.outcome,mode);
        if(mode==='timeout'||mode==='cancelled'){
          assert.equal(interrupted.cleanup,'owned-group-exited');
          assert.equal(isAlive(descendant),false);
        }
        if(mode==='cancelled')assert.equal(interrupted.runnerSignal,'SIGINT');
        if(mode==='signal')assert.equal(interrupted.signal,'SIGINT');
      }
      assert.throws(()=>assertCompletedRunnerReceipt(partial,{verification:partial.verification}),/did not conclude/u);
      await assert.rejects(fs.access(path.join(path.dirname(output),'round-1.observation.json')),error=>error.code==='ENOENT');
      if(operation==='VALIDATE_SLICE') {
        const state=mode==='host-loss'?'incomplete-or-running':'verification-interrupted';
        const interruptedReview=await resume(handle,{agentProbe:{agentId:agent,round:1,status:'unreachable'}});
        assert.equal(interruptedReview.nextAction,'stop-and-diagnose');
        assert.deepEqual(interruptedReview.evidence,{state,verdict:'not-captured',mayReplay:false});
        if(mode!=='host-loss')assert.equal((await resume(handle)).nextAction,'stop-and-diagnose');
        await assert.rejects(publish(handle));
      }
      const saved=await fs.readFile(output);
      const replay=await invocation().done;
      assert.equal(replay.exit,1);assert.match(replay.stdout+replay.stderr,/never replay/u);
      assert.deepEqual(await fs.readFile(output),saved);
    });
  }
}

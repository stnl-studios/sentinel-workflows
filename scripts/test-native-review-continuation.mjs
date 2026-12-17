import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { coordinateNativeReview } from '../skills/workflows/stnl-spec-test-runbook/runtime/lib/native-review.mjs';

const hash=s=>'sha256:'+createHash('sha256').update(s).digest('hex');
const row=(id,diff)=>({repositoryId:id,base:'a'.repeat(40),head:'b'.repeat(40),
  diffSha256:diff===null?null:hash(diff),instructionsSha256:hash('instructions:'+id)});
const make=async(t)=>{
  const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'stnl-review-fixture-')));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const model={finalQa:'passed',approvedScopeSha256:hash('approved'),runbookSha256:hash('first runbook'),
    repositories:[row('a','a1'),row('b','b1'),row('control',null)]};
  const calls=[];
  const adapter={available:async()=>true,async review({binding,targetSha256}){
    calls.push(binding.repositoryId);
    return {targetSha256,host:'codex',invocationId:'native-'+calls.length,
      terminal:'completed',verdict:'clean',outputSha256:hash('native report '+calls.length)};
  }};
  const run=()=>coordinateNativeReview({directory,readCurrent:async()=>structuredClone(model),adapter});
  return {directory,model,calls,adapter,run};
};

test('only changed repositories run; one repair refreshes one native review',async t=>{
  const f=await make(t);
  const first=await f.run();
  assert.equal(first.state,'AWAITING_HUMAN_CLOSE');
  assert.deepEqual(f.calls,['a','b']);
  assert.deepEqual((await f.run()).reviews.map(x=>x.reused),[true,true]);
  f.model.runbookSha256=hash('fresh Runbook after targeted validation');
  f.model.repositories[0]=row('a','a2');
  const next=await f.run();
  assert.deepEqual(f.calls,['a','b','a']);
  assert.deepEqual(next.reviews.map(x=>x.reused),[false,true]);
  assert.equal(next.reviews[1].invocationId,first.reviews[1].invocationId);
});

test('unresolved Runbook or unavailable host cannot reserve or dispatch',async t=>{
  const f=await make(t);
  f.model.finalQa='unresolved';
  assert.equal((await f.run()).reason,'CURRENT_RUNBOOK_PASS_REQUIRED');
  f.model.finalQa='passed';
  f.adapter.available=async()=>false;
  assert.equal((await f.run()).reason,'NATIVE_REVIEW_UNAVAILABLE');
  assert.deepEqual(await fs.readdir(f.directory),[]);
  assert.deepEqual(f.calls,[]);
});

for(const mode of ['canceled','empty','foreign','interrupted','drift']){
  test(`${mode} conclusion cannot release CLOSE or repeat a possible invocation`,async t=>{
    const f=await make(t);
    const real=f.adapter.review;
    f.adapter.review=async req=>{
      const answer=await real(req);
      if(mode==='canceled')return {...answer,terminal:'canceled'};
      if(mode==='empty')return null;
      if(mode==='foreign')return {...answer,targetSha256:hash('foreign')};
      if(mode==='interrupted')throw new Error('native transport interrupted');
      f.model.runbookSha256=hash('changed during the review');
      return answer;
    };
    assert.equal((await f.run()).state,'NATIVE_REVIEW_PENDING');
    assert.deepEqual(f.calls,['a']);
    assert.equal((await f.run()).reason,'REVIEW_ALREADY_STARTED');
    assert.deepEqual(f.calls,['a']);
  });
}

test('a native finding remains blocking; it is not a missing review',async t=>{
  const f=await make(t),real=f.adapter.review;
  f.adapter.review=async req=>({...await real(req),verdict:req.binding.repositoryId==='a'?'findings':'clean'});
  assert.equal((await f.run()).reason,'NATIVE_REVIEW_FINDINGS');
  assert.equal((await f.run()).reason,'NATIVE_REVIEW_FINDINGS');
  assert.deepEqual(f.calls,['a','b']);
});

test('changing repository review instructions invalidates only that repository',async t=>{
  const f=await make(t);
  await f.run();
  f.model.repositories[1].instructionsSha256=hash('new independent repo instructions');
  const pass=await f.run();
  assert.deepEqual(f.calls,['a','b','b']);
  assert.deepEqual(pass.reviews.map(x=>x.reused),[true,false]);
});

test('concurrent resumes never dispatch the same live review twice',async t=>{
  const f=await make(t);
  f.model.repositories=f.model.repositories.slice(0,1);
  const native=f.adapter.review;
  let entered;
  const started=new Promise(resolve=>{entered=resolve;});
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  f.adapter.review=async input=>{
    const proof=await native(input);
    entered();
    await held;
    return proof;
  };
  const running=f.run();
  try{
    await started;
    assert.equal((await f.run()).reason,'REVIEW_ALREADY_STARTED');
    assert.deepEqual(f.calls,['a']);
  } finally {
    release();
    await running;
  }
  assert.equal((await f.run()).state,'AWAITING_HUMAN_CLOSE');
  assert.deepEqual(f.calls,['a']);
});

test('handoff prepares without writes or host calls, and binds the direct invocation',async t=>{
  const f=await make(t);
  const run=options=>coordinateNativeReview({directory:f.directory,readCurrent:async()=>structuredClone(f.model),adapter:f.adapter,...options});
  const first=await run({prepareOnly:true});
  assert.equal(first.state,'NATIVE_REVIEW_DISPATCH_REQUIRED');
  assert.equal(first.targetSha256s.length,2);
  assert.deepEqual(await run({prepareOnly:true}),first);
  assert.deepEqual(await fs.readdir(f.directory),[]);
  assert.deepEqual(f.calls,[]);
  f.model.runbookSha256=hash('changed approved QA report');
  assert.equal((await run({expectedDispatch:first.dispatchSha256})).reason,'REVIEW_DISPATCH_STALE');
  assert.deepEqual(await fs.readdir(f.directory),[]);
  const current=await run({prepareOnly:true});
  assert.equal((await run({expectedDispatch:current.dispatchSha256})).state,'AWAITING_HUMAN_CLOSE');
  assert.equal((await run({prepareOnly:true})).state,'AWAITING_HUMAN_CLOSE');
  assert.deepEqual(f.calls,['a','b']);
});

test('routing failure is actionable but never permits replay or clears the intent',async t=>{
  const f=await make(t);
  f.adapter.review=async({binding})=>{
    f.calls.push(binding.repositoryId);
    throw Object.assign(new Error('private diagnostics'),{code:'NATIVE_REVIEW_HOST_ROUTING_FAILED'});
  };
  const errored=await f.run();
  assert.deepEqual(errored,{state:'NATIVE_REVIEW_PENDING',reason:'NATIVE_REVIEW_HOST_ROUTING_FAILED',reviews:[]});
  const [marker,...extra]=await fs.readdir(f.directory);
  assert.match(marker,/\.started\.json$/u);
  assert.deepEqual(extra,[]);
  const before=await fs.readFile(path.join(f.directory,marker));
  const peek=await coordinateNativeReview({directory:f.directory,readCurrent:async()=>f.model,adapter:f.adapter,prepareOnly:true});
  assert.equal(peek.reason,'REVIEW_ALREADY_STARTED');
  assert.equal((await f.run()).reason,'REVIEW_ALREADY_STARTED');
  assert.deepEqual(f.calls,['a']);
  assert.deepEqual(await fs.readFile(path.join(f.directory,marker)),before);
});

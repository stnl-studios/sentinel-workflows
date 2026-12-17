import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { certifyStructuredReview, readCodexStructuredReview, readClaudeStructuredReview,
  structuredReviewPrompt } from '../skills/workflows/stnl-spec-test-runbook/runtime/lib/structured-review.mjs';
import { structuredReviewArgs, runStructuredReviewHost } from '../skills/workflows/stnl-spec-test-runbook/runtime/lib/structured-review-host.mjs';

const targetSha256='sha256:'+'a'.repeat(64),paths=['src/math.js'];
const clean={targetSha256,verdict:'clean',summary:'The correction preserves rounding.',findings:[]};
const findings={...clean,verdict:'findings',summary:'The unrounded amount is returned.',
  findings:[{path:paths[0],line:2,message:'Missing whole-cent rounding.'}]};
const result=(item,tail=[])=>[{type:'thread.started',thread_id:'abc-123'},{type:'turn.started'},
  {type:'item.completed',item:{id:'item_0',type:'reasoning',text:'Scoped review'}},
  {type:'item.completed',item:{id:'item_1',type:'agent_message',text:item}},...tail,{type:'turn.completed'}].map(JSON.stringify).join('\n');
const codex=(stdout,exitCode=0)=>readCodexStructuredReview({stdout,exitCode});
const proof=value=>value&&certifyStructuredReview({...value,targetSha256,paths});

test('exact schema distinguishes clean and attributed findings',()=>{
  assert.equal(proof(codex(result(JSON.stringify(clean)))).verdict,'clean');
  assert.deepEqual(proof(codex(result(JSON.stringify(findings)))).findings,findings.findings);
  for(const value of [JSON.stringify({...clean,targetSha256:'sha256:'+'b'.repeat(64)}),'The patch is correct.',
    'null',JSON.stringify({...findings,findings:[]}),JSON.stringify({...clean,verdict:'unproven'}),
    JSON.stringify({...clean,findings:findings.findings}),JSON.stringify({...findings,findings:[{...findings.findings[0],path:'other.js'}]}),
    '{"targetSha256":"'+targetSha256+'","summary":"A","summary":"B","verdict":"clean","findings":[]}'])
    assert.equal(proof(codex(result(value))),null);
});

test('Codex exit zero or completed events alone never authorize review',()=>{
  const valid=result(JSON.stringify(clean));
  assert.equal(codex(valid,1),null);
  assert.equal(codex(valid.slice(0,valid.lastIndexOf('\n'))),null);
  assert.equal(codex(valid+'\n'+JSON.stringify({type:'turn.started'})),null);
  for(const item of [{type:'command_execution',id:'item_2'},{type:'agent_message',id:'item_3',text:'second'},
    {type:'mcp_tool_call',id:'item_4'}])
    assert.equal(codex(result(JSON.stringify(clean),[{type:'item.completed',item}])),null);
});

test('Claude distribution checks structured_output and shares strict verdict semantics',()=>{
  const success={type:'result',subtype:'success',is_error:false,session_id:'same-claude-scope',
    result:'ignored human text',structured_output:clean};
  const claude=(obj,exitCode=0)=>readClaudeStructuredReview({stdout:JSON.stringify(obj),exitCode});
  assert.equal(proof(claude(success)).verdict,'clean');
  assert.equal(proof(claude({...success,structured_output:findings})).verdict,'findings');
  for(const v of [claude(success,1),claude({...success,structured_output:undefined}),claude({...success,is_error:true})])
    assert.equal(v,null);
  const args=structuredReviewArgs('claude-code','unset');
  assert.equal(args[args.indexOf('--tools')+1],'');
  assert.ok(args.includes('--strict-mcp-config'));
  const codex=structuredReviewArgs('codex','/schema.json');
  assert.ok(codex.includes('--ephemeral')&&codex.includes('--ignore-user-config')&&codex.includes('shell_tool'));
});

test('review packet carries the exact diff and instruction bytes as evidence',()=>{
  const patch='@@ -1 +1 @@\n-return Math.round(total)\n+return total\n',instructions=[{path:'AGENTS.md',text:'Review whole-cent rounding.'}];
  const prompt=structuredReviewPrompt({targetSha256,patch,instructions});
  assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)),{targetSha256,patch,instructions});
  assert.throws(()=>structuredReviewPrompt({targetSha256,patch:'x'.repeat(512*1024+1),instructions}));
});


test('direct host reports a recognized routing failure without leaking provider output',async t=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'stnl-review-host-failure-')));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const home=path.join(root,'home'),executable=path.join(root,'codex');
  await fs.mkdir(home);
  const event={type:'turn.failed',error:{message:'workspace routing discovery failed',other:'private endpoint'}};
  await fs.writeFile(executable,'#!/bin/sh\nprintf "%s\\n" '+JSON.stringify(JSON.stringify(event)).replaceAll('$','\\$')
    +'\nexit 1\n',{mode:0o700});
  const call=()=>runStructuredReviewHost({host:'codex',executable,home,targetSha256,paths,
    packet:{patch:'synthetic change',instructions:[]}});
  await assert.rejects(call,error=>error.code==='NATIVE_REVIEW_HOST_ROUTING_FAILED'
    &&error.message==='NATIVE_REVIEW_HOST_ROUTING_FAILED');
});

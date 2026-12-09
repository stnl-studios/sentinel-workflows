import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {byteQaFilename,observeByteQa,readByteQa} from '../skills/workflows/stnl-slice-executor/runtime/final-qa-byte-equality.mjs';
import {currentEvidenceValueSha256 as digest} from '../skills/workflows/stnl-slice-executor/runtime/current-evidence-state.mjs';

const sha=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
async function fixture(t, left='{"ok":true}\n', right=left){
  const repo=fileURLToPath(new URL('../tmp/',import.meta.url));
  await fs.mkdir(repo,{recursive:true});
  const directory=await fs.mkdtemp(path.join(repo,'byte-qa-fixture-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const selector={scenario:'TR-001',criterion:'AC-001',deliveryId:'d1',builtin:'bytes-equal-v1',files:['left.json','right.json']};
  for(const [name,value] of selector.files.map((name,index)=>[name,[left,right][index]]))
    await fs.writeFile(path.join(directory,name),value,{mode:0o600});
  const capture=async()=>{
    const entries=await Promise.all(selector.files.map(async name=>{
      const file=path.join(directory,name);
      return {path:name,kind:'file',sha256:sha(await fs.readFile(file)),mode:(await fs.stat(file)).mode&0o777};
    }));
    const manifest={entries};
    return {directory,selector,work:[{repository:directory,approvedWork:'approved-plan',
      revision:'a'.repeat(40),inputs:[['d1',digest(manifest)]]}],
      image:{inspection:{state:'COMPLETE'},context:{productRoot:directory},observedByDelivery:new Map([['d1',{manifest}]])},
      activation:{activationId:'base',activeAttempt:null,normativeSha256:'approved-plan'}};
  };
  return {directory,selector,capture,receipt:path.join(directory,byteQaFilename(selector.scenario))};
}

test('original byte equality is observed once and cannot become a new outcome after drift',async t=>{
  const f=await fixture(t);
  const original=await f.capture();
  assert.equal((await readByteQa(original)).reason,'FINAL_QA_NOT_RUN');
  const record=await observeByteQa(original);
  assert.equal(record.outcome,'equal');
  const bytes=JSON.stringify(record)+'\n';
  await fs.writeFile(f.receipt,bytes);
  assert.equal((await readByteQa(original)).status,'observed');
  for(const name of f.selector.files)await fs.writeFile(path.join(f.directory,name),'{"both":"changed"}\n');
  assert.equal((await readByteQa(await f.capture())).status,'pending','equal new bytes do not qualify as unchanged');
  assert.equal(await fs.readFile(f.receipt,'utf8'),bytes);
  const settlement=await readByteQa({...original,activation:{...original.activation,activationId:'other'}});
  assert.equal(settlement.status,'pending','same work without an authenticated repair is not a reuse reason');
});

test('different bytes are a failed observation, never implicit PASS',async t=>{
  const f=await fixture(t,'one','two');
  const args=await f.capture(),record=await observeByteQa(args);
  await fs.writeFile(f.receipt,JSON.stringify(record)+'\n');
  assert.equal((await readByteQa(args)).status,'failed');
  assert.equal((await readByteQa(args)).exit,1);
  await fs.writeFile(f.receipt,JSON.stringify({...record,outcome:'equal'})+'\n');
  assert.equal((await readByteQa(args)).status,'pending');
});

test('an observation cannot follow aliases or read beyond the configured limit',async t=>{
  const f=await fixture(t);
  const a=path.join(f.directory,'left.json'), b=path.join(f.directory,'right.json');
  const original=await f.capture();
  await fs.unlink(b);
  await fs.link(a,b);
  await assert.rejects(observeByteQa(original));
  await fs.unlink(b);
  await fs.symlink(a,b);
  await assert.rejects(observeByteQa(original));
  await fs.unlink(b);
  await fs.writeFile(b,Buffer.alloc(1024*1024+1),{mode:0o600});
  await assert.rejects(observeByteQa(await f.capture()),{code:'PREVIEW_LIMIT'});
  assert.equal(await observeByteQa({...original,work:[...original.work,...original.work]}),null);
});

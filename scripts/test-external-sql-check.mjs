import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {applyInstallPlan,buildInstallPlan} from './sentinel-install.mjs';

const helperPath='tools/external-sql/v1/external-sql-check.py';
const source=fileURLToPath(new URL('../'+helperPath,import.meta.url));
const guide=fileURLToPath(new URL('../skills/workflows/stnl-execution-planner/references/external-sql-check.md',import.meta.url));
const fixture=fileURLToPath(new URL('./fixtures/external-sql-contract.py',import.meta.url));
test('the external SQL helper stops before assertions when preflight fails',()=>{
  execFileSync('python3',['-I','-B',fixture,source],{stdio:'pipe'});
});

test('the standalone v1 SQL helper matches the source and digest named by the guide',async ()=>{
  const documentation=await fs.readFile(guide,'utf8');
  const digest=createHash('sha256').update(await fs.readFile(source)).digest('hex');
  assert.ok(documentation.includes('https://github.com/stnl-studios/sentinel-workflows/blob/main/'+helperPath));
  assert.equal(documentation.match(/`([a-f0-9]{64})`/u)?.[1],digest);
});

test('fresh Codex and Claude installs carry the same SQL guide without the helper or result-transfer harness',async t=>{
  const home=await fs.realpath(await fs.mkdtemp(path.join(process.env.TMPDIR||os.tmpdir(),'stnl-external-sql-install-')));
  t.after(()=>fs.rm(home,{recursive:true,force:true}));
  const result=await applyInstallPlan(await buildInstallPlan({home,targets:['codex','claude']}));
  assert.equal(result.blocked,false);
  for(const client of ['.codex','.claude']) {
    const skills=path.join(home,client,'skills');
    const planner=path.join(skills,'stnl-execution-planner');
    const runbook=path.join(skills,'stnl-spec-test-runbook');
    const installed=path.join(planner,'references',path.basename(guide));
    assert.deepEqual(await fs.readFile(installed),await fs.readFile(guide));
    for(const file of await fs.readdir(planner,{recursive:true})) {
      assert.notEqual(path.basename(file),'external-sql-check.py');
    }
    for(const file of await fs.readdir(runbook,{recursive:true})) {
      assert.notEqual(path.basename(file),'test-runbook-result-transfer.mjs');
    }
    // A test accidentally left in the old distributed file must not pass
    // just because the new repository-only filename is absent.
    const shippedTests=path.join(runbook,'runtime/test/render.test.mjs');
    const shippedSource=await fs.readFile(shippedTests,'utf8').catch(error=>{
      if(error.code!=='ENOENT')throw error;
      return '';
    });
    assert.doesNotMatch(shippedSource,/portable result import|STNL_RUNBOOK_BROWSER_TEST/u);
  }
});

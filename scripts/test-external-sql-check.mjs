import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {applyInstallPlan,buildInstallPlan} from './sentinel-install.mjs';

const source=fileURLToPath(new URL('../skills/workflows/stnl-execution-planner/references/external-sql-check.py',import.meta.url));
const fixture=fileURLToPath(new URL('./fixtures/external-sql-contract.py',import.meta.url));
test('the external SQL helper stops before assertions when preflight fails',()=>{
  execFileSync('python3',['-I','-B',fixture,source],{stdio:'pipe'});
});

test('the Codex and Claude distributions carry identical external SQL helper and guide',async t=>{
  const home=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'stnl-external-sql-install-')));
  t.after(()=>fs.rm(home,{recursive:true,force:true}));
  const result=await applyInstallPlan(await buildInstallPlan({home,targets:['codex','claude']}));
  assert.equal(result.blocked,false);
  for(const file of [source,source.replace(/\.py$/u,'.md')]) {
    for(const client of ['.codex','.claude']) {
      const installed=path.join(home,client,'skills/stnl-execution-planner/references',path.basename(file));
      assert.deepEqual(await fs.readFile(installed),await fs.readFile(file));
    }
  }
});

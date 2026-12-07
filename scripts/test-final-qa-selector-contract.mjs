import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import {resolveFinalQaSelectors} from '../skills/workflows/stnl-execution-planner/runtime/final-qa-selectors.mjs';

const fixture=(rows)=>{
 const members=[{slice:'slice-01',deliveryId:'d1'},{slice:'slice-02',deliveryId:'d2'}];
 const leaves=members.map(({deliveryId})=>({deliveryId,obligations:[{requirement:'AC-001'}],
   verificationRecipe:{checks:[{id:'verification-01'},{id:'verification-02'}]}}));
 return {deliveries:[members[1]],completed:[members[0]],normativeProjection:{deliveries:[leaves[1]],completed:[leaves[0]],
   global:{risks:rows.map(row=>'- Final QA: '+(typeof row==='string'?row:JSON.stringify(row))).join('\n')}}};
};
const row=(scenario='TR-001',slice='slice-01',check='verification-01')=>({scenario,criterion:'AC-001',slice,check});
test('reject a duplicate by delivery/check and identify both scenario IDs',()=>{
 assert.throws(()=>resolveFinalQaSelectors(fixture([row(),row('TR-002')])),error=>
  error.reasonCode==='FINAL_QA_SELECTOR_DUPLICATE'&&/TR-001.*TR-002.*slice-01\/verification-01/u.test(error.message));
});
test('allow one suite to define distinct checks and two deliveries to reuse a local check ID',()=>{
 const rows=[row(),row('TR-002','slice-01','verification-02'),row('TR-003','slice-02','verification-01'),
  {scenario:'TR-004',criterion:'AC-001',manual:true}];
 assert.deepEqual(resolveFinalQaSelectors(fixture(rows)).map(result=>[result.item.scenario,result.member?.deliveryId??null,result.manual]),
   [['TR-001','d1',false],['TR-002','d1',false],['TR-003','d2',false],['TR-004',null,true]]);
});
test('unknown selectors and duplicate case identifiers are distinct errors',()=>{
 assert.throws(()=>resolveFinalQaSelectors(fixture([row('TR-001','slice-01','verification-99')])),
  error=>error.reasonCode==='FINAL_QA_SELECTOR_UNKNOWN'&&/TR-001.*slice-01\/verification-99/u.test(error.message));
 assert.throws(()=>resolveFinalQaSelectors(fixture([row(),row('TR-001','slice-02')])),
  error=>error.reasonCode==='FINAL_QA_SCENARIO_DUPLICATE');
 assert.throws(()=>resolveFinalQaSelectors(fixture(['{"scenario":"TR-001","scenario":"TR-002","criterion":"AC-001","manual":true}'])),
  error=>error.reasonCode==='FINAL_QA_SELECTOR_INVALID');
});
test('all distributed selector consumers share the same admission contract',async()=>{
 const root=new URL('../skills/workflows/',import.meta.url);
 const bytes=await fs.readFile(new URL('stnl-execution-planner/runtime/final-qa-selectors.mjs',root));
 for(const name of ['stnl-plan-reviewer','stnl-slice-executor','stnl-slice-quality-manager'])
  assert.deepEqual(await fs.readFile(new URL(name+'/runtime/final-qa-selectors.mjs',root)),bytes);
});

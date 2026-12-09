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
 for(const name of ['stnl-plan-reviewer','stnl-slice-executor','stnl-slice-quality-manager','stnl-spec-test-runbook'])
  assert.deepEqual(await fs.readFile(new URL(name+'/runtime/final-qa-selectors.mjs',root)),bytes);
});

test('the companion is explicit, limited to one, and cannot add repair authority',()=>{
 const declaration={directory:'producer',base:'b'.repeat(40),paths:['contract.json']};
 const make=(entries,cases=[row()])=>{
  const data=fixture(cases);
  for(const delivery of [...data.normativeProjection.deliveries,...data.normativeProjection.completed])
    for(const check of delivery.verificationRecipe.checks)Object.assign(check,{executable:{literal:'node'},
      args:[{file:{kind:'product',path:'../../../../src/check.mjs'}}]});
  data.normativeProjection.global.risks+='\n'+entries.map(value=>'- Final QA companion: '+JSON.stringify(value)).join('\n');
  return data;
 };
 assert.equal(resolveFinalQaSelectors(make([declaration])).length,1);
 const unsupported=make([declaration]);
 unsupported.normativeProjection.completed[0].verificationRecipe.checks[0].args.unshift({literal:'--test'});
 assert.throws(()=>resolveFinalQaSelectors(unsupported),{reasonCode:'FINAL_QA_REPOSITORY_INVALID'});
 for(const entries of [
  [{...declaration,directory:'../producer'}], [{...declaration,directory:'/producer'}],
  [{...declaration,base:'main'}], [{...declaration,paths:['a/../secret']}],
  [{...declaration,paths:['.git/config']}], [{...declaration,paths:['Contract.json','contract.json']}],
  [declaration,{...declaration,directory:'neighbor'}],
 ])assert.throws(()=>resolveFinalQaSelectors(make(entries)),{reasonCode:'FINAL_QA_REPOSITORY_INVALID'});
 assert.throws(()=>resolveFinalQaSelectors(make([declaration],[])),{reasonCode:'FINAL_QA_REPOSITORY_INVALID'});
 assert.throws(()=>resolveFinalQaSelectors(make([declaration],[{scenario:'TR-001',criterion:'AC-001',manual:true}])),{reasonCode:'FINAL_QA_REPOSITORY_INVALID'});
 assert.throws(()=>resolveFinalQaSelectors(make([declaration],[{...row(),repairFiles:['src/file.js']}])),{reasonCode:'FINAL_QA_REPOSITORY_INVALID'});
});

test('approved companion parser and evidence readers remain identical in their distributed copies',async()=>{
 const root=new URL('../skills/workflows/',import.meta.url);
 const reader='stnl-slice-quality-manager/runtime/';
 for(const [file,skills] of [
  ['final-qa-repository-contract.mjs',['stnl-slice-executor','stnl-execution-planner','stnl-plan-reviewer','stnl-spec-test-runbook']],
  ['final-qa-repositories.mjs',['stnl-slice-executor','stnl-spec-test-runbook']],
 ]){
  const source=await fs.readFile(new URL(reader+file,root));
  for(const skill of skills)assert.deepEqual(await fs.readFile(new URL(skill+'/runtime/'+file,root)),source);
 }
});

test('built-in equality has two exact product operands and owns an approved criterion',()=>{
 const {check,...args}=row();
 const builtin={...args,builtin:'bytes-equal-v1',files:['src/first.json','dist/second.json']};
 assert.equal(resolveFinalQaSelectors(fixture([builtin]))[0].builtin,true);
 for(const files of [['../outside','dist/second.json'],['src/../outside','dist/second.json'],
  ['src/first.json','SRC/First.json'],['/root/first.json','dist/second.json'],['src/*.json','dist/second.json'],
  ['src/first.json'],['src/first.json','dist/second.json','dist/third.json']])
  assert.throws(()=>resolveFinalQaSelectors(fixture([{...builtin,files}])),{reasonCode:'FINAL_QA_SELECTOR_INVALID'});
 for(const extra of [{builtin:'unrecognized'},{repairFiles:['src/first.json']},{check},{manual:true}])
  assert.throws(()=>resolveFinalQaSelectors(fixture([{...builtin,...extra}])),{reasonCode:'FINAL_QA_SELECTOR_INVALID'});
 assert.throws(()=>resolveFinalQaSelectors(fixture([{...builtin,criterion:'AC-002'}])),{reasonCode:'FINAL_QA_CRITERION_UNOWNED'});
 assert.throws(()=>resolveFinalQaSelectors(fixture([builtin,{...builtin,scenario:'TR-004',files:builtin.files.slice().reverse()}])),
  {reasonCode:'FINAL_QA_SELECTOR_DUPLICATE'});
 const companion=fixture([builtin]);
 companion.normativeProjection.global.risks+='\n- Final QA companion: '+JSON.stringify({directory:'producer',base:'b'.repeat(40),paths:['contract.json']});
 assert.throws(()=>resolveFinalQaSelectors(companion),{reasonCode:'FINAL_QA_REPOSITORY_INVALID'});
});

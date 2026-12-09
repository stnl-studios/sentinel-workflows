// Pure selection over a normalized Plan; no receipt, product file or tool is
// needed at this point. Call from new candidate admission, not old readback.
import {parseCurrentJson} from './execution-current.mjs';
import {readFinalQaCompanions} from './final-qa-repository-contract.mjs';

const prefix='- Final QA: ';
const id=/^TR-[0-9]{3,}$/u;
const keys=(item,expected)=>Object.keys(item).sort().join(',')===expected;
export const BYTE_EQUALITY_V1='bytes-equal-v1';
function operandPath(value){
  return typeof value==='string'&&value.length>0&&value.length<=512
    &&value.split('/').every(segment=>/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/u.test(segment)&&!segment.endsWith('.'));
}
function invalid(reasonCode,message){
  throw Object.assign(new Error(message),{code:'INVALID_ARGUMENTS',reasonCode});
}
export function resolveFinalQaSelectors(preparation){
  const {normativeProjection:projection,deliveries,completed=[]}=preparation;
  const companions=readFinalQaCompanions(preparation);
  const rows=projection.global.risks.split(/\r?\n/u).filter(line=>line.startsWith(prefix));
  if(rows.length>32)invalid('FINAL_QA_SELECTOR_LIMIT','too many final QA checks');
  if(!rows.length)return [];
  if(companions.length&&rows.every(line=>{try{return parseCurrentJson(line.slice(prefix.length))?.manual===true;}catch{return false;}}))
    invalid('FINAL_QA_REPOSITORY_INVALID','A companion requires at least one approved executable Final QA case');
  const members=new Map([...deliveries,...completed].map(row=>[row.slice,row]));
  const leaves=new Map([...projection.deliveries,...projection.completed].map(row=>[row.deliveryId,row]));
  const scenarios=new Set(),selected=new Map();
  return rows.map(line=>{
    let item;
    try{item=parseCurrentJson(line.slice(prefix.length));}
    catch{invalid('FINAL_QA_SELECTOR_INVALID','invalid JSON in an approved Final QA selector');}
    if(!item||typeof item!=='object'||Array.isArray(item)||!id.test(item.scenario??'')
      ||typeof item.scenario!=='string'||typeof item.criterion!=='string'||!item.criterion.trim())
      invalid('FINAL_QA_SELECTOR_INVALID','invalid Final QA scenario or criterion');
    if(scenarios.has(item.scenario))invalid('FINAL_QA_SCENARIO_DUPLICATE','duplicate Final QA scenario '+item.scenario);
    scenarios.add(item.scenario);
    if(keys(item,'criterion,manual,scenario')&&item.manual===true)return {item,manual:true};
    if(Object.hasOwn(item,'builtin')){
      if(companions.length)invalid('FINAL_QA_REPOSITORY_INVALID','Built-in Final QA is single-repository only');
      if(!keys(item,'builtin,criterion,files,scenario,slice')
        ||item.builtin!==BYTE_EQUALITY_V1||typeof item.slice!=='string'
        ||!Array.isArray(item.files)||item.files.length!==2||!item.files.every(operandPath)
        ||item.files[0].toLowerCase()===item.files[1].toLowerCase())
        invalid('FINAL_QA_SELECTOR_INVALID',item.scenario+': built-in Final QA needs two distinct explicit product file paths');
      const member=members.get(item.slice),delivery=leaves.get(member?.deliveryId);
      if(!delivery?.obligations.some(row=>row.requirement===item.criterion))
        invalid('FINAL_QA_CRITERION_UNOWNED',item.scenario+': Final QA criterion is not owned by '+item.slice);
      const key=JSON.stringify([member.deliveryId,item.builtin,...item.files.slice().sort()]);
      const prior=selected.get(key);
      if(prior)invalid('FINAL_QA_SELECTOR_DUPLICATE','Duplicate built-in Final QA selector: '+prior+' and '+item.scenario);
      selected.set(key,item.scenario);
      return {item,member,delivery,builtin:true,manual:false};
    }
    const repairDeclared=Object.hasOwn(item,'repairFiles');
    if(companions.length&&repairDeclared)invalid('FINAL_QA_REPOSITORY_INVALID','The two-repository pilot does not authorize late repairs');
    if(!keys(item,repairDeclared?'check,criterion,repairFiles,scenario,slice':'check,criterion,scenario,slice')
      ||typeof item.slice!=='string'||typeof item.check!=='string')
      invalid('FINAL_QA_SELECTOR_INVALID',item.scenario+': invalid Final QA check selector');
    const member=members.get(item.slice),delivery=leaves.get(member?.deliveryId);
    const check=delivery?.verificationRecipe?.checks.find(entry=>entry.id===item.check);
    if(!check)invalid('FINAL_QA_SELECTOR_UNKNOWN',item.scenario+': unknown Final QA check '+item.slice+'/'+item.check);
    if(companions.length&&(check.executable?.literal!=='node'
      ||!check.args?.[0]?.file?.path?.endsWith('.mjs')))
      invalid('FINAL_QA_REPOSITORY_INVALID',item.scenario+': a companion case requires a direct reviewed Node .mjs entrypoint');
    if(!delivery.obligations.some(row=>row.requirement===item.criterion))
      invalid('FINAL_QA_CRITERION_UNOWNED',item.scenario+': Final QA criterion '+item.criterion+' is not owned by '+item.slice);
    const key=JSON.stringify([member.deliveryId,item.check]),prior=selected.get(key);
    if(prior)invalid('FINAL_QA_SELECTOR_DUPLICATE',
      'Final QA scenarios '+prior+' and '+item.scenario+' select the same check '+item.slice+'/'+item.check);
    selected.set(key,item.scenario);
    return {item,member,delivery,repairDeclared,manual:false};
  });
}

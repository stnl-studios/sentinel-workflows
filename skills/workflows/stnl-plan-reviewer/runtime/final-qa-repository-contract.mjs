import {parseCurrentJson} from './execution-current.mjs';

const prefix='- Final QA companion: ';
const oid=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const reserved=new Set(['.git','.agents','.codex','.claude']);
const component=/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/u;
const filePath=value=>typeof value==='string'&&value.length<=512
  &&value.split('/').every(part=>(component.test(part)||/^\.[A-Za-z0-9_-][A-Za-z0-9_.-]{0,126}$/u.test(part))
    &&!reserved.has(part.toLowerCase()));

export function readFinalQaCompanions(preparation) {
  const risks=preparation.normativeProjection.global.risks.split(/\r?\n/u);
  const rows=risks.filter(line=>line.startsWith(prefix));
  const reject=message=>{throw Object.assign(new Error(message),{code:'INVALID_ARGUMENTS',reasonCode:'FINAL_QA_REPOSITORY_INVALID'});};
  if(risks.some(line=>/^\s*-\s+Final QA companion:/u.test(line)&&!line.startsWith(prefix)))
    reject('Malformed Final QA companion declaration');
  if(rows.length===0)return [];
  if(rows.length>1)reject('The two-repository pilot accepts only one explicit Final QA companion');
  if(!risks.some(line=>line.startsWith('- Final QA: ')))reject('Final QA companion requires approved QA cases');
  return rows.map(line=>{
    let entry;
    try{entry=parseCurrentJson(line.slice(prefix.length));}catch{reject('Invalid Final QA companion JSON');}
    if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.keys(entry).sort().join(',')!=='base,directory,paths'
      ||typeof entry.directory!=='string'||!component.test(entry.directory)
      ||typeof entry.base!=='string'||!oid.test(entry.base)||!Array.isArray(entry.paths)||!entry.paths.length||entry.paths.length>64
      ||!entry.paths.every(filePath)||new Set(entry.paths.map(value=>value.toLowerCase())).size!==entry.paths.length)
      reject('Final QA companion requires a sibling checkout, exact Git base and unique scoped file paths');
    return {...entry,paths:[...entry.paths].sort()};
  });
}

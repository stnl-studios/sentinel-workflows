#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {readCampaignReport} from './report-reader.mjs';
import {compareFromInput} from './compare-command.mjs';
import {BASE,runCampaign} from './campaign.mjs';
import {validateProfile,safeId,confined} from './core.mjs';
import {effectiveRunProfile,prepareOfficialAdmission,qualifyFromInput,requirePublicCampaignProfile} from './admission.mjs';
export function parseCli(argv){
 const [command,...args]=argv, options={};
 const allowed={ 'validate-profile':['--profile'], run:['--profile','--id','--cases','--repetitions','--mode','--qualification'], diagnose:['--profile','--id','--cases'], status:['--id'], report:['--id'], qualify:['--id','--input'], compare:['--id','--input'] };
 if(command==='resume')throw Error('PUBLIC_BENCHMARK_RESUME_DISABLED: inspect status/report; process ownership must be reconciled first');
 if(command==='run'&&args.some((arg,i)=>i%2===0&&/^--concurrency(?:=|$)/.test(arg)))throw Error('REMOVED_CONCURRENCY_OPTION: benchmark always uses three slots');
 if(!allowed[command])throw Error('Usage: validate-profile | run --id ID | status/report --id ID. Three slots, rename/query/import twice. Default diagnostic. Official requires verified qualification and zero-model target preflight. qualify/compare --id ID --input evidence/input.json.');
 for(let i=0;i<args.length;i+=2){const key=args[i],value=args[i+1];if(!allowed[command].includes(key))throw Error('unknown option '+key);if(value===undefined||value.startsWith('--')||Object.hasOwn(options,key))throw Error('expected unique --option value');options[key]=value;}
 if(options['--mode']&&!['diagnostic','official'].includes(options['--mode']))throw Error('invalid mode');
 if(command==='run'&&options['--mode']==='official'&&!options['--qualification'])throw Error('official mode requires --qualification');
 if(command==='run'&&options['--mode']!=='official'&&options['--qualification'])throw Error('--qualification requires --mode official');
 if(['qualify','compare'].includes(command)&&!options['--input'])throw Error(command+' requires --input');
 if(command!=='validate-profile')safeId(options['--id']);
 if(command==='diagnose'&&(!options['--id'].startsWith('focus-')||!options['--profile']||
    !/^[a-z]+(?:,[a-z]+)?$/u.test(options['--cases']??'')))throw Error('FOCUSED_DIAGNOSTIC_REQUIRES_FOCUS_ID_PROFILE_AND_ONE_OR_TWO_CASES');
 if(options['--repetitions']!==undefined&&(!/^[1-9][0-9]*$/.test(options['--repetitions'])||!Number.isSafeInteger(Number(options['--repetitions']))))throw Error('invalid repetitions');
 return {command,options};
}
export async function main(argv){
 const {command,options}=parseCli(argv);
 if(command==='compare'){const result=compareFromInput({base:BASE,id:options['--id'],inputFile:options['--input']});console.log(JSON.stringify(result,null,2));if(result.status!=='COMPARABLE')process.exitCode=1;return;}
 if(command==='qualify'){const result=await qualifyFromInput({base:BASE,id:options['--id'],inputFile:options['--input']});console.log(JSON.stringify(result,null,2));if(result.status!=='QUALIFIED')process.exitCode=1;return;}
 if(command==='status'||command==='report'){
  const dir=confined(BASE,path.join('evidence/campaigns',options['--id']));
  if(command==='status'){console.log(fs.readFileSync(confined(dir,'summary.json'),'utf8'));return;}
  console.log(readCampaignReport(dir,options['--id']));
  return;
 }
 const profile=validateProfile(JSON.parse(fs.readFileSync(options['--profile']??path.join(BASE,'bench/profiles/reference-v5-observe.json'))));
 if(command==='validate-profile')console.log(JSON.stringify({status:'PASS',profile}));
 else {
  const focused=command==='diagnose';
  const selected=effectiveRunProfile(profile,{caseIds:options['--cases']?.split(','),repetitions:focused?1:options['--repetitions']?Number(options['--repetitions']):undefined});
  const effective=focused?selected:requirePublicCampaignProfile(selected);
  const admission=options['--mode']==='official'?await prepareOfficialAdmission({base:BASE,id:options['--id'],profile:effective,qualificationFile:options['--qualification']}):null;
  console.log(JSON.stringify(await runCampaign({id:options['--id'],profile:effective,caseIds:effective.suiteCases,repetitions:effective.repetitions,admission}),null,2));
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main(process.argv.slice(2));

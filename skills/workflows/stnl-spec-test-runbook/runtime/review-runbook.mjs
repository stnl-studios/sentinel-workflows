#!/usr/bin/env node
// Runbook -> exact scoped review. This entry point never publishes CLOSE.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { reviewCurrentRunbook } from './lib/native-review.mjs';
import { readBoundReviewPacket, materializeBoundReviewTarget, verifyBoundReviewFiles } from './lib/review-target.mjs';
import { describeStructuredReviewHost, checkStructuredReviewLogin, runStructuredReviewHost } from './lib/structured-review-host.mjs';

export { readSettledRepairArtifacts, readByteQaArchiveDigests } from './lib/final-outcomes.mjs';

const pending=reason=>({state:'NATIVE_REVIEW_PENDING',reason,reviews:[]});
const safeDirectory=async directory=>{
  if(typeof directory!=='string'||!path.isAbsolute(directory)||await fs.realpath(directory)!==directory
    ||!(await fs.lstat(directory)).isDirectory())throw new Error('unproven directory');
  return directory;
};

export async function runRunbookReview({
  specPath, manifestPath, finalReportPath, options,
  host, executable, home, base = null, reportOnly = false, prepareOnly = false, expectedDispatch = null,
}) {
  const targets=new Map(), bases=new Map();
  let scratchRoot=null,hostConfig=null,missingDirectory=false;
  try{
    return await reviewCurrentRunbook({
      specPath,manifestPath,finalReportPath,options,prepareOnly,expectedDispatch,
      directory:async ({reviewMaterialRoot,testedWork})=>{
        const root=await safeDirectory(reviewMaterialRoot);
        if(testedWork.some(({repository})=>root===repository||repository.startsWith(root+path.sep)))
          throw new Error('review root overlaps product ownership');
        const directory=path.join(root,'structured-review-v1');
        try{await safeDirectory(directory);}
        catch(error){
          if(error.code!=='ENOENT')throw error;
          if(reportOnly){missingDirectory=true;return root;}
          if(prepareOnly){
            scratchRoot??=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'stnl-review-snapshot-'));
            return fs.mkdtemp(path.join(scratchRoot,'no-existing-receipts-'));
          }
          try{await fs.mkdir(directory,{mode:0o700});}
          catch(cause){if(cause.code!=='EEXIST')throw cause;}
          await safeDirectory(directory);
        }
        return directory;
      },
      describe:async ({repository,revision,changes,approvedBase})=>{
        if(!bases.has(repository))bases.set(repository,approvedBase??base??revision);
        const sourceBase=bases.get(repository);
        if(approvedBase&&approvedBase!==sourceBase)return null;
        const input={repository,head:revision,base:sourceBase,changes};
        const verified=await verifyBoundReviewFiles(input);
        if(verified.diffSha256===null)return {repositoryId:repository,base:sourceBase,head:revision,diffSha256:null,
          instructionsSha256:'sha256:'+createHash('sha256').update('[]').digest('hex')};
        if(!targets.has(repository)){
          if(missingDirectory)return null;
          scratchRoot??=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'stnl-review-snapshot-'));
          targets.set(repository,await materializeBoundReviewTarget({scratchRoot,...input}));
        }
        const target=targets.get(repository);
        if(target.diffSha256!==verified.diffSha256)return null;
        // Recheck both the live witness and the detached packet, including instructions.
        await readBoundReviewPacket(target);
        return {repositoryId:repository,base:sourceBase,head:revision,diffSha256:verified.diffSha256,
          instructionsSha256:target.instructionsSha256};
      },
      adapter: {
        available:async ()=>{
          if(reportOnly||prepareOnly)return false;
          try{hostConfig=await describeStructuredReviewHost({host,executable,home});return await checkStructuredReviewLogin(hostConfig);}
          catch{return false;}
        },
        review:async ({binding,targetSha256})=>{
          const target=targets.get(binding.repositoryId);
          if(!target)return null;
          const packet=await readBoundReviewPacket(target);
          if(binding.diffSha256!==target.diffSha256||binding.instructionsSha256!==target.instructionsSha256)return null;
          const result=await runStructuredReviewHost({...hostConfig,packet,targetSha256,paths:target.paths});
          await readBoundReviewPacket(target);
          return result;
        },
      },
    });
  }catch(error){return pending(error.code==='REVIEW_TARGET_UNPROVEN'?'REVIEW_TARGET_UNPROVEN':'REVIEW_INPUT_OR_RECEIPT_UNPROVEN');}
  finally{if(scratchRoot)await fs.rm(scratchRoot,{recursive:true,force:true});}
}

const help='usage: review-runbook.mjs SPEC_PATH MANIFEST_JSON FINAL_QA_REPORT_JSON [--base SHA] [--options JSON] [--report-only | --prepare-dispatch | --host codex|claude-code --executable PATH --home ISOLATED_HOME [--expected-dispatch SHA256]]';
async function main(args){
  let parsed;
  try{
    parsed=parseArgs({args,allowPositionals:true,options:{base:{type:'string'},options:{type:'string'},
      'report-only':{type:'boolean'},'prepare-dispatch':{type:'boolean'},'expected-dispatch':{type:'string'},host:{type:'string'},executable:{type:'string'},home:{type:'string'}}});
    const {positionals:[specPath,manifestPath,finalReportPath],values}=parsed;
    const readOnly=values['report-only']||values['prepare-dispatch'];
    if(parsed.positionals.length!==3||(values['report-only']&&values['prepare-dispatch'])
      ||(!readOnly&&![values.host,values.executable,values.home].every(Boolean))
      ||(readOnly&&[values.host,values.executable,values.home,values['expected-dispatch']].some(Boolean))
      ||(values['expected-dispatch']!==undefined&&!/^sha256:[a-f0-9]{64}$/u.test(values['expected-dispatch'])))throw new Error(help);
    const result=await runRunbookReview({specPath,manifestPath,finalReportPath,reportOnly:values['report-only'],
      prepareOnly:values['prepare-dispatch'],expectedDispatch:values['expected-dispatch']??null,
      base:values.base,options:JSON.parse(values.options??'{}'),host:values.host,executable:values.executable,home:values.home});
    process.stdout.write(JSON.stringify(result)+'\n');
    return result.state==='AWAITING_HUMAN_CLOSE'?0:1;
  }catch{process.stderr.write(help+'\n');return 2;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=await main(process.argv.slice(2));

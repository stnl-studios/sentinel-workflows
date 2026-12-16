import {spawn} from 'node:child_process';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateCatalog} from './lib/test-catalog.mjs';
import {claimResume,delegationRow,jobLogDigest,journalSeed,linuxBootIdentity,pauseSeal,progressHeader,progressIdentity,readResumeProgress,receiptChain,structuralFile,syncJournalDirectory} from './lib/test-progress.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const catalogPath=path.join(root,'scripts/test-catalog.json');
const started=process.hrtime.bigint();
const benchmarkDispatch='scripts/test-benchmark-v2.mjs';
const fullEvidenceVariables=[
  'SENTINEL_TEST_PROGRESS_REPORT','SENTINEL_TEST_REPORT',
  'SENTINEL_TEST_RESUME_FROM','SENTINEL_TEST_PAUSE_AFTER_SECONDS',
];

async function walk(directory) {
  const entries=await fs.readdir(directory,{withFileTypes:true});
  const files=[];
  for(const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))) {
    const name=path.join(directory,entry.name);
    if(entry.isDirectory())files.push(...await walk(name));
    else if(entry.isFile())files.push(name);
  }
  return files;
}

async function discover() {
  const paths=[];
  for(const entry of await fs.readdir(path.join(root,'scripts'),{withFileTypes:true})) {
    if(entry.isFile()&&/^test-.*\.mjs$/u.test(entry.name))paths.push(path.join('scripts',entry.name));
    if(entry.isFile()&&/^test-.*\.sh$/u.test(entry.name))paths.push(path.join('scripts',entry.name));
  }
  for(const file of await walk(path.join(root,'scripts')))
    if(file.endsWith('.test.mjs')&&path.relative(path.join(root,'scripts'),file).includes(path.sep))
      paths.push(path.relative(root,file));
  for(const base of ['skills/workflows','benchmarks/sentinel']) {
    for(const file of await walk(path.join(root,base)))
      if(file.endsWith('.test.mjs')&&file.includes(`${path.sep}runtime${path.sep}test${path.sep}`)
        || file.endsWith('.test.mjs')&&base==='benchmarks/sentinel'&&path.dirname(file)===path.join(root,base))paths.push(path.relative(root,file));
  }
  return [...new Set(paths)].sort();
}

function childEnvironment() {
  const env={...process.env};
  // A test that launches its own isolated runner must not inherit this run's journal.
  for(const key of fullEvidenceVariables)delete env[key];
  return env;
}

function run(command,args,output) {
  return new Promise((resolve,reject)=>{
    const child=spawn(command,args,{cwd:root,stdio:output?['inherit',output.fd,output.fd]:'inherit',env:childEnvironment()});
    child.once('error',reject);
    child.once('close',(code,signal)=>resolve({code:code??1,signal}));
  });
}

export function runNodeTest(file,{exitGraceMs=30000,spawnChild=spawn,output}={}) {
  // Watch native teardown only after JavaScript signals exit. Normal tests retain their full budget.
  return new Promise((resolve,reject)=>{
    const marker=new URL('./lib/test-process-exit-marker.mjs',import.meta.url).href;
    const child=spawnChild(process.execPath,['--import',marker,file],{
      cwd:root,stdio:['inherit',output?.fd??'inherit',output?.fd??'inherit','pipe'],
      env:{...childEnvironment(),STNL_TEST_RUNNER_PID:String(process.pid)}
    });
    let timer, timedOut=false, exited=false, bytes='';
    child.stdio[3].setEncoding('utf8');
    child.stdio[3].on('error',()=>{ /* missing teardown probe is not proof of success */ });
    child.stdio[3].on('data',value=>{
      if(exited||timer)return;
      bytes=(bytes+value).slice(0,20);
      if(bytes==='SENTINEL_NODE_EXIT\n'){
        timer=setTimeout(()=>{
          if(exited)return;
          timedOut=child.kill('SIGKILL'); // only the precise test subprocess we spawned
        },exitGraceMs);
      }
    });
    const done=()=>{
      exited=true;clearTimeout(timer);
      // A descendant can inherit the writer. Do not wait for its descriptors.
      child.stdio[3].destroy();
    };
    child.once('error',e=>{done();reject(e);});
    child.once('exit',(code,signal)=>{
      done();
      if(timedOut&&code===null&&signal==='SIGKILL') {
        const e=new Error('NODE_TEARDOWN_TIMEOUT: test entered exit but the process did not exit');
        e.code='NODE_TEARDOWN_TIMEOUT'; reject(e);
      } else resolve(code??1);
    });
  });
}

// An optional partial journal is evidence of individual completions, never
// a substitute for the complete report. Never reopen or overwrite an earlier run.
// Keep the generated sibling names unambiguous on case-insensitive and
// Unicode-normalizing filesystems. The parent may still have any valid name.
async function evidenceLocation(name) {
  const base=path.basename(name);
  if(!/^[a-zA-Z0-9._-]+$/u.test(base)||base==='.'||base==='..')
    throw new Error('Checkpoint filenames must use ASCII letters, digits, dots, hyphens or underscores');
  const parent=await fs.realpath(path.dirname(name));
  const {dev,ino}=await fs.stat(parent);
  return {file:path.join(parent,base),parentKey:dev+':'+ino,baseKey:base.toLowerCase()};
}
function sameEvidence(left,right) {
  return left?.parentKey===right.parentKey&&left.baseKey===right.baseKey;
}

async function openProgressJournal() {
  const name=process.env.SENTINEL_TEST_PROGRESS_REPORT;
  if(!name)return null;
  if(!path.isAbsolute(name))throw new Error('SENTINEL_TEST_PROGRESS_REPORT must be an absolute path');
  const journal=await evidenceLocation(name);
  const destination=journal.file;
  const repo=await fs.realpath(root);
  const relative=path.relative(repo,destination);
  if(!relative || (!relative.startsWith('..'+path.sep) && relative!=='..' && !path.isAbsolute(relative)))
    throw new Error('SENTINEL_TEST_PROGRESS_REPORT must be outside the checkout');
  let finalLocation=null;
  if(process.env.SENTINEL_TEST_REPORT){
    const requested=process.env.SENTINEL_TEST_REPORT;
    // Resolve the physical parent before normalizing any '..' after a symlink.
    const final=path.isAbsolute(requested)?requested:process.cwd()+path.sep+requested;
    finalLocation=await evidenceLocation(final);
    const existingFinal=await fs.lstat(finalLocation.file).catch(error=>{
      if(error.code==='ENOENT')return null;
      throw error;
    });
    if(sameEvidence(journal,finalLocation))throw new Error('Progress journal and final report must be separate files');
    const logPrefix=journal.baseKey+'.';
    if(journal.parentKey===finalLocation.parentKey&&finalLocation.baseKey.startsWith(logPrefix)&&
       /^[1-9][0-9]*\.log$/u.test(finalLocation.baseKey.slice(logPrefix.length)))
      throw new Error('Final report destination is reserved for a progress job log');
    if(existingFinal)throw new Error('Final report destination must not already exist when journaling');
  }
  return {destination,journal,repo,finalLocation,final:finalLocation?.file};
}

async function runTestFile(file,exitGraceMs,output) {
  return process.platform==='darwin' ? runNodeTest(file,{exitGraceMs,output}) : (await run(process.execPath,[file],output)).code;
}

if (process.argv[1]
  && await fs.realpath(process.argv[1]).catch(()=>null) === await fs.realpath(fileURLToPath(import.meta.url))) {
  const args=process.argv.slice(2);
  if(args.length===0)await main();
  else if(args.length===1&&args[0]==='--core')await main({core:true});
  else {
    console.error('Usage: node scripts/run-tests.mjs [--core]');
    process.exitCode=2;
  }
}

export async function main({exitGraceMs=30000,core=false}={}){
const catalog=JSON.parse(await fs.readFile(catalogPath,'utf8'));
let audited;
try { audited=validateCatalog(catalog,await discover()); }
catch(error) { console.error(error.message); process.exitCode=1; }
if(audited) {
  const {listed:allFiles,excluded,delegations}=audited;
  if(core){
    const evidence=fullEvidenceVariables.find(key=>Object.hasOwn(process.env,key));
    if(evidence){
      console.error(`Core suite does not support ${evidence}; run npm test for full-suite evidence.`);
      process.exitCode=2;
      return;
    }
    if(!allFiles.includes(benchmarkDispatch)
      ||delegations.some(({target,coveredBy})=>target===benchmarkDispatch||coveredBy===benchmarkDispatch)){
      console.error('Core suite requires one standalone benchmark dispatch in the audited catalog.');
      process.exitCode=1;
      return;
    }
    console.log(`Core suite: skipping only ${benchmarkDispatch}; not full-suite evidence.`);
  }
  const listed=core?allFiles.filter(file=>file!==benchmarkDispatch):allFiles;
  const results=[];
  const progress=await openProgressJournal();
  const previous=process.env.SENTINEL_TEST_RESUME_FROM;
  const budget=process.env.SENTINEL_TEST_PAUSE_AFTER_SECONDS;
  if(budget!==undefined&&(!progress||!/^\d+(?:\.\d+)?$/u.test(budget)||!Number.isFinite(Number(budget))||Number(budget)<=0))
    throw new Error('SENTINEL_TEST_PAUSE_AFTER_SECONDS requires a fresh progress destination and positive seconds');
  const elapsed=()=>Number(process.hrtime.bigint()-started)/1e9;
  if(previous&&(!progress||!path.isAbsolute(previous)))throw new Error('Resume requires an absolute prior journal and a fresh progress destination');
  const boot=progress?await linuxBootIdentity():null;
  const identity=progress?await progressIdentity(progress.repo,listed,boot):null;
  const priorLocation=previous?await evidenceLocation(previous):null;
  const previousFile=priorLocation?.file??null;
  if(previousFile){
    const claim={...priorLocation,baseKey:priorLocation.baseKey+'.resumed'};
    if([progress.journal,progress.finalLocation].some(file=>sameEvidence(file,claim)))
      throw new Error('Progress and final report destinations must not reserve the prior claim path');
    const relative=path.relative(progress.repo,previousFile);
    if(!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative))
      throw new Error('Prior journal must be outside the checkout');
  }
  const prior=previousFile?await readResumeProgress(previousFile,identity,listed,excluded,delegations,boot):null;
  const reused=prior?.rows??[];
  const journal=progress?await fs.open(progress.destination,'wx',0o600):null;
  let paused=false;
  const requestPause=()=>{paused=true;};
  if(journal){
    process.on('SIGUSR2',requestPause);
    console.log('Checkpoint runner PID: '+process.pid+' (send SIGUSR2 to pause after the current test file)');
  }
  try {
  const append=async value=>{
    if(journal){
      await journal.appendFile(JSON.stringify(value)+'\n');
      await journal.sync();
    }
  };
  const header=progressHeader(identity,boot,progress?.destination??null,previousFile,reused.length,prior?.structural??null);
  let chain=journalSeed(header);
  const record=async result=>{
    if(journal){
      chain=receiptChain(chain,result);
      await append({...result,receipt:chain});
    }
    results.push(result);
    console.log('[test-result] '+JSON.stringify(result));
  };
  if(journal)await append(header);
  for(const row of reused){
    await record(row);
    if(row.status==='failed')process.exitCode=1;
  }
  if(journal)await syncJournalDirectory(progress.destination);
  // Do not consume the old journal until the successor's complete prefix is durable.
  if(previousFile)await claimResume(previousFile,header);
  const pause=async ()=>{
    if(!paused&&!(budget!==undefined&&results.length>reused.length&&elapsed()>=Number(budget)))return false;
    await append(pauseSeal(results));
    process.exitCode=130;
    console.error('Test execution paused at a file boundary; no final report was written.');
    return true;
  };
  const execute=async(file,operation)=>{
    const log=journal?progress.destination+'.'+(results.length+1)+'.log':null;
    const output=log?await fs.open(log,'wx',0o600):null;
    if(log)console.log('Test log: '+log);
    const began=process.hrtime.bigint();
    let exitCode=1,error;
    try { exitCode=await operation(output); }
    catch(cause) {
      error=cause.message;
      console.error(cause);
      if(output)await output.appendFile(error+'\n');
    } finally {
      if(output){ try { await output.sync(); } finally { await output.close(); } }
    }
    const result={file,status:exitCode===0?'passed':'failed',exitCode,durationSeconds:Number(process.hrtime.bigint()-began)/1e9,...(error?{error}:{}),...(log?{log,logSha256:await jobLogDigest(log)}:{})};
    await record(result);
    if(exitCode!==0)process.exitCode=1;
    return result;
  };
  console.log(`Audited test catalog: ${allFiles.length} runnable files; ${delegations.length} tested delegation(s); ${excluded.length} explicit fixture exclusion(s)`);
  for(const item of excluded.slice(Math.min(reused.length,excluded.length))) {
    console.log(`Excluded fixture: ${item.file} — ${item.reason}`);
    await record({file:item.file,status:'excluded-fixture',durationSeconds:0,reason:item.reason});
  }
  // Sequential by design: large benchmark scenarios import independent runtime
  // trees. Do not trade duplicate removal for uncontrolled memory/concurrency.
  for(const file of listed.slice(Math.max(0,reused.length-excluded.length))) {
    if(await pause())return;
    console.log(`\n=== ${file} ===`);
    await execute(file,output=>file.endsWith('.sh')?run('bash',[file],output).then(result=>result.code):runTestFile(file,exitGraceMs,output));
  }
  if(await pause())return;
  for(const item of delegations) {
    const result=delegationRow(item,results);
    await record(result);
    if(result.exitCode)process.exitCode=1;
  }
  console.log('\n=== Structural validation ===');
  if(prior?.structural){
    await record(prior.structural);
    if(prior.structural.exitCode)process.exitCode=1;
  } else {
    await execute(structuralFile,output=>run('bash',['scripts/validate.sh','--structure-only'],output).then(result=>result.code));
  }
  if(paused&&await pause())return;
  const report={format:'sentinel-test-report-v1',status:process.exitCode?'failed':'passed',durationSeconds:elapsed(),...(previousFile?{timing:'resumed-segment-only',resumeReason:prior.reason,reusedFiles:reused.length-excluded.length}:{}),results};
  if(process.env.SENTINEL_TEST_REPORT)await fs.writeFile(progress?.final??process.env.SENTINEL_TEST_REPORT,JSON.stringify(report,null,2)+'\n',journal?{flag:'wx',mode:0o600}:undefined);
  const failures=results.filter(result=>result.status.startsWith('failed')).length;
  console.log(`\nTest files: ${listed.length}; tested delegations: ${delegations.length}; failures: ${failures}; duration: ${report.durationSeconds.toFixed(1)}s`);
  } finally { if(journal){process.off('SIGUSR2',requestPause);await journal.close();} }
}

}

import {spawn} from 'node:child_process';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateCatalog} from './lib/test-catalog.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const catalogPath=path.join(root,'scripts/test-catalog.json');
const started=process.hrtime.bigint();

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

function run(command,args) {
  return new Promise((resolve,reject)=>{
    const child=spawn(command,args,{cwd:root,stdio:'inherit',env:process.env});
    child.once('error',reject);
    child.once('close',(code,signal)=>resolve({code:code??1,signal}));
  });
}

export function runNodeTest(file,{exitGraceMs=30000,spawnChild=spawn}={}) {
  // Watch native teardown only after JavaScript signals exit. Normal tests retain their full budget.
  return new Promise((resolve,reject)=>{
    const marker=new URL('./lib/test-process-exit-marker.mjs',import.meta.url).href;
    const child=spawnChild(process.execPath,['--import',marker,file],{
      cwd:root,stdio:['inherit','inherit','inherit','pipe'],
      env:{...process.env,STNL_TEST_RUNNER_PID:String(process.pid)}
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

async function runTestFile(file,exitGraceMs) {
  return process.platform==='darwin' ? runNodeTest(file,{exitGraceMs}) : (await run(process.execPath,[file])).code;
}

if (process.argv[1]
  && await fs.realpath(process.argv[1]).catch(()=>null) === await fs.realpath(fileURLToPath(import.meta.url))) await main();

export async function main({exitGraceMs=30000}={}){
const catalog=JSON.parse(await fs.readFile(catalogPath,'utf8'));
let audited;
try { audited=validateCatalog(catalog,await discover()); }
catch(error) { console.error(error.message); process.exitCode=1; }
if(audited) {
  const {listed,excluded,delegations}=audited;
  const results=[];
  const record=result=>{results.push(result);console.log('[test-result] '+JSON.stringify(result));};
  const execute=async(file,operation)=>{
    const began=process.hrtime.bigint();
    let exitCode=1,error;
    try { exitCode=await operation(); }
    catch(cause) { error=cause.message;console.error(cause); }
    const result={file,status:exitCode===0?'passed':'failed',exitCode,durationSeconds:Number(process.hrtime.bigint()-began)/1e9,...(error?{error}:{})};
    record(result);
    if(exitCode!==0)process.exitCode=1;
    return result;
  };
  console.log(`Audited test catalog: ${listed.length} runnable files; ${delegations.length} tested delegation(s); ${excluded.length} explicit fixture exclusion(s)`);
  for(const item of excluded) {
    console.log(`Excluded fixture: ${item.file} — ${item.reason}`);
    record({file:item.file,status:'excluded-fixture',durationSeconds:0,reason:item.reason});
  }
  // Sequential by design: large benchmark scenarios import independent runtime
  // trees. Do not trade duplicate removal for uncontrolled memory/concurrency.
  for(const file of listed) {
    console.log(`\n=== ${file} ===`);
    await execute(file,()=>file.endsWith('.sh')?run('bash',[file]).then(result=>result.code):runTestFile(file,exitGraceMs));
  }
  for(const item of delegations) {
    const passed=[item.target,item.coveredBy].every(file=>results.some(result=>result.file===file&&result.status==='passed'));
    record({file:item.file,status:passed?'passed-delegation':'failed-delegation',exitCode:passed?0:1,durationSeconds:0,target:item.target,coveredBy:item.coveredBy,reason:item.reason});
    if(!passed)process.exitCode=1;
  }
  console.log('\n=== Structural validation ===');
  await execute('scripts/validate.sh --structure-only',()=>run('bash',['scripts/validate.sh','--structure-only']).then(result=>result.code));
  const report={format:'sentinel-test-report-v1',status:process.exitCode?'failed':'passed',durationSeconds:Number(process.hrtime.bigint()-started)/1e9,results};
  if(process.env.SENTINEL_TEST_REPORT)await fs.writeFile(process.env.SENTINEL_TEST_REPORT,JSON.stringify(report,null,2)+'\n');
  const failures=results.filter(result=>result.status.startsWith('failed')).length;
  console.log(`\nTest files: ${listed.length}; tested delegations: ${delegations.length}; failures: ${failures}; duration: ${report.durationSeconds.toFixed(1)}s`);
}

}

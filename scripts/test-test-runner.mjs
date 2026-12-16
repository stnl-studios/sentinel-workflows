import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import test from 'node:test';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
// Independent bound: a missing marker fails the fixture instead of hanging the suite.
const stalledExit="process.once('exit',()=>{const stop=Date.now()+1500; while(Date.now()<stop){}});";
async function fixture(t,callerEnv=process.env) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'stnl-test-runner-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  for(const sub of ['scripts/lib','skills/workflows','benchmarks/sentinel'])await fs.mkdir(path.join(dir,sub),{recursive:true});
  for(const file of ['scripts/run-tests.mjs','scripts/lib/test-catalog.mjs','scripts/lib/test-process-exit-marker.mjs','scripts/lib/test-progress.mjs'])await fs.copyFile(path.join(root,file),path.join(dir,file));
  await fs.writeFile(path.join(dir,'scripts/test-a.mjs'),'process.exitCode=Number(process.env.FIRST_EXIT??0);\n');
  await fs.writeFile(path.join(dir,'scripts/test-b.mjs'),'console.log("second file ran");\n');
  await fs.writeFile(path.join(dir,'scripts/validate.sh'),'test "$1" = --structure-only || exit 9\nexit "${STRUCTURE_EXIT:-0}"\n');
  await fs.writeFile(path.join(dir,'scripts/test-catalog.json'),JSON.stringify({format:'sentinel-test-catalog-v1',files:['scripts/test-a.mjs','scripts/test-b.mjs'],excluded:[]}));
  const gitEnv=Object.fromEntries(Object.entries(callerEnv).filter(([key])=>!key.startsWith('GIT_')));
  Object.assign(gitEnv,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:os.devNull});
  for(const args of [['init','-q'],['add','.'],['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','fixture']]){
    const git=spawnSync('git',['-c','core.hooksPath='+os.devNull,'-c','commit.gpgSign=false',...args],{cwd:dir,encoding:'utf8',env:gitEnv});
    assert.equal(git.status,0,git.stderr);
  }
  return dir;
}
for(const [name,env,expected] of [['green',{},0],['failed first file',{FIRST_EXIT:'7'},1],['failed structure',{STRUCTURE_EXIT:'6'},1]]) {
  test(`runner records every duration/status and structural result: ${name}`,async t=>{
    const dir=await fixture(t),report=path.join(dir,'report.json');
    const child=spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:dir,env:{...process.env,FIRST_EXIT:'0',STRUCTURE_EXIT:'0',...env,SENTINEL_TEST_REPORT:report},encoding:'utf8'});
    assert.equal(child.status,expected,child.stderr);
    assert.match(child.stdout,/second file ran/u);
    const result=JSON.parse(await fs.readFile(report,'utf8'));
    assert.equal(result.status,expected?'failed':'passed');
    assert.equal(result.results.length,3);
    assert.ok(Number.isFinite(result.durationSeconds)&&result.durationSeconds>0);
    for(const entry of result.results) {
      assert.ok(Number.isFinite(entry.durationSeconds)&&entry.durationSeconds>=0);
      assert.equal(entry.status,entry.exitCode?'failed':'passed');
    }
    assert.equal(result.results[0].exitCode,Number(env.FIRST_EXIT??0));
    assert.equal(result.results[2].exitCode,Number(env.STRUCTURE_EXIT??0));
    assert.equal(child.stdout.split('[test-result] ').length-1,3);
  });
}
test('runner fails closed before executing uncatalogued tests',async t=>{
  const dir=await fixture(t);
  await fs.writeFile(path.join(dir,'scripts/test-new.mjs'),'throw new Error("must not execute");');
  const child=spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:dir,encoding:'utf8'});
  assert.equal(child.status,1);assert.match(child.stderr,/Uncatalogued test files/u);
  assert.doesNotMatch(child.stdout,/second file ran|\[test-result\]/u);
});
const benchmarkDispatch='scripts/test-benchmark-v2.mjs';
async function coreFixture(t){
  const dir=await fixture(t);
  const catalogFile=path.join(dir,'scripts/test-catalog.json');
  const catalog=JSON.parse(await fs.readFile(catalogFile,'utf8'));
  const launcher='benchmarks/sentinel/launcher.test.mjs';
  const contract='scripts/test-shell-delegation.mjs';
  catalog.files.push(benchmarkDispatch,launcher,contract);
  catalog.files.sort();
  catalog.delegations=[{file:'scripts/test-a.sh',target:'scripts/test-a.mjs',coveredBy:contract,reason:'mock shell delegation for scope accounting'}];
  await fs.writeFile(path.join(dir,benchmarkDispatch),'console.log("offline benchmark dispatched");\n');
  await fs.writeFile(path.join(dir,launcher),'console.log("launcher contract ran");\n');
  await fs.writeFile(path.join(dir,contract),'console.log("shell delegation contract ran");\n');
  await fs.writeFile(path.join(dir,'scripts/test-a.sh'),'exit 99\n');
  await fs.writeFile(catalogFile,JSON.stringify(catalog));
  return {dir,catalog,catalogFile,launcher,contract};
}

function runFixture(dir,args=[],env={}){
  const ambient={...process.env};
  for(const key of ['SENTINEL_TEST_REPORT','SENTINEL_TEST_PROGRESS_REPORT','SENTINEL_TEST_RESUME_FROM','SENTINEL_TEST_PAUSE_AFTER_SECONDS'])delete ambient[key];
  return spawnSync(process.execPath,['scripts/run-tests.mjs',...args],{
    cwd:dir,encoding:'utf8',env:{...ambient,FIRST_EXIT:'0',STRUCTURE_EXIT:'0',...env},
  });
}
function rows(stdout){
  return stdout.split('\n').filter(line=>line.startsWith('[test-result] '))
    .map(line=>JSON.parse(line.slice('[test-result] '.length)));
}

test('core skips only the offline dispatch; default still runs and reports it once',async t=>{
  const {dir,launcher,contract}=await coreFixture(t);
  const core=runFixture(dir,['--core']);
  const full=runFixture(dir,[],{SENTINEL_TEST_REPORT:path.join(dir,'full.json')});
  assert.equal(core.status,0,core.stderr);
  assert.equal(full.status,0,full.stderr);
  assert.match(core.stdout,/Core suite: skipping only .*not full-suite evidence/u);
  assert.doesNotMatch(core.stdout,/offline benchmark dispatched/u);
  assert.equal(full.stdout.match(/offline benchmark dispatched/gu)?.length,1);
  assert.doesNotMatch(full.stdout,/Core suite:/u);
  const coreRows=rows(core.stdout);
  const fullRows=rows(full.stdout);
  assert.equal(fullRows.filter(row=>row.file===benchmarkDispatch).length,1);
  const inventory=list=>list.map(({file,status,exitCode})=>({file,status,exitCode}));
  assert.deepEqual(inventory(coreRows),inventory(fullRows.filter(row=>row.file!==benchmarkDispatch)));
  for(const file of [launcher,contract,'scripts/validate.sh --structure-only']) {
    assert.ok(coreRows.some(row=>row.file===file&&row.status==='passed'),file);
  }
  assert.ok(coreRows.some(row=>row.file==='scripts/test-a.sh'&&row.status==='passed-delegation'));
  const report=JSON.parse(await fs.readFile(path.join(dir,'full.json'),'utf8'));
  assert.equal(report.format,'sentinel-test-report-v1');
  assert.deepEqual(report.results,fullRows);
});

test('core rejects full-suite evidence settings and ambiguous arguments before test execution',async t=>{
  const {dir}=await coreFixture(t);
  const dest=path.join(dir,'proof.json');
  for(const key of ['SENTINEL_TEST_REPORT','SENTINEL_TEST_PROGRESS_REPORT','SENTINEL_TEST_RESUME_FROM','SENTINEL_TEST_PAUSE_AFTER_SECONDS']){
    const out=runFixture(dir,['--core'],{[key]:key.endsWith('SECONDS')?'1':dest});
    assert.equal(out.status,2,out.stderr);
    assert.match(out.stderr,new RegExp(key,'u'));
    assert.equal(rows(out.stdout).length,0);
  }
  await assert.rejects(fs.stat(dest),{code:'ENOENT'});
  for(const args of [['--unknown'],['--core','--core'],['--core','extra']]){
    const out=runFixture(dir,args);
    assert.equal(out.status,2,out.stderr);
    assert.match(out.stderr,/Usage:/u);
    assert.equal(rows(out.stdout).length,0);
  }
});

test('core audits the full catalog and refuses dependencies on the omitted test',async t=>{
  const {dir,catalog,catalogFile}=await coreFixture(t);
  const extra=path.join(dir,'scripts/test-uncatalogued.mjs');
  await fs.writeFile(extra,'throw new Error("must not run");');
  const badCatalog=runFixture(dir,['--core']);
  assert.equal(badCatalog.status,1,badCatalog.stderr);
  assert.match(badCatalog.stderr,/Uncatalogued test files/u);
  assert.equal(rows(badCatalog.stdout).length,0);
  await fs.unlink(extra);
  await fs.rename(path.join(dir,'scripts/test-a.sh'),path.join(dir,'scripts/test-benchmark-v2.sh'));
  catalog.delegations[0].file='scripts/test-benchmark-v2.sh';
  catalog.delegations[0].target=benchmarkDispatch;
  await fs.writeFile(catalogFile,JSON.stringify(catalog));
  const badDependency=runFixture(dir,['--core']);
  assert.equal(badDependency.status,1,badDependency.stderr);
  assert.match(badDependency.stderr,/requires one standalone benchmark dispatch/u);
  assert.equal(rows(badDependency.stdout).length,0);
});

for(const firstExit of [0,7])test(`delegation status requires both target and contract success (target exit ${firstExit})`,async t=>{
  const dir=await fixture(t),report=path.join(dir,'report.json');
  await fs.writeFile(path.join(dir,'scripts/test-a.sh'),'exit 99\n');
  await fs.writeFile(path.join(dir,'scripts/test-shell-delegation.mjs'),'console.log("delegation contract ran");\n');
  const catalogFile=path.join(dir,'scripts/test-catalog.json');
  const catalog=JSON.parse(await fs.readFile(catalogFile,'utf8'));
  catalog.files.push('scripts/test-shell-delegation.mjs');
  catalog.delegations=[{file:'scripts/test-a.sh',target:'scripts/test-a.mjs',coveredBy:'scripts/test-shell-delegation.mjs',reason:'mock delegation for runner accounting'}];
  await fs.writeFile(catalogFile,JSON.stringify(catalog));
  const child=spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:dir,env:{...process.env,FIRST_EXIT:String(firstExit),STRUCTURE_EXIT:'0',SENTINEL_TEST_REPORT:report},encoding:'utf8'});
  assert.equal(child.status,firstExit?1:0,child.stderr);
  const result=JSON.parse(await fs.readFile(report,'utf8'));
  const entry=result.results.find(item=>item.file==='scripts/test-a.sh');
  assert.equal(entry.status,firstExit?'failed-delegation':'passed-delegation');
  assert.equal(entry.durationSeconds,0);
  assert.equal(entry.coveredBy,'scripts/test-shell-delegation.mjs');
});

test('a post-exit hang is reported, never accepted as PASS',async t=>{
 const dir=await fixture(t);
 const entry=path.join(dir,'scripts/test-a.mjs');
 await fs.writeFile(entry, stalledExit);
 const {runNodeTest}=await import(pathToFileURL(path.join(dir,'scripts/run-tests.mjs')));
 await assert.rejects(runNodeTest(entry,{exitGraceMs:100}),{code:'NODE_TEARDOWN_TIMEOUT'});
 await fs.writeFile(entry, "process.emit('exit',0); await new Promise(r=>setTimeout(r,250)); process.exitCode=7;");
 assert.equal(await runNodeTest(entry,{exitGraceMs:100}),7);
});

test('Darwin batch continues after native teardown timeout and keeps exit nonzero',{skip:process.platform!=='darwin'},async t=>{
  const dir=await fixture(t),report=path.join(dir,'report.json');
  await fs.writeFile(path.join(dir,'scripts/test-a.mjs'), stalledExit);
  const child=spawnSync(process.execPath,['--input-type=module','-e',"import {main} from './scripts/run-tests.mjs'; await main({exitGraceMs:100})"],{cwd:dir,env:{...process.env,SENTINEL_TEST_REPORT:report},encoding:'utf8',timeout:5000});
  assert.equal(child.status,1,child.stderr);
  assert.match(child.stdout,/second file ran/u);
  const out=JSON.parse(await fs.readFile(report,'utf8'));
  assert.equal(out.status,'failed');
  assert.equal(out.results[0].exitCode,1);
  assert.match(out.results[0].error,/NODE_TEARDOWN_TIMEOUT/u);
  assert.deepEqual(out.results.map(x=>x.status),['failed','passed','passed']);
});

test('numeric exits win if the watchdog signal races a natural exit',async ()=>{
  const {EventEmitter}=await import('node:events');
  const {PassThrough}=await import('node:stream');
  const {runNodeTest}=await import('./run-tests.mjs');
  for (const delivered of [false,true]) {
    let killCount=0;
    const spawnChild=()=>{
      const child=new EventEmitter(), marker=new PassThrough();
      child.stdio=[null,null,null,marker];
      child.kill=signal=>{
        killCount++;
        assert.equal(signal,'SIGKILL');
        queueMicrotask(()=>{child.emit('exit',7,null); child.emit('close',7,null);});
        return delivered;
      };
      queueMicrotask(()=>marker.write('SENTINEL_NODE_EXIT\n'));
      return child;
    };
    assert.equal(await runNodeTest('unused',{exitGraceMs:10,spawnChild}),7);
    assert.equal(killCount,1);
  }
});

test('fork inherits preload but its fd 3 remains a valid IPC channel',async t=>{
  const dir=await fixture(t);
  await fs.writeFile(path.join(dir,'scripts/ipc-helper.mjs'),"process.send('healthy',()=>process.exit(0));");
  await fs.writeFile(path.join(dir,'scripts/test-a.mjs'),`
    import {fork} from 'node:child_process';
    import assert from 'node:assert/strict';
    const helper=fork(new URL('./ipc-helper.mjs',import.meta.url),{stdio:['ignore','ignore','inherit','ipc']});
    const notes=[];
    helper.on('message',value=>notes.push(value));
    const code=await new Promise((resolve,reject)=>{helper.once('exit',resolve);helper.once('error',reject);});
    assert.equal(code,0);
    assert.deepEqual(notes,['healthy']);
  `);
  const {runNodeTest}=await import(pathToFileURL(path.join(dir,'scripts/run-tests.mjs')));
  assert.equal(await runNodeTest(path.join(dir,'scripts/test-a.mjs')),0);
});

test('direct child exit settles before a descendant closes its inherited marker pipe',async t=>{
  const dir=await fixture(t);
  await fs.writeFile(path.join(dir,'scripts/test-a.mjs'),`
    import {spawn} from 'node:child_process';
    import {writeFileSync} from 'node:fs';
    const helper=spawn(process.execPath,['-e','setTimeout(()=>{},4000)'],{stdio:['ignore','ignore','ignore',3]});
    writeFileSync(new URL('./helper.pid',import.meta.url),String(helper.pid));
    helper.unref();
    process.exitCode=7;
  `);
  const {runNodeTest}=await import(pathToFileURL(path.join(dir,'scripts/run-tests.mjs')));
  const result=await runNodeTest(path.join(dir,'scripts/test-a.mjs'));
  const helperPid=Number(await fs.readFile(path.join(dir,'scripts/helper.pid'),'utf8'));
  assert.equal(result,7);
  assert.ok(helperPid>0);
  assert.doesNotThrow(()=>process.kill(helperPid,0),'direct exit must not wait for the bounded helper');
});

test('symlinked CLI invocation audits and runs the suite',async t=>{
  const dir=await fixture(t),report=path.join(dir,'report.json');
  await fs.symlink('scripts/run-tests.mjs',path.join(dir,'aliased-runner.mjs'),'file');
  const child=spawnSync(process.execPath,['aliased-runner.mjs'],{cwd:dir,env:{...process.env,FIRST_EXIT:'0',STRUCTURE_EXIT:'0',SENTINEL_TEST_REPORT:report},encoding:'utf8',timeout:5000});
  assert.equal(child.status,0,child.stderr);
  assert.match(child.stdout,/second file ran/u);
  assert.equal(JSON.parse(await fs.readFile(report,'utf8')).status,'passed');
});

test('offline progress keeps a finished file when the next test interrupts the runner',async t=>{
  const dir=await fixture(t);
  const evidence=await fs.mkdtemp(path.join(os.tmpdir(),'stnl-test-progress-'));
  t.after(()=>fs.rm(evidence,{recursive:true,force:true}));
  const journal=path.join(evidence,'progress.jsonl'),report=path.join(evidence,'final.json');
  await fs.writeFile(path.join(dir,'scripts/test-b.mjs'),"process.kill(process.ppid, 'SIGKILL');\n");
  const run=()=>spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:dir,env:{
    ...process.env,FIRST_EXIT:'0',SENTINEL_TEST_PROGRESS_REPORT:journal,SENTINEL_TEST_REPORT:report
  },encoding:'utf8',timeout:5000});
  const child=run();
  assert.equal(child.signal,'SIGKILL',child.stderr);
  const recorded=await fs.readFile(journal,'utf8');
  const rows=recorded.trim().split('\n').map(row=>JSON.parse(row));
  assert.equal(rows[0].format,'sentinel-test-progress-v5');
  assert.deepEqual(rows.slice(1).map(row=>row.file),['scripts/test-a.mjs']);
  assert.equal(rows[1].status,'passed');
  await assert.rejects(fs.stat(report),{code:'ENOENT'});
  const retry=run();
  assert.equal(retry.status,1,retry.stderr);
  assert.match(retry.stderr,/EEXIST/u);
  assert.equal(await fs.readFile(journal,'utf8'),recorded);
  const unsafe=spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:dir,env:{
    ...process.env,FIRST_EXIT:'0',SENTINEL_TEST_PROGRESS_REPORT:path.join(evidence,'next.jsonl'),
    SENTINEL_TEST_RESUME_FROM:journal,SENTINEL_TEST_REPORT:report
  },encoding:'utf8',timeout:5000});
  assert.equal(unsafe.status,1,unsafe.stderr);
  assert.match(unsafe.stderr,/No verified pause/u);
  await assert.rejects(fs.stat(report),{code:'ENOENT'});
});

test('progress rejects checkout and final-report destinations before running tests',async t=>{
  const dir=await fixture(t);
  const evidence=await fs.mkdtemp(path.join(os.tmpdir(),'stnl-test-progress-'));
  t.after(()=>fs.rm(evidence,{recursive:true,force:true}));
  const report=path.join(evidence,'final.json');
  for(const [journal,error] of [
    [path.join(dir,'progress.jsonl'),/outside the checkout/u],
    [report,/separate files/u],
  ]){
    const child=spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:dir,env:{
      ...process.env,SENTINEL_TEST_PROGRESS_REPORT:journal,SENTINEL_TEST_REPORT:report
    },encoding:'utf8',timeout:5000});
    assert.equal(child.status,1,child.stderr);
    assert.match(child.stderr,error);
    assert.doesNotMatch(child.stdout,/\[test-result\]/u);
    await assert.rejects(fs.stat(journal),{code:'ENOENT'});
  }
});

test('journaled runs reject a stale final report rather than leave it looking current',async t=>{
  const dir=await fixture(t);
  const evidence=await fs.mkdtemp(path.join(os.tmpdir(),'stnl-test-progress-'));
  t.after(()=>fs.rm(evidence,{recursive:true,force:true}));
  const journal=path.join(evidence,'progress.jsonl'),report=path.join(evidence,'final.json');
  const earlier=JSON.stringify({format:'sentinel-test-report-v1',status:'passed'});
  await fs.writeFile(report,earlier);
  const run=()=>spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:dir,env:{
    ...process.env,FIRST_EXIT:'0',STRUCTURE_EXIT:'0',FIXTURE_COLLISION_PATH:report,SENTINEL_TEST_PROGRESS_REPORT:journal,SENTINEL_TEST_REPORT:report
  },encoding:'utf8',timeout:5000});
  const rejected=run();
  assert.equal(rejected.status,1,rejected.stderr);
  assert.match(rejected.stderr,/Final report destination must not already exist/u);
  assert.doesNotMatch(rejected.stdout,/\[test-result\]/u);
  assert.equal(await fs.readFile(report,'utf8'),earlier);
  await assert.rejects(fs.stat(journal),{code:'ENOENT'});

  await fs.rename(report,path.join(evidence,'earlier.json'));
  await fs.writeFile(path.join(dir,'scripts/test-b.mjs'),`
    import {writeFileSync} from 'node:fs';
    writeFileSync(process.env.FIXTURE_COLLISION_PATH, 'other writer');
  `);
  const collision=run();
  assert.equal(collision.status,1,collision.stderr);
  assert.match(collision.stderr,/EEXIST/u);
  assert.equal(await fs.readFile(report,'utf8'),'other writer');
});

test('a sealed pause resumes the audited prefix once and runs B and structure',async t=>{
  const dir=await fixture(t);
  const evidence=await fs.mkdtemp(path.join(os.tmpdir(),'stnl-test-progress-'));
  t.after(()=>fs.rm(evidence,{recursive:true,force:true}));
  const alias=path.join(evidence,'alias');
  await fs.symlink(evidence,alias,'dir');
  const journal=path.join(alias,'progress.jsonl'),report=path.join(evidence,'final.json');
  const sdk=path.join(dir,'agents/codex/node_modules/runtime.js');
  await fs.writeFile(path.join(dir,'.gitignore'),'node_modules/\n');
  await fs.mkdir(path.dirname(sdk),{recursive:true});
  await fs.writeFile(sdk,'locked SDK');
  await fs.writeFile(path.join(dir,'scripts/test-a.mjs'),"console.log('first file ran'); process.kill(process.ppid,'SIGUSR2');\n");
  const run=(destination,previous,final=report)=>spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:dir,env:{
    ...process.env,FIRST_EXIT:'0',STRUCTURE_EXIT:'0',SENTINEL_TEST_PROGRESS_REPORT:destination,SENTINEL_TEST_REPORT:final,
    ...(previous?{SENTINEL_TEST_RESUME_FROM:previous}:{})
  },encoding:'utf8',timeout:5000});
  const initial=run(journal);
  assert.equal(initial.status,130,initial.stderr);
  assert.match(await fs.readFile(journal+'.1.log','utf8'),/first file ran/u);
  assert.doesNotMatch(initial.stdout,/second file ran|Structural validation/u);
  await assert.rejects(fs.stat(report),{code:'ENOENT'});
  const original=await fs.readFile(journal,'utf8');

  // A changed file and a broken seal are rejected before running B.
  const b=path.join(dir,'scripts/test-b.mjs'),source=await fs.readFile(b,'utf8');
  await fs.appendFile(b,'// changed\n');
  const changed=run(path.join(evidence,'changed.jsonl'),journal);
  assert.match(changed.stderr,/Progress identity does not match/u);
  await fs.writeFile(b,source);
  await fs.writeFile(sdk,'changed SDK');
  assert.match(run(path.join(evidence,'changed-sdk.jsonl'),journal).stderr,/Progress identity does not match.*source/u);
  await fs.writeFile(sdk,'locked SDK');
  await fs.writeFile(journal,original.replace('"exitCode":0','"exitCode":1'),{mode:0o600});
  const corrupt=run(path.join(evidence,'invalid.jsonl'),journal);
  assert.match(corrupt.stderr,/Progress receipt integrity/u);
  await fs.writeFile(journal,original);

  const firstLog=journal+'.1.log';
  const originalOutput=await fs.readFile(firstLog,'utf8');
  await fs.appendFile(firstLog,'changed');
  const corruptLog=run(path.join(evidence,'corrupt-log.jsonl'),journal);
  assert.match(corruptLog.stderr,/Test log does not match receipt/u);
  await fs.writeFile(firstLog,originalOutput);

  const resumedJournal=path.join(evidence,'resumed.jsonl');
  const resumed=run(resumedJournal,journal);
  assert.equal(resumed.status,0,resumed.stderr);
  assert.doesNotMatch(resumed.stdout,/first file ran/u);
  assert.match(await fs.readFile(resumedJournal+'.2.log','utf8'),/second file ran/u);
  const final=JSON.parse(await fs.readFile(report,'utf8'));
  assert.equal(final.status,'passed');
  assert.equal(final.timing,'resumed-segment-only');
  assert.equal(final.reusedFiles,1);
  assert.equal(final.results[0].log,await fs.realpath(firstLog));
  await assert.rejects(fs.stat(resumedJournal+'.1.log'),{code:'ENOENT'});
  assert.deepEqual(final.results.map(result=>result.file),['scripts/test-a.mjs','scripts/test-b.mjs','scripts/validate.sh --structure-only']);
  assert.equal(await fs.readFile(journal,'utf8'),original);
  const replay=run(path.join(evidence,'duplicate.jsonl'),journal,path.join(evidence,'duplicate-report.json'));
  assert.equal(replay.status,1,replay.stderr);
  assert.match(replay.stderr,/EEXIST/u);
  assert.doesNotMatch(replay.stdout,/second file ran/u);
  const copied=path.join(evidence,'copied.jsonl');
  await fs.copyFile(journal,copied);
  await fs.chmod(copied,0o600);
  const cloned=run(path.join(evidence,'copy-attempt.jsonl'),copied,path.join(evidence,'copy-report.json'));
  assert.equal(cloned.status,1,cloned.stderr);
  assert.match(cloned.stderr,/original canonical location/u);
  await assert.rejects(fs.stat(path.join(evidence,'copy-attempt.jsonl.2.log')),{code:'ENOENT'});

});

test('a failed file retained from a planned pause cannot become a passing report',async t=>{
  const dir=await fixture(t);
  const evidence=await fs.mkdtemp(path.join(os.tmpdir(),'stnl-test-progress-'));
  t.after(()=>fs.rm(evidence,{recursive:true,force:true}));
  const prior=path.join(evidence,'prior.jsonl'),final=path.join(evidence,'report.json');
  await fs.writeFile(path.join(dir,'scripts/test-a.mjs'),"process.kill(process.ppid,'SIGUSR2'); process.exitCode=7;\n");
  const run=(dest,previous)=>spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:dir,env:{
    ...process.env,SENTINEL_TEST_PROGRESS_REPORT:dest,STRUCTURE_EXIT:'0',SENTINEL_TEST_REPORT:final,
    ...(previous?{SENTINEL_TEST_RESUME_FROM:previous}:{})
  },encoding:'utf8',timeout:5000});
  const paused=run(prior);
  assert.equal(paused.status,130,paused.stderr);
  const next=path.join(evidence,'next.jsonl');
  const resumed=run(next,prior);
  assert.equal(resumed.status,1,resumed.stderr);
  assert.match(await fs.readFile(next+'.2.log','utf8'),/second file ran/u);
  const result=JSON.parse(await fs.readFile(final,'utf8'));
  assert.equal(result.status,'failed');
  assert.equal(result.results[0].exitCode,7);
});

test('only a verified Linux reboot reuses A after a hard interruption during B',async t=>{
  const dir=await fixture(t);
  const evidence=await fs.mkdtemp(path.join(os.tmpdir(),'stnl-reboot-progress-'));
  t.after(()=>fs.rm(evidence,{recursive:true,force:true}));
  const old=path.join(evidence,'before.jsonl'),reboot=path.join(evidence,'boot-witness.json');
  // Use a synthetic boot witness only in this isolated copied runner.
  const library=path.join(dir,'scripts/lib/test-progress.mjs');
  const original=await fs.readFile(library,'utf8');
  const fixtureReader="export async function linuxBootIdentity(){return JSON.parse(await fs.readFile(process.env.FIXTURE_BOOT_WITNESS,'utf8'));}\n\n";
  await fs.writeFile(library,original.replace(/export async function linuxBootIdentity\(\) \{[\s\S]*?\n\}\n\n/u,fixtureReader));
  const recordBoot=(machine,session,host='e')=>fs.writeFile(reboot,JSON.stringify({machine:machine.repeat(64),session:session.repeat(64),host:host.repeat(64)}));
  const report=path.join(evidence,'report.json'),flag=path.join(evidence,'first-attempt');
  await fs.writeFile(path.join(dir,'scripts/test-a.mjs'),"console.log('A ran');");
  await fs.writeFile(path.join(dir,'scripts/test-b.mjs'),`
    import {existsSync,writeFileSync} from 'node:fs';
    if(!existsSync(process.env.FIXTURE_FLAG)){
      writeFileSync(process.env.FIXTURE_FLAG,'interrupted');
      process.kill(process.ppid,'SIGKILL');
    } else console.log('B reran');
  `);
  const run=(dest,previous)=>spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:dir,env:{
    ...process.env,FIXTURE_BOOT_WITNESS:reboot,FIXTURE_FLAG:flag,STRUCTURE_EXIT:'0',
    SENTINEL_TEST_REPORT:report,SENTINEL_TEST_PROGRESS_REPORT:dest,...(previous?{SENTINEL_TEST_RESUME_FROM:previous}:{})
  },encoding:'utf8',timeout:5000});
  await recordBoot('a','b');
  assert.equal(run(old).signal,'SIGKILL');
  assert.equal(await fs.readFile(flag,'utf8'),'interrupted');
  assert.match(run(path.join(evidence,'same-boot.jsonl'),old).stderr,/No verified pause or Linux reboot/u);
  await recordBoot('c','d');
  assert.match(run(path.join(evidence,'other-machine.jsonl'),old).stderr,/Progress identity does not match.*machine/u);
  await recordBoot('a','d','f');
  assert.match(run(path.join(evidence,'other-host.jsonl'),old).stderr,/No verified pause or Linux reboot/u);
  await assert.rejects(fs.stat(report),{code:'ENOENT'});

  await recordBoot('a','d');
  const after=path.join(evidence,'after.jsonl'),resumed=run(after,old);
  assert.equal(resumed.status,0,resumed.stderr);
  assert.match(await fs.readFile(after+'.2.log','utf8'),/B reran/u);
  await assert.rejects(fs.stat(after+'.1.log'),{code:'ENOENT'});
  const final=JSON.parse(await fs.readFile(report,'utf8'));
  assert.equal(final.status,'passed');
  assert.equal(final.resumeReason,'verified-linux-reboot');
  assert.equal(final.reusedFiles,1);
});

test('the segment time budget pauses after a file without shortening default coverage',async t=>{
  const dir=await fixture(t);
  const evidence=await fs.mkdtemp(path.join(os.tmpdir(),'stnl-budget-progress-'));
  t.after(()=>fs.rm(evidence,{recursive:true,force:true}));
  const journal=path.join(evidence,'budget.jsonl'),report=path.join(evidence,'report.json');
  const witness=path.join(evidence,'fixture-host');
  const library=path.join(dir,'scripts/lib/test-progress.mjs');
  const original=await fs.readFile(library,'utf8');
  await fs.writeFile(library,original.replace(/export async function linuxBootIdentity\(\) \{[\s\S]*?\n\}\n\n/u,
    "export async function linuxBootIdentity(){return {machine:'a'.repeat(64),session:'b'.repeat(64),host:await fs.readFile(process.env.FIXTURE_HOST,'utf8')};}\n\n"));
  await fs.writeFile(witness,'first-host');
  const run=env=>spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:dir,env:{
    ...process.env,FIRST_EXIT:'0',STRUCTURE_EXIT:'0',FIXTURE_HOST:witness,HOSTNAME:env.SENTINEL_TEST_RESUME_FROM?'second-host':'first-host',SENTINEL_TEST_REPORT:report,...env
  },encoding:'utf8',timeout:5000});
  assert.match(run({SENTINEL_TEST_PAUSE_AFTER_SECONDS:'0.001'}).stderr,/requires a fresh progress destination/u);
  const paused=run({SENTINEL_TEST_PAUSE_AFTER_SECONDS:'0.001',SENTINEL_TEST_PROGRESS_REPORT:journal});
  assert.equal(paused.status,130,paused.stderr);
  await assert.rejects(fs.stat(journal+'.2.log'),{code:'ENOENT'});
  await assert.rejects(fs.stat(report),{code:'ENOENT'});
  await fs.writeFile(witness,'second-host');
  const next=path.join(evidence,'next.jsonl');
  const resumed=run({SENTINEL_TEST_RESUME_FROM:journal,SENTINEL_TEST_PROGRESS_REPORT:next});
  assert.equal(resumed.status,0,resumed.stderr);
  assert.match(await fs.readFile(next+'.2.log','utf8'),/second file ran/u);
  assert.equal(JSON.parse(await fs.readFile(report,'utf8')).reusedFiles,1);
});

async function witnessFixture(t) {
  const dir=await fixture(t);
  const evidence=await fs.mkdtemp(path.join(os.tmpdir(),'stnl-handoff-'));
  t.after(()=>fs.rm(evidence,{recursive:true,force:true}));
  const library=path.join(dir,'scripts/lib/test-progress.mjs');
  const original=await fs.readFile(library,'utf8');
  await fs.writeFile(library,original.replace(/export async function linuxBootIdentity\(\) \{[\s\S]*?\n\}\n\n/u,
    "export async function linuxBootIdentity(){return {machine:'a'.repeat(64),host:'b'.repeat(64),session:(await fs.readFile(process.env.FIXTURE_BOOT,'utf8')).repeat(64)};}\n\n"));
  const witness=path.join(evidence,'boot'),flag=path.join(evidence,'flag');
  const report=path.join(evidence,'report.json');
  await fs.writeFile(witness,'c');
  const run=(name,previous,extraEnv={})=>spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:dir,env:{
    ...process.env,FIRST_EXIT:'0',STRUCTURE_EXIT:'0',FIXTURE_BOOT:witness,FIXTURE_FLAG:flag,
    SENTINEL_TEST_REPORT:report,SENTINEL_TEST_PROGRESS_REPORT:path.join(evidence,name),
    ...(previous?{SENTINEL_TEST_RESUME_FROM:path.join(evidence,previous)}:{}),...extraEnv
  },encoding:'utf8',timeout:5000});
  return {dir,evidence,witness,flag,report,run};
}

test('interrupted inheritance cannot consume a prior failure or qualify a shorter successor',async t=>{
  const {dir,evidence,witness,flag,report,run}=await witnessFixture(t);
  const runner=path.join(dir,'scripts/run-tests.mjs');
  const original=await fs.readFile(runner,'utf8');
  await fs.writeFile(runner,original.replace('  for(const row of reused){\n    await record(row);',
    "  for(const row of reused){\n    await record(row);\n    if(await fs.stat(process.env.FIXTURE_FLAG).catch(()=>null))process.kill(process.pid,'SIGKILL');"));
  await fs.writeFile(path.join(dir,'scripts/test-b.mjs'),"process.kill(process.ppid,'SIGUSR2'); process.exitCode=7;");
  await fs.writeFile(flag,'interrupt copy');
  assert.equal(run('initial.jsonl').status,130);
  assert.equal(run('partial.jsonl','initial.jsonl').signal,'SIGKILL');
  await assert.rejects(fs.stat(path.join(evidence,'initial.jsonl.resumed')),{code:'ENOENT'});
  await fs.writeFile(witness,'d');
  assert.match(run('unsafe.jsonl','partial.jsonl').stderr,/Incomplete inherited progress prefix/u);
  await fs.unlink(flag);
  const finished=run('recovered.jsonl','initial.jsonl');
  assert.equal(finished.status,1,finished.stderr);
  const data=JSON.parse(await fs.readFile(report,'utf8'));
  assert.equal(data.reusedFiles,2);
  assert.equal(data.status,'failed');
  assert.equal(data.results[1].exitCode,7);
});

test('a reboot during the structural check keeps all runnable receipts and recomputes delegations',async t=>{
  const {dir,evidence,witness,report,run}=await witnessFixture(t);
  const catalog=path.join(dir,'scripts/test-catalog.json');
  const value=JSON.parse(await fs.readFile(catalog,'utf8'));
  await fs.rename(path.join(dir,'scripts/test-b.mjs'),path.join(dir,'scripts/test-shell-delegation.mjs'));
  value.files=['scripts/test-a.mjs','scripts/test-shell-delegation.mjs'];
  value.delegations=[{file:'scripts/test-a.sh',target:'scripts/test-a.mjs',coveredBy:'scripts/test-shell-delegation.mjs',reason:'fixture'}];
  await fs.writeFile(catalog,JSON.stringify(value));
  await fs.writeFile(path.join(dir,'scripts/test-a.sh'),'exit 99\n');
  await fs.writeFile(path.join(dir,'scripts/validate.sh'),
    'if [ ! -e "$FIXTURE_FLAG" ]; then touch "$FIXTURE_FLAG"; kill -KILL "$PPID"; else echo "structure reran"; fi\n');
  const interrupted=run('initial.jsonl');
  assert.equal(interrupted.signal,'SIGKILL',interrupted.stderr);
  await assert.rejects(fs.stat(report),{code:'ENOENT'});
  assert.match(await fs.readFile(path.join(evidence,'initial.jsonl'),'utf8'),/passed-delegation/u);
  await fs.writeFile(witness,'d');
  const resumed=run('recovered.jsonl','initial.jsonl');
  assert.equal(resumed.status,0,resumed.stderr);
  assert.match(await fs.readFile(path.join(evidence,'recovered.jsonl.4.log'),'utf8'),/structure reran/u);
  await assert.rejects(fs.stat(path.join(evidence,'recovered.jsonl.1.log')),{code:'ENOENT'});
  const data=JSON.parse(await fs.readFile(report,'utf8'));
  assert.equal(data.reusedFiles,2);
  assert.deepEqual(data.results.map(x=>x.status),['passed','passed','passed-delegation','passed']);
});

test('fixture setup cannot redirect Git init or staging into another repository',async t=>{
  const outside=await fixture(t);
  const index=path.join(outside,'.git/index');
  const head=()=>spawnSync('git',['rev-parse','HEAD'],{cwd:outside,encoding:'utf8'}).stdout;
  const beforeHead=head(),beforeIndex=await fs.readFile(index);
  const fresh=await fixture(t,{...process.env,GIT_DIR:path.join(outside,'.git'),GIT_WORK_TREE:outside,GIT_INDEX_FILE:index,
    GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'user.email',GIT_CONFIG_VALUE_0:'foreign@example.invalid'});
  assert.equal(head(),beforeHead);
  assert.deepEqual(await fs.readFile(index),beforeIndex);
  const identity=spawnSync('git',['log','-1','--format=%ae'],{cwd:fresh,encoding:'utf8'});
  assert.equal(identity.stdout.trim(),'fixture@example.invalid');
});

test('the default runner keeps its final report path out of child environments',async t=>{
  const dir=await fixture(t),report=path.join(dir,'prior-report.json');
  await fs.writeFile(report,'earlier result');
  await fs.writeFile(path.join(dir,'scripts/test-a.mjs'),"if(process.env.SENTINEL_TEST_REPORT)process.exitCode=9;");
  const outcome=spawnSync(process.execPath,['scripts/run-tests.mjs'],{cwd:dir,env:{
    ...process.env,SENTINEL_TEST_REPORT:report,STRUCTURE_EXIT:'0'
  },encoding:'utf8',timeout:5000});
  assert.equal(outcome.status,0,outcome.stderr);
  assert.equal(JSON.parse(await fs.readFile(report,'utf8')).status,'passed');
});

test('changing the selected Bash bytes at the same PATH location invalidates progress',async t=>{
  const {dir,evidence,run}=await witnessFixture(t);
  const toolsDir=path.join(evidence,'bin');
  await fs.mkdir(toolsDir);
  const shim=path.join(toolsDir,'bash');
  const actual=spawnSync('bash',['-c','command -v bash'],{encoding:'utf8'}).stdout.trim();
  assert.ok(path.isAbsolute(actual));
  const setShim=label=>fs.writeFile(shim,'#!/bin/sh\n# '+label+'\nexec '+JSON.stringify(actual)+' "$@"\n',{mode:0o700});
  await setShim('original');
  await fs.writeFile(path.join(dir,'scripts/test-a.mjs'),"process.kill(process.ppid,'SIGUSR2');");
  const prior=process.env.PATH;
  process.env.PATH=toolsDir+path.delimiter+prior;
  try {
    assert.equal(run('old.jsonl').status,130);
    await setShim('changed in place');
    assert.match(run('new.jsonl','old.jsonl').stderr,/Progress identity does not match.*runtime/u);
  } finally {process.env.PATH=prior;}
});

test('Git repository selectors cannot omit the runnable sources from checkpoint identity',async t=>{
  const {dir,evidence,run}=await witnessFixture(t);
  const other=path.join(evidence,'foreign');
  await fs.mkdir(other);
  await fs.writeFile(path.join(other,'README.md'),'another repo');
  for(const args of [['init','-q'],['add','README.md'],['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgSign=false','commit','-qm','temporary']]){
    const result=spawnSync('git',args,{cwd:other,encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
  }
  const env={GIT_DIR:path.join(other,'.git'),GIT_WORK_TREE:other};
  const a=path.join(dir,'scripts/test-a.mjs');
  await fs.writeFile(a,"process.kill(process.ppid,'SIGUSR2');");
  const initial=run('old.jsonl',null,env);
  assert.equal(initial.status,130,initial.stderr);
  await fs.writeFile(a,'process.exitCode=7;');
  const rejected=run('next.jsonl','old.jsonl',env);
  assert.equal(rejected.status,1,rejected.stderr);
  assert.match(rejected.stderr,/Progress identity does not match.*source/u);
});

test('claim-path collisions are refused before the prior journal is consumed',async t=>{
  const {dir,evidence,run}=await witnessFixture(t);
  await fs.writeFile(path.join(dir,'scripts/test-a.mjs'),"process.kill(process.ppid,'SIGUSR2');");
  assert.equal(run('old.jsonl').status,130);
  for(const name of ['old.jsonl.resumed','OLD.JSONL.RESUMED']){
    const attempted=run(name,'old.jsonl');
    assert.match(attempted.stderr,/must not reserve the prior claim path/u);
    const finalCollision=run('new.jsonl','old.jsonl',{SENTINEL_TEST_REPORT:path.join(evidence,name)});
    assert.match(finalCollision.stderr,/must not reserve the prior claim path/u);
  }
  const unicode=run('old.jsonl.reſumed','old.jsonl');
  assert.match(unicode.stderr,/filenames must use ASCII/u);
  await assert.rejects(fs.stat(path.join(evidence,'old.jsonl.resumed')),{code:'ENOENT'});
  const resumed=run('next.jsonl','old.jsonl');
  assert.equal(resumed.status,0,resumed.stderr);
});

test('journaled final report preflight follows symlinks before parent traversal',async t=>{
  const {dir,evidence,run}=await witnessFixture(t);
  const other=path.join(evidence,'actual');
  await fs.mkdir(path.join(other,'sub'),{recursive:true});
  await fs.symlink(path.join(other,'sub'),path.join(evidence,'alias'),'dir');
  await fs.writeFile(path.join(other,'report.json'),'old PASS');
  await fs.writeFile(path.join(dir,'scripts/test-a.mjs'),"process.kill(process.ppid,'SIGUSR2');");
  const rejected=run('new.jsonl',null,{SENTINEL_TEST_REPORT:evidence+'/alias/../report.json'});
  assert.equal(rejected.status,1,rejected.stderr);
  assert.match(rejected.stderr,/must not already exist/u);
  await assert.rejects(fs.stat(path.join(evidence,'new.jsonl')),{code:'ENOENT'});
  assert.equal(await fs.readFile(path.join(other,'report.json'),'utf8'),'old PASS');
});

for(const [kind,expected] of [['planned pause',130],['hard interruption','SIGKILL']])
test(`${kind} after a terminal structural receipt cannot lose it or overwrite its failure`,async t=>{
  const {dir,evidence,report,witness,flag,run}=await witnessFixture(t);
  const driver=path.join(dir,'scripts/run-tests.mjs');
  const source=await fs.readFile(driver,'utf8');
  const structure=path.join(dir,'scripts/validate.sh');
  if(expected===130){
    await fs.writeFile(structure,'echo "structural test ran"; kill -USR2 "$PPID"; exit 9\n');
  }else{
    await fs.writeFile(structure,'echo "structural test ran"; exit 9\n');
    await fs.writeFile(flag,'interrupt publication');
    await fs.writeFile(driver,source.replace('  if(paused&&await pause())return;',
      "  if(await fs.stat(process.env.FIXTURE_FLAG).catch(()=>null))process.kill(process.pid,'SIGKILL');\n  if(paused&&await pause())return;"));
  }
  const initial=run('old.jsonl');
  assert.equal(expected===130?initial.status:initial.signal,expected,initial.stderr);
  await assert.rejects(fs.stat(report),{code:'ENOENT'});
  if(expected!==130){
    await fs.unlink(flag);
    await fs.writeFile(witness,'d');
  }
  const resumed=run('new.jsonl','old.jsonl');
  assert.equal(resumed.status,1,resumed.stderr);
  const final=JSON.parse(await fs.readFile(report,'utf8'));
  assert.equal(final.status,'failed');
  assert.equal(final.results.at(-1).exitCode,9);
  assert.equal(final.results.at(-1).log,await fs.realpath(path.join(evidence,'old.jsonl.3.log')));
  await assert.rejects(fs.stat(path.join(evidence,'new.jsonl.3.log')),{code:'ENOENT'});
});

test('ignored but catalogued test bytes are part of the checkpoint identity',async t=>{
  const {dir,run}=await witnessFixture(t);
  const relative='scripts/test-0-ignored.mjs';
  await fs.writeFile(path.join(dir,'.gitignore'),relative+'\n');
  const catalog=path.join(dir,'scripts/test-catalog.json');
  const data=JSON.parse(await fs.readFile(catalog,'utf8'));
  data.files.unshift(relative);
  await fs.writeFile(catalog,JSON.stringify(data));
  const selected=path.join(dir,relative);
  await fs.writeFile(selected,"process.kill(process.ppid,'SIGUSR2');");
  assert.equal(spawnSync('git',['check-ignore',relative],{cwd:dir}).status,0);
  const initial=run('old.jsonl');
  assert.equal(initial.status,130,initial.stderr);
  await fs.writeFile(selected,'process.exitCode=7;');
  const rejected=run('next.jsonl','old.jsonl');
  assert.match(rejected.stderr,/Progress identity does not match.*source/u);
});

test('the final report cannot occupy a new job log even on a resumed invocation',async t=>{
  const {dir,evidence,run}=await witnessFixture(t);
  await fs.writeFile(path.join(dir,'scripts/test-a.mjs'),"process.kill(process.ppid,'SIGUSR2');");
  const original=run('initial.jsonl',null,{SENTINEL_TEST_REPORT:path.join(evidence,'initial.jsonl.1.log')});
  assert.match(original.stderr,/reserved for a progress job log/u);
  const unicode=run('test',null,{SENTINEL_TEST_REPORT:path.join(evidence,'teſt.1.log')});
  assert.match(unicode.stderr,/filenames must use ASCII/u);
  const alias=path.join(evidence,'alias');
  await fs.symlink(evidence,alias,'dir');
  const sameParent=run('test',null,{SENTINEL_TEST_REPORT:path.join(alias,'TEST.1.LOG')});
  assert.match(sameParent.stderr,/reserved for a progress job log/u);
  await assert.rejects(fs.stat(path.join(evidence,'initial.jsonl')),{code:'ENOENT'});
  assert.equal(run('old.jsonl').status,130);
  const attempted=run('new.jsonl','old.jsonl',{SENTINEL_TEST_REPORT:path.join(evidence,'NEW.JSONL.2.LOG')});
  assert.match(attempted.stderr,/reserved for a progress job log/u);
  await assert.rejects(fs.stat(path.join(evidence,'new.jsonl')),{code:'ENOENT'});
  await assert.rejects(fs.stat(path.join(evidence,'old.jsonl.resumed')),{code:'ENOENT'});
  const resumed=run('next.jsonl','old.jsonl');
  assert.equal(resumed.status,0,resumed.stderr);
});

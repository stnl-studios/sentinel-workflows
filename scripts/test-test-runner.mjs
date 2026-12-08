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
async function fixture(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'stnl-test-runner-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  for(const sub of ['scripts/lib','skills/workflows','benchmarks/sentinel'])await fs.mkdir(path.join(dir,sub),{recursive:true});
  for(const file of ['scripts/run-tests.mjs','scripts/lib/test-catalog.mjs','scripts/lib/test-process-exit-marker.mjs'])await fs.copyFile(path.join(root,file),path.join(dir,file));
  await fs.writeFile(path.join(dir,'scripts/test-a.mjs'),'process.exitCode=Number(process.env.FIRST_EXIT??0);\n');
  await fs.writeFile(path.join(dir,'scripts/test-b.mjs'),'console.log("second file ran");\n');
  await fs.writeFile(path.join(dir,'scripts/validate.sh'),'test "$1" = --structure-only || exit 9\nexit "${STRUCTURE_EXIT:-0}"\n');
  await fs.writeFile(path.join(dir,'scripts/test-catalog.json'),JSON.stringify({format:'sentinel-test-catalog-v1',files:['scripts/test-a.mjs','scripts/test-b.mjs'],excluded:[]}));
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

import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import path from'node:path';import{fileURLToPath}from'node:url';import{prepareLaunch,treeManifest}from'../../scripts/run-benchmark.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),temp=path.join(repo,'benchmark-temp/launcher-tests');fs.mkdirSync(temp,{recursive:true});
function fixture(t){const root=fs.mkdtempSync(path.join(temp,'portable repo-'));t.after(()=>fs.rmSync(root,{recursive:true}));for(const d of ['bench/profiles','bench/test','fixtures/todo'])fs.mkdirSync(path.join(root,'benchmarks/sentinel',d),{recursive:true});for(const[f,text]of Object.entries({'bench/cli.mjs':'// synthetic CLI never launches models','bench/test/synthetic.test.mjs':'// synthetic','bench/profiles/qualification-case-stage.json':'{}','bench/profiles/reference-v5-observe.json':'{}','fixtures/todo/package.json':'{}'}))fs.writeFileSync(path.join(root,'benchmarks/sentinel',f),text);return root;}
test('portable installation confines files, defaults profile and auto ID, same hash no-op',t=>{const root=fixture(t),a=prepareLaunch({repo:root,argv:['run']});assert.equal(a.base,path.join(root,'benchmark-temp/benchmark-v2'));assert.equal(a.env.TMPDIR,a.base+'/temp');assert.ok(a.args.includes(a.base+'/bench/profiles/reference-v5-observe.json'));assert.match(a.args.at(-1),/^run-[0-9]+-[a-f0-9]+$/);a.release();const before=treeManifest(root+'/benchmarks/sentinel'),b=prepareLaunch({repo:root,argv:['test']});assert.equal(JSON.parse(fs.readFileSync(b.log)).action,'unchanged');assert.equal(b.args[0],'--test');assert.ok(b.args.slice(1).every(x=>x.startsWith(b.base+'/bench/test/')));b.release();assert.deepEqual(treeManifest(root+'/benchmarks/sentinel'),before);assert.deepEqual(fs.readdirSync(root).sort(),['benchmark-temp','benchmarks']);});
test('upgrade refuses active or uncertain campaign locks and launcher leases',t=>{const root=fixture(t),a=prepareLaunch({repo:root,argv:['test']});fs.appendFileSync(root+'/benchmarks/sentinel/bench/cli.mjs','\n//new');assert.throws(()=>prepareLaunch({repo:root,argv:['test']}),/BLOCKED/);a.release();fs.mkdirSync(a.base+'/evidence/campaigns/id',{recursive:true});fs.writeFileSync(a.base+'/evidence/campaigns/id/.lock','invalid stale unknown');assert.throws(()=>prepareLaunch({repo:root,argv:['test']}),/BLOCKED/);});
test('public resume refuses before upgrading installed source or touching history; status stays read-only',t=>{
 const root=fixture(t),a=prepareLaunch({repo:root,argv:['test']});a.release();
 const dir=a.base+'/evidence/campaigns/x';fs.mkdirSync(dir,{recursive:true});
 const history=dir+'/summary.json';fs.writeFileSync(history,'{"id":"x"}');fs.writeFileSync(dir+'/.lock','historical unchanged');
 fs.appendFileSync(root+'/benchmarks/sentinel/bench/cli.mjs','\n//new');
 const before=treeManifest(a.base);
 assert.throws(()=>prepareLaunch({repo:root,argv:['resume','--id','x','--case','rename-1']}),/PUBLIC_BENCHMARK_RESUME_DISABLED/);
 assert.deepEqual(treeManifest(a.base),before);
 const b=prepareLaunch({repo:root,argv:['status','--id','x']});assert.equal(JSON.parse(fs.readFileSync(b.log)).sourceCompared,false);b.release();
 assert.deepEqual(fs.readFileSync(history,'utf8'),'{"id":"x"}');
 assert.equal(fs.readFileSync(dir+'/.lock','utf8'),'historical unchanged');
});
test('read-only status still refuses a tampered runtime installation',t=>{
 const root=fixture(t),a=prepareLaunch({repo:root,argv:['test']});a.release();
 fs.appendFileSync(a.base+'/bench/cli.mjs','tamper');
 assert.throws(()=>prepareLaunch({repo:root,argv:['status','--id','x']}),/IDENTITY_UNCERTAIN/);
});
test('symlink sources, roots, credentials and path escapes are rejected',t=>{for(const kind of ['source','root','credential','escape']){const root=fixture(t);if(kind==='source')fs.symlinkSync('/etc/passwd',root+'/benchmarks/sentinel/bench/x');if(kind==='root'){fs.mkdirSync(root+'/elsewhere');fs.symlinkSync(root+'/elsewhere',root+'/benchmark-temp');}if(kind==='credential')fs.writeFileSync(root+'/benchmarks/sentinel/bench/auth.json','{}');assert.throws(()=>prepareLaunch({repo:root,argv:kind==='escape'?['validate-profile','--profile','../out.json']:['test']}),/SYMLINK|UNSAFE|CREDENTIAL|ESCAPE/);}});
test('profiles resolve against repo; inputs against runtime evidence and cannot escape',t=>{const root=fixture(t),a=prepareLaunch({repo:root,argv:['validate-profile','--profile','benchmarks/sentinel/bench/profiles/qualification-case-stage.json']});assert.ok(a.args.includes(root+'/benchmarks/sentinel/bench/profiles/qualification-case-stage.json'));a.release();fs.writeFileSync(a.base+'/evidence/input.json','{}');const b=prepareLaunch({repo:root,argv:['compare','--id','comparison','--input','evidence/input.json']});assert.ok(b.args.includes(a.base+'/evidence/input.json'));b.release();assert.throws(()=>prepareLaunch({repo:root,argv:['qualify','--id','x','--input','../../input.json']}),/ESCAPE/);});
test('safe upgrade preserves evidence/work/source snapshots and keeps previous code',t=>{const root=fixture(t),a=prepareLaunch({repo:root,argv:['test']});a.release();for(const d of ['evidence/kept','work/kept','source-snapshots/kept']){fs.mkdirSync(a.base+'/'+d,{recursive:true});fs.writeFileSync(a.base+'/'+d+'/data','preserved');}fs.appendFileSync(root+'/benchmarks/sentinel/bench/cli.mjs','\n// next');const b=prepareLaunch({repo:root,argv:['test']});assert.equal(JSON.parse(fs.readFileSync(b.log)).action,'upgraded');for(const d of ['evidence/kept','work/kept','source-snapshots/kept'])assert.equal(fs.readFileSync(a.base+'/'+d+'/data','utf8'),'preserved');assert.ok(fs.readdirSync(a.base+'/temp').some(n=>n.startsWith('previous-')));b.release();});
test('existing operations never bootstrap silently',t=>{const root=fixture(t);assert.throws(()=>prepareLaunch({repo:root,argv:['status','--id','x']}),/EXISTING_RUNTIME_REQUIRED/);assert.throws(()=>prepareLaunch({repo:root,argv:['test','--id','x']}),/no arguments/);});

import{executeLaunch}from'../../scripts/run-benchmark.mjs';import{EventEmitter}from'node:events';
test('POSIX owned group shutdown removes resistant child after normal CLI exit',async t=>{const root=fixture(t),dir=path.join(root,'benchmark-temp/group-test');fs.mkdirSync(dir,{recursive:true});const childCode=`process.on('SIGTERM',()=>{});process.send('ready');setInterval(()=>{},1000);`,code=`const c=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(childCode)}],{stdio:['ignore','ignore','ignore','ipc']});c.once('message',()=>process.exit(0));`;let released=false;const launch={base:dir,args:['-e',code],env:process.env,log:dir+'/result',release(){released=true;}};const r=await executeLaunch(launch,{graceMs:300,pollMs:20,stdio:'ignore'});assert.equal(r.cliExited,true);assert.equal(r.groupStatus,'quiet');assert.equal(released,true);assert.throws(()=>process.kill(-r.ownedProcessGroup,0),e=>e.code==='ESRCH');});
test('uncertain group liveness preserves lease and records uncertainty',async t=>{const root=fixture(t);let released=false;const fake=()=>{const c=new EventEmitter();c.pid=999999;queueMicrotask(()=>{c.emit('spawn');c.emit('exit',0,null);});return c;};const r=await executeLaunch({base:root,args:[],env:{},log:root+'/uncertain',release(){released=true;}},{spawnChild:fake,killGroup(){throw Object.assign(Error('denied'),{code:'EPERM'});},graceMs:10,pollMs:1,stdio:'ignore'});assert.equal(r.groupStatus,'unknown');assert.equal(r.leaseReleased,false);assert.equal(released,false);assert.equal(r.uncertainty,'EPERM');});
test('unsupported platforms refuse before spawning and preserve ownership marker',async t=>{const root=fixture(t);let spawnCalled=false,released=false;await assert.rejects(executeLaunch({base:root,args:[],log:root+'/unsupported',release(){released=true;}},{platform:'win32',spawnChild(){spawnCalled=true;}}),/PLATFORM_UNSUPPORTED/);assert.equal(spawnCalled,false);assert.equal(released,false);});
test('SIGINT forwards only to owned group and escalates resistant leader and child',async t=>{const root=fixture(t),ready=path.join(root,'ready');const worker=`process.on('SIGTERM',()=>{});process.on('SIGINT',()=>{});process.send('ready');setInterval(()=>{},1000);`;const code=`process.on('SIGTERM',()=>{});process.on('SIGINT',()=>{});const c=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(worker)}],{stdio:['ignore','ignore','ignore','ipc']});c.once('message',()=>require('node:fs').writeFileSync(${JSON.stringify(ready)},'ready'));setInterval(()=>{},1000);`;let released=false;const promise=executeLaunch({base:root,args:['-e',code],env:process.env,log:root+'/interrupt',release(){released=true;}},{graceMs:100,pollMs:10,stdio:'ignore'});const end=Date.now()+3000;while(!fs.existsSync(ready)&&Date.now()<end)await new Promise(r=>setTimeout(r,10));assert.ok(fs.existsSync(ready));process.emit('SIGINT');const r=await promise;assert.equal(r.cliExited,true);assert.equal(r.signal,'SIGKILL');assert.equal(r.groupStatus,'quiet');assert.equal(released,true);});
test('completed bounded shutdown returns uncertain even if fake group never exits',async t=>{const root=fixture(t);let released=false;const fake=()=>{const c=new EventEmitter();c.pid=999998;queueMicrotask(()=>{c.emit('spawn');process.emit('SIGINT');});return c;};const start=Date.now();const r=await executeLaunch({base:root,args:[],env:{},log:root+'/never-quiet',release(){released=true;}},{spawnChild:fake,killGroup(){},graceMs:10,pollMs:1,stdio:'ignore'});assert.ok(Date.now()-start<200);assert.equal(r.groupStatus,'active');assert.equal(r.cliExited,false);assert.equal(r.leaseReleased,false);assert.equal(released,false);});
test('signal before spawn is remembered and sent only after owned group exists',async t=>{const root=fixture(t);let quiet=false,released=false,child;const sent=[];const fake=()=>{child=new EventEmitter();child.pid=999997;process.emit('SIGTERM');queueMicrotask(()=>child.emit('spawn'));return child;};const r=await executeLaunch({base:root,args:[],env:{},log:root+'/early-signal',release(){released=true;}},{spawnChild:fake,killGroup(id,signal){assert.equal(id,-999997);sent.push(signal);if(signal==='SIGTERM'){quiet=true;queueMicrotask(()=>child.emit('exit',null,'SIGTERM'));}if(signal===0&&quiet)throw Object.assign(Error('gone'),{code:'ESRCH'});},graceMs:10,pollMs:1,stdio:'ignore'});assert.equal(sent[0],'SIGTERM');assert.equal(r.groupStatus,'quiet');assert.equal(released,true);});

test('a different campaign ID never skips an existing runtime lease or uncertain campaign lock',t=>{
 const root=fixture(t),a=prepareLaunch({repo:root,argv:['run','--id','first']});
 const focus=['diagnose','--id','focus-first','--profile','benchmarks/sentinel/bench/profiles/reference-v5-observe.json','--cases','rename,query'];
 assert.throws(()=>prepareLaunch({repo:root,argv:['run','--id','second']}),/CAMPAIGN_RUNTIME_BUSY_OR_UNCERTAIN/);
 assert.throws(()=>prepareLaunch({repo:root,argv:focus}),/CAMPAIGN_RUNTIME_BUSY_OR_UNCERTAIN/);
 a.release();const dir=a.base+'/evidence/campaigns/first';fs.mkdirSync(dir,{recursive:true});
 const lock=dir+'/.lock';fs.writeFileSync(lock,'preserve uncertainty');
 assert.throws(()=>prepareLaunch({repo:root,argv:['run','--id','third']}),/CAMPAIGN_RUNTIME_BUSY_OR_UNCERTAIN/);
 assert.throws(()=>prepareLaunch({repo:root,argv:focus}),/CAMPAIGN_RUNTIME_BUSY_OR_UNCERTAIN/);
 assert.equal(fs.readFileSync(lock,'utf8'),'preserve uncertainty');
});

test('Darwin group teardown observes denial only after successful escalation',async t=>{
 for(const [name,platform,denial,expect] of [
  ['transient','darwin','probe-once','quiet'],
  ['persistent','darwin','probe-always','unknown'],
  ['signal denied','darwin','signal','unknown'],
  ['not Darwin','linux','probe-once','unknown'],
 ]) await t.test(name,async t=>{
  const root=fixture(t), sent=[];let released=false, escalated=false, afterKillProbes=0;
  const spawnChild=()=>{const c=new EventEmitter();c.pid=999996;queueMicrotask(()=>{c.emit('spawn');c.emit('exit',0,null);});return c;};
  const raise=code=>{throw Object.assign(new Error(code),{code});};
  const killGroup=(id,sig)=>{
   assert.equal(id,-999996);
   if(sig===0){
    if(!escalated)return;
    afterKillProbes++;
    if(denial==='signal'||denial==='probe-always'||afterKillProbes===1)raise('EPERM');
    raise('ESRCH');
   }
   sent.push(sig);
   if(sig==='SIGKILL'){escalated=true;if(denial==='signal')raise('EPERM');}
  };
  const r=await executeLaunch({base:root,args:[],env:{},log:root+'/darwin-'+name,release(){released=true;}},{platform,spawnChild,killGroup,graceMs:40,pollMs:2});
  assert.deepEqual(sent,['SIGTERM','SIGKILL']);
  assert.equal(r.cliExited,true);
  assert.equal(r.groupStatus,expect);
  assert.equal(r.uncertainty,expect==='quiet'?null:'EPERM');
  assert.equal(r.leaseReleased,expect==='quiet');
  assert.equal(released,expect==='quiet');
  assert.ok(expect==='quiet'||denial==='probe-always'?afterKillProbes>=2:afterKillProbes===1);
 });
});

test('Darwin interrupt joins the pending post-kill probe when the leader exits',async t=>{
 const root=fixture(t), sent=[];let released=false, child, afterKillProbes=0;
 const raise=code=>{throw Object.assign(new Error(code),{code});};
 const spawnChild=()=>{child=new EventEmitter();child.pid=999996;queueMicrotask(()=>{child.emit('spawn');process.emit('SIGINT');});return child;};
 const killGroup=(id,sig)=>{
  assert.equal(id,-999996);
  if(sig===0){
   if(sent.at(-1)!=='SIGKILL')return;
   if(++afterKillProbes<=2)raise('EPERM');
   raise('ESRCH');
  }
  sent.push(sig);
  if(sig==='SIGKILL')child.emit('exit',null,'SIGKILL');
 };
 const r=await executeLaunch({base:root,args:[],env:{},log:root+'/interleave',release(){released=true;}},{platform:'darwin',spawnChild,killGroup,graceMs:40,pollMs:2});
 assert.deepEqual(sent,['SIGINT','SIGTERM','SIGKILL']);
 assert.equal(afterKillProbes,3);
 assert.deepEqual([r.signal,r.groupStatus,r.uncertainty,r.leaseReleased,released],['SIGKILL','quiet',null,true,true]);
});

import {spawnSync} from 'node:child_process';

function storageFixture(t) {
  const root = fixture(t);
  const base = path.join(root, 'benchmark-temp/benchmark-v2');
  fs.mkdirSync(path.join(root, 'scripts'));
  for (const name of ['run-benchmark.mjs', 'benchmark-storage-inventory.mjs', 'benchmark-storage-scan.py']) {
    fs.copyFileSync(path.join(repo, 'scripts', name), path.join(root, 'scripts', name));
  }
  const put = (relative, data) => {
    const destination = path.join(base, relative);
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.writeFileSync(destination, data);
    return destination;
  };
  function invoke(args, expected = 0) {
    const result = spawnSync(process.execPath, ['scripts/run-benchmark.mjs', 'storage', ...args],
      {cwd: root, encoding: 'utf8'});
    assert.equal(result.status, expected, result.stderr);
    return result.stdout;
  }
  return {root, base, put, invoke};
}

test('storage CLI does not initialize an absent runtime', t => {
  const {root, invoke} = storageFixture(t);
  const before = treeManifest(root);
  const report = JSON.parse(invoke(['--json']));
  assert.equal(report.scanStatus, 'runtime-absent');
  assert.equal(report.totalLogicalBytes, 0);
  assert.equal(report.cleanupAuthorized, false);
  assert.equal(JSON.parse(invoke(['--id', 'alpha', '--json'])).scanStatus, 'runtime-absent');
  assert.deepEqual(treeManifest(root), before);
  assert.equal(fs.existsSync(path.join(root, 'benchmark-temp')), false);
  for (const args of [['--id', '../x'], ['--json', '--json'], ['--id'], ['--delete']]) invoke(args, 1);
  assert.equal(fs.existsSync(path.join(root, 'benchmark-temp')), false);
});

test('storage categories and campaign scope preserve the entire runtime', t => {
  const {base, put, invoke} = storageFixture(t);
  put('bench/cli.mjs', Buffer.alloc(11));
  put('evidence/campaigns/alpha/summary.json', Buffer.alloc(13));
  put('work/campaigns/alpha/rename-1/temp/tmp', Buffer.alloc(17));
  put('work/campaigns/beta/rename-1/tmp', Buffer.alloc(19));
  put('source-snapshots/head/data', Buffer.alloc(23));
  put('user-note', Buffer.alloc(29));
  const before = treeManifest(base);
  const full = JSON.parse(invoke(['--json']));
  assert.equal(full.totalLogicalBytes, 112);
  assert.deepEqual(Object.values(full.categories).map(c => c.observedBytes), [11, 36, 36, 29]);
  const focused = JSON.parse(invoke(['--json', '--id', 'alpha']));
  assert.equal(focused.totalLogicalBytes, 30);
  assert.deepEqual(Object.values(focused.categories).map(c => c.observedBytes), [0, 17, 13, 0]);
  const missing = JSON.parse(invoke(['--id', 'missing', '--json'], 1));
  assert.equal(missing.scanStatus, 'campaign-not-found');
  assert.equal(missing.totalLogicalBytes, null);
  assert.match(invoke(['--id', 'alpha']), /not reclaimable/);
  assert.deepEqual(treeManifest(base), before);
});

test('storage counts hard links once and always protects the evidence alias', t => {
  for (const protectedFirst of [true, false]) {
    const {base, put, invoke} = storageFixture(t);
    const names = ['evidence/campaigns/alpha/retained', 'work/campaigns/alpha/shared'];
    if (!protectedFirst) names.reverse();
    const first = put(names[0], Buffer.alloc(128));
    const second = path.join(base, names[1]);
    fs.mkdirSync(path.dirname(second), {recursive: true});
    fs.linkSync(first, second);
    put('work/campaigns/alpha/independent', Buffer.alloc(64));
    const outside = path.join(base, '..', 'outside');
    fs.writeFileSync(outside, Buffer.alloc(32));
    fs.linkSync(outside, path.join(base, 'work/campaigns/alpha/not-proven'));
    const full = JSON.parse(invoke(['--json']));
    assert.equal(full.totalLogicalBytes, 224);
    assert.deepEqual(Object.values(full.categories).map(c => c.observedBytes), [0, 64, 128, 32]);
    const before = treeManifest(base);
    assert.deepEqual(JSON.parse(invoke(['--json', '--id', 'alpha'])).categories, full.categories);
    assert.deepEqual(treeManifest(base), before);
  }
});

test('active or malformed markers report uncertainty without changing ownership', t => {
  const {base, put, invoke} = storageFixture(t);
  put('work/campaigns/alpha/probe', 'data');
  put('evidence/campaigns/alpha/.lock', 'malformed');
  put('launcher-leases/prior.lease', JSON.stringify({pid: process.pid}));
  put('.launcher-install.lock', 'unfinished');
  put('temp/preparation-locks/alpha-rename-1/.lock', 'uncertain');
  const before = treeManifest(base);
  for (const args of [[], ['--id', 'alpha']]) {
    const report = JSON.parse(invoke([...args, '--json']));
    assert.equal(report.ownership, 'active-or-uncertain');
    assert.equal(report.ownershipMarkers, 4);
    assert.equal(report.totalLogicalBytes, null);
    assert.equal(report.cleanupAuthorized, false);
    assert.ok(report.observedBytes >= 4);
  }
  assert.deepEqual(treeManifest(base), before);
});

test('storage skips symbolic links and never traverses a linked runtime root', t => {
  const {root, base, put, invoke} = storageFixture(t);
  const actual = path.join(root, 'outside');
  fs.mkdirSync(actual);
  fs.writeFileSync(path.join(actual, 'unrelated'), Buffer.alloc(8192));
  put('work/campaigns/alpha/data', Buffer.alloc(12));
  const link = path.join(base, 'work/campaigns/alpha/escape');
  fs.symlinkSync(actual, link);
  const partial = JSON.parse(invoke(['--id', 'alpha', '--json'], 1));
  assert.equal(partial.scanStatus, 'partial');
  assert.equal(partial.observedBytes, 12);
  assert.equal(partial.totalLogicalBytes, null);
  assert.equal(partial.gaps.SYMLINK, 1);
  assert.equal(fs.readlinkSync(link), actual);
  fs.renameSync(base, base + '-kept');
  fs.symlinkSync(actual, base);
  const refused = JSON.parse(invoke(['--json'], 1));
  assert.equal(refused.scanStatus, 'partial');
  assert.equal(refused.observedBytes, 0);
  assert.equal(refused.totalLogicalBytes, null);
  assert.equal(fs.statSync(path.join(actual, 'unrelated')).size, 8192);
});

test('storage bounds nesting and reports partial instead of zero', t => {
  const {put, invoke} = storageFixture(t);
  put('temp/' + 'd/'.repeat(65) + 'deep', Buffer.alloc(64));
  put('temp/shallow', Buffer.alloc(5));
  const report = JSON.parse(invoke(['--json'], 1));
  assert.equal(report.scanStatus, 'partial');
  assert.equal(report.totalLogicalBytes, null);
  assert.equal(report.observedBytes, 5);
  assert.equal(report.gaps.DEPTH_LIMIT, 1);
});

test('unreadable storage remains unknown with the readable subtotal preserved', {skip: process.getuid?.() === 0}, t => {
  const {base, put, invoke} = storageFixture(t);
  put('temp/known', Buffer.alloc(5));
  const protectedDir = path.join(base, 'evidence/protected');
  put('evidence/protected/unreadable', Buffer.alloc(99));
  fs.chmodSync(protectedDir, 0o000);
  try {
    const report = JSON.parse(invoke(['--json'], 1));
    assert.equal(report.scanStatus, 'partial');
    assert.equal(report.totalLogicalBytes, null);
    assert.equal(report.observedBytes, 5);
    assert.ok(report.gaps.EACCES || report.gaps.EPERM);
  } finally {
    fs.chmodSync(protectedDir, 0o700);
  }
});

test('campaign inventory observes unrelated runtime blockers without counting their evidence', t => {
  const {put, invoke} = storageFixture(t);
  put('work/campaigns/beta/data', Buffer.alloc(9));
  put('evidence/campaigns/alpha/.lock', 'uncertain');
  put('temp/source-snapshot-locks/previous/.lock', 'stale');
  const report = JSON.parse(invoke(['--id', 'beta', '--json']));
  assert.equal(report.ownershipMarkers, 2);
  assert.equal(report.observedBytes, 9);
  assert.equal(report.totalLogicalBytes, null);
  assert.equal(report.cleanupAuthorized, false);
});

test('distinct Linux filenames retain their identity under a lossy UTF-8 display', {skip: process.platform !== 'linux'}, t => {
  const {base, put, invoke} = storageFixture(t);
  put('temp/name-\uFFFD', Buffer.alloc(13));
  fs.writeFileSync(Buffer.concat([Buffer.from(base + '/temp/name-'), Buffer.from([0xff])]), Buffer.alloc(8));
  const report = JSON.parse(invoke(['--json']));
  assert.equal(report.scanStatus, 'complete');
  assert.equal(report.totalLogicalBytes, 21);
  assert.equal(report.categories.work.files, 2);
});

test('storage recognizes uppercase ownership markers conservatively', t => {
  const {put, invoke} = storageFixture(t);
  put('work/campaigns/alpha/data', Buffer.alloc(5));
  put('.LAUNCHER-INSTALL.LOCK', 'pending');
  put('launcher-leases/old.LEASE', 'pending');
  put('evidence/campaigns/beta/.LOCK', 'pending');
  for (const args of [[], ['--id', 'alpha']]) {
    const report = JSON.parse(invoke([...args, '--json']));
    assert.equal(report.ownershipMarkers, 3);
    assert.equal(report.ownership, 'active-or-uncertain');
    assert.equal(report.totalLogicalBytes, null);
    assert.equal(report.cleanupAuthorized, false);
  }
});

test('a malformed marker-root ancestor alone makes the inventory incomplete', t => {
  const {put, invoke} = storageFixture(t);
  put('work/campaigns/alpha/data', Buffer.alloc(5));
  put('TEMP/source-snapshot-locks', 'not a directory');
  for (const args of [[], ['--id', 'alpha']]) {
    const report = JSON.parse(invoke([...args, '--json'], 1));
    assert.equal(report.ownershipMarkers, 0);
    assert.equal(report.scanStatus, 'partial');
    assert.equal(report.totalLogicalBytes, null);
    assert.equal(report.gaps.EXPECTED_DIRECTORY, 1);
    assert.equal(report.cleanupAuthorized, false);
  }
});

test('the inventory helper refuses a symbolic checkout ancestor', async t => {
  const {root, put} = storageFixture(t);
  put('work/campaigns/demo/data', Buffer.alloc(7));
  const parent = path.join(fs.realpathSync(path.dirname(root)), path.basename(root));
  const alias = parent + '-alias';
  fs.symlinkSync(parent, alias);
  t.after(() => fs.unlinkSync(alias));
  const {inventoryBenchmarkStorage} = await import('../../scripts/benchmark-storage-inventory.mjs');
  // The wrapper receives a lexical path; a contained symlink is not canonicalized.
  const report = inventoryBenchmarkStorage(path.join(alias, 'scripts'));
  assert.equal(report.scanStatus, 'partial');
  assert.equal(report.totalLogicalBytes, null);
  assert.equal(report.observedBytes, 0);
});

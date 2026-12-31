import {isDeepStrictEqual as equal} from 'node:util';
import {writeResumeManifest} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/test/publisher-fixtures.mjs';
import {validateResumeTransition,validateWorkspace} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/lifecycle.mjs';
import {captureLifecycleRetirementRoles} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/execution-publication.mjs';
import assert from 'node:assert/strict';
import {execFile,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {promisify} from 'node:util';
import test from 'node:test';
import {publishCandidate,recoverIncompletePublication,TEST_ONLY_ACK,TEST_ONLY_ACK_ENV,TEST_ONLY_CRASH_ENV} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/publisher.mjs';
import {completedNativeCase} from './fixtures/current-completed-native.mjs';
import {normalizedFormal} from './fixtures/current-native-normalization.mjs';
import {captureCurrentExecution} from '../skills/workflows/stnl-slice-executor/runtime/execution-current-reader.mjs';
import {resolveExecutionFilesystemRoots} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/execution-publication.mjs';
import {temporaryDirectory,READY_FIXTURE,copyTree,snapshot,PUBLISHER_CLI} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/test/publisher-fixtures.mjs';
const run=promisify(execFile),module=pathToFileURL(path.resolve('skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/publisher.mjs')).href;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function fixture(t){const root=await fs.realpath(await temporaryDirectory('lifecycle-close-binding-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const target=path.join(root,'target');await copyTree(READY_FIXTURE,target);const workspace={specRoot:target,executionRoot:path.join(target,'execution')};return {root,target,workspace,roots:await resolveExecutionFilesystemRoots(workspace)};}
const cli=async f=>JSON.parse((await run(process.execPath,['--input-type=module','-e',`import {publishCandidate} from ${JSON.stringify(module)};console.log(JSON.stringify(await publishCandidate('CLOSE',process.argv[1],null,{beforeCommittedCleanup:async()=>{throw new Error('controlled pending before terminal cleanup');}})));`,f.target],{timeout:30000})).stdout);
const recover=async f=>JSON.parse((await run(process.execPath,['--input-type=module','-e',`import {recoverIncompletePublication} from ${JSON.stringify(module)};console.log(JSON.stringify(await recoverIncompletePublication(process.argv[1])));`,f.target],{timeout:30000})).stdout);
async function controls(f){const rows=[];for(const dir of [f.roots.materialRoot,f.roots.leaseParent])for(const name of (await fs.readdir(dir).catch(error=>{if(error.code==='ENOENT')return [];throw error;})).sort()){const file=path.join(dir,name),meta=await fs.lstat(file);if(meta.isFile())rows.push([file,String(meta.dev),String(meta.ino),meta.nlink,sha(await fs.readFile(file))]);}return rows;}

test('CLOSE returns honest pending JSON, retains original backup until cleanup resumes the same binding in fresh processes',async t=>{
 const f=await fixture(t),before=snapshot(f.target),source=await fs.lstat(f.target),result=await cli(f);
 assert.equal(result.publication,'confirmed');assert.equal(result.cleanup,'pending');assert.equal(result.sourceExecutionDisposition.kind,'absent');assert.match(result.closedSnapshotSha256,/^sha256:[0-9a-f]{64}$/u);
 const journal=JSON.parse(await fs.readFile(f.roots.lifecycleJournal)),ownershipFile=path.join(f.roots.materialRoot,`.target.lifecycle-ownership-${result.transactionId}.json`),ownership=JSON.parse(await fs.readFile(ownershipFile));
 assert.equal(journal.phase,'committed');assert.equal(journal.transaction_id,result.transactionId);assert.deepEqual(journal.close_binding,ownership.close_binding);assert.equal(journal.close_binding.requirementsAuthority,result.requirementsAuthority);assert.equal(journal.close_binding.sourceIdentity.ino,String(source.ino));
 const backup=path.join(f.roots.materialRoot,journal.backup);assert.equal((await fs.lstat(backup)).ino,source.ino);assert.equal(snapshot(backup),before);
 const published=snapshot(f.target),bytes=await fs.readFile(f.roots.lifecycleJournal);
 const recovered=await recover(f);assert.equal(recovered.cleanup,'complete');assert.equal(recovered.transactionId,result.transactionId);assert.equal(recovered.closedSnapshotSha256,result.closedSnapshotSha256);assert.equal(snapshot(f.target),published);assert.equal(await fs.lstat(backup).catch(()=>null),null);assert.equal(await recover(f),false);assert.equal(snapshot(f.target),published);
});

for(const mutation of ['missing','unknown','authority','source-inode','disposition'])test(`CLOSE binding ${mutation} blocks recovery without adopting or cleaning anything`,async t=>{
 const f=await fixture(t);await cli(f);const journal=JSON.parse(await fs.readFile(f.roots.lifecycleJournal));
 if(mutation==='missing')delete journal.close_binding;
 if(mutation==='unknown')journal.close_binding.extra='foreign';
 if(mutation==='authority')journal.close_binding.requirementsAuthority='sha256:'+'f'.repeat(64);
 if(mutation==='source-inode')journal.close_binding.sourceIdentity.ino='0';
 if(mutation==='disposition')journal.close_binding.sourceExecutionDisposition={kind:'trust-me'};
 await fs.writeFile(f.roots.lifecycleJournal,JSON.stringify(journal)+'\n');const before=await controls(f),published=snapshot(f.target);
 await assert.rejects(recoverIncompletePublication(f.target),/CLOSE|binding|ownership|journal/u);assert.deepEqual(await controls(f),before);assert.equal(snapshot(f.target),published);
});

for(const mutation of ['absent','replacement','bytes'])test(`pending CLOSE refuses ${mutation} retained backup without destroying controls`,async t=>{
 const f=await fixture(t);await cli(f);const journal=JSON.parse(await fs.readFile(f.roots.lifecycleJournal)),backup=path.join(f.roots.materialRoot,journal.backup);
 if(mutation==='absent')await fs.rename(backup,path.join(f.root,'retained-source'));
 if(mutation==='replacement'){const retained=path.join(f.root,'retained-source');await fs.rename(backup,retained);await copyTree(retained,backup);}
 if(mutation==='bytes'){const existing=path.join(backup,'feature_spec.md');assert.equal((await fs.lstat(existing)).isFile(),true);await fs.appendFile(existing,'\nforeign mutation\n');}
 const before=await controls(f),published=snapshot(f.target);await assert.rejects(recover(f),/source|backup|identity|snapshot/u);assert.deepEqual(await controls(f),before);assert.equal(snapshot(f.target),published);
});

test('a typed pending result from a live owner keeps both leases and cannot be recovered by a second process',async t=>{
 const f=await fixture(t),code=`import {publishCandidate} from ${JSON.stringify(module)};process.send(await publishCandidate('CLOSE',process.argv[1],null,{beforeCommittedCleanup:async()=>{throw new Error('controlled live pending owner');}}));await new Promise(resolve=>process.once('message',resolve));process.disconnect();`;
 const child=spawn(process.execPath,['--input-type=module','-e',code,f.target],{stdio:['ignore','pipe','pipe','ipc']});t.after(()=>child.kill('SIGTERM'));let stderr='';child.stderr.on('data',b=>stderr+=b);
 const result=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('pending owner timeout: '+stderr)),10000);child.once('message',v=>{clearTimeout(timer);resolve(v);});child.once('error',reject);});
 assert.equal(result.cleanup,'pending');const before=await controls(f);await assert.rejects(recoverIncompletePublication(f.target),/proven-dead local owner/u);assert.deepEqual(await controls(f),before);
 const exited=new Promise(resolve=>child.once('exit',resolve));child.send('exit');assert.equal(await exited,0);const recovered=await recover(f);assert.equal(recovered.transactionId,result.transactionId);assert.equal(recovered.cleanup,'complete');
});

test('an API error after durable CLOSE commit reports confirmation and preserves cleanup authority',async t=>{
 const f=await fixture(t),code=`import {publishCandidate} from ${JSON.stringify(module)};console.log(JSON.stringify(await publishCandidate('CLOSE',process.argv[1],null,{beforeCommittedCleanup:async()=>{throw new Error('controlled postcommit cleanup failure');}})));`;
 const result=JSON.parse((await run(process.execPath,['--input-type=module','-e',code,f.target],{timeout:30000})).stdout);assert.equal(result.publication,'confirmed');assert.equal(result.cleanup,'pending');assert.match(result.cleanupDiagnostics[0],/controlled postcommit/u);
 const recovered=await recover(f);assert.equal(recovered.transactionId,result.transactionId);assert.deepEqual(recovered.sourceExecutionDisposition,result.sourceExecutionDisposition);assert.equal(recovered.closedSnapshotSha256,result.closedSnapshotSha256);assert.equal(recovered.cleanup,'complete');
});

for(const checkpoint of ['JOURNAL_PREPARED','TARGET_TO_BACKUP_RENAMED','STAGE_TO_TARGET_RENAMED','AFTER_TARGET_VALIDATION'])test(`CLOSE crash ${checkpoint} recovers the existing transaction without a new render`,async t=>{
 const f=await fixture(t),source=snapshot(f.target),sourceIdentity=await fs.lstat(f.target);
 await assert.rejects(run(process.execPath,[PUBLISHER_CLI,'CLOSE',f.target],{timeout:30000,env:{...process.env,[TEST_ONLY_ACK_ENV]:TEST_ONLY_ACK,[TEST_ONLY_CRASH_ENV]:checkpoint}}),error=>error.signal==='SIGKILL');
 const journal=JSON.parse(await fs.readFile(f.roots.lifecycleJournal)),binding=structuredClone(journal.close_binding),result=await recover(f);
 if(checkpoint==='AFTER_TARGET_VALIDATION'){
   assert.equal(result.publication,'confirmed');assert.equal(result.cleanup,'complete');assert.equal(result.transactionId,journal.transaction_id);assert.deepEqual(result.sourceExecutionDisposition,binding.sourceExecutionDisposition);
   assert.equal(await fs.lstat(path.join(f.roots.materialRoot,journal.backup)).catch(()=>null),null);assert.equal(await recover(f),false);
 }else{
   assert.equal(result,true);assert.equal(snapshot(f.target),source);assert.equal((await fs.lstat(f.target)).ino,sourceIdentity.ino);assert.equal(await recover(f),false);
 }
});

// A real CLOSE with many native owners wrote an ownership sidecar above 128 KiB; the reader refused its own
// sidecar by size ("transaction ownership role changed while being read"). The bound now matches the 1 MiB
// terminal retirement record, so the sidecar is read and its binding is judged on content.
test('pending CLOSE reads a journal and ownership sidecar above 64 KiB and judges their binding on content',async t=>{
 const f=await fixture(t),result=await cli(f),ownershipFile=path.join(f.roots.materialRoot,`.target.lifecycle-ownership-${result.transactionId}.json`);
 const sorted=value=>Array.isArray(value)?value.map(sorted):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sorted(value[key])])):value;
 const render=value=>JSON.stringify(sorted(value),null,2)+'\n';
 for(const file of [f.roots.lifecycleJournal,ownershipFile])assert.equal(render(JSON.parse(await fs.readFile(file,'utf8'))),await fs.readFile(file,'utf8'));
 const inventory=Array.from({length:300},(_,i)=>{const owner=`owner-${String(i).padStart(4,'0')}`;return [
   {path:owner,kind:'directory',identity:{dev:'1',ino:String(2*i+1)},mode:0o700,sha256:null,linkTarget:null},
   {path:`${owner}/round-1.response.json`,kind:'file',identity:{dev:'1',ino:String(2*i+2)},mode:0o600,sha256:'sha256:'+'0'.repeat(64),linkTarget:null}];}).flat();
 for(const file of [f.roots.lifecycleJournal,ownershipFile]){
   const value=JSON.parse(await fs.readFile(file,'utf8'));value.close_binding.operationalInventory=inventory;
   const bytes=render(value);assert.ok(Buffer.byteLength(bytes)>64*1024&&Buffer.byteLength(bytes)<1024*1024);
   const handle=await fs.open(file,'r+');try{await handle.truncate(0);await handle.write(bytes,0);}finally{await handle.close();}
 }
 const published=snapshot(f.target);
 // Past the size gate, recovery compares the bound inventory with the material root and finds no owner-0000.
 await assert.rejects(recover(f),error=>/operational inventory changed after admission|owner-0000/u.test(error.stderr)
   &&!/safe size limit|changed while being read/u.test(error.stderr));
 assert.equal(snapshot(f.target),published);
});

for(const target of ['journal','ownership'])test(`CLOSE preserves an oversized ${target} instead of reading or cleaning it`,async t=>{
 const f=await fixture(t),result=await cli(f);
 const file=target==='journal'?f.roots.lifecycleJournal:path.join(f.roots.materialRoot,`.target.lifecycle-ownership-${result.transactionId}.json`);
 const original=await fs.readFile(file),oversized=Buffer.concat([original,Buffer.alloc(1024*1024,0x20)]);
 await fs.writeFile(file,oversized);const before=await controls(f),published=snapshot(f.target);
 await assert.rejects(recover(f),error=>/size limit|changed while being read/u.test(error.stderr??error.message));
 assert.deepEqual(await fs.readFile(file),oversized);assert.deepEqual(await controls(f),before);assert.equal(snapshot(f.target),published);
});

test('public RESUME cannot supersede terminal CLOSE with a complete native history',async t=>{
 const digest=bytes=>'sha256:'+sha(bytes);
 const read=async file=>JSON.parse(await fs.readFile(file,'utf8'));
 const identity=async file=>{
  const s=await fs.lstat(file,{bigint:true});
  return {dev:String(s.dev),ino:String(s.ino)};
 };
 const absent=async file=>assert.rejects(fs.lstat(file),{code:'ENOENT'});
 const dead=pid=>assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
 const scenario=(label,body)=>t.test(label,async child=>{
  try{await body(child);}
  catch(error){
   // Do not expose the child command, private paths or record contents.
   const line=/test-lifecycle-close-recovery\.mjs:(\d+):/u.exec(error.stack)?.[1];
   assert.fail(label+' failed'+(line?' at suite line '+line:''));
  }
 });
 // Include the private Git root, external inputs and siblings of the lease.
 // No entry name or stored value is sent to TAP.
 async function inventory(root){
  const records=new Map();
  async function visit(file){
   const s=await fs.lstat(file,{bigint:true});
   assert.ok(s.isFile()||s.isDirectory());
   records.set(file,{dev:s.dev,ino:s.ino,mode:s.mode,links:s.nlink,
    hash:s.isFile()?digest(await fs.readFile(file)):null});
   if(s.isDirectory())for(const name of (await fs.readdir(file)).sort())await visit(path.join(file,name));
  }
  await visit(root);
  return records;
 }
 async function propose(f){
  const candidate=path.join(f.root,'resume-proposal'),manifest=path.join(f.root,'resume-context.json');
  await copyTree(f.target,candidate);
  const file=path.join(candidate,'feature_spec.md'),a=await fs.readFile(file,'utf8');
  const fact='Invitations already contain an UTC expiration timestamp.';
  assert.ok(a.split(fact).length===2 && a.split('## Context\n')[1].split('### Hypotheses')[0].includes(fact));
  const b=a.replace(fact,'Invitations already contain a UTC expiration timestamp supplied by the issuer.');
  await fs.writeFile(file,b);
  await writeResumeManifest(manifest,f.target,{featureSections:['Context']});
  assert.ok(equal(validateResumeTransition(f.target,candidate,manifest).map(w=>w.status),['ready','ready']));
  const inputs=[await inventory(candidate),await inventory(manifest)];
  return {...f,candidate,manifest,b,inputs};
 }
 const resumeArgs=(f,withManifest)=>[PUBLISHER_CLI,'RESUME',f.target,f.candidate,...(withManifest?['--manifest',f.manifest]:[])];
 async function refuse(f,withManifest){
  const before=await inventory(f.root);
  const reason=withManifest?'prior CLOSE terminal cleanup is pending':'RESUME publication requires --manifest PATH';
  await assert.rejects(run(process.execPath,resumeArgs(f,withManifest),{timeout:300000}),error=>
   error.code===1 && !error.signal && !error.killed && error.stdout==='' && error.stderr.startsWith('FAIL: ')
    && error.stderr.includes(reason) && !error.stderr.includes('PASS:')
    && error.stderr.includes('prior CLOSE terminal cleanup is pending')===withManifest);
  assert.ok(equal(await inventory(f.root),before),'RESUME changed the pending image');
 }
 async function completeSource(child){
  const f=await completedNativeCase(child,{documentarySource:READY_FIXTURE,drift:false});
  const target=path.dirname(f.specPath),executionRoot=path.join(target,'execution');
  const before=await captureCurrentExecution(f.specPath);
  const activation=JSON.parse(Buffer.from(before.activationBytes));
  assert.ok(before.inspection.state==='COMPLETE' && activation.activeAttempt===null
    && activation.activationId===before.inspection.activationId && activation.requirementsAuthority===before.requirementsAuthority);
  const files=new Map([...before.files].map(([key,bytes])=>[key,Buffer.from(bytes)]));
  assert.ok(equal(activation.artifacts.map(a=>a.path).sort(),[...files.keys()].sort())
    && activation.artifacts.every(a=>a.sha256===digest(files.get(a.path))));
  files.set('activation.json',Buffer.from(before.activationBytes));
  const book=JSON.parse(files.get('continuity.json'));
  assert.ok(book.deliveries.length===1 && book.completed.length===1);
  let objects=0;
  for(const item of [...book.deliveries,...book.completed]){
   const evidence=JSON.parse(files.get(item.evidence.path));
   assert.ok(evidence.validation && evidence.objects.length>0);
   const ids=new Set();
   for(const object of evidence.objects){
    const bytes=Buffer.from(object.bytesBase64,'base64');
    assert.ok(!ids.has(object.id) && digest(bytes)===object.id && bytes.toString('base64')===object.bytesBase64);
    ids.add(object.id);objects++;
   }
  }
  const roots=await resolveExecutionFilesystemRoots({specRoot:target,executionRoot});
  const operational=(await captureLifecycleRetirementRoles(roots.materialRoot)).filter(row=>row.path!=='lifecycle.lock');
  const originals=new Map();
  for(const role of operational)if(role.kind==='file'){
   const bytes=await fs.readFile(path.join(roots.materialRoot,role.path));
   assert.ok(digest(bytes)===role.sha256);
   originals.set(role.path,bytes);
  }
  const source=await inventory(target);
  assert.ok(operational.length>0 && originals.size>0 && files.size>1 && objects>0);
  const disposition={kind:'discard-current-complete',requirementsAuthority:before.requirementsAuthority,
   executionIdentity:await identity(executionRoot),activationId:activation.activationId,
   artifactManifestSha256:digest(JSON.stringify(activation.artifacts))};
  child.diagnostic('COMPLETE source: '+files.size+' files, '+objects+' proof objects, '+operational.length+' operational roles');
  return propose({root:f.root,target,roots,source,files,disposition,operational,originals});
 }
 async function history(f){
  const {witness,roots,files,disposition,operational,originals}=f;
  const binding=witness.closeBinding.historicalArchive,bytes=await fs.readFile(binding.path);
  const meta=await fs.lstat(binding.path);
  assert.ok(meta.isFile() && meta.nlink===1 && (meta.mode&0o777)===0o600 && bytes.length===binding.size
    && bytes.length>0 && bytes.length<=64*1024*1024 && digest(bytes)===binding.sha256
    && equal(await identity(binding.path),binding.identity));
  const archive=JSON.parse(bytes),image=archive.executionSnapshot;
  assert.ok(archive.format==='stnl-close-history-v1' && archive.transactionId===witness.transactionId
    && archive.specRoot===f.target && archive.executionRoot===roots.executionRoot
    && equal(archive.materialRootIdentity,witness.materialRootIdentity) && equal(archive.names,binding.names)
    && new Set(archive.names).size===archive.names.length && archive.names.every(name=>originals.has(name+'/owner.json'))
    && equal(archive.entries.map(e=>e.role),operational));
  for(const {role,bytesBase64} of archive.entries){
   if(role.kind==='directory')assert.ok(bytesBase64===null);
   else assert.ok(originals.get(role.path).toString('base64')===bytesBase64);
  }
  assert.ok(image.activationId===disposition.activationId && image.requirementsAuthority===disposition.requirementsAuthority
    && equal(image.files.map(row=>row.path),[...files.keys()].sort()));
  for(const row of image.files){
   const decoded=Buffer.from(row.bytesBase64,'base64');
   assert.ok(decoded.toString('base64')===row.bytesBase64 && row.sha256===digest(decoded) && decoded.equals(files.get(row.path)));
  }
 }
 async function interrupt(f){
  const {target,roots,source,disposition}=f;
  const child=run(process.execPath,[PUBLISHER_CLI,'CLOSE',target],{timeout:300000,
   env:{...process.env,[TEST_ONLY_ACK_ENV]:TEST_ONLY_ACK,[TEST_ONLY_CRASH_ENV]:'TERMINAL_WITNESS_DURABLE'}});
  const pid=child.child.pid;
  await assert.rejects(child,error=>error.signal==='SIGKILL' && !error.killed && error.stdout==='');
  dead(pid);
  const lease=await read(roots.lockPath),witness=lease.terminalRetirement;
  const journal=await read(roots.lifecycleJournal),lock=await read(roots.lifecycleLock);
  const binding=witness.closeBinding,backup=path.join(roots.materialRoot,journal.backup);
  const sidecar=path.join(roots.materialRoot,'.'+path.basename(target)+'.lifecycle-ownership-'+journal.transaction_id+'.json');
  const proof=await read(sidecar);
  assert.ok(lease.format==='stnl-execution-lock-v2' && lease.pid===pid && lease.executionRoot===roots.executionRoot
    && witness.format==='stnl-lifecycle-terminal-retirement-v1' && witness.intent==='cleanup'
    && equal(lease.transitionFrom,witness.sourceCommonLease) && lease.token===witness.sourceCommonLease.token
    && equal(lock.common_lease,witness.sourceCommonLease) && lock.pid===pid && lock.state==='active'
    && lock.transaction_id===witness.transactionId && witness.sourceCommonLease.lockPath===roots.lockPath);
  assert.ok(journal.mode==='CLOSE' && journal.phase==='committed' && journal.transaction_id===witness.transactionId
    && proof.transaction_id===witness.transactionId && equal(proof.close_binding,binding) && equal(journal.close_binding,binding)
    && binding.requirementsAuthority===disposition.requirementsAuthority && equal(binding.sourceExecutionDisposition,disposition)
    && equal(binding.operationalInventory,f.operational) && equal(binding.sourceIdentity,await identity(backup))
    && equal(witness.materialRootIdentity,await identity(roots.materialRoot))
    && equal(witness.roles,await captureLifecycleRetirementRoles(roots.materialRoot)));
  const saved=await inventory(backup);
  assert.ok(saved.size===source.size && [...source].every(([file,row])=>equal(row,saved.get(path.join(backup,path.relative(target,file))))));
  assert.ok(validateWorkspace(target).closed && equal(witness.targetIdentity,await identity(target))
    && equal(witness.targetRoles,await captureLifecycleRetirementRoles(target))
    && witness.closedSnapshotSha256==='sha256:'+journal.candidate_snapshot_sha256
    && witness.closedSnapshotSha256===digest(snapshot(target).replace(/[\u0080-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))));
  await absent(roots.executionRoot);
  f.witness=witness;
  f.archive=binding.historicalArchive.path;
  f.activation=path.join(backup,'execution','activation.json');
  assert.ok(witness.roles.some(row=>path.join(roots.materialRoot,row.path)===f.activation && row.sha256===digest(f.files.get('activation.json'))));
  await history(f);
  assert.ok(equal(f.inputs,[await inventory(f.candidate),await inventory(f.manifest)]));
  f.durable=await inventory(f.root);
 }
 // This function runs only in a fresh fixture process. Observe the lease
 // *inside* the unlink barrier, not after a pending result has been returned.
 async function recoverInChild(target,lockPath,activation){
  const unlink=fs.unlink;
  let hits=0,acquired=false;
  if(activation)fs.unlink=async function(file,...args){
   if(file!==activation)return unlink.call(this,file,...args);
   hits++;
   const lease=JSON.parse(await fs.readFile(lockPath));
   const journal=JSON.parse(await fs.readFile(path.join(path.dirname(path.dirname(path.dirname(file))),'lifecycle-transaction.json')));
   acquired=lease.pid===process.pid && lease.transitionFrom.pid!==process.pid
    && lease.terminalRetirement.transactionId===journal.transaction_id && journal.phase==='committed';
   throw new Error('injected terminal activation unlink');
  };
  try{
   const result=await recoverIncompletePublication(target);
   process.stdout.write(JSON.stringify({result,hits,acquired}));
  }finally{fs.unlink=unlink;}
 }
 async function recoverFresh(f,inject=false){
  const code='import fs from "node:fs/promises";import path from "node:path";'
    +'import {recoverIncompletePublication} from '+JSON.stringify(module)+';'
    +'await ('+recoverInChild.toString()+')(...process.argv.slice(1));';
  const child=run(process.execPath,['--input-type=module','-e',code,f.target,f.roots.lockPath,...(inject?[f.activation]:[])],
    {timeout:300000});
  const pid=child.child.pid,{stdout,stderr}=await child;
  dead(pid);
  const {result,hits,acquired}=JSON.parse(stdout);
  assert.ok(!stderr && hits===(inject?1:0) && acquired===inject);
  return {result,pid};
 }
 function confirmation(f,result,cleanup){
  const {witness,target,archive,disposition}=f;
  assert.ok(result.publication==='confirmed' && result.cleanup===cleanup && result.target===target
    && result.transactionId===witness.transactionId && result.requirementsAuthority===disposition.requirementsAuthority
    && equal(result.sourceExecutionDisposition,disposition) && result.closedSnapshotSha256===witness.closedSnapshotSha256
    && result.historicalArchive===archive);
 }
 // Only ancestors losing children may have a different directory link count.
 // All surviving files, including the external proposal, must remain identical.
 async function survivors(f,removed,pending){
  const expected=new Map(f.durable),parents=new Set();
  for(const file of removed){
   assert.ok(expected.delete(file));
   parents.add(path.dirname(file));
  }
  const now=await inventory(f.root);
  if(pending){
   const {lockPath}=f.roots;
   assert.ok(now.get(lockPath).links===1n && now.get(lockPath).mode===expected.get(lockPath).mode);
   expected.set(lockPath,now.get(lockPath));
  }
  for(const file of parents)if(expected.has(file)){
   assert.ok(expected.get(file).hash===null);
   expected.set(file,{...expected.get(file),links:now.get(file).links});
  }
  assert.ok(equal(now,expected),'unexpected removal, replacement or unsealed residue');
  await history(f);
 }
 async function fault(f){
  const {witness,roots,activation}=f,previous=f.durable.get(roots.lockPath);
  const {result,pid}=await recoverFresh(f,true);
  confirmation(f,result,'pending');
  assert.ok(equal(result.cleanupDiagnostics,['injected terminal activation unlink']));
  const current=await read(roots.lockPath);
  assert.ok(current.format==='stnl-execution-lock-v2' && current.pid===pid && equal(current.terminalRetirement,witness)
    && current.transitionFrom.pid===witness.sourceCommonLease.pid && current.transitionFrom.sha256===previous.hash
    && current.transitionFrom.identity.ino===String(previous.ino) && current.transitionFrom.identity.dev===String(previous.dev)
    && current.token===witness.sourceCommonLease.token);
  // The three controls follow all data. The remaining data are retired
  // deepest first and, within a depth, by code point (all fixture paths ASCII).
  const last=new Set(['lifecycle.lock','lifecycle-transaction.json',
   '.'+path.basename(f.target)+'.lifecycle-ownership-'+witness.transactionId+'.json']);
  const order=witness.roles.map(row=>row.path).sort((a,b)=>Number(last.has(a))-Number(last.has(b))
    || b.split('/').length-a.split('/').length || (a<b?-1:a>b?1:0)).map(name=>path.join(roots.materialRoot,name));
  const cut=order.indexOf(activation);
  assert.ok(cut>0 && cut<order.length-3);
  await survivors(f,order.slice(0,cut),true);
 }
 async function substitute(f){
  const original=f.archive,saved=path.join(f.root,'original-history');
  await absent(saved);
  await fs.rename(original,saved);
  await fs.copyFile(saved,original,fs.constants.COPYFILE_EXCL);
  const before=await inventory(f.root),a=before.get(original),b=before.get(saved);
  assert.ok(equal(b,f.durable.get(original)) && a.ino!==b.ino && a.mode===b.mode && a.links===1n
    && a.hash===b.hash && (await fs.readFile(original)).equals(await fs.readFile(saved)));
  await refuse(f,true);
  await assert.rejects(recoverIncompletePublication(f.target),error=>error.code==='EXECUTION_PUBLICATION_BLOCKED'
    && error.message.includes('historical archive identity or bytes changed'));
  assert.ok(equal(await inventory(f.root),before),'rejected recovery must not claim or remove any role');
  // Only the observed replacement can be overwritten by this original.
  await fs.rename(saved,original);
  assert.ok(equal(await inventory(f.root),f.durable));
  await history(f);
 }
 await scenario('identical Context proposal publishes and consumes its manifest on a ready source',async child=>{
  const f=await propose(await fixture(child));
  const {stdout,stderr}=await run(process.execPath,resumeArgs(f,true),{timeout:300000});
  assert.ok(!stderr && stdout.startsWith('PASS: RESUME published validated candidate at ')
    && validateWorkspace(f.target).status==='ready' && await fs.readFile(path.join(f.target,'feature_spec.md'),'utf8')===f.b);
  await absent(f.manifest);
 });
 for(const variant of ['archive substitution','interrupted terminal unlink'])await scenario(variant,async child=>{
  const f=await completeSource(child);
  await interrupt(f);
  await refuse(f,false);
  await refuse(f,true);
  if(variant==='archive substitution')await substitute(f);
  else await fault(f);
  const {result}=await recoverFresh(f);
  confirmation(f,result,'complete');
  const {roots,witness}=f;
  await survivors(f,[...witness.roles.map(row=>path.join(roots.materialRoot,row.path)),roots.materialRoot,roots.lockPath],false);
  await absent(roots.materialRoot);
  await absent(roots.lockPath);
  assert.ok(validateWorkspace(f.target).closed);
  const final=await inventory(f.root);
  assert.equal((await recoverFresh(f)).result,false);
  assert.ok(equal(await inventory(f.root),final),'idempotent recovery recreated a role');
  child.diagnostic('retired '+witness.roles.length+' roles, preserved '+witness.closeBinding.historicalArchive.size+' history bytes');
 });
});

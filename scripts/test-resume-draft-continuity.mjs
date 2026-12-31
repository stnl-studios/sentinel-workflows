import assert from 'node:assert/strict';
import {execFile, fork, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {once} from 'node:events';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {promisify} from 'node:util';
import vm from 'node:vm';
import {initialArtifacts, REQUIREMENTS} from './fixtures/current-initial-preparation.mjs';
import {checkDistributableSkill, LIFECYCLE_DISTRIBUTION_POLICY} from './lib/check-distributable-skill.mjs';
import {validateCatalog} from './lib/test-catalog.mjs';
import {READY_FIXTURE, copyTree, PUBLISHER_CLI, RUNTIME_ROOT, SKILL_ROOT, transactionResidues, temporaryDirectory, buildResumeFixture}
  from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/test/publisher-fixtures.mjs';
import {publishCandidate, recoverIncompletePublication, TEST_ONLY_ACK_ENV, TEST_ONLY_ACK, TEST_ONLY_CRASH_ENV}
  from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/publisher.mjs';
import {validateResumeTransition, validateWorkspace} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/lifecycle.mjs';
import {resolveExecutionFilesystemRoots, specDraftClaimPath}
  from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/execution-publication.mjs';
import {inspectCurrentExecution} from '../skills/workflows/stnl-execution-planner/runtime/execution-current-reader.mjs';
import {preparationDraftPaths} from '../skills/workflows/stnl-execution-planner/runtime/preparation-draft.mjs';
import {installCurrentInitial} from '../skills/workflows/stnl-execution-planner/runtime/install-current-initial.mjs';

const self = fileURLToPath(import.meta.url);
const root = await fs.realpath(path.resolve(path.dirname(self),'..'));
const workflows = path.join(root,'skills/workflows');
const planner = path.join(workflows,'stnl-execution-planner/runtime');
const run = promisify(execFile);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = bytes => 'sha256:' + sha(bytes);
const json = async file => JSON.parse(await fs.readFile(file,'utf8'));
const writeJson = (file,value) => fs.writeFile(file,JSON.stringify(value)+'\n');
const exists = file => fs.lstat(file).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
const id = stat => ({dev:String(stat.dev),ino:String(stat.ino)});
const identity = async file => id(await fs.lstat(file,{bigint:true}));
const options = f => ({specPath:f.specPath,candidateExecutionRoot:f.candidateExecutionRoot});
const cli = async (script,args) => (await run(process.execPath,[script,...args],{timeout:20000})).stdout;
const plan = async spec => JSON.parse(await cli(path.join(planner,'prepare-task-candidate.mjs'),
  ['--spec-path',spec,'--operation','PLAN']));
const draft = async (f,action,...args) => JSON.parse(await cli(path.join(planner,'preparation-draft.mjs'),
  [action,'--spec-path',f.specPath,'--candidate-execution-root',f.candidateExecutionRoot,...args]));
const publish = (f,hooks={}) => publishCandidate('RESUME',f.target,f.candidate,{manifestPath:f.manifest,...hooks});
const publishArgs = f => ['RESUME',f.target,f.candidate,'--manifest',f.manifest];
const fact = 'Invitations already contain an UTC expiration timestamp.';
const revised = 'Invitations already contain a UTC expiration timestamp supplied by the issuer.';

async function inventory(directory) {
  const result = [];
  async function visit(name) {
    const file = path.join(directory,name),stat = await fs.lstat(file,{bigint:true});
    result.push({name,...id(stat),mode:Number(stat.mode),links:Number(stat.nlink),
      data:stat.isFile()?digest(await fs.readFile(file)):stat.isSymbolicLink()?await fs.readlink(file):null});
    if (stat.isDirectory()) for (const child of (await fs.readdir(file)).sort()) await visit(path.join(name,child));
  }
  await visit('');
  return result;
}

async function preserved(f) {
  const {preparationRegistry} = f.roots;
  return {spec:await identity(f.target),execution:await inventory(f.execution),
    technical:await inventory(f.candidateExecutionRoot),controls:await inventory(path.dirname(f.paths.binding)),
    registry:await json(preparationRegistry),owner:await json(f.owner),claim:await json(f.claim),
    registryIdentity:await identity(preparationRegistry),ownerIdentity:await identity(f.owner),claimIdentity:await identity(f.claim)};
}

async function manifest(t,target) {
  const output = await cli(path.join(RUNTIME_ROOT,'create-resume-manifest.mjs'),[target]);
  const file = /^PASS: RESUME manifest template created at (.+)$/mu.exec(output)?.[1];
  assert.ok(file && path.isAbsolute(file),output);
  const witness = await identity(file);
  t.after(async()=>{if (await exists(file) && sameId(await identity(file),witness)) await fs.unlink(file);});
  const value = await json(file);
  assert.deepEqual(value.allowed_feature_sections,[]);
  value.allowed_feature_sections = ['Context'];
  await writeJson(file,value);
  return file;
}
const sameId = (a,b) => a.dev===b.dev && a.ino===b.ino;

async function capture(f,authority) {
  const result = await draft(f,'capture');
  const bytes = await fs.readFile(result.snapshotPath);
  assert.equal(digest(bytes),result.captureSha256);
  const snapshot = JSON.parse(bytes);
  assert.equal(snapshot.requirementsAuthority,authority);
  assert.equal(snapshot.layout,'execution-root-v1');
  assert.equal(snapshot.draftRoot,f.execution);
  assert.equal(snapshot.candidateExecutionRoot,f.candidateExecutionRoot);
  assert.deepEqual(snapshot.draftIdentity,await identity(f.execution));
  assert.equal(snapshot.artifacts.length,6);
  assert.equal(snapshot.sourceArtifacts.length,6);
  for (const item of snapshot.artifacts) {
    assert.equal(digest(item.utf8),item.sha256);
    assert.equal(await fs.readFile(path.join(f.candidateExecutionRoot,item.path),'utf8'),item.utf8);
    if (item.path.includes('slice-')) assert.match(item.utf8,/^- Delivery ID: [a-f0-9-]{36}$/mu);
  }
  for (const item of snapshot.sourceArtifacts)
    assert.equal(digest(await fs.readFile(path.join(f.execution,item.path))),item.sha256);
  assert.equal(result.status,'AWAITING_USER_APPROVAL');
  assert.equal(result.executionAuthority,false);
  return {...result,bytes};
}

async function fixture(t,{captured=true,approved=false,metadata=false}={}) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'stnl-document-')));
  const product = path.join(base,'isolated product'),target = path.join(product,'docs/spec');
  const candidate = path.join(base,'candidate'),specPath = path.join(target,'feature_spec.md');
  const execution = path.join(target,'execution');
  let witness;
  t.after(async()=>{
    await witness?.close();
    const items = await inventory(base);
    t.diagnostic('private fixture '+items.length+' entries');
    await fs.rm(base,{recursive:true,force:true});
  });
  await fs.mkdir(product);
  await run('git',['-C',product,'init','-q'],{timeout:10000});
  await fs.writeFile(path.join(product,'.gitignore'),'/tmp/\n');
  await fs.mkdir(path.join(product,'src'));
  await fs.writeFile(path.join(product,'src/pay.test.mjs'),'throw Error("RESUME must never run a product test");\n');
  await copyTree(READY_FIXTURE,target);
  if (metadata) {
    await fs.mkdir(execution);
    await fs.writeFile(path.join(execution,'.DS_Store'),'preserved fixture metadata');
  }
  const allocation = await plan(specPath);
  const f = {base,product,target,candidate,specPath,execution,...allocation};
  const created = await draft(f,'create');
  assert.equal(created.draftRoot,execution);
  assert.equal(created.executionAuthority,false);
  witness = await fs.open(execution,'r');
  f.witness = witness;
  for (const [name,bytes] of initialArtifacts({form:'lifecycle'})) {
    const file = path.join(created.draftRoot,name);
    await fs.mkdir(path.dirname(file),{recursive:true});
    const value = bytes.toString().replaceAll(REQUIREMENTS,allocation.requirementsAuthority)
      .replace(/^- Delivery ID: .+$/gmu,'- Delivery ID: runtime');
    await fs.writeFile(file,value);
  }
  f.roots = await resolveExecutionFilesystemRoots({specRoot:target,executionRoot:execution});
  f.owner = f.candidateExecutionRoot+'.owner.json';
  f.claim = specDraftClaimPath(f.candidateExecutionRoot,f.specPath);
  f.paths = await preparationDraftPaths(options(f));
  if (captured) f.capture = await capture(f,allocation.requirementsAuthority);
  if (approved) {
    const response = await draft(f,'approve','--approved-capture-sha256',f.capture.captureSha256);
    assert.equal(response.status,'AWAITING_INDEPENDENT_REVIEW');
    assert.equal(response.executionAuthority,false);
  }
  f.a = await fs.readFile(specPath,'utf8');
  assert.equal(f.a.split(fact).length,2);
  assert.ok(f.a.split('## Context\n')[1].split('### Hypotheses')[0].includes('### Facts\n\n- '+fact));
  f.b = f.a.replace(fact,revised);
  assert.notEqual(f.a,f.b);
  await copyTree(target,candidate);
  f.proposal = path.join(candidate,'feature_spec.md');
  await fs.writeFile(f.proposal,f.b);
  f.manifest = await manifest(t,target);
  assert.deepEqual((await json(f.manifest)).allowed_feature_sections,['Context']);
  assert.deepEqual(validateResumeTransition(target,candidate,f.manifest).map(w=>w.status),['ready','ready']);
  f.before = await preserved(f);
  assert.equal(f.before.registry.allocations.length,1);
  f.original = await identity(specPath);
  return f;
}

async function verifyVersion(f,promoted) {
  assert.equal(await fs.readFile(f.specPath,'utf8'),promoted?f.b:f.a);
  assert.equal(validateWorkspace(f.target).status,'ready');
  assert.equal(sameId(f.original,await identity(f.specPath)),!promoted);
  assert.deepEqual(await identity(f.execution),id(await f.witness.stat({bigint:true})));
  assert.deepEqual(await preserved(f),f.before);
  const observed = await inspectCurrentExecution(f.specPath);
  assert.equal(observed.state,'NO_EXECUTION');
  assert.equal(observed.activationId,null);
  assert.equal(observed.executionDraft,true);
  assert.equal(observed.requirementsAuthority===f.requirementsAuthority,!promoted);
  return observed.requirementsAuthority;
}

async function verifyReuse(f) {
  const authority = await verifyVersion(f,true);
  const reused = await plan(f.specPath);
  assert.equal(reused.reused,true);
  assert.equal(reused.candidateExecutionRoot,f.candidateExecutionRoot);
  assert.equal(reused.requirementsAuthority,authority);
  assert.equal(reused.expectedActivationId,null);
  assert.deepEqual(await preserved(f),f.before);
  assert.equal(await exists(path.join(f.execution,'activation.json')),false);
  return authority;
}

async function refused(f,pattern) {
  const before = await inventory(f.target);
  const controls = await inventory(path.dirname(f.paths.binding));
  const allocation = await inventory(f.candidateExecutionRoot);
  const registry = await fs.readFile(f.roots.preparationRegistry).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
  await assert.rejects(publish(f),pattern);
  assert.deepEqual(await inventory(f.target),before);
  assert.deepEqual(await inventory(path.dirname(f.paths.binding)),controls);
  assert.deepEqual(await inventory(f.candidateExecutionRoot),allocation);
  if (registry) assert.deepEqual(await fs.readFile(f.roots.preparationRegistry),registry);
  else assert.equal(await exists(f.roots.preparationRegistry),false);
}

async function replaceWithCopy(directory) {
  const saved = directory+'.retained';
  await fs.rename(directory,saved);
  await copyTree(saved,directory);
  assert.notDeepEqual(await identity(directory),await identity(saved));
  const contents = rows => rows.map(({name,data})=>({name,data}));
  assert.deepEqual(contents(await inventory(directory)),contents(await inventory(saved)));
}

async function assertCaptureUsable(f,approved) {
  const api = await guard('stnl-execution-planner');
  const args = options(f), {captureSha256,snapshotPath,bytes} = f.capture;
  assert.deepEqual(await fs.readFile(snapshotPath),bytes);
  assert.equal(digest(bytes),captureSha256);
  const preview = await api.inspectPreparationDraftForPreview({...args,captureSha256});
  assert.equal(preview.snapshotPath,snapshotPath);
  assert.equal(preview.captureSha256,captureSha256);
  const approval = api.assertPreparationDraftApproval(args,{required:true});
  if (approved) assert.deepEqual(await approval,preview);
  else await assert.rejects(approval,/approval is absent/u);
  await verifyVersion(f,false);
}

async function manifestRoleCases(t) {
  for (const approved of [false,true]) await t.test('PLAN is not disposable, prior approval '+approved,async t=>{
    const f = await fixture(t,{approved});
    const other = await fixture(t,{approved:true});
    const files = source => [source.capture.snapshotPath,source.paths.binding,source.roots.preparationRegistry,
      source.owner,source.claim,path.join(source.candidateExecutionRoot,'plans/slice-01.md'),
      ...(source===other?[path.join(source.execution,'tasks/slice-01.md')]:[]),
      ...(source===other||approved?[source.paths.approval]:[])];
    const roots = [f.target,f.roots.temporaryRoot,other.target,other.roots.temporaryRoot];
    const snapshot = () => Promise.all(roots.map(inventory));
    const before = await snapshot();
    for (const manifestPath of [...files(f),...files(other)]) {
      assert.ok((await fs.lstat(manifestPath)).isFile());
      await assert.rejects(publish(f,{manifestPath}),/manifest collides with protected PLAN material/u);
      assert.deepEqual(await snapshot(),before,manifestPath);
    }
    await assertCaptureUsable(f,approved);
    await assertCaptureUsable(other,true);
    assert.deepEqual(await snapshot(),before);
    await publish(f);
    assert.equal(await exists(f.manifest),false);
    await verifyReuse(f);
    await rejectOldCapture(f,'stnl-execution-planner');
  });

  await t.test('valid RESUME bytes cannot authorize disposal inside another allocation',async t=>{
    const f = await fixture(t), other = await fixture(t);
    const paths = [path.join(other.candidateExecutionRoot,'plans/manifest.json'),
      path.join(path.dirname(other.paths.binding),'manifest.json'),
      path.join(other.execution,'manifest.json'),
      path.join(f.base,'STNL-PREPARATION-case','manifest.json'),
      path.join(f.base,'DRAFT-DIRECTORY-'+other.roots.specKey.toUpperCase()+'.JSON')];
    for (const file of paths) {
      await fs.mkdir(path.dirname(file),{recursive:true});
      await fs.copyFile(f.manifest,file,fs.constants.COPYFILE_EXCL);
      validateResumeTransition(f.target,f.candidate,file);
      const before = await inventory(path.dirname(file));
      await assert.rejects(publish(f,{manifestPath:file}),/manifest collides with protected PLAN material/u);
      assert.deepEqual(await inventory(path.dirname(file)),before);
    }
    await verifyVersion(f,false);
    assert.equal(await exists(f.roots.lockPath),false);
    assert.equal(await exists(f.roots.lifecycleLock),false);
  });

  for (const kind of ['symlink','linked parent','hardlink','external capture']) await t.test('preserve '+kind,async t=>{
    const f = await fixture(t,{approved:true}), source = f.capture.snapshotPath;
    let file = path.join(f.base,'other.json');
    const link = file;
    if (kind==='symlink') await fs.symlink(source,file);
    if (kind==='linked parent') {
      await fs.symlink(path.dirname(source),link);
      file = path.join(link,path.basename(source));
    }
    if (kind==='hardlink') await fs.link(source,file);
    if (kind==='external capture') await fs.copyFile(source,file);
    const before = await inventory(path.dirname(source)), witness = await identity(file);
    const reason = kind==='hardlink'?/single-link/u:kind==='external capture'?/unrecognized RESUME manifest/u:/symlink/u;
    await assert.rejects(publish(f,{manifestPath:file}),reason);
    assert.deepEqual(await identity(file),witness);
    assert.deepEqual(await fs.readFile(file),f.capture.bytes);
    assert.deepEqual(await inventory(path.dirname(source)),before);
    if (kind==='hardlink') await fs.unlink(link);
    await assertCaptureUsable(f,true);
  });

  for (const kind of ['replaced parent','replaced file','changed bytes']) await t.test('cleanup refuses '+kind,async t=>{
    const f = await fixture(t,{approved:true}), parent = path.join(f.base,'input');
    const file = path.join(parent,'manifest.json'), saved = path.join(f.base,'saved');
    await fs.mkdir(parent);
    await fs.copyFile(f.manifest,file);
    const original = await identity(file);
    let observed;
    await assert.rejects(publish(f,{manifestPath:file,beforePublish:async()=>{
      if (kind==='replaced parent') {
        await fs.rename(parent,saved);
        await fs.mkdir(parent);
        await fs.rename(path.join(saved,'manifest.json'),file);
        assert.deepEqual(await identity(file),original);
      } else if (kind==='replaced file') {
        await fs.rename(file,saved);
        await fs.copyFile(saved,file);
        assert.notDeepEqual(await identity(file),original);
      } else await fs.writeFile(file,f.capture.bytes);
      observed = await inventory(parent);
    }}),error=>{
      const cause = error.cause ?? error;
      assert.match(cause.message,kind==='replaced parent'?/manifest parent/u:
        kind==='replaced file'?/manifest changed identity/u:/manifest changed bytes/u);
      return true;
    });
    assert.ok(observed);
    assert.deepEqual(await inventory(parent),observed);
    await verifyVersion(f,false);
    assert.equal(await exists(f.roots.lifecycleJournal),false);
    assert.equal(await exists(f.roots.lockPath),true);
  });
}

async function automaticResumeCases(t) {
  for (const interruption of [null,'DOCUMENT_CLEANING']) await t.test(
    'first public retry after '+(interruption??'CANDIDATE_STAGED')+' publishes B once',async t=>{
      const f = await fixture(t,{approved:true});
      const original = await inventory(f.candidate), manifestId = await identity(f.manifest);
      const previous = await interruptedStage(f);
      if (interruption) crash(f,interruption,true);
      assert.deepEqual(await identity(f.manifest),manifestId);
      assert.deepEqual(await inventory(f.candidate),original);
      validateResumeTransition(f.target,f.candidate,f.manifest);
      const events = [];
      let next, transaction;
      const result = await publish(f,{
        beforePublish:async({stage,transactionId,lock})=>{
          assert.equal(await exists(previous.stage),false);
          assert.equal(await exists(previous.sidecar),false);
          assert.notEqual(transactionId,previous.lock.transaction_id);
          const current = await json(lock);
          assert.equal(current.transaction_id,transactionId);
          assert.notEqual(current.operation_id,previous.lock.operation_id);
          assert.notEqual(current.common_lease.token,previous.lock.common_lease.token);
          assert.deepEqual(current.common_lease.identity,await identity(f.roots.lockPath));
          assert.deepEqual(await identity(f.specPath),f.original);
          assert.equal(await fs.readFile(f.specPath,'utf8'),f.a);
          next = await identity(path.join(stage,'next'));
          transaction = transactionId;
          events.push('A');
        },
        afterCandidateValidated:async({transactionId})=>{
          assert.equal(transactionId,transaction);
          assert.deepEqual(await identity(f.specPath),next);
          assert.equal(await fs.readFile(f.specPath,'utf8'),f.b);
          events.push('B');
        },
      });
      assert.equal(result,f.target);
      assert.deepEqual(events,['A','B']);
      assert.deepEqual(await inventory(f.candidate),original);
      assert.equal(await exists(f.manifest),false);
      assert.deepEqual(await identity(f.specPath),next);
      await verifyReuse(f);
      await rejectOldCapture(f,'stnl-execution-planner');
      await finishCleanup(f,true,next,false);
    });

  await t.test('automatic recovery of B cannot lend the old approval to a reversal',async t=>{
    const f = await fixture(t,{approved:true});
    const {promoted} = await interruptedDocument(f);
    const reverse = path.join(f.base,'reverse');
    await copyTree(f.target,reverse);
    await fs.writeFile(path.join(reverse,'feature_spec.md'),f.a);
    const undo = {...f,candidate:reverse,manifest:await manifest(t,f.target)};
    validateResumeTransition(f.target,reverse,undo.manifest);
    await assert.rejects(publish(undo),/capture is stale/u);
    assert.equal(await exists(undo.manifest),false);
    assert.deepEqual(await identity(f.specPath),promoted);
    assert.equal(await exists(f.roots.lockPath),false);
    assert.deepEqual(await transactionResidues(f.target),[]);
    await verifyReuse(f);
    await rejectOldCapture(f,'stnl-execution-planner');
  });

  await t.test('automatic retry leaves ambiguous staging and both leases intact',async t=>{
    const f = await fixture(t,{approved:true});
    const {next} = await interruptedStage(f);
    await fs.appendFile(next,'foreign');
    const before = await inventory(f.roots.temporaryRoot), manifestId = await identity(f.manifest);
    await assert.rejects(publish(f),/document stage identity, mode or bytes differ/u);
    assert.deepEqual(await inventory(f.roots.temporaryRoot),before);
    assert.deepEqual(await identity(f.manifest),manifestId);
    await verifyVersion(f,false);
  });

  await t.test('recovery does not authorize the next intent',async t=>{
    const f = await fixture(t,{approved:true});
    await interruptedStage(f);
    const value = await json(f.manifest);
    await writeJson(f.manifest,{...value,allowed_feature_sections:[]});
    await assert.rejects(publish(f),/section changes do not exactly match/u);
    assert.equal(await exists(f.manifest),false);
    assert.equal(await exists(f.roots.lockPath),false);
    assert.deepEqual(await transactionResidues(f.target),[]);
    await assertCaptureUsable(f,true);
  });
}

function registerTests() {
test('RD01 publish a ready Context delta in place and reuse PLAN',{timeout:90000},async t=>{
  for (const opt of [{captured:false},{captured:true},{metadata:true}]) await t.test(JSON.stringify(opt),async t=>{
    const f = await fixture(t,opt);
    const old = await fs.open(f.specPath,'r');
    try {
      assert.match(await cli(PUBLISHER_CLI,publishArgs(f)),/^PASS: RESUME published/u);
      assert.equal(await old.readFile('utf8'),f.a);
      assert.equal((await old.stat()).mode,(await fs.stat(f.specPath)).mode);
      await verifyReuse(f);
      assert.deepEqual(await transactionResidues(f.target),[]);
      assert.equal(await exists(f.manifest),false);
    } finally { await old.close(); }
  });
  await t.test('outside Context',async t=>{
    const f = await fixture(t);
    await fs.writeFile(f.proposal,f.b.replace('Provide deterministic','Provide reliable'));
    await refused(f,/section changes do not exactly match/u);
  });
});

test('RD02 reject unproved ownership and aliases',{timeout:90000},async t=>{
  await t.test('execution copied',async t=>{
    const f = await fixture(t,{approved:true});
    const saved = path.join(f.base,'original execution');
    const material = await inventory(f.roots.materialRoot);
    const original = id(await f.witness.stat({bigint:true}));
    assert.deepEqual((await json(f.paths.binding)).draftIdentity,original);
    await fs.rename(f.execution,saved);
    await copyTree(saved,f.execution);
    assert.deepEqual(await identity(saved),original);
    const copy = await identity(f.execution);
    assert.equal(copy.dev,original.dev);
    assert.notEqual(copy.ino,original.ino);
    const withoutInodes = rows => rows.map(({ino,...entry})=>entry);
    assert.deepEqual(withoutInodes(await inventory(f.execution)),withoutInodes(f.before.execution));
    assert.deepEqual(await inventory(saved),f.before.execution);
    assert.deepEqual(await inventory(f.roots.materialRoot),material);
    await refused(f,{name:'ValidationError',
      message:/^Initial draft registration or physical identity differs or is initializing$/u});
    assert.equal(await fs.readFile(f.specPath,'utf8'),f.a);
    assert.deepEqual(await inventory(saved),f.before.execution);
    // Releasing the publisher lock leaves one record. Directory link counts vary by filesystem.
    const [{links:oldLinks,...oldRoot},...oldEntries] = material;
    const [{links:newLinks,...newRoot},...newEntries] = await inventory(f.roots.materialRoot);
    assert.deepEqual(newRoot,oldRoot);
    assert.ok(newLinks===oldLinks || newLinks===oldLinks+1);
    const lockName = path.relative(f.roots.materialRoot,f.roots.lifecycleLock);
    assert.deepEqual(newEntries.filter(row=>row.name!==lockName),oldEntries);
    const stat = await fs.lstat(f.roots.lifecycleLock);
    assert.ok(stat.isFile() && stat.nlink===1);
    const lock = await json(f.roots.lifecycleLock);
    assert.equal(lock.state,'released');
    assert.equal(lock.transaction_id,null);
    assert.equal(lock.pid,process.pid);
    assert.equal(lock.common_lease.executionRoot,f.execution);
    assert.equal(lock.common_lease.lockPath,f.roots.lockPath);
    assert.equal(await exists(f.roots.lockPath),false);
    assert.deepEqual(await transactionResidues(f.target),[]);
  });
  const variants = [
    ['SPEC copied',f=>replaceWithCopy(f.target),/identity|claim|registration|CAS/u],
    ['parent changed around the original SPEC',async f=>{
      const parent = path.dirname(f.target);
      await fs.rename(parent,parent+'.retained');
      await fs.mkdir(parent);
      await fs.rename(path.join(parent+'.retained',path.basename(f.target)),f.target);
      assert.deepEqual(await identity(f.target),f.before.spec);
      assert.deepEqual(await identity(f.execution),id(await f.witness.stat({bigint:true})));
    },/filesystem policy|physical|ancestor|identity/u],
    ['technical root replaced',f=>replaceWithCopy(f.candidateExecutionRoot),/identity|allocation|preparation|candidate/u],
    ['missing registry',f=>fs.unlink(f.roots.preparationRegistry),/registry/u],
    ['duplicate association',async f=>{
      const registry = await json(f.roots.preparationRegistry);
      registry.allocations.push(registry.allocations[0]);
      await writeJson(f.roots.preparationRegistry,registry);
    },/duplicate/u],
    ['owner mismatch',async f=>writeJson(f.owner,{...await json(f.owner),allocationId:'11111111-1111-4111-8111-111111111111'}),/registration|association|allocation/u],
    ['initialization pending',async f=>writeJson(f.paths.binding,{...await json(f.paths.binding),initializing:true}),/registration|initializing/u],
    ['orphan approval',f=>fs.unlink(f.paths.capture),/approval without capture/u],
    ['wrong approval digest',async f=>{
      const approval = await json(f.paths.approval);
      await fs.rename(f.paths.approval,path.join(f.base,'original approval'));
      await writeJson(f.paths.approval,{...approval,captureSha256:digest('foreign')});
    },/approval differs/u],
    ['symbolic link',async f=>{
      const file=path.join(f.execution,'plan.md');
      await fs.rename(file,path.join(f.base,'retained'));
      await fs.symlink(path.join(f.base,'retained'),file);
    },/preserve execution|link/u],
    ['hard link',f=>fs.link(f.specPath,path.join(f.base,'alias')),/single-link|link/u],
    ['unreviewed draft edit',f=>fs.appendFile(path.join(f.execution,'tasks.md'),'\n'),/preserve execution|stale/u],
    ['registered claim changed',async f=>{
      const claim = await json(f.claim);
      await writeJson(f.claim,{...claim,draftIdentity:f.original});
    },/SPEC directory claim/u],
    ['technical file changed',f=>fs.appendFile(path.join(f.candidateExecutionRoot,'plan.md'),'\n'),/inconsistent/u],
  ];
  for (const [name,mutate,reason] of variants) await t.test(name,async t=>{
    const f = await fixture(t,{approved:true});
    await mutate(f);
    await refused(f,reason);
    assert.equal(await fs.readFile(f.specPath,'utf8'),f.a);
  });
});

test('RD03 serialize competing publishers and planner writes with an uninterrupted reader',{timeout:150000},async t=>{
  await t.test('reader spans the rename while writers contend',async t=>{
    const f = await fixture(t);
    const observer = fork(self,['reader',f.specPath,f.proposal],{execArgv:[],timeout:30000});
    const done = once(observer,'exit');
    try {
      const [ready] = await once(observer,'message');
      assert.deepEqual(ready,{version:'A'});
      const seen = once(observer,'message');
      const contender = {...f,manifest:await manifest(t,f.target)};
      let entered = false;
      await publish(f,{beforePublish:async()=>{
        entered = true;
        await assert.rejects(publish(contender),/lock already exists|proven-dead|owner is alive/u);
        for (const action of ['capture','revise'])
          await assert.rejects(draft(f,action),/lock already exists/u);
        await assert.rejects(recoverIncompletePublication(f.target),/proven-dead|owner is alive|lock already exists/u);
        await verifyVersion(f,false);
      }});
      const [report] = await seen;
      assert.equal(report.version,'B');
      assert.ok(report.completeReads>=2);
      assert.equal(entered,true);
      assert.deepEqual(await done,[0,null]);
      await verifyVersion(f,true);
    } finally {
      if (observer.exitCode===null && observer.signalCode===null) observer.kill();
      await done;
    }
  });
  for (const [name,which] of [['candidate after validation','proposal'],['source after validation','specPath'],
      ['execution after validation','execution'],['shared after validation','shared'],['equal-byte replacement','inode']])
    await t.test(name,async t=>{
      const f = await fixture(t);
      let observed;
      await assert.rejects(publish(f,{afterJournalPrepared:async()=>{
        if (which==='inode') {
          await fs.rename(f.specPath,path.join(f.base,'original'));
          await fs.writeFile(f.specPath,f.a);
          assert.notDeepEqual(await identity(f.specPath),f.original);
        } else {
          const file = which==='execution'?path.join(f.execution,'tasks.md'):
            which==='shared'?path.join(f.target,'shared/requirements.md'):f[which];
          await fs.appendFile(file,'\n');
        }
        observed = await inventory(f.target);
      }}),/document|draft|authority|capture|changed/iu);
      assert.ok(observed);
      assert.deepEqual(await inventory(f.target),observed);
      assert.equal(await exists(f.roots.lifecycleJournal),true);
    });
});

test('RD04 enforce document-only eligibility and preserve competing state',{timeout:90000},async t=>{
  await manifestRoleCases(t);
  const variants = [
    ['no delta',f=>fs.writeFile(f.proposal,f.a),/material/u],
    ['status',f=>fs.writeFile(f.proposal,f.b.replace('status: ready','status: draft')),/ready|status/u],
    ['shared',f=>fs.appendFile(path.join(f.candidate,'shared/requirements.md'),'\n'),/material|shared/u],
    ['metadata',f=>fs.writeFile(path.join(f.candidate,'.DS_Store'),'unrelated'),/material/u],
    ['execution',f=>fs.appendFile(path.join(f.candidate,'execution/plan.md'),'\n'),/preserve execution/u],
    ['activation pending',f=>fs.writeFile(path.join(f.execution,'activation.json'),'{}'),/activation|invalid|format/iu],
    ['installation pending',f=>fs.writeFile(path.join(f.candidateExecutionRoot,'continuity.json'),'{}'),/installation/u],
    ['publication intent',f=>fs.writeFile(path.join(f.roots.materialRoot,'.stnl-execution-publication-foreign.json'),'{}'),/publication or cleanup/u],
    ['operation pending',f=>fs.writeFile(f.roots.operationRegistry,'{}'),/concurrent execution/u],
    ['manifest extras',async f=>{
      const m=await json(f.manifest);
      await writeJson(f.manifest,{...m,allowed_existing_ids:['R-001']});
    },/manifest|allowed_existing_ids/u],
  ];
  for (const [name,mutate,reason] of variants) await t.test(name,async t=>{
    const f = await fixture(t);
    await mutate(f);
    await refused(f,reason);
    if (name==='manifest extras') assert.equal(await exists(f.manifest),false);
  });
});

for (const [group,promoted,points] of [
  ['RD05',false,['STAGE_ALLOCATED','CANDIDATE_STAGED','JOURNAL_CREATE_READY','JOURNAL_PREPARED','DOCUMENT_BEFORE_RENAME']],
  ['RD06',true,['STAGE_TO_TARGET_RENAMED','DOCUMENT_PARENTS_SYNCED','DOCUMENT_BEFORE_CONFIRM',
    'JOURNAL_UPDATE_READY','JOURNAL_UPDATE_QUARANTINED','JOURNAL_UPDATE_CLAIMED','DOCUMENT_CONFIRMED',
    'DOCUMENT_CLEANING','JOURNAL_CLEANUP_QUARANTINED','DOCUMENT_CLEANED']],
]) test(group+' recover the same physical decision twice',{timeout:210000},async t=>{
  for (const point of points) await t.test(point,async t=>{
    const f = await fixture(t,{approved:true});
    crash(f,point);
    await verifyVersion(f,promoted);
    const first = await recoverIncompletePublication(f.target);
    assert.equal(first,!['STAGE_ALLOCATED','CANDIDATE_STAGED','DOCUMENT_CLEANED'].includes(point));
    assert.equal(await recoverIncompletePublication(f.target),false);
    await verifyVersion(f,promoted);
    assert.deepEqual(await transactionResidues(f.target),[]);
    assert.equal(await exists(f.roots.lockPath),false);
    if (promoted) await verifyReuse(f);
  });
  if (group === 'RD05') {
    await automaticResumeCases(t);
    await preIntentCleanupCases(t);
    await unboundRecoveryCases(t);
    await t.test('another interruption before promotion keeps the original inode',async t=>{
      const f = await fixture(t,{approved:true});
      crash(f,'DOCUMENT_BEFORE_RENAME');
      crash(f,'DOCUMENT_SUCCESSION_PREPARED',true);
      await verifyVersion(f,false);
      assert.equal(await recoverIncompletePublication(f.target),true);
      assert.equal(await recoverIncompletePublication(f.target),false);
      await verifyVersion(f,false);
      assert.deepEqual(await transactionResidues(f.target),[]);
      assert.equal(await exists(successorPath(f)),false);
      assert.equal(await exists(f.roots.lockPath),false);
    });
    return;
  }
  for (const point of ['DOCUMENT_PRIOR_UNLINKED','DOCUMENT_STAGE_REMOVED','DOCUMENT_JOURNAL_REMOVED',
    'DURING_OWNERSHIP_REMOVAL','DOCUMENT_OWNERSHIP_REMOVED']) {
    await t.test('promoted recovery interrupted at '+point,async t=>{
      const f = await fixture(t,{approved:true});
      const original = await interruptedDocument(f);
      crash(f,point,true);
      const hadJournal = ['DOCUMENT_PRIOR_UNLINKED','DOCUMENT_STAGE_REMOVED'].includes(point);
      assert.equal(await exists(f.roots.lifecycleJournal),hadJournal);
      await finishCleanup(f,true,original.promoted,hadJournal);
    });
  }
  for (const point of ['OWNERSHIP_UPDATE_READY','OWNERSHIP_UPDATE_QUARANTINED','OWNERSHIP_UPDATE_CLAIMED',
    'DOCUMENT_SUCCESSION_PREPARED','DOCUMENT_SUCCESSION_INSTALLED','DOCUMENT_PARENTS_SYNCED',
    'DOCUMENT_CONFIRMED','JOURNAL_CLEANUP_QUARANTINED']) {
    await t.test('recoverer interrupted at '+point,async t=>{
      const f = await fixture(t,{approved:true});
      const original = await interruptedDocument(f);
      const pid = crash(f,point,true);
      const pending = point.startsWith('OWNERSHIP_') || point==='DOCUMENT_SUCCESSION_PREPARED';
      await verifyTransfer(f,original,pid,pending);
      await finishRecovery(f,original);
    });
  }
  await t.test('successive recoverers preserve the same transaction through another handoff',async t=>{
    const f = await fixture(t,{approved:true});
    const original = await interruptedDocument(f);
    for (const point of ['DOCUMENT_PARENTS_SYNCED','DOCUMENT_SUCCESSION_PREPARED','DOCUMENT_PARENTS_SYNCED']) {
      const pid = crash(f,point,true);
      await verifyTransfer(f,original,pid,point==='DOCUMENT_SUCCESSION_PREPARED');
    }
    assert.equal((await json(original.sidecar)).document_transfers.length,3);
    await finishRecovery(f,original);
  });
  for (const [role,point,reason] of [
    ['unwitnessed proposal','DOCUMENT_SUCCESSION_STAGED',/foreign document lease/u],
    ['foreign predecessor','DOCUMENT_SUCCESSION_PREPARED',/unbound document successor/u],
    ['pending lock copy','DOCUMENT_SUCCESSION_PREPARED',/invalid document lease succession/u],
    ['ambiguous successor','DOCUMENT_SUCCESSION_PREPARED',/ambiguous document lifecycle/u],
    ['changed operation','DOCUMENT_PARENTS_SYNCED',/invalid document lease succession/u],
    ['changed owner','DOCUMENT_PARENTS_SYNCED',/invalid document lease succession/u],
    ['same bytes new lifecycle inode','DOCUMENT_PARENTS_SYNCED',/invalid document lease succession/u],
    ['same bytes new common inode','DOCUMENT_PARENTS_SYNCED',/common lease differs/u],
    ['foreign proof','DOCUMENT_PARENTS_SYNCED',/invalid document lease succession/u],
    ['missing proof','DOCUMENT_PARENTS_SYNCED',/foreign document lease/u],
  ]) await t.test('preserve evidence on '+role,async t=>{
    const f = await fixture(t);
    const original = await interruptedDocument(f);
    crash(f,point,true);
    const pending = successorPath(f), current = f.roots.lifecycleLock;
    if (role==='ambiguous successor') await fs.copyFile(pending,pending+'.duplicate');
    if (role==='foreign predecessor' || role==='changed operation' || role==='changed owner') {
      const lock = await json(current);
      const field = role==='changed owner'?'owner_id':'operation_id';
      lock[field] = lock[field]==='f'.repeat(32)?'e'.repeat(32):'f'.repeat(32);
      await writeJson(current,lock);
    }
    if (role.includes('inode') || role==='pending lock copy') {
      const file = role==='pending lock copy'?pending:role.includes('common')?f.roots.lockPath:current;
      const saved = path.join(f.base,'saved lock');
      await fs.rename(file,saved);
      await fs.copyFile(saved,file);
      assert.deepEqual(await fs.readFile(file),await fs.readFile(saved));
      assert.notDeepEqual(await identity(file),await identity(saved));
    }
    if (role==='foreign proof' || role==='missing proof') {
      const control = await json(original.sidecar);
      assert.equal(control.document_transfers.length,1);
      if (role==='missing proof') delete control.document_transfers;
      else {
        const other = await fixture(t);
        const foreign = await interruptedDocument(other);
        crash(other,'DOCUMENT_PARENTS_SYNCED',true);
        assert.notEqual(foreign.lock.transaction_id,original.lock.transaction_id);
        control.document_transfers = (await json(foreign.sidecar)).document_transfers;
      }
      await writeJson(original.sidecar,control);
    }
    const before = await inventory(f.roots.temporaryRoot), official = await inventory(f.target);
    for (let i=0;i<2;i++) {
      await assert.rejects(recoverIncompletePublication(f.target),reason);
      assert.deepEqual(await inventory(f.roots.temporaryRoot),before);
      assert.deepEqual(await inventory(f.target),official);
    }
    await verifyVersion(f,true);
  });
});

test('RD07 prove the failing syscall, target and publication phase',{timeout:150000},async t=>{
  const faults = [['baseline',null],['write','EIO'],['close','EIO'],['rename','EIO'],['read','EIO']];
  for (const role of ['file','stage','journal','parent']) for (const code of ['EIO','EINVAL']) faults.push([role,code]);
  for (const [role,code] of faults) await t.test(role+' '+(code??'success'),async t=>{
    const f = await fixture(t);
    const result = spawnSync(process.execPath,[self,'fault',f.target,f.candidate,f.manifest,role,code??'none'],
      {encoding:'utf8',timeout:20000});
    assert.equal(result.signal,null,result.stderr);
    assert.equal(result.status,0,result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.role,role);
    assert.equal(report.hits,code?1:0);
    assert.equal(report.code,code);
    assert.equal(report.confirmed,!code);
    const promoted = ['parent','read','baseline'].includes(role);
    await verifyVersion(f,promoted);
    if (code) {
      assert.equal(report.phase,promoted?'after-rename':'before-rename');
      assert.equal(report.kind,['stage','parent'].includes(role)?'directory':'file');
      assert.deepEqual(report.observed,report.expected);
      assert.ok(report.expected.dev && report.expected.ino);
      assert.equal(await exists(f.roots.lockPath),true);
      assert.equal((await json(f.roots.lifecycleLock)).state,'active');
      assert.ok((await transactionResidues(f.target)).length>0);
      if (['rename','parent','read'].includes(role)) {
        const intent = await json(f.roots.lifecycleJournal);
        assert.equal(intent.phase,'prepared');
        await recoverIncompletePublication(f.target);
        assert.equal(await recoverIncompletePublication(f.target),false);
        await verifyVersion(f,promoted);
      }
    }
  });
  for (const role of ['cleanup-proof','cleanup-stage','cleanup-parent']) for (const code of ['EIO','EINVAL'])
    await t.test('resume after '+role+' sync '+code,async t=>{
      const f = await fixture(t,{approved:true});
      const {sidecar,stage,owner} = await interruptedStage(f);
      const result = spawnSync(process.execPath,[self,'fault',f.target,f.candidate,f.manifest,role,code],
        {encoding:'utf8',timeout:20000});
      assert.ifError(result.error);
      assert.equal(result.signal,null,result.stderr);
      assert.equal(result.status,0,result.stderr);
      const report = JSON.parse(result.stdout);
      assert.equal(report.role,role);
      assert.equal(report.hits,1);
      assert.equal(report.code,code);
      assert.equal(report.confirmed,false);
      assert.equal(report.phase,'before-rename');
      assert.equal(report.kind,role==='cleanup-proof'?'file':'directory');
      assert.deepEqual(report.observed,report.expected);
      assert.deepEqual(report.expected,await identity(report.file));
      assert.equal((await json(f.roots.lifecycleLock)).pid,result.pid);
      assert.equal(await exists(f.roots.lockPath),true);
      assert.equal(await exists(f.roots.lifecycleJournal),false);
      if (role==='cleanup-proof') {
        assert.equal((await json(report.file)).document_cleanup.step,'prior');
        assert.equal(Object.hasOwn(await json(sidecar),'document_cleanup'),false);
        assert.deepEqual((await fs.readdir(stage)).sort(),['next','prior']);
      } else if (role==='cleanup-stage') {
        assert.deepEqual(report.expected,owner.stage_identity);
        assert.equal((await json(sidecar)).document_cleanup.step,'prior');
        assert.deepEqual(await fs.readdir(stage),['next']);
      } else {
        assert.equal(report.file,f.roots.materialRoot);
        assert.equal((await json(sidecar)).document_cleanup.step,'stage');
        assert.equal(await exists(stage),false);
      }
      await verifyVersion(f,false);
      await finishCleanup(f,false,f.original,false);
    });
  for (const role of ['corrupt journal','foreign preservation','ambiguous stage','foreign lease','foreign promoted inode'])
    await t.test(role,async t=>{
      const f = await fixture(t);
      const promoted = role==='foreign promoted inode';
      crash(f,promoted?'STAGE_TO_TARGET_RENAMED':'JOURNAL_PREPARED');
      const journal = await json(f.roots.lifecycleJournal);
      const stage = path.join(f.roots.materialRoot,journal.stage);
      if (role==='corrupt journal') await fs.appendFile(f.roots.lifecycleJournal,'!');
      if (role==='foreign preservation') await fs.appendFile(path.join(stage,'prior'),'foreign');
      if (role==='ambiguous stage') await fs.writeFile(path.join(stage,'extra'),'foreign');
      if (role==='foreign lease') {
        const lock = await json(f.roots.lifecycleLock);
        lock.owner_id = 'f'.repeat(32);
        await writeJson(f.roots.lifecycleLock,lock);
      }
      if (promoted) {
        await fs.rename(f.specPath,path.join(f.base,'promoted original'));
        await fs.writeFile(f.specPath,f.b);
      }
      const before = await inventory(f.roots.temporaryRoot), official = await inventory(f.target);
      for (let i=0;i<2;i++) await assert.rejects(recoverIncompletePublication(f.target),/journal|owner|stage|lease|identity|document/iu);
      assert.deepEqual(await inventory(f.roots.temporaryRoot),before);
      assert.deepEqual(await inventory(f.target),official);
    });
  await t.test('live owner keeps both leases and every witness',async t=>{
    const f = await fixture(t);
    let checked = false;
    await publish(f,{afterJournalPrepared:async()=>{
      const before = await inventory(f.roots.temporaryRoot);
      await assert.rejects(recoverIncompletePublication(f.target),/proven-dead|lock already exists|alive/u);
      assert.deepEqual(await inventory(f.roots.temporaryRoot),before);
      checked = true;
    }});
    assert.equal(checked,true);
    await verifyReuse(f);
  });
});

test('RD08 old capture has no credit and cannot be revived by reversal',{timeout:150000},async t=>{
  for (const approved of [false,true]) await t.test('prior approval '+approved,async t=>{
    const f = await fixture(t,{approved});
    await publish(f);
    await verifyReuse(f);
    await rejectOldCapture(f,'stnl-execution-planner');
    await assert.rejects(draft(f,'review'),/current ready requirements authority/u);
    await assert.rejects(cli(path.join(planner,'prepare-task-candidate.mjs'),['--spec-path',f.specPath,
      '--operation','REVIEW_PLAN','--candidate-execution-root',f.candidateExecutionRoot]),/current ready requirements authority/u);
    await assert.rejects(installCurrentInitial({specPath:f.specPath,preparationRoot:f.candidateExecutionRoot,
      expectedDraftCaptureSha256:f.capture.captureSha256,review:null}),stale);
    const reverse = path.join(f.base,'reverse');
    await copyTree(f.target,reverse);
    await fs.writeFile(path.join(reverse,'feature_spec.md'),f.a);
    const undo = {...f,candidate:reverse,manifest:await manifest(t,f.target)};
    validateResumeTransition(f.target,reverse,undo.manifest);
    await refused(undo,/capture is stale/u);
    await verifyVersion(f,true);
  });
});

test('RD09 preserve history and explicitly revise the same allocation',{timeout:150000},async t=>{
  for (const approved of [false,true]) await t.test('prior approval '+approved,async t=>{
    const f = await fixture(t,{approved});
    const authorityBefore = f.requirementsAuthority;
    await publish(f);
    const authorityAfter = await verifyReuse(f);
    await rejectOldCapture(f,'stnl-execution-planner');
    const archive = path.join(f.base,'historical evidence');
    await fs.mkdir(archive,{mode:0o700});
    const proof = new Map([['capture',f.capture.bytes]]);
    if (approved) proof.set('approval',await fs.readFile(f.paths.approval));
    for (const [name,bytes] of proof) {
      const file = path.join(archive,name);
      await fs.writeFile(file,bytes,{flag:'wx',mode:0o600});
      assert.deepEqual(await fs.readFile(file),bytes);
    }
    const edit = await draft(f,'revise');
    assert.equal(edit.status,'EDITABLE_DRAFT');
    assert.equal(edit.draftRoot,f.execution);
    assert.equal(edit.executionAuthority,false);
    for (const file of [f.paths.capture,f.paths.approval]) assert.equal(await exists(file),false);
    let changed = 0;
    for (const name of initialArtifacts().keys()) {
      const file = path.join(f.execution,name),source = await fs.readFile(file,'utf8');
      if (source.includes(authorityBefore)) {
        const updated = source.replaceAll(authorityBefore,authorityAfter);
        assert.ok(!updated.includes(authorityBefore));
        await fs.writeFile(file,updated);
        changed++;
      }
    }
    assert.equal(changed,5);
    const next = await capture(f,authorityAfter);
    assert.notEqual(next.captureSha256,f.capture.captureSha256);
    assert.equal(next.candidateExecutionRoot,f.candidateExecutionRoot);
    await assert.rejects(draft(f,'approve','--approved-capture-sha256',f.capture.captureSha256),/different capture/u);
    await assert.rejects(draft(f,'review'),/approval is absent/u);
    assert.equal(await exists(f.paths.approval),false);
    assert.equal((await inspectCurrentExecution(f.specPath)).activationId,null);
    assert.deepEqual(await identity(f.execution),id(await f.witness.stat({bigint:true})));
    assert.deepEqual(await json(f.roots.preparationRegistry),f.before.registry);
    for (const [name,bytes] of proof) assert.deepEqual(await fs.readFile(path.join(archive,name)),bytes);
  });
});

test('RD10 equivalent guards and a self-contained lifecycle distribution',{timeout:90000},async t=>{
  const original = await fs.readFile(path.join(planner,'preparation-draft.mjs'));
  for (const name of ['stnl-execution-planner','stnl-plan-reviewer','stnl-slice-executor']) await t.test(name,async t=>{
    assert.deepEqual(await fs.readFile(path.join(workflows,name,'runtime/preparation-draft.mjs')),original);
    const f = await fixture(t,{approved:true});
    const api = await guard(name);
    assert.equal((await api.assertPreparationDraftApproval(options(f),{required:true})).captureSha256,f.capture.captureSha256);
    await publish(f);
    await rejectOldCapture(f,name);
    await verifyReuse(f);
  });
  await t.test('pinned literal qualification shared by both adapters and guides',async()=>{
    const pinned = [
      ['agents/codex/.codex/agents/stnl_validation_runner.toml','c45ad0db6ce390f3f2f8dc67447e3338a8e30294766742ba5174abf66a27e8af'],
      ['agents/claude-code/.claude/agents/stnl-validation-runner.md','4d3a37450e35d6e18716791e5c31ec0fe2e5a55c392299c8d0ce6ce8570a2aca'],
      ['skills/workflows/stnl-slice-executor/references/runner-invocation.md','a4273540941de730514ab02f071fe57d57c80ec46ee4ffc8ed9345ff1baa0b7b'],
      ['skills/workflows/stnl-slice-quality-manager/references/runner-invocation.md','670270219bafce6fcb1dcff6bce5e9be8e5322eace26dc9be322939142aacd99'],
    ];
    const passages = [];
    for (const [file,expected] of pinned) {
      const source = await fs.readFile(path.join(root,file),'utf8');
      assert.equal(sha(source),expected);
      const start = source.indexOf('Em ' + String.fromCharCode(96) + 'EXECUTE_SLICE' + String.fromCharCode(96) + ', ');
      const end = source.indexOf('sem contorno.',start);
      assert.ok(start>=0 && end>start);
      const passage = source.slice(start,end);
      for (const token of ['0644','0600','NODE_TEST_CONTEXT','CODEX_TOOL_CALL_ID','verify-native',
        'validate-native-response','valid-envelope','captured=false']) assert.ok(passage.includes(token),file+' '+token);
      passages.push(passage);
    }
    assert.equal(new Set(passages).size,1);
  });
  await t.test('inventory and isolated publisher',async t=>{
    const names = await skillFiles(SKILL_ROOT);
    assert.equal(sha(names.join('\n')+'\n'),'7c404fb2b8b85117fa5b91f8c0f7f8e768a2c459d5a6a0920b8d8dfc74a93c5a');
    const f = await fixture(t);
    const isolated = path.join(f.base,'isolated skill');
    await copyTree(SKILL_ROOT,isolated);
    assert.deepEqual(await skillFiles(isolated),names);
    assert.deepEqual(await checkDistributableSkill(isolated,LIFECYCLE_DISTRIBUTION_POLICY),[]);
    assert.match(await cli(path.join(isolated,'runtime/publish-spec-lifecycle.mjs'),publishArgs(f)),/^PASS: RESUME published/u);
    await verifyReuse(f);
  });
});

test('RD11 discover the real distribution and account for the single catalog delta',{timeout:20000},async t=>{
  const suite = 'scripts/test-resume-draft-continuity.mjs';
  const source = await fs.readFile(path.join(root,'scripts/run-tests.mjs'),'utf8');
  assert.equal(sha(source),'a5f48c3fbcb56a778663a0fdc571e70a5f9fb0b5aa571a1bbbecb1bfda5035bd');
  const start = 'async function walk(directory)', end = 'function childEnvironment()';
  for (const marker of [start,end,'async function discover()','validateCatalog(catalog,await discover())'])
    assert.equal(source.split(marker).length,2);
  assert.match(source,/export async function main\([^]*?validateCatalog\(catalog,await discover\(\)\)/u);
  const original = source.slice(source.indexOf(start),source.indexOf(end));
  assert.ok(original.includes('async function discover()'));
  const actual = Array.from(await vm.runInNewContext(original+'\ndiscover()', {fs,path,root}));
  const catalog = await json(path.join(root,'scripts/test-catalog.json'));
  await t.test('146 distinct, 144 executable, 2 delegated, 0 excluded',()=>{
    const {listed,delegations,excluded} = validateCatalog(catalog,actual);
    assert.equal(actual.length,146);
    assert.equal(new Set(actual).size,146);
    assert.equal(listed.length,144);
    assert.ok(listed.every((value,i)=>i===0||listed[i-1]<value));
    assert.equal(delegations.length,2);
    assert.equal(excluded.length,0);
    assert.equal(actual.filter(file=>file===suite).length,1);
    assert.equal(listed.filter(file=>file===suite).length,1);
    assert.ok(!delegations.some(row=>[row.file,row.target,row.coveredBy].includes(suite)));
    const i = listed.indexOf(suite);
    assert.deepEqual(listed.slice(i-1,i+2),['scripts/test-repository-contract.mjs',suite,'scripts/test-runbook-completed.mjs']);
  });
  await t.test('prior 143 preserve both delegations and miss only the added suite',()=>{
    const prior = structuredClone(catalog);
    prior.files.splice(prior.files.indexOf(suite),1);
    assert.equal(prior.files.length,143);
    assert.equal(sha(JSON.stringify(prior)),'444b158a4b04a894d1af5c7ea11305222ff8624b7ada5e67b08e89f35471f92d');
    assert.throws(()=>validateCatalog(prior,actual),error=>error.message.startsWith('Uncatalogued') &&
      error.message.endsWith('\n  '+suite) && error.message.split('\n').length===2);
    t.diagnostic('143 -> 144, +'+suite);
  });
});

test('RD12 CLOSE respects a captured Initial draft throughout document RESUME',async t=>{
  // Compare sensitive records locally. Even a failing reused helper must not
  // print a lease, a claim or the private paths from the child process.
  const safe = async (label,action)=>{
    try { return await action(); }
    catch (error) {
      const line = /test-resume-draft-continuity\.mjs:(\d+):/u.exec(error.stack)?.[1];
      assert.fail(label+' failed'+(line?' at suite line '+line:''));
    }
  };
  const canonical = value=>JSON.stringify(value,(_key,item)=>
    item && typeof item==='object' && !Array.isArray(item)
      ?Object.fromEntries(Object.keys(item).sort().map(k=>[k,item[k]])):item)
    .replace(/[\u0080-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  const seal = value=>sha(canonical(value));
  const same = (a,b)=>canonical(a)===canonical(b);
  const dead = pid=>assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
  const discard = /CLOSE cannot discard execution: CURRENT_FORMAT_REQUIRED: .*execution exists without activation/u;
  function close(f,reason,usage=false) {
    const result = spawnSync(process.execPath,[PUBLISHER_CLI,'CLOSE',f.target,...(usage?[f.candidate]:[])],
      {timeout:30000,encoding:'utf8'});
    assert.ok(!result.error && !result.signal && result.status===(usage?2:1),'CLOSE exit and signal');
    assert.ok(result.stdout==='' && (usage?/^usage: /u:/^FAIL: /u).test(result.stderr)
      && reason.test(result.stderr) && !result.stderr.includes('PASS:'),'specific CLOSE guard');
  }
  const protection = async f=>seal([await preserved(f),await inventory(path.join(f.target,'shared')),
    await inventory(f.candidate),...await Promise.all([f.roots.preparationRegistry,f.owner,f.claim,
      f.paths.binding,f.capture.snapshotPath].map(inventory))]);
  const quietNames = async f=>[
    (await fs.readdir(f.roots.materialRoot)).filter(n=>n!==path.basename(f.roots.lifecycleLock)).sort(),
    (await fs.readdir(f.roots.leaseParent)).sort()];
  async function initial(t) {
    const f = await fixture(t,{captured:true,approved:false});
    await assertCaptureUsable(f,false);
    f.protection = await protection(f);
    f.names = await quietNames(f);
    f.manifestHash = sha(await fs.readFile(f.manifest));
    return f;
  }
  async function version(f,promoted,inode) {
    const authority = await verifyVersion(f,promoted);
    assert.ok(sameId(await identity(f.specPath),inode) && await protection(f)===f.protection);
    assert.ok(!await exists(path.join(f.execution,'activation.json')));
    return authority;
  }
  async function settled(f,promoted,inode) {
    for (const retry of [false,true]) {
      if (retry) assert.equal(await recoverIncompletePublication(f.target),false);
      await version(f,promoted,inode);
      assert.ok(!await exists(f.manifest) && !await exists(f.roots.lockPath));
      assert.ok((await transactionResidues(f.target)).length===0 && same(await quietNames(f),f.names));
      const released = await json(f.roots.lifecycleLock);
      assert.ok(released.state==='released' && released.transaction_id===null);
    }
    if (!promoted) return assertCaptureUsable(f,false);
    await verifyReuse(f);
    const api = await guard('stnl-execution-planner');
    await assert.rejects(api.inspectPreparationDraftForPreview({...options(f),captureSha256:f.capture.captureSha256}),stale);
    await version(f,true,inode);
  }
  async function common(f,lock,pid) {
    const lease = lock.common_lease,bytes = await fs.readFile(f.roots.lockPath),record = JSON.parse(bytes);
    assert.ok(lock.state==='active' && lock.hostname===os.hostname() && lock.pid===pid
      && lease.pid===pid && lease.hostname===lock.hostname && lease.lockPath===f.roots.lockPath
      && lease.executionRoot===f.execution && sameId(lease.parentIdentity,await identity(f.roots.leaseParent))
      && sameId(lease.identity,await identity(f.roots.lockPath)) && lease.sha256===digest(bytes)
      && record.pid===pid && record.token===lease.token && record.executionRoot===f.execution);
  }
  async function phase(f,pid,promoted,cleaning=false) {
    const {lifecycleJournal,lifecycleLock,materialRoot} = f.roots;
    const journal = await json(lifecycleJournal),lock = await json(lifecycleLock);
    const tx = journal.transaction_id;
    const sidecar = path.join(materialRoot,'.'+path.basename(f.target)+'.lifecycle-ownership-'+tx+'.json');
    const {document_cleanup:cleanup,document_transfers:chain,...owner} = await json(sidecar);
    const binding = owner.document_binding,authority = seal(owner);
    assert.ok(!chain && !await exists(successorPath(f)) && !await exists(f.manifest));
    assert.ok(lock.version===2 && lock.transaction_id && journal.observed_source_snapshot_sha256===null);
    assert.ok(tx && lock.transaction_id===tx && owner.transaction_id===tx && journal.mode==='RESUME'
      && owner.mode===journal.mode && owner.stage===journal.stage && owner.backup===journal.backup
      && owner.target===journal.target && journal.target===path.basename(f.target)
      && journal.phase===(cleaning?'committed':'prepared') && journal.document_owner_sha256===authority
      && same(journal.filesystem_context,owner.filesystem_context));
    const previous = {payload:lock,identity:await identity(lifecycleLock)};
    await common(f,lock,pid);
    assert.ok(binding.format==='stnl-initial-document-v1' && binding.owner===seal(lock)
      && sameId(binding.lockIdentity,previous.identity) && binding.manifestDigest===f.manifestHash
      && binding.candidate===f.candidate && sameId(owner.source_identity,f.before.spec)
      && sameId(binding.before.root.identity,f.before.spec) && sameId(binding.before.feature.identity,f.original)
      && sameId(binding.after.root.identity,await identity(f.candidate))
      && sameId(binding.after.feature.identity,await identity(f.proposal))
      && binding.before.feature.sha256===digest(f.a) && binding.after.feature.sha256===digest(f.b)
      && binding.before.authority===f.requirementsAuthority && binding.after.authority!==binding.before.authority
      && binding.before.snapshot===journal.source_snapshot_sha256 && binding.after.snapshot===journal.candidate_snapshot_sha256
      && owner.source_snapshot_sha256===binding.before.snapshot && owner.candidate_snapshot_sha256===binding.after.snapshot);
    const stage = path.join(materialRoot,owner.stage);
    assert.ok(sameId(await identity(stage),owner.stage_identity) && !await exists(path.join(materialRoot,owner.backup)));
    assert.ok(same((await fs.readdir(stage)).sort(),cleaning?[]:promoted?['prior']:['next','prior']));
    if (cleaning) {
      const {digest:proof,...cursor} = cleanup;
      assert.ok(cursor.phase==='committed' && cursor.step==='prior'
        && proof===seal({authority,transfers:[],carrier:await identity(sidecar),cleanup:cursor}));
    } else {
      const prior = path.join(stage,'prior');
      assert.ok(!cleanup && sameId(await identity(prior),owner.backup_identity) && await fs.readFile(prior,'utf8')===f.a);
    }
    const next = promoted?f.specPath:path.join(stage,'next');
    assert.ok(sameId(await identity(next),owner.promoted_identity) && await fs.readFile(next,'utf8')===f.b);
    const inode = promoted?owner.promoted_identity:f.original;
    assert.ok(await version(f,promoted,inode)===(promoted?binding.after:binding.before).authority);
    return {previous,sidecar,authority,journal,binding,inode,stage:await inventory(stage),next:owner.promoted_identity};
  }
  async function succession(f,base,pid,connected) {
    const {document_transfers:chain,...original} = await json(base.sidecar);
    const previous = {payload:await json(f.roots.lifecycleLock),identity:await identity(f.roots.lifecycleLock)};
    const successor = {payload:await json(successorPath(f)),identity:await identity(successorPath(f))};
    const first = previous.payload,last = successor.payload;
    dead(first.pid);
    dead(pid);
    assert.ok(same(await json(f.roots.lifecycleJournal),base.journal) && seal(original)===base.authority
      && same(original.document_binding,base.binding) && same(previous,base.previous)
      && sameId(previous.identity,base.binding.lockIdentity) && !sameId(previous.identity,successor.identity)
      && first.transaction_id===last.transaction_id && pid!==first.pid && first.owner_id!==last.owner_id
      && first.operation_id!==last.operation_id && first.common_lease.token!==last.common_lease.token
      && same(await inventory(path.join(f.roots.materialRoot,original.stage)),base.stage));
    await common(f,last,pid);
    if (connected) {
      assert.ok(chain?.length===1 && same(chain.at(-1),{previous,digest:seal({authority:base.authority,previous,successor})}),
        'recorded transfer must seal both physical witnesses');
    } else assert.ok(!Object.hasOwn(await json(base.sidecar),'document_transfers'),'unrecorded proposal');
    await version(f,true,base.inode);
  }
  async function blocked(f,reason) {
    const before = await recoverySnapshot(f,1);
    close(f,reason);
    assert.ok(await recoverySnapshot(f,1)===before,'refusal changed private state');
  }
  const scenario = (name,fn)=>t.test(name,async child=>safe(name,()=>fn(child)));
  await scenario('usage, quiet captured draft and admissible absent execution',async child=>{
    const f = await initial(child);
    const before = seal([await inventory(f.base),await inventory(f.manifest)]);
    close(f,/CLOSE requires target only; omit external candidate/u,true);
    assert.ok(seal([await inventory(f.base),await inventory(f.manifest)])===before);
    close(f,discard);
    assert.ok(seal([await inventory(f.base),await inventory(f.manifest)])===before);
    await assertCaptureUsable(f,false);
    const target = path.join(f.product,'docs','ready-control');
    await copyTree(READY_FIXTURE,target);
    assert.ok(!await exists(path.join(target,'execution')));
    const result = JSON.parse(await cli(PUBLISHER_CLI,['CLOSE',target]));
    assert.ok(result.publication==='confirmed' && result.cleanup==='complete'
      && result.sourceExecutionDisposition.kind==='absent' && validateWorkspace(target).closed);
    await version(f,false,f.original);
    const isolated = path.join(f.base,'distribution');
    await copyTree(SKILL_ROOT,isolated);
    const copy = async directory=>(await inventory(directory)).filter(row=>row.data!==null)
      .map(({name,mode,links,data})=>({name,mode,links,data}));
    const files = await copy(SKILL_ROOT);
    assert.ok(files.length===85 && same(files,await copy(isolated)),'isolated publisher bytes and modes');
    const isolatedCli = path.join(isolated,'runtime/publish-spec-lifecycle.mjs');
    assert.ok((await cli(isolatedCli,publishArgs(f))).startsWith('PASS: RESUME published'));
    await verifyReuse(f);
    assert.ok(same(files,await copy(isolated)) && same(files,await copy(SKILL_ROOT)));
  });
  for (const point of ['DOCUMENT_BEFORE_RENAME','STAGE_TO_TARGET_RENAMED','DOCUMENT_CLEANING'])
    await scenario(point+' then public CLOSE',async child=>{
      const f = await initial(child),pid = crash(f,point),promoted = point!=='DOCUMENT_BEFORE_RENAME';
      const state = await phase(f,pid,promoted,point==='DOCUMENT_CLEANING');
      dead(pid);
      close(f,discard);
      await settled(f,promoted,state.inode);
    });
  await scenario('live publisher retains its leases until it promotes the document',async child=>{
    const f = await initial(child);
    let next;
    await publish(f,{afterJournalPrepared:async({transactionId})=>{
      const state = await phase(f,process.pid,false);
      assert.ok(state.journal.transaction_id===transactionId && process.kill(process.pid,0));
      await blocked(f,/proven-dead local owner/u);
      next = state.next;
    }});
    assert.ok(next);
    await settled(f,true,next);
  });
  for (const kind of ['staged','prepared','ambiguous']) await scenario('dead successor: '+kind,async child=>{
    const f = await initial(child),original = await interruptedDocument(f);
    const base = await phase(f,original.lock.pid,true);
    assert.ok(same(base.binding,original.binding) && sameId(base.inode,original.promoted));
    const connected = kind!=='staged';
    const pid = crash(f,connected?'DOCUMENT_SUCCESSION_PREPARED':'DOCUMENT_SUCCESSION_STAGED',true);
    await succession(f,base,pid,connected);
    if (kind==='prepared') {
      close(f,discard);
      await settled(f,true,base.inode);
      return;
    }
    if (kind==='ambiguous') {
      const source = successorPath(f),duplicate = source+'.duplicate';
      await fs.copyFile(source,duplicate,fs.constants.COPYFILE_EXCL);
      assert.ok(!sameId(await identity(source),await identity(duplicate))
        && (await fs.readFile(source)).equals(await fs.readFile(duplicate)));
      await succession(f,base,pid,true);
    }
    await blocked(f,connected?/ambiguous document lifecycle/u:/foreign document lease/u);
    assert.ok(await version(f,true,base.inode)!==f.requirementsAuthority);
  });
});
}

async function skillFiles(directory,prefix='') {
  const files = [];
  for (const entry of await fs.readdir(directory,{withFileTypes:true})) {
    const file = path.join(directory,entry.name), name = prefix+entry.name;
    if (entry.isDirectory()) files.push(...await skillFiles(file,name+'/'));
    else {
      assert.ok(entry.isFile() && (await fs.lstat(file)).nlink===1,name);
      files.push(name);
    }
  }
  return files.sort();
}

const guard = name => import(pathToFileURL(path.join(workflows,name,'runtime/preparation-draft.mjs')).href);
const stale = {code:'STALE_APPROVAL',message:/current ready requirements authority/u};
async function rejectOldCapture(f,name) {
  const api = await guard(name), args = options(f), captureSha256 = f.capture.captureSha256;
  assert.deepEqual(await fs.readFile(f.capture.snapshotPath),f.capture.bytes);
  await assert.rejects(api.inspectPreparationDraftForPreview({...args,captureSha256}),stale);
  await assert.rejects(api.approvePreparationDraft({...args,approvedCaptureSha256:captureSha256}),stale);
  await assert.rejects(api.assertPreparationDraftApproval(args,{required:true}),stale);
  await assert.rejects(api.exportPortableDraftApproval({...args,repositoryId:'fixture'}),stale);
  assert.deepEqual(await preserved(f),f.before);
}

const successorPath = f => path.join(f.roots.materialRoot,'lifecycle.document-next');

async function interruptedStage(f,point='CANDIDATE_STAGED') {
  const pid = crash(f,point);
  const lock = await json(f.roots.lifecycleLock);
  assert.equal(lock.pid,pid);
  assert.equal(lock.state,'active');
  assert.equal(await exists(f.roots.lifecycleJournal),point==='DOCUMENT_BEFORE_RENAME');
  const sidecar = path.join(f.roots.materialRoot,'.'+path.basename(f.target)+'.lifecycle-ownership-'+lock.transaction_id+'.json');
  const owner = await json(sidecar);
  assert.equal(owner.transaction_id,lock.transaction_id);
  assert.deepEqual(owner.document_binding.lockIdentity,await identity(f.roots.lifecycleLock));
  assert.equal(Object.hasOwn(owner,'document_cleanup'),false);
  const stage = path.join(f.roots.materialRoot,owner.stage);
  const prior = path.join(stage,'prior'), next = path.join(stage,'next');
  assert.deepEqual(await identity(stage),owner.stage_identity);
  const files = point==='STAGE_ALLOCATED'?[]:point==='DOCUMENT_PRIOR_STAGED'?['prior']:['next','prior'];
  assert.deepEqual((await fs.readdir(stage)).sort(),files);
  for (const [file,expected,bytes] of [[prior,owner.backup_identity,f.a],[next,owner.promoted_identity,f.b]]) {
    if (!files.includes(path.basename(file))) assert.equal(expected,null);
    else {
      assert.deepEqual(await identity(file),expected);
      assert.equal(await fs.readFile(file,'utf8'),bytes);
    }
  }
  await verifyVersion(f,false);
  return {sidecar,owner,stage,prior,next,lock};
}

async function finishCleanup(f,promoted,inode,hadJournal) {
  for (const expected of [hadJournal,false]) {
    assert.equal(await recoverIncompletePublication(f.target),expected);
    assert.deepEqual(await identity(f.specPath),inode);
    await verifyVersion(f,promoted);
    assert.deepEqual(await transactionResidues(f.target),[]);
    const lock = await json(f.roots.lifecycleLock);
    assert.equal(lock.state,'released');
    assert.equal(lock.transaction_id,null);
    assert.deepEqual((await fs.readdir(f.roots.materialRoot)).filter(name=>
      name.startsWith('lifecycle.document-next') || /\.lifecycle-(lock-|journal-build-|ownership-|stage-|backup-)/u.test(name)),[]);
    assert.deepEqual((await fs.readdir(f.roots.leaseParent)).filter(name=>name.startsWith(f.roots.specKey+'.lock')),[]);
    assert.equal(await exists(f.roots.lockPath),false);
  }
}

// Compare whole private trees by digest so a failing assertion never dumps
// lock contents or transaction-derived names into the test report.
async function recoverySnapshot(f,lifecycleLinks) {
  const rows = await inventory(f.base);
  for (const file of [f.roots.lockPath,f.roots.lifecycleLock]) {
    const row = rows.find(item=>item.name===path.relative(f.base,file));
    assert.ok(row?.data);
    assert.equal(row.links,file===f.roots.lockPath?1:lifecycleLinks);
  }
  return digest(JSON.stringify([rows,await exists(f.manifest)?await inventory(f.manifest):null]));
}

async function unchangedRefusals(f,reason,{attempt=()=>recoverIncompletePublication(f.target),lifecycleLinks=1}={}) {
  const before = await recoverySnapshot(f,lifecycleLinks);
  for (let i=0;i<2;i++) {
    await assert.rejects(attempt(),error=>{
      assert.ok(reason.test(error.message),'unexpected recovery refusal for '+reason);
      return true;
    });
    assert.equal(await recoverySnapshot(f,lifecycleLinks),before);
  }
}

async function unboundRecoveryCases(t) {
  const unowned = /transaction tree residue has no durable ownership record/u;
  const unbound = /transaction ownership or journal role is malformed or unbound/u;
  for (const automatic of [false,true]) await t.test(
    (automatic?'public RESUME':'explicit recovery')+' refuses intact staging without its entire sidecar',async t=>{
      const f = await fixture(t,{approved:true});
      const {sidecar,stage,lock} = await interruptedStage(f);
      const common = await fs.readFile(f.roots.lockPath);
      assert.ok(lock.common_lease.token===JSON.parse(common).token);
      assert.equal(lock.common_lease.sha256,digest(common));
      assert.deepEqual(lock.common_lease.identity,await identity(f.roots.lockPath));
      const original = await inventory(sidecar), staged = await inventory(stage);
      const retained = path.join(f.base,'retained sidecar');
      await fs.rename(sidecar,retained);
      assert.equal(await exists(sidecar),false);
      assert.equal(await exists(f.roots.lifecycleJournal),false);
      assert.deepEqual(await inventory(retained),original);
      assert.deepEqual(await inventory(stage),staged);
      await unchangedRefusals(f,unowned,automatic?{attempt:()=>publish(f)}:{});
      await verifyVersion(f,false);
      assert.deepEqual(await inventory(retained),original);
      assert.deepEqual(await inventory(stage),staged);
    });

  for (const [kind,reason] of [
    ['backup only',unowned],['foreign stage',unowned],['backup alias',unowned],
    ['retired tree',unowned],['partial ownership',unbound],['journal build',unbound],
    ['successor alias',/ambiguous document lifecycle/u],['stripped binding',/tree ownership cannot authorize/u],
    ['unexpected backup',/unbound document transaction residue/u],
    ['retired with stage',/unbound document transaction residue/u],
    ['after removal with backup',unowned],['after clear with stage',unowned],
    ['journal without sidecar',/transaction ownership does not match the recovery journal/u],
    ['mixed old locator',/pending or uncertain old common\/lifecycle controls/u],
  ]) await t.test('refuse before common takeover — '+kind,async t=>{
    const f = await fixture(t);
    const {sidecar,stage,owner} = await interruptedStage(f,
      kind==='journal without sidecar'?'DOCUMENT_BEFORE_RENAME':'CANDIDATE_STAGED');
    const parent = f.roots.materialRoot, backup = path.join(parent,owner.backup);
    const prefix = '.'+path.basename(f.target)+'.lifecycle-';
    const retained = path.join(f.base,'retained');
    if (kind==='stripped binding') {
      delete owner.document_binding;
      await writeJson(sidecar,owner);
    } else if (kind==='unexpected backup') await fs.mkdir(backup);
    else if (kind==='mixed old locator') await fs.mkdir(path.join(path.dirname(f.target),owner.backup));
    else if (kind==='retired with stage' || kind.startsWith('after ')) {
      const point = kind==='retired with stage'?'DURING_OWNERSHIP_REMOVAL':
        kind==='after clear with stage'?'LOCK_UPDATE_CLAIMED':'DOCUMENT_OWNERSHIP_REMOVED';
      crash(f,point,true);
      assert.equal(await exists(sidecar),false);
      assert.equal(await exists(stage),false);
      await fs.mkdir(kind==='after removal with backup'?backup:stage);
    } else {
      await fs.rename(sidecar,retained);
      if (kind==='backup only') await fs.rename(stage,backup);
      if (kind==='foreign stage') await fs.rename(stage,stage+'-foreign');
      if (kind==='backup alias') await fs.rename(stage,path.join(parent,owner.backup.toUpperCase()));
      if (kind==='retired tree') await fs.rename(stage,path.join(parent,prefix+'retired-tree-foreign'));
      if (['partial ownership','journal build','successor alias'].includes(kind)) {
        await fs.rename(stage,path.join(f.base,'retained stage'));
        const name = kind==='partial ownership'?prefix+'ownership-tmp-'+owner.transaction_id+'-next':
          kind==='journal build'?prefix+'journal-build-orphan':'LIFECYCLE.DOCUMENT-NEXT.extra';
        await fs.writeFile(path.join(parent,name),'partial',{flag:'wx'});
      }
    }
    // LOCK_UPDATE_CLAIMED still links the canonical lock to its next role.
    await unchangedRefusals(f,reason,{lifecycleLinks:kind==='after clear with stage'?2:1});
    assert.equal(await fs.readFile(f.specPath,'utf8'),f.a);
    assert.deepEqual(await identity(f.specPath),f.original);
    assert.ok(digest(JSON.stringify(await preserved(f)))===digest(JSON.stringify(f.before)));
  });

  for (const kind of ['owned stage','replaced stage','owned backup','replaced backup',
    'unrecorded stage','unrecorded backup','changed journaled stage'])
    await t.test('ordinary tree recovery — '+kind,async t=>{
      const base = await fs.realpath(await temporaryDirectory('stnl-tree-recovery-'));
      t.after(()=>fs.rm(base,{recursive:true,force:true}));
      const f = {base,...await buildResumeFixture(base,{candidateWhitespaceChange:true})};
      const source = await inventory(f.target), backup = kind.endsWith('backup');
      crash(f,backup?'TARGET_TO_BACKUP_RENAMED':kind==='changed journaled stage'?'JOURNAL_PREPARED':'CANDIDATE_STAGED');
      f.roots = await resolveExecutionFilesystemRoots({specRoot:f.target,executionRoot:path.join(f.target,'execution')});
      const lock = await json(f.roots.lifecycleLock);
      const sidecar = path.join(f.roots.materialRoot,'.'+path.basename(f.target)+'.lifecycle-ownership-'+lock.transaction_id+'.json');
      const tree = await json(sidecar);
      assert.equal(Object.hasOwn(tree,'document_binding'),false);
      if (kind.startsWith('owned ')) {
        assert.equal(await recoverIncompletePublication(f.target),backup);
        assert.equal(await recoverIncompletePublication(f.target),false);
        assert.deepEqual(await inventory(f.target),source);
        assert.deepEqual(await transactionResidues(f.target),[]);
        assert.equal(await exists(f.roots.lockPath),false);
      } else if (kind.startsWith('unrecorded ')) {
        await fs.rename(sidecar,path.join(base,'retained'));
        await unchangedRefusals(f,backup?/transaction ownership does not match the recovery journal/u:unowned);
      } else if (kind==='changed journaled stage') {
        await fs.appendFile(path.join(f.roots.materialRoot,tree.stage,'feature_spec.md'),'foreign');
        await unchangedRefusals(f,/transaction-owned stage changed bytes or topology/u);
      } else {
        const directory = path.join(f.roots.materialRoot,backup?tree.backup:tree.stage);
        await replaceWithCopy(directory);
        await unchangedRefusals(f,/transaction-owned (stage|backup) changed filesystem identity/u);
      }
    });
}

async function preIntentCleanupCases(t) {
  for (const point of ['DOCUMENT_CLEANUP_BUILD','DOCUMENT_CLEANUP_READY','DOCUMENT_CLEANUP_QUARANTINED',
    'DOCUMENT_CLEANUP_CLAIMED','DOCUMENT_CLEANUP_SEALED','DOCUMENT_PRIOR_UNLINKED','DOCUMENT_CLEANING',
    'DOCUMENT_NEXT_UNLINKED','DOCUMENT_STAGE_REMOVED','DOCUMENT_STAGE_SYNCED','DURING_OWNERSHIP_REMOVAL',
    'DOCUMENT_OWNERSHIP_REMOVED']) await t.test('CANDIDATE_STAGED then '+point,async t=>{
    const f = await fixture(t,{approved:true});
    const {sidecar,stage,owner,lock,next} = await interruptedStage(f);
    const pid = crash(f,point,true);
    const current = await json(f.roots.lifecycleLock);
    assert.equal(current.pid,pid);
    assert.equal(current.transaction_id,lock.transaction_id);
    assert.equal(await exists(f.roots.lifecycleJournal),false);
    if (point.startsWith('DOCUMENT_CLEANUP_')) {
      assert.deepEqual((await fs.readdir(stage)).sort(),['next','prior']);
      const roles = (await fs.readdir(f.roots.materialRoot)).filter(name=>name.includes('ownership-tmp-')&&name.includes('-next-'));
      const proof = await json(point==='DOCUMENT_CLEANUP_SEALED'?sidecar:path.join(f.roots.materialRoot,roles[0]));
      assert.equal(proof.document_cleanup.step,'prior');
      assert.equal(proof.document_cleanup.phase,'before-intent');
    } else if (['DOCUMENT_CLEANING','DOCUMENT_PRIOR_UNLINKED','DOCUMENT_NEXT_UNLINKED'].includes(point)) {
      const proof = await json(sidecar), second = point==='DOCUMENT_NEXT_UNLINKED';
      assert.equal(proof.document_cleanup.step,second?'next':'prior');
      assert.equal(proof.document_cleanup.phase,'before-intent');
      assert.match(proof.document_cleanup.digest,/^[a-f0-9]{64}$/u);
      assert.deepEqual(proof.document_transfers[0].previous.payload,lock);
      assert.deepEqual(proof.backup_identity,owner.backup_identity);
      assert.deepEqual(proof.promoted_identity,owner.promoted_identity);
      assert.deepEqual((await fs.readdir(stage)).sort(),second?[]:['next']);
      if (!second) assert.deepEqual(await identity(next),owner.promoted_identity);
    } else {
      assert.equal(await exists(stage),false);
      if (point.includes('OWNERSHIP')) assert.equal(await exists(sidecar),false);
    }
    await verifyVersion(f,false);
    await finishCleanup(f,false,f.original,false);
  });
  for (const start of ['STAGE_ALLOCATED','DOCUMENT_PRIOR_STAGED','CANDIDATE_STAGED','DOCUMENT_BEFORE_RENAME'])
    await t.test('repeated cleanup interruptions from '+start,async t=>{
      const f = await fixture(t,{approved:true});
      const {stage,sidecar} = await interruptedStage(f,start);
      const phase = start==='DOCUMENT_BEFORE_RENAME'?'rollback_required':'before-intent';
      const count = (await fs.readdir(stage)).length;
      for (let i=0;i<count;i++) {
        crash(f,'DOCUMENT_CLEANING',true);
        const control = await json(sidecar);
        assert.equal(control.document_cleanup.phase,phase);
        assert.equal(control.document_cleanup.step,i===0?'prior':'next');
        assert.equal((await fs.readdir(stage)).length,count-i-1);
        await verifyVersion(f,false);
      }
      crash(f,'DOCUMENT_STAGE_REMOVED',true);
      assert.equal(await exists(stage),false);
      assert.equal((await json(sidecar)).document_cleanup.step,'stage');
      if (phase==='rollback_required') crash(f,'DOCUMENT_JOURNAL_REMOVED',true);
      crash(f,'DOCUMENT_OWNERSHIP_REMOVED',true);
      assert.equal(await exists(sidecar),false);
      await finishCleanup(f,false,f.original,false);
    });
  for (const point of ['LOCK_UPDATE_READY','LOCK_UPDATE_QUARANTINED','LOCK_UPDATE_CLAIMED'])
    await t.test('clear transaction interrupted at '+point,async t=>{
      const f = await fixture(t);
      const {stage,sidecar} = await interruptedStage(f);
      crash(f,point,true);
      assert.equal(await exists(stage),false);
      assert.equal(await exists(sidecar),false);
      assert.equal(await exists(f.roots.lockPath),true);
      await finishCleanup(f,false,f.original,false);
    });
  await t.test('transfer interruption retains the already applied cleanup prefix',async t=>{
    const f = await fixture(t,{approved:true});
    const {stage,sidecar} = await interruptedStage(f);
    crash(f,'DOCUMENT_CLEANING',true);
    for (const point of ['OWNERSHIP_UPDATE_QUARANTINED','DOCUMENT_SUCCESSION_INSTALLED','DOCUMENT_CLEANING'])
      crash(f,point,true);
    assert.deepEqual(await fs.readdir(stage),[]);
    const owner = await json(sidecar);
    assert.equal(owner.document_transfers.length,4);
    assert.equal(owner.document_cleanup.step,'next');
    await finishCleanup(f,false,f.original,false);
  });
  for (const [kind,point,reason] of [
    ['unclaimed removal','DOCUMENT_CLEANUP_READY',/missing document stage file/u],
    ['missing prior',null,/missing document stage file/u],
    ['missing stage',null,/missing document stage/u],
    ['next first','DOCUMENT_CLEANUP_SEALED',/missing document stage file/u],
    ['both gone','DOCUMENT_CLEANING',/missing document stage file/u],
    ['no proof','DOCUMENT_CLEANING',/missing document stage file/u],
    ['foreign proof','DOCUMENT_CLEANING',/invalid document cleanup proof/u],
    ['changed cursor','DOCUMENT_CLEANING',/invalid document cleanup proof/u],
    ['sidecar copy','DOCUMENT_CLEANING',/invalid document cleanup proof/u],
    ['stage copy','DOCUMENT_CLEANING',/document stage changed filesystem identity/u],
    ['next copy','DOCUMENT_CLEANING',/document stage identity/u],
    ['next bytes','DOCUMENT_CLEANING',/document stage identity/u],
    ['prior returns','DOCUMENT_NEXT_UNLINKED',/unexpected or reappearing/u],
    ['foreign entry','DOCUMENT_CLEANING',/foreign document stage entry/u],
    ['orphan build','DOCUMENT_CLEANING',/unbound document transaction residue/u],
    ['partial proof','DOCUMENT_CLEANUP_BUILD',/ownership role is malformed|JSON|json/u],
  ]) await t.test('preserve ambiguous cleanup — '+kind,async t=>{
    const f = await fixture(t);
    const {stage,prior,next,sidecar} = await interruptedStage(f);
    if (point) crash(f,point,true);
    const saved = path.join(f.base,'retained');
    if (kind==='missing prior'||kind==='unclaimed removal') await fs.rename(prior,saved);
    if (kind==='missing stage') await fs.rename(stage,saved);
    if (kind==='next first'||kind==='both gone') await fs.rename(next,saved);
    if (kind==='stage copy') {
      await fs.rename(stage,saved);
      await fs.mkdir(stage,{mode:0o700});
      await fs.rename(path.join(saved,'next'),next);
      assert.notDeepEqual(await identity(stage),await identity(saved));
    }
    if (kind==='next copy'||kind==='sidecar copy') {
      const file = kind==='next copy'?next:sidecar;
      await fs.rename(file,saved);
      await fs.copyFile(saved,file);
      assert.deepEqual(await fs.readFile(file),await fs.readFile(saved));
      assert.notDeepEqual(await identity(file),await identity(saved));
    }
    if (kind==='next bytes') await fs.appendFile(next,'foreign');
    if (kind==='prior returns') await fs.writeFile(prior,f.a,{flag:'wx'});
    if (kind==='foreign entry') await fs.writeFile(path.join(stage,'extra'),'foreign',{flag:'wx'});
    if (kind==='orphan build') await fs.writeFile(path.join(f.roots.materialRoot,
      '.'+path.basename(f.target)+'.lifecycle-ownership-build-unknown'),'foreign',{flag:'wx'});
    if (kind==='partial proof') {
      const names = (await fs.readdir(f.roots.materialRoot)).filter(n=>n.includes('ownership-tmp-')&&n.includes('-next-'));
      assert.equal(names.length,1);
      const file = path.join(f.roots.materialRoot,names[0]);
      assert.equal((await json(file)).document_cleanup.step,'prior');
      await fs.truncate(file,13);
    }
    if (['no proof','foreign proof','changed cursor'].includes(kind)) {
      const control = await json(sidecar);
      assert.equal(control.document_cleanup.step,'prior');
      if (kind==='no proof') delete control.document_cleanup;
      if (kind==='changed cursor') control.document_cleanup.step='next';
      if (kind==='foreign proof') {
        const other = await fixture(t), foreign = await interruptedStage(other);
        crash(other,'DOCUMENT_CLEANING',true);
        assert.notEqual(foreign.lock.transaction_id,control.transaction_id);
        control.document_cleanup = (await json(foreign.sidecar)).document_cleanup;
      }
      await writeJson(sidecar,control);
    }
    const controls = await inventory(f.roots.temporaryRoot), target = await inventory(f.target);
    for (let i=0;i<2;i++) {
      await assert.rejects(recoverIncompletePublication(f.target),reason);
      assert.deepEqual(await inventory(f.roots.temporaryRoot),controls);
      assert.deepEqual(await inventory(f.target),target);
    }
    await verifyVersion(f,false);
  });
}

async function interruptedDocument(f) {
  const pid = crash(f,'STAGE_TO_TARGET_RENAMED');
  const lock = await json(f.roots.lifecycleLock), journal = await json(f.roots.lifecycleJournal);
  assert.equal(lock.pid,pid);
  assert.equal(lock.state,'active');
  assert.equal(lock.transaction_id,journal.transaction_id);
  assert.equal(journal.phase,'prepared');
  const sidecar = path.join(f.roots.materialRoot,'.'+path.basename(f.target)+'.lifecycle-ownership-'+lock.transaction_id+'.json');
  const binding = (await json(sidecar)).document_binding;
  assert.deepEqual(binding.lockIdentity,await identity(f.roots.lifecycleLock));
  return {lock,sidecar,binding,promoted:await identity(f.specPath),authority:await verifyVersion(f,true)};
}

async function verifyTransfer(f,original,pid,pending) {
  assert.equal(await exists(successorPath(f)),pending);
  const lock = await json(pending?successorPath(f):f.roots.lifecycleLock);
  const common = await fs.readFile(f.roots.lockPath);
  assert.equal(lock.state,'active');
  assert.equal(lock.pid,pid);
  assert.equal(lock.common_lease.pid,pid);
  assert.equal(lock.common_lease.token,JSON.parse(common).token);
  assert.equal(lock.common_lease.sha256,digest(common));
  assert.deepEqual(lock.common_lease.identity,await identity(f.roots.lockPath));
  assert.equal(lock.transaction_id,original.lock.transaction_id);
  assert.notEqual(lock.owner_id,original.lock.owner_id);
  assert.notEqual(lock.operation_id,original.lock.operation_id);
  assert.notEqual(lock.common_lease.token,original.lock.common_lease.token);
  if (!pending) {
    const sidecar = await json(original.sidecar);
    assert.deepEqual(sidecar.document_binding,original.binding);
    assert.deepEqual(sidecar.document_transfers[0].previous.payload,original.lock);
  }
  assert.deepEqual(await identity(f.specPath),original.promoted);
  assert.equal(await verifyVersion(f,true),original.authority);
}

async function finishRecovery(f,original) {
  for (const expected of [true,false]) {
    assert.equal(await recoverIncompletePublication(f.target),expected);
    assert.deepEqual(await identity(f.specPath),original.promoted);
    assert.equal(await verifyVersion(f,true),original.authority);
    assert.deepEqual(await transactionResidues(f.target),[]);
    assert.equal(await exists(f.roots.lockPath),false);
    const lock = await json(f.roots.lifecycleLock);
    assert.equal(lock.state,'released');
    assert.equal(lock.transaction_id,null);
    assert.deepEqual((await fs.readdir(f.roots.materialRoot)).filter(name=>
      name.startsWith('lifecycle.document-next') || name.includes('.lifecycle-lock-')),[]);
    assert.deepEqual((await fs.readdir(f.roots.leaseParent)).filter(name=>name.startsWith(f.roots.specKey+'.lock')),[]);
  }
  await verifyReuse(f);
}

function crash(f,point,recovery=false) {
  const args = recovery?[self,'recover',f.target]:[PUBLISHER_CLI,...publishArgs(f)];
  const result = spawnSync(process.execPath,args,{
    encoding:'utf8',timeout:20000,env:{...process.env,[TEST_ONLY_ACK_ENV]:TEST_ONLY_ACK,[TEST_ONLY_CRASH_ENV]:point},
  });
  assert.ifError(result.error);
  assert.equal(result.signal,'SIGKILL',result.stderr);
  assert.throws(()=>process.kill(result.pid,0),{code:'ESRCH'});
  return result.pid;
}

async function reader(file,proposal) {
  const a = await fs.readFile(file), b = await fs.readFile(proposal);
  assert.notDeepEqual(a,b);
  let completeReads = 1;
  process.send({version:'A'});
  for (;;) {
    const bytes = await fs.readFile(file);
    completeReads++;
    if (bytes.equals(b)) break;
    assert.deepEqual(bytes,a);
  }
  process.send({version:'B',completeReads});
  process.disconnect();
}

// Only this disposable ESM child instruments its own descriptors. The parent
// independently checks the live version and durable controls after child exit.
async function inject(target,candidate,manifest,role,code) {
  const live = path.join(target,'feature_spec.md');
  const {materialRoot} = await resolveExecutionFilesystemRoots({specRoot:target,executionRoot:path.join(target,'execution')});
  const recovering = role.startsWith('cleanup-');
  const stage = recovering ? path.join(materialRoot,(await fs.readdir(materialRoot)).find(n=>n.includes('.lifecycle-stage-'))) : null;
  const sample = await fs.open(live,'r'), proto = Object.getPrototypeOf(sample);
  await sample.close();
  const original = {sync:proto.sync,readFile:proto.readFile,open:fs.open,rename:fs.rename};
  const handles = new WeakMap();
  const report = {role,hits:0,confirmed:false,code:null};
  let renamed = false;
  const stageFile = file => path.dirname(path.dirname(file))===materialRoot &&
    path.basename(path.dirname(file)).startsWith('.'+path.basename(target)+'.lifecycle-stage-') && path.basename(file)==='next';
  async function hit(handle,file) {
    const stat = await handle.stat({bigint:true});
    const expected = await identity(file),observed = id(stat);
    assert.deepEqual(observed,expected);
    const kind = stat.isDirectory()?'directory':stat.isFile()?'file':'invalid';
    assert.equal(kind,['parent','stage','cleanup-stage','cleanup-parent'].includes(role)?'directory':'file');
    if (recovering) report.file = file;
    assert.equal(renamed,['parent','read'].includes(role));
    assert.equal(report.hits++,0);
    Object.assign(report,{observed,expected,kind,phase:renamed?'after-rename':'before-rename'});
    throw Object.assign(new Error('injected '+role+' '+code),{code});
  }
  try {
    fs.open = async function(file,...args) {
      const handle = await original.open.call(this,file,...args);
      handles.set(handle,file);
      if (typeof file==='string' && stageFile(file) && args[0]==='wx') {
        if (role==='write') handle.writeFile = async function(){return hit(this,file);};
        if (role==='close') {
          const close = handle.close;
          handle.close = async function(){try {await hit(this,file);} finally {await close.call(this);}};
        }
      }
      return handle;
    };
    proto.sync = async function(...args) {
      const file = handles.get(this);
      if (recovering && typeof file==='string' && !report.hits) {
        if (role==='cleanup-stage' && file===stage && !(await exists(path.join(stage,'prior'))) &&
            await exists(path.join(stage,'next'))) await hit(this,file);
        if (role==='cleanup-parent' && file===materialRoot && !(await exists(stage))) await hit(this,file);
        if (role==='cleanup-proof' && path.dirname(file)===materialRoot && file.includes('.lifecycle-ownership-build-')) {
          const names = (await fs.readdir(materialRoot)).filter(n=>n.includes('.lifecycle-ownership-tmp-')&&n.includes('-next-'));
          if (names.length===1) {
            const proposed = path.join(materialRoot,names[0]);
            if ((await json(proposed)).document_cleanup?.step==='prior') await hit(this,proposed);
          }
        }
      }
      if (typeof file==='string' && !report.hits && (
          role==='file' && stageFile(file) ||
          role==='journal' && path.dirname(file)===materialRoot && path.basename(file).includes('.lifecycle-journal-build-') ||
          role==='parent' && file===target && renamed ||
          role==='stage' && path.dirname(file)===materialRoot && path.basename(file).includes('.lifecycle-stage-') &&
            await exists(path.join(file,'next')) && !renamed)) await hit(this,file);
      return original.sync.apply(this,args);
    };
    proto.readFile = async function(...args) {
      if (role==='read' && renamed && !report.hits && handles.get(this)===live) await hit(this,live);
      return original.readFile.apply(this,args);
    };
    fs.rename = async function(from,to) {
      if (to===live && stageFile(from)) {
        if (role==='rename') {
          const handle = await original.open(from,'r');
          try {await hit(handle,from);} finally {await handle.close();}
        }
        await original.rename.call(this,from,to);
        renamed = true;
        return;
      }
      return original.rename.call(this,from,to);
    };
    syncBuiltinESMExports();
    try {
      if (recovering) await recoverIncompletePublication(target);
      else await publishCandidate('RESUME',target,candidate,{manifestPath:manifest});
      report.confirmed = true;
    } catch (error) {
      assert.equal(error.code,code,error.stack);
      assert.ok(error.message.startsWith('injected '+role+' '+code),error.stack);
      report.code = error.code;
    }
  } finally {
    proto.sync = original.sync;
    proto.readFile = original.readFile;
    fs.open = original.open;
    fs.rename = original.rename;
    syncBuiltinESMExports();
  }
  process.stdout.write(JSON.stringify(report));
}

if (process.argv[2]==='reader') await reader(...process.argv.slice(3));
else if (process.argv[2]==='fault') await inject(...process.argv.slice(3));
else if (process.argv[2]==='recover') await recoverIncompletePublication(process.argv[3]);
else registerTests();

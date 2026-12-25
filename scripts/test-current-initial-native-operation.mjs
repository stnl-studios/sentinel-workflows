import {nativeBindPrompt,stagePrompt} from '../benchmarks/sentinel/bench/workflow.mjs';
import {installNativeHandoffAlias,stageObservedBind} from '../benchmarks/sentinel/bench/native-observed-bind.mjs';
import {nativeReceiptScope} from '../benchmarks/sentinel/bench/native-operation-receipt.mjs';
import {readApplyFindings} from '../benchmarks/sentinel/bench/apply-findings-read.mjs';
import {readPriorProof} from '../benchmarks/sentinel/bench/prior-proof.mjs';
import {beginWithReceipt,readNativeReceipt,readNativeSuccessor} from '../benchmarks/sentinel/bench/native-operation-receipt.mjs';
import {preparationDraftPaths,createPreparationDraft,capturePreparationDraft,approvePreparationDraft,assertPreparationDraftApproval} from '../skills/workflows/stnl-execution-planner/runtime/preparation-draft.mjs';
import {installCurrentInitial,publishPreparationCandidate,approveSyntheticPreparation} from './fixtures/synthetic-preparation-approval.mjs';
import test from 'node:test';
import {desktopSitesGit} from './fixtures/desktop-sites-git.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {initialArtifacts,REQUIREMENTS,DELIVERY_IDS} from './fixtures/current-initial-preparation.mjs';
import {projectInitialPreparation} from '../skills/workflows/stnl-slice-executor/runtime/execution-preparation-current.mjs';
import {resolveCurrentExecutionContext} from '../skills/workflows/stnl-slice-executor/runtime/execution-state.mjs';
import {inspectCurrentExecution,captureCurrentExecution,captureCurrentActiveExecution} from '../skills/workflows/stnl-slice-executor/runtime/execution-current-reader.mjs';
import {inspectCurrentExecution as inspectQualityExecution} from '../skills/workflows/stnl-slice-quality-manager/runtime/execution-current-reader.mjs';
import {recoverCurrentInitialPublication} from '../skills/workflows/stnl-slice-executor/runtime/install-current-initial.mjs';
import {begin,reserveDispatch,ownedFormalInitialDispatch,bindNative,verifyNative,captureNative,validateNativeResponse,publish,normalize,normalizeSuccessor,resume,abort,prepareNativeContinuation,prepareInterruptedFormalReview,prepareIndependentFormalReviewMaterial,bindIndependentFormalReviewMaterial,settleInterruptedFormalReview,inspectEvidence} from '../skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs';
import {payload as initialPayload} from './fixtures/current-initial-evidence.mjs';
import {parseSemanticExecutionPayload,formalRecoveryBudget} from '../skills/workflows/stnl-slice-executor/runtime/runner-result-contract.mjs';
import {applyPayload} from './fixtures/current-findings-evidence.mjs';
import {READY_FIXTURE,copyTree,PUBLISHER_CLI} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/test/publisher-fixtures.mjs';
import {publishCandidate,TEST_ONLY_ACK,TEST_ONLY_ACK_ENV,TEST_ONLY_CRASH_ENV} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/publisher.mjs';
import {deriveCloseExecutionDisposition,validateWorkspace} from '../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/lifecycle.mjs';
import {inspectCurrentEvidence} from '../skills/workflows/stnl-slice-executor/runtime/current-evidence-state.mjs';

import {preparePreparationCandidate} from '../skills/workflows/stnl-slice-executor/runtime/prepare-task-candidate.mjs';

import {reopeningInput} from './fixtures/current-completed-native.mjs';
import {normalizedFormal} from './fixtures/current-native-normalization.mjs';
import {captureExecutionTree,resolveExecutionFilesystemRoots,executionLockIdentity} from '../skills/workflows/stnl-slice-executor/runtime/execution-publication.mjs';
const run=promisify(execFile);
const repo=path.resolve('.');
const operationCli=path.join(repo,'skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs');
// JSON escapes each quote once. This crosses 4 MiB even without TAP escaping backslashes.
const largeQaQuotes=2_200_000;
const emitLargeQa=`console.log(String.fromCharCode(34).repeat(${largeQaQuotes}));`;
async function assertLargeQaReceipt(row,t){
  const bytes=await fs.readFile(row.receipt);
  const receipt=JSON.parse(bytes),[check]=receipt.checks;
  assert.equal(receipt.status,'completed');
  assert.equal(check.exit,0);
  assert.equal(digest(check.stdout),check.stdoutSha256);
  assert.equal(digest(check.stderr),check.stderrSha256);
  // TAP can insert a diagnostic prefix between chunks of a single write.
  let quotes=0;
  for(const char of check.stdout)if(char==='"')quotes++;
  assert.equal(quotes,largeQaQuotes,'large output retained in full');
  const outputBytes=Buffer.byteLength(check.stdout)+Buffer.byteLength(check.stderr);
  t.diagnostic(`Final QA output ${outputBytes} bytes, persisted receipt ${bytes.length} bytes`);
  assert.ok(outputBytes<4*1024*1024);
  assert.ok(bytes.length>4*1024*1024);
  return receipt;
}

const digest=bytes=>`sha256:${createHash('sha256').update(bytes).digest('hex')}`;
async function fixture({otherInput=false,kind='standalone',entry='file',sharedAncestor=false,missingAncestor=false,outputRoot='docs/missing',reportPair=false,single=false,independentAreas=false,productRefs=false,futureLeaf=false,closeReady=false,inputTest=false,coverageOmission=false,staleMode='none',blockedInput=false,downstreamTestInput=false,finalQa=false,finalQaSecond=false,byteQaSecond=false,byteQaOnly=false,byteQaMixed=false,finalQaDistinct=false,finalQaBusiness=false,finalQaCompanion=null,pauseFormalCheck=false,scratchRoot=path.join(repo,'tmp')}={}) {
  const root=await fs.mkdtemp(path.join(scratchRoot,'stnl Initial test '));
  await run('git',['-C',root,'init','-q']);
  await fs.writeFile(path.join(root,'.gitignore'),'/tmp/\n');
  const specDirectory=sharedAncestor?'docs/spec':'specs/pay';
  // copyTree owns creation of the close-ready destination; precreate only its parent.
  await fs.mkdir(path.join(root,closeReady?path.dirname(specDirectory):specDirectory),{recursive:true});
  await fs.mkdir(path.join(root,'src'));
  const authorityPath=path.join(root,specDirectory,kind==='lifecycle'?'feature_spec.md':'requirements.md');
  const specPath=kind==='lifecycle'&&entry==='directory'?path.dirname(authorityPath):authorityPath;
  const lifecycleHeader='# File Purpose Header\n\n```yaml\npurpose: Pay feature.\nstatus: ready\nread_when: Reviewing pay.\ndo_not_read_when: Another feature is selected.\ncontains: Pay requirements.\nowner: stnl-spec-lifecycle-manager\nupdate_policy: Author writes.\n```\n\n';
  const lifecycleBody='# Feature: Pay\n\n'+[['Objective','Pay export.'],['Context','Pay module.'],['Scope','Pay export.'],['Out of Scope','Authentication.'],['Business Rules','Observe pay.'],['Relevant Contracts','AC-001: Pay export.']].map(([name,body])=>`## ${name}\n\n${body}\n\n`).join('');
  if(!closeReady)await fs.writeFile(authorityPath,kind==='lifecycle'?lifecycleHeader+lifecycleBody:'# Initial delivery\n\nAC-001: export pay.\n');
  if(coverageOmission)await fs.writeFile(authorityPath,'# Initial delivery\n\nAC-001: pay returns paid for a positive amount and declined for zero.\n');
  if(closeReady)await copyTree(READY_FIXTURE,path.dirname(authorityPath));
  if(closeReady && finalQa){
    const specDir=path.dirname(authorityPath);
    for(const [name,original,replacement] of [
      ['feature_spec.md','Provide deterministic invitation expiration behavior.','Reject a batch with an invalid record without changing existing data.'],
      ['feature_spec.md','Invitations already contain an UTC expiration timestamp.','The import has a set of existing records.'],
      ['feature_spec.md','Reject acceptance after the stored expiration timestamp.','Reject a batch containing a non-string ID before writing.'],
      ['feature_spec.md','Changing invitation delivery channels.','Changing unrelated modules.'],
      ['feature_spec.md','The service clock is the time authority.','Validate the entire batch before writing any data.'],
      ['feature_spec.md', '`docs/core/CONTRACTS.md §5` defines the HTTP error envelope.','The import rejects invalid records and preserves the existing file.'],
      ['shared/decisions.md','Service clock is authoritative','Check the complete batch before writing'],
      ['shared/decisions.md','Client clocks can diverge and cannot produce a consistent expiration result.','A valid record can precede an invalid record in the batch.'],
      ['shared/decisions.md','The service compares `expires_at` with its own UTC clock.','Validate every record before appending any of them.'],
      ['shared/decisions.md','All clients observe one deterministic expiration decision.','Rejection leaves pre-existing bytes intact.'],
      ['shared/constraints.md','Public error envelope remains stable','Existing persisted data stays stable'],
      ['shared/constraints.md','Expired invitations use the existing public HTTP error envelope.','Reject invalid records without changing the persisted file.'],
      ['shared/constraints.md','Clients already depend on that response contract.','Previously imported records must be retained.'],
      ['shared/risks.md','Clock drift near expiration boundary','Partial import on rejection'],
      ['shared/risks.md','Clock drift between service nodes can change the result near the expiration boundary.','Writing records incrementally can leave partial data after rejection.'],
      ['shared/risks.md','Synchronize nodes, monitor drift, and retain the risk as active while it remains material.','Check that the original data remains byte-for-byte unchanged on rejection.'],
      ['shared/questions.md','Which clock determines expiration','When may the importer write data'],
      ['shared/questions.md','Which clock determines whether an invitation is expired?','Can valid records from an invalid batch be written?'],
      ['shared/questions.md','D-001 explicitly establishes the service UTC clock as authority.','D-001 requires validating the complete batch before writing.'],
      ['shared/requirements.md','Expired invitation is rejected','Invalid import is rejected'],
      ['shared/requirements.md','An invitation past `expires_at` according to the service UTC clock is rejected without creating participation.','Reject any batch containing a non-string ID without changing existing records.'],
      ['shared/acceptance-criteria.md','Expired invitation is rejected','Invalid import is rejected without changing earlier data'],
      ['shared/acceptance-criteria.md','Ao receber um convite cujo `expires_at` já passou segundo o relógio UTC do serviço, a API rejeita a aceitação com o envelope público de convite expirado e não cria participação.','Given existing data, a batch containing a non-string ID is rejected and the existing file stays byte-for-byte unchanged.'],
    ]){
      const file=path.join(specDir,name);
      const before=await fs.readFile(file,'utf8');
      assert.ok(before.includes(original),`fixture must contain: ${original}`);
      const businessRule=finalQaBusiness
        ? replacement.replace('a non-string ID','a non-integer unit count')
          .replace('without changing existing records','before admitting any rows')
          .replace('Given existing data, a batch containing a non-integer unit count is rejected and the existing file stays byte-for-byte unchanged.',
            'Reject a batch containing non-integer units. For the same catalog account, 7 projected and 3 actual units are reported separately; Actual is 3.')
          .replace(/without changing (?:existing data|the persisted file)/u,'without admitting any rows')
          .replace('preserves the existing file','does not admit partial results')
          .replace('Rejection leaves pre-existing bytes intact.','Rejected input yields no report or imported rows.')
          .replace('Invalid import is rejected without changing earlier data','Reject invalid units and keep projected and actual totals separate')
          .replace('Invalid import is rejected','Reject non-integer units before importing')
          .replace('Existing persisted data stays stable','Reject invalid units before admitting rows')
          .replace('Previously imported records must be retained.','Only valid catalog rows contribute to a report.')
          .replace('The import has a set of existing records.','A catalog account has projected and actual rows.')
          .replace('Partial import on rejection','Incorrect actual total')
          .replace('Writing records incrementally can leave partial data after rejection.','Combining projected and actual rows can inflate the actual total.')
          .replace('Check that the original data remains byte-for-byte unchanged on rejection.','Reject non-integer units and compare the two report totals independently.')
        : replacement;
      const integrationRule=finalQaCompanion&&name==='shared/acceptance-criteria.md'&&replacement.startsWith('Given existing data')
        ? 'The producer contract must be consumed by the client for the same account. The observed units must equal 3.'
        : businessRule;
      await fs.writeFile(file,before.replace(original,integrationRule));
    }
  }

  await fs.writeFile(path.join(root,'src/pay.test.mjs'),staleMode==='none'
    ?'import test from "node:test";import assert from "node:assert/strict";import {pay} from "./pay.mjs";'
      +(pauseFormalCheck?`import fs from "node:fs/promises";import {setTimeout as delay} from "node:timers/promises";
        const control=name=>new URL("../tmp/"+name,import.meta.url);
        test("AC-001",async()=>{if(await fs.stat(control("pause-formal")).catch(()=>null)){
          await fs.appendFile(control("formal-entered"),"entered\\n");
          for(let n=0;n<500;n++){if(await fs.stat(control("release-formal")).catch(()=>null))break;await delay(30);}
          assert.ok(await fs.stat(control("release-formal")));}assert.equal(pay(),"paid");});
      `:'test("AC-001",()=>assert.equal(pay(),"paid"));\n')
    :`import test from "node:test";import fs from "node:fs";test("AC-001",()=>{const file=new URL("./pay.mjs",import.meta.url);${staleMode==='once'?'if(!fs.existsSync(file))':''}fs.appendFileSync(file,"// verifier mutation\\n");});\n`);
  if(byteQaMixed)await fs.appendFile(path.join(root,'src/pay.test.mjs'),
    `\ntest('large original Final QA receipt',()=>{if(process.env.STNL_LARGE_QA_FIXTURE==='1')${emitLargeQa}});\n`);
  if(independentAreas){await fs.mkdir(path.join(root,'other'));await fs.copyFile(path.join(root,'src/pay.test.mjs'),path.join(root,'other/pay.test.mjs'));}
  if(blockedInput){await fs.mkdir(path.join(root,'docs'));await fs.writeFile(path.join(root,'docs/qa.html'),'QA pending\n');}
  if(otherInput) await fs.writeFile(path.join(root,'src/other.txt'),'independent input\n');
  if(finalQaSecond)await fs.writeFile(path.join(root,'src/pay-rules.txt'),'Restricted payment rules.\n');
  if(byteQaSecond)for(const leaf of ['left.json','right.json'])
    await fs.writeFile(path.join(root,'other',leaf),'{"payment":"paid"}\n');
  if(byteQaOnly)for(const leaf of ['left.json','right.json','extra.json'])
    await fs.writeFile(path.join(root,'src',leaf),'{"payment":"paid"}\n');
  const before=await inspectCurrentExecution(specPath);
  const {context}=await resolveCurrentExecutionContext(specPath);
  const artifacts=new Map([...initialArtifacts({form:kind})].filter(([name])=>!single||!name.includes('slice-02')).map(([name,bytes])=>{
    let content=bytes.toString('utf8').replaceAll(REQUIREMENTS,before.requirementsAuthority);
    if(single)content=content.split('\n').filter(line=>!line.includes('| 02 - Verification |')).join('\n')
      .replaceAll('contribution: partial | full owner: slice-02','contribution: complete | full owner: slice-01');
    if(sharedAncestor) {
      const document=missingAncestor?outputRoot+'/report.md':'docs/report.md';
      if(!independentAreas||!name.includes('slice-02'))content=content.replaceAll('- directory: `../../../../src`','- directory: `../../../../src`\n- file: `../../../../'+document+'`');
      content=content.split('\n').map(line=>independentAreas&&!line.includes('| 01 -')?line:
        line.replaceAll('directory: `../../../src`','directory: `../../../src`; file: `../../../'+document+'`')).join('\n');
    }
    if(reportPair)content=content.split('\n').map(line=>line.replaceAll('docs/missing/report.md',
      name.includes('slice-02')||line.includes('| 02 -')?'docs/missing/report-b.md':'docs/missing/report-a.md')).join('\n');
    if(independentAreas){
      if(name.includes('slice-02'))content=content.replaceAll('../../../../src','../../../../other');
      if(name==='plan.md')content=content.split('\n').map(line=>line.includes('| 02 -')?line.replaceAll('../../../src','../../../other'):line).join('\n');
    }
    if(futureLeaf) {
      content=content.replaceAll('- directory: `../../../../src`','- directory: `../../../../src`\n- file: `../../../../optional.mjs`');
      if(name==='plan.md')content=content.replaceAll('directory: `../../../src`','directory: `../../../src`; file: `../../../optional.mjs`');
    }
    if(productRefs || inputTest || finalQaDistinct)content=content.split('\n').map(line=>{
      if(!line.startsWith('- Recipe: '))return line;
      const recipe=JSON.parse(line.slice('- Recipe: '.length));
      if(productRefs)recipe.checks[0].inputs=[{kind:'product',path:
        finalQaSecond&&name.includes('slice-02')?'../../../../other/pay.mjs':'../../../../src/pay.mjs'}];
      if(inputTest)recipe.checks[0].args[1].file.kind='input';
      if(byteQaMixed)recipe.checks.push({...recipe.checks[0],id:'verification-02'});
      if(finalQaCompanion) {
        const first=recipe.checks[0];
        recipe.checks=['reject','read'].map((name,i)=>({...first,id:'verification-0'+(i+1),
          args:[{file:{kind:'product',path:'../../../../src/companion-'+name+'.mjs'}}]}));
      } else if(finalQaDistinct) {
        const first=recipe.checks[0];
        const select=(id,title)=>({...first,id,args:[first.args[0],{literal:'--test-name-pattern='+title},...first.args.slice(1)]});
        recipe.checks=[select('verification-01','rejects_invalid_import'),select('verification-02','accepts_valid_import')];
      }
      return '- Recipe: '+JSON.stringify(recipe);
    }).join('\n');
    if((inputTest||blockedInput) && /^(plans|tasks)\/slice-/u.test(name))content=content.replace('## Existing Inputs\n\n- none\n\n','## Existing Inputs\n\n'+[...(inputTest?['- `../../../../src/pay.test.mjs`']:[]),...(blockedInput?['- `../../../../docs/qa.html`']:[])].join('\n')+'\n\n');
    if(downstreamTestInput && ['plans/slice-02.md','tasks/slice-02.md'].includes(name)) {
      content=content.replace('## Existing Inputs\n\n- none\n\n',
        '## Existing Inputs\n\n- `../../../../src/pay.test.mjs`\n\n').split('\n').map(line=>{
        if(!line.startsWith('- Recipe: '))return line;
        const recipe=JSON.parse(line.slice('- Recipe: '.length));
        recipe.checks[0].args[1].file.kind='input';
        return '- Recipe: '+JSON.stringify(recipe);
      }).join('\n');
    }
    if(otherInput && ['plans/slice-02.md','tasks/slice-02.md'].includes(name)) content=content
      .replace('## Existing Inputs\n\n- none\n\n','## Existing Inputs\n\n- `../../../../src/other.txt`\n\n');
    if(finalQaBusiness)content=content.replaceAll('Pay export prepared.','Reject non-integer units and report 7 projected and 3 actual units separately.')
      .replaceAll('Ship pay.','Import valid catalog rows and do not add projected units to actual units.')
      .replaceAll('Preparing the initial pay execution image.','Preparing the initial catalog execution image.')
      .replaceAll('Global pay execution plan.','Global catalog execution plan.')
      .replaceAll('Prepare the pay export.','Prepare the catalog import and separate totals.')
      .replaceAll('The pay export must be observable by the prepared test.','Reject non-integer units; report 7 projected and 3 actual for the same account.')
      .replaceAll('Implement the pay export.','Implement the synthetic catalog import and report.')
      .replaceAll('Partial pay check exists.','Import checks run; final QA evaluates the separate report totals.')
      .replaceAll('Pay export compiles','Catalog import rejects non-integer units and emits observable totals')
      .replaceAll('Implement the approved pay check','Implement the approved catalog checks');
    else if(finalQa)content=content.replaceAll('Pay export prepared.','Reject invalid batches without changing stored data.')
      .replaceAll('Ship pay.','Reject invalid batch imports without changing stored data.');
    if(finalQa && name==='plan.md')content=content.trimEnd()+'\n'
      +(finalQaSecond
        ?'- Final QA: {"scenario":"TR-001","criterion":"AC-001","slice":"slice-01","check":"verification-01","repairFiles":["src/pay.mjs","src/pay-rules.txt"]}\n'
        :'- Final QA: {"scenario":"TR-001","criterion":"AC-001","slice":"slice-01","check":"verification-01"}\n')
      +(finalQaSecond
        ?(byteQaSecond
          ?'- Final QA: {"scenario":"TR-002","criterion":"AC-001","slice":"slice-02","builtin":"bytes-equal-v1","files":["other/left.json","other/right.json"]}\n'
          :'- Final QA: {"scenario":"TR-002","criterion":"AC-001","slice":"slice-02","check":"verification-01"}\n')
        :finalQaDistinct
         ?'- Final QA: {"scenario":"TR-002","criterion":"AC-001","slice":"slice-01","check":"verification-02"}\n'
         :'- Final QA: {"scenario":"TR-002","criterion":"AC-001","manual":true}\n');
    if(byteQaOnly&&name==='plan.md')content=content.trimEnd()+'\n'
      +'- Final QA: {"scenario":"TR-001","criterion":"AC-001","slice":"slice-01","builtin":"bytes-equal-v1","files":["src/left.json","src/right.json"]}\n'
      +(byteQaMixed
        ?'- Final QA: {"scenario":"TR-002","criterion":"AC-001","slice":"slice-01","check":"verification-01"}\n'
          +'- Final QA: {"scenario":"TR-003","criterion":"AC-001","slice":"slice-01","check":"verification-02"}\n'
        :'- Final QA: {"scenario":"TR-002","criterion":"AC-001","slice":"slice-01","builtin":"bytes-equal-v1","files":["src/left.json","src/extra.json"]}\n');
    if(finalQaCompanion&&name==='plan.md')content+='- Final QA companion: '+JSON.stringify(finalQaCompanion)+'\n';
    return [name,Buffer.from(content)];
  }));
  const projected=projectInitialPreparation({context,requirementsAuthority:before.requirementsAuthority,artifacts});
  const hashes=new Map(projected.artifactHashes.map(item=>[item.path,item.sha256]));
  const decision=(scope,hash,names)=>({scope,decision:'approved',authoritySha256:hash,
    examinedArtifactHashes:[...names].sort().map(name=>({path:name,sha256:hashes.get(name)})),
    evidenceDecisions:[],summary:'Reviewed the exact Initial preparation bytes for the local fixture.'});
  const review={globalReview:decision('set',projected.globalReviewAuthoritySha256,['plan.md','tasks.md']),
    deliveries:projected.deliveries.map(item=>({deliveryId:item.deliveryId,
      review:decision('slice',item.authoritySha256,[`plans/${item.slice}.md`,`tasks/${item.slice}.md`])}))};
  const preparationRoot=path.join(root,'reviewed');
  for(const [name,bytes] of artifacts) {
    const target=path.join(preparationRoot,name);
    await fs.mkdir(path.dirname(target),{recursive:true});
    await fs.writeFile(target,bytes);
  }
  await run('git',['-C',root,'add','.gitignore',path.relative(root,authorityPath),'src/pay.test.mjs',
    ...(independentAreas?['other/pay.test.mjs']:[]),
    ...(otherInput?['src/other.txt']:[]),...(finalQaSecond?['src/pay-rules.txt']:[]),...(byteQaSecond?['other/left.json','other/right.json']:[]),
    ...(byteQaOnly?['src/left.json','src/right.json','src/extra.json']:[])]);
  await run('git',['-C',root,'-c','user.name=Sentinel','-c','user.email=sentinel@example.invalid',
    'commit','-qm','fixture baseline']);
  return {root,specPath,preparationRoot,review};
}
for(const shouldFail of [false,true])
test('benchmark same verifier recovers required reads without replaying the native recipe ('+(shouldFail?'failed':'passed')+' check)',async t=>{
 const benchmark=path.join(repo,'benchmark-temp');
 await fs.mkdir(benchmark,{recursive:true});
 const scratch=await fs.mkdtemp(path.join(benchmark,'offline-verifier-read-'));
 t.after(async()=>{
  const measured=await run('/usr/bin/du',['-sk',scratch]);
  await fs.rm(scratch,{recursive:true,force:false});
  t.diagnostic('Removed owned regenerable fixture: '+measured.stdout.split(/\s+/u)[0]+' KiB; remaining 0 KiB');
 });
 const f=await fixture({kind:'lifecycle',entry:'directory',closeReady:true,single:true,scratchRoot:scratch});
 await installCurrentInitial(f);
 const pristine=await inspectCurrentExecution(f.specPath);
 const home=path.join(scratch,'home'),codexHome=path.join(home,'.codex'),tmpDir=path.join(scratch,'temp'),evidence=path.join(scratch,'evidence');
 for(const dir of [codexHome,tmpDir,evidence])await fs.mkdir(dir,{recursive:true});
 for(const skill of ['stnl-slice-executor','stnl-spec-lifecycle-manager']){
  const dest=path.join(codexHome,'skills',skill,'runtime');
  await fs.mkdir(path.dirname(dest),{recursive:true});
  await fs.cp(path.join(repo,'skills/workflows',skill,'runtime'),dest,{recursive:true});
 }
 const m={workspace:f.root,home,codexHome,tmpDir,evidence,engineRoot:path.join(repo,'benchmarks/sentinel/bench'),
  deadline:Date.now()+30000,profile:{roles:Object.fromEntries(['execute_check','formal_validate','plan_review'].map(r=>[r,{model:'gpt-test',effort:'high'}]))},runnerContract:{path:path.join(f.root,'runner-contract.toml'),sha256:'a'.repeat(64)}};
 const authority={specPath:f.specPath,lifecycle:{exitCode:0,output:{lifecycle_status:'ready'}},current:{exitCode:0,output:pristine}};
 const scope=nativeReceiptScope(m,authority);
 const env={...process.env,CODEX_HOME:codexHome,TMPDIR:tmpDir};
 const prompt=stagePrompt({manifest:m,operation:'EXECUTE_SLICE',authority,nativeScope:scope});
 const [firstAction,command]=prompt.split('\n');
 assert.match(firstAction,/^PRIMEIRO COMANDO DO CONTROLADOR: ABRIR/);
 const runLiteral=()=>run('/bin/sh',['-c',command],{cwd:f.root,env});
 const receipt=JSON.parse((await runLiteral()).stdout);
 assert.deepEqual(receipt,readNativeReceipt(scope));
 const rawReceipt=await fs.readFile(scope.raw);
 await assert.rejects(runLiteral(),/NATIVE_RECEIPT_EXISTS/u);
 assert.deepEqual(await fs.readFile(scope.raw),rawReceipt);
 const handle=JSON.parse(await fs.readFile(receipt.handleFile,'utf8'));
 const agentId='/root/independent-recovery',child='independent-child',childTurn='same-child-turn',parent='coordinator',parentTurn='same-parent-turn';
 const eventsFile=path.join(evidence,'events.jsonl');
 installNativeHandoffAlias(m);
 m.nativeHandoffAlias=true;
 await fs.writeFile(eventsFile,'');
 stageObservedBind(m,scope,eventsFile,parent,Date.now()+30000,1);
 const invoke=(args)=>run(process.execPath,args,{cwd:f.root,env});
 const beforeResume=await resume(handle);
 assert.equal(beforeResume.nextAction,'reserve-dispatch');
 const firstPage=(await invoke(['../native-handoff.mjs','snapshot','artifact','tasks/slice-01.md'])).stdout;
 const artifactHeader=JSON.parse(firstPage.slice(0,firstPage.indexOf('\n')));
 const taskBase=path.join(f.specPath,'execution/tasks');
 assert.equal(artifactHeader.productClaimBase,path.relative(f.root,taskBase).split(path.sep).join('/'));
 const knownPath='../../../../src/pay.mjs';
 assert.notEqual(path.resolve(f.specPath,knownPath),path.join(f.root,'src/pay.mjs'));
 assert.equal(path.resolve(f.root,artifactHeader.productClaimBase,knownPath),path.join(f.root,'src/pay.mjs'));
 assert.deepEqual(await resume(handle),beforeResume);
 await fs.writeFile(path.join(f.root,'src/pay.mjs'),`export const pay=()=>${JSON.stringify(shouldFail?'wrong':'paid')};\n`);
 const dispatch=await reserveDispatch(handle,{responseVariant:'stnl-current-native-judgment-v1'});
 const bound=await bindNative(handle,agentId);

 const events=[];
 const append=async(method,params,context={})=>{
  const event={payload:{method,params},context};events.push(event);
  await fs.appendFile(eventsFile,JSON.stringify(event)+'\n');
 };
 const at={threadId:parent,turnId:parentTurn};
 const childAt={threadId:child,turnId:childTurn};
 const effect=async(label,result,cmd)=>append('item/completed',{...childAt,item:{type:'commandExecution',id:label,
  cwd:f.root,command:cmd,status:'completed',exitCode:0,aggregatedOutput:result}});
 await append('benchmark/dispatch',at,{stage:scope.operation});
 await append('item/completed',{...at,item:{type:'commandExecution',id:'reservation',cwd:f.root,status:'completed',exitCode:0,
  command:`node '${scope.runtime}' reserve-dispatch --handle '${scope.handleFile}' --response-variant stnl-current-native-judgment-v1`,
  aggregatedOutput:JSON.stringify(dispatch)}});
 await append('item/completed',{...at,item:{type:'subAgentActivity',id:'child-start',kind:'started',agentPath:agentId,agentThreadId:child}});
 await append('item/completed',{...at,item:{type:'commandExecution',id:'binding',cwd:f.root,status:'completed',exitCode:0,
  command:`node '${scope.runtime}' bind-native --handle '${scope.handleFile}' --agent-id ${agentId}`,aggregatedOutput:JSON.stringify(bound)}});
 const diagnostic=(...args)=>invoke(['../native-handoff.mjs','observation',...args]);
 const recipe=await invoke([scope.runtime,'verify-native','--origin-file',dispatch.originFile]);
 const measured=JSON.parse(recipe.stdout);
 assert.equal(measured.commands.length,1);
 assert.equal(measured.commands[0].exit,shouldFail?1:0);
 await effect('native-recipe-once',recipe.stdout,'verify-native');
 const observation=measured.observationFile;
 const prior=await fs.readFile(observation);
 assert.equal(JSON.parse(prior).status,'completed');
 const mixed=await run('/bin/sh',['-c','cat shared/requirements.md shared/acceptance-criteria.md; git diff -- src/pay.mjs'],{cwd:f.root,env});
 assert.match(mixed.stderr,/shared\/requirements\.md.*No such file or directory/u);
 assert.match(mixed.stderr,/shared\/acceptance-criteria\.md.*No such file or directory/u);
 await effect('masked-read',mixed.stdout+'\n'+mixed.stderr,'cat shared/requirements.md shared/acceptance-criteria.md; git diff -- src/pay.mjs');
 assert.equal(events.filter(e=>e.payload.params.item?.id==='native-recipe-once').length,1);
 const requestPage=(await invoke(['../native-handoff.mjs','request'])).stdout;
 const requestHeader=JSON.parse(requestPage.slice(0,requestPage.indexOf('\n')));
 const artifact=(...args)=>invoke(['../native-handoff.mjs','artifact',...args]);
 await assert.rejects(artifact('plan.md'),/OBSERVED_ARTIFACT_CATEGORY/u);
 for(const [name,key] of [['plan','plan.md'],['tasks','tasks.md'],['slicePlan','plans/slice-01.md'],['sliceTasks','tasks/slice-01.md']]){
  const command=requestHeader.approvedArtifactCommands?.[name];
  assert.equal(command,'node ../native-handoff.mjs snapshot artifact '+key);
  await effect('corrected-'+name,(await invoke(command.split(' ').slice(1))).stdout,command);
 }
 assert.equal(requestHeader.observationCommand,'node ../native-handoff.mjs observation');
 await assert.rejects(diagnostic('../foreign.json'),/OBSERVED_READ_CURSOR/u);
 const {stdout:diagnosticOutput}=await diagnostic();
 await effect('corrected-diagnostic',diagnosticOutput,requestHeader.observationCommand);
 const diagnosticLines=diagnosticOutput.trimEnd().split('\n');
 const diagnosticHeader=JSON.parse(diagnosticLines.shift());
 const checks=JSON.parse(diagnosticLines.join('\n')).checks;
 assert.equal(diagnosticHeader.nextCommand,null);
 assert.deepEqual(checks,JSON.parse(prior).checks.map(({exit,stdout,stderr})=>({exit,stdout,stderr})));
 if(shouldFail)assert.match(checks[0].stdout,/not ok|AssertionError/u);
 else assert.equal(checks[0].exit,0);
 const observedValue=JSON.parse(prior);
 observedValue.binding.agentId='/root/not-the-verifier';
 await fs.writeFile(observation,JSON.stringify(observedValue));
 await assert.rejects(diagnostic(),/OBSERVED_RECIPE_BINDING/u);
 await fs.writeFile(observation,prior);
 for(const [category,name] of [['requirements','requirements.md'],['acceptance_criteria','acceptance-criteria.md']]){
  const {stdout}=await artifact(category);
  await effect('corrected-'+category,stdout,'node ../native-handoff.mjs artifact '+category);
  const split=stdout.indexOf('\n'),page=JSON.parse(stdout.slice(0,split));
  const expected=await fs.readFile(path.join(f.specPath,'shared',name));
  assert.equal(page.nextCommand,null);
  assert.equal(page.sha256,createHash('sha256').update(expected).digest('hex'));
  assert.deepEqual(Buffer.from(stdout.slice(split+1,-1)),expected);
 }
 assert.match(requestHeader.artifactRecoveryInstruction,/Leia cada fonte obrigatória até nextCommand=null antes do parecer/u);
 assert.match(requestHeader.artifactRecoveryInstruction,/corrija só a leitura na mesma autoridade e no mesmo turno/u);
 assert.match(requestHeader.artifactRecoveryInstruction,/não repita verify-native nem abra outro verificador/u);
 await assert.rejects(artifact('../shared/requirements.md'),/OBSERVED_ARTIFACT_CATEGORY/u);
 await assert.rejects(artifact('foreigner'),/OBSERVED_ARTIFACT_NOT_INDEXED/u);
 const rejected=path.join(f.specPath,'shared/requirements.md'),original=await fs.readFile(rejected);
 await fs.appendFile(rejected,'\nchanged after admission\n');
 await assert.rejects(artifact('requirements'),/OBSERVED_ARTIFACT_AUTHORITY/u);
 await fs.writeFile(rejected,original);
 const opened=await resume(handle);
 assert.equal(opened.agentId,bound.agentId);
 assert.equal(opened.captureSource,'observation');
 assert.deepEqual(await fs.readFile(observation),prior);
 const owner=JSON.parse(prior).owner;
 assert.equal(owner.operationAttemptId,pristine.normalHandoff.operationAttemptId??dispatch.owner.operationAttemptId);
 assert.equal(owner.deliveryId,pristine.normalHandoff.deliveryId);
 assert.equal(events.filter(e=>e.payload.params.item?.id==='native-recipe-once').length,1);
 assert.ok(events.filter(e=>e.payload.params.item?.id?.startsWith('corrected-')).every(e=>
  e.payload.params.threadId===childAt.threadId&&e.payload.params.turnId===childAt.turnId));
 assert.deepEqual((await fs.readdir(path.dirname(observation))).filter(n=>n.endsWith('.observation.json')),['round-1.observation.json']);

 // The provider events are simulated; capture and publication use the real controller.
 // Negative read outcomes never grant a verdict: the fixture's separate independent outcome follows the read.
 const expectedStatus=shouldFail?'TESTS_FAIL':'TESTS_PASS';
 const {head,...result}=initialPayload(1,expectedStatus);
 const text=JSON.stringify({format:'stnl-current-native-judgment-v1',result:{...result,commands:measured.commands}});
 await append('item/completed',{...childAt,item:{type:'agentMessage',id:'only-verdict',phase:'final_answer',text}});
 await append('turn/completed',{threadId:child,turn:{id:childTurn,status:'completed'}});
 await append('item/completed',{...at,item:{type:'subAgentActivity',id:'child-end',kind:'completed',agentPath:agentId,agentThreadId:child}});
 await assert.rejects(artifact('requirements'),/OBSERVED_READ_ENDED/u);
 await assert.rejects(diagnostic(),/OBSERVED_READ_ENDED/u);
 const captured=JSON.parse((await invoke(['../native-handoff.mjs','capture'])).stdout);
 assert.equal(captured.status,expectedStatus);
 if(shouldFail)assert.equal((await resume(handle)).nextAction,'reserve-dispatch');
 else {
  assert.equal((await publish(handle)).publication,'confirmed');
  assert.equal((await inspectCurrentExecution(f.specPath)).normalHandoff.operation,'VALIDATE_SLICE');
 }
 assert.deepEqual(await fs.readFile(observation),prior);
});

async function reserved(f,responseVariant) {
  const image=await inspectCurrentExecution(f.specPath);
  const started=await begin({specPath:f.specPath,slice:image.normalHandoff.slice,
    expectedActivationId:image.activationId,operation:'EXECUTE_SLICE'});
  const dispatch=await reserveDispatch(started.handle,responseVariant?{responseVariant}:undefined);
  return {started,dispatch};
}

for(const editBeforeReserve of [true,false])
test(`Initial shared review input is frozen at reservation (${editBeforeReserve?'edit before reserve':'edit after reserve'})`,async t=>{
  const scratch=path.join(repo,'benchmark-temp');
  await fs.mkdir(scratch,{recursive:true});
  const f=await fixture({downstreamTestInput:true,scratchRoot:scratch});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const pristine=await inspectCurrentExecution(f.specPath);
  const scope={workspace:f.root,root:f.root,runtime:operationCli,spec:f.specPath,activationId:pristine.activationId,
    operation:pristine.normalHandoff.operation,slice:pristine.normalHandoff.slice,deliveryId:pristine.normalHandoff.deliveryId,
    raw:path.join(f.root,'begin.raw'),handleFile:path.join(f.root,'begin.handle.json')};
  const receipt=beginWithReceipt(scope);
  assert.deepEqual(readNativeReceipt(scope),receipt);
  assert.throws(()=>beginWithReceipt(scope),/NATIVE_RECEIPT_EXISTS/);
  const started={handle:JSON.parse(await fs.readFile(receipt.handleFile,'utf8'))};
  assert.equal((await resume(started.handle)).nextAction,'reserve-dispatch');
  const edit=async()=>{
    await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
    await fs.appendFile(path.join(f.root,'src/pay.test.mjs'),'// selected output and next delivery input\n');
  };
  if(editBeforeReserve)await edit();
  const dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  if(!editBeforeReserve)await edit();
  const agentId='mechanical-initial-shared-input';
  await bindNative(started.handle,agentId);
  if(!editBeforeReserve){
    await assert.rejects(verifyNative(dispatch.originFile),error=>error.code==='EVIDENCE_STALE'
      && /another Initial delivery changed outside selected output: src\/pay\.test\.mjs/u.test(error.message));
    await assert.rejects(fs.lstat(path.join(path.dirname(dispatch.originFile),'round-1.receipt.json')),
      error=>error.code==='ENOENT');
    return;
  }
  const measured=await verifyNative(dispatch.originFile);
  const request=JSON.parse(await fs.readFile(dispatch.requestFile,'utf8'));
  assert.equal(request.format,'stnl-current-initial-dispatch-v1');
  assert.equal(request.round,1);
  assert.equal(request.previousCheck,null);
  assert.equal(request.owner.deliveryId,pristine.normalHandoff.deliveryId);
  assert.equal(request.authority.delivery.deliveryId,request.owner.deliveryId);
  assert.equal(pristine.deliveries.find(d=>d.deliveryId===request.owner.deliveryId).evidenceSha256,null);
  await assert.rejects(inspectEvidence({originFile:dispatch.originFile,deliveryId:request.owner.deliveryId}),error=>
    error.code==='EVIDENCE_SELECTION_NOT_FOUND'&&error.message==='selected delivery has no current evidence');
  await assert.rejects(inspectEvidence({originFile:dispatch.originFile,deliveryId:started.handle.operationId}),error=>
    error.code==='OWNER_MISMATCH');
  const {head,...result}=initialPayload(1);
  const response=path.join(f.root,'tool-result.json');
  const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result:{...result,commands:measured.commands}});
  await fs.writeFile(response,JSON.stringify({agentId,status:'completed',finalResponse}));
  await captureNative(started.handle,response);
  assert.equal((await publish(started.handle)).publication,'confirmed');
  const after=await inspectCurrentExecution(f.specPath);
  assert.equal(after.deliveries[0].auxiliaryStatus,'TESTS_PASS');
  assert.equal((await inspectEvidence({specPath:f.specPath,deliveryId:request.owner.deliveryId})).evidenceSha256,after.deliveries[0].evidenceSha256);
  assert.equal(after.normalHandoff.operation,'VALIDATE_SLICE');
  const prior=await bConclude(f,'VALIDATE_SLICE');
  assert.equal(prior.image.inspection.deliveries[0].formalStatus,'PASS');
  assert.equal(prior.image.inspection.normalHandoff.slice,'slice-02');
  await bConclude(f,'EXECUTE_SLICE',{slice:'slice-02',editBeforeReserve:true,
    edit:()=>fs.writeFile(path.join(f.root,'src/second.mjs'),'export const second=true;\n')});
  const completed=await bConclude(f,'VALIDATE_SLICE',{slice:'slice-02',terminal:true});
  assert.equal(completed.image.inspection.state,'COMPLETE');
  assert.deepEqual(completed.image.inspection.deliveries.map(delivery=>delivery.formalStatus),['PASS','PASS']);
});

test('EC-1 launches one native turn and verify-native waits for its immediate authenticated bind',async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
  const live=verifyNative(dispatch.originFile);
  // Allow verifyNative to enter its unbound wait, then let the original parent bind.
  await new Promise(resolve=>setTimeout(resolve,150));
  await bindNative(started.handle,'one-native-turn');
  assert.ok((await live).commands.length);
  assert.equal((await resume(started.handle)).captureSource,'observation');
});

test('absolute native bind wait accepts a late matching bind without a second check',async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const image=await inspectCurrentExecution(f.specPath);
  const started=await begin({specPath:f.specPath,slice:image.normalHandoff.slice,
    expectedActivationId:image.activationId,operation:'EXECUTE_SLICE'});
  const handleFile=path.join(f.root,'tmp','bench-native-activation-d37a-4d39-delivery.handle.json');
  await fs.writeFile(handleFile,JSON.stringify(started.handle));
  const dispatch=JSON.parse((await run(process.execPath,[operationCli,'reserve-dispatch','--handle',handleFile,
    '--response-variant','stnl-current-native-judgment-v1'],{cwd:f.root})).stdout);
  const until=Date.now()+3000,verification=path.join(path.dirname(dispatch.originFile),'round-1.verification.json');
  assert.equal(dispatch.phase,'dispatch-reserved');
  assert.ok(dispatch.verifyNativeCommand.includes(dispatch.originFile));
  const wrongOrigin=path.join(path.dirname(dispatch.originFile)+'-mistyped',path.basename(dispatch.originFile));
  await assert.rejects(run(process.execPath,[operationCli,'verify-native','--origin-file',wrongOrigin,
    '--bind-wait-until',String(until)],{cwd:f.root}),e=>JSON.parse(e.stdout).code==='ENOENT');
  await assert.rejects(fs.lstat(verification),error=>error.code==='ENOENT');
  const processResult=run('/bin/sh',['-c',dispatch.verifyNativeCommand+' --bind-wait-until '+until],{cwd:f.root});
  await new Promise(resolve=>setTimeout(resolve,300));
  await assert.rejects(fs.lstat(verification),error=>error.code==='ENOENT');
  const agentId='first-verify-after-late-bind';
  const bindArgs=['bind-native','--handle',handleFile.replace('-d37a-4d39',''),'--agent-id',agentId];
  await assert.rejects(run(process.execPath,[operationCli,...bindArgs],{cwd:f.root}),e=>JSON.parse(e.stdout).code==='ENOENT');
  await assert.rejects(fs.lstat(verification),e=>e.code==='ENOENT');
  // The benchmark-supplied literal bind reuses the actual handle and same verifier.
  const command=nativeBindPrompt({runtime:operationCli,handleFile}).trimEnd().split('\n').at(-1)
    .replace("'CAMINHO_EXATO_DO_AGENTE'", "'"+agentId+"'");
  const bound=JSON.parse((await run('/bin/sh',['-c',command],{cwd:f.root})).stdout);
  assert.equal(bound.phase,'running');
  assert.equal(bound.originFile,dispatch.originFile);
  const result=JSON.parse((await processResult).stdout);
  assert.equal(result.status,'completed');
  assert.equal(result.agentId,'first-verify-after-late-bind');
  assert.ok(result.commands.length);
  assert.equal((await resume(started.handle)).captureSource,'observation');
});

test('expired native bind wait cannot start a recipe, even after the exact late bind',async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
  const until=Date.now()+250;
  await assert.rejects(verifyNative(dispatch.originFile,{bindWaitUntil:until}),error=>
    error.code==='OWNER_UNCERTAIN'&&error.message.includes('authorized wait deadline'));
  await bindNative(started.handle,'bound-after-pending-deadline');
  await assert.rejects(verifyNative(dispatch.originFile,{bindWaitUntil:until}),error=>error.code==='OWNER_UNCERTAIN');
  await assert.rejects(verifyNative(dispatch.originFile,{bindWaitUntil:Number.NaN}),error=>error.code==='INVALID_ARGUMENTS');
  await assert.rejects(fs.lstat(path.join(path.dirname(dispatch.originFile),'round-1.verification.json')),error=>error.code==='ENOENT');
  assert.equal((await resume(started.handle)).captureSource,null);
});

test('invalid positional request is rejected before native verification and the correct argv runs the sole check',async t=>{
 const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));await installCurrentInitial(f);
 const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
 await bindNative(started.handle,'exact-argv');
 const opts={cwd:f.root},args=[operationCli,'verify-native','--origin-file',dispatch.originFile,'--bind-wait-until',String(Date.now()+5000)];
 await assert.rejects(run(process.execPath,[...args,dispatch.requestFile],opts),error=>{
  const output=JSON.parse(error.stdout||error.stderr);
  return output.code==='INVALID_ARGUMENTS'&&output.reason.includes('positional argument');
 });
 assert.equal((await resume(started.handle)).captureSource,null);
 await assert.rejects(fs.lstat(path.join(path.dirname(dispatch.originFile),'round-1.verification.json')),{code:'ENOENT'});
 const result=JSON.parse((await run(process.execPath,args,opts)).stdout);
 assert.equal(result.status,'completed');assert.equal(result.agentId,'exact-argv');assert.equal(result.commands.length,1);
 assert.equal((await resume(started.handle)).captureSource,'observation');
});

test('EC-1 EXECUTE generic inspection does not prove a different owner or replace native observation',async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
  const agentId='blocked-before-verification';
  await bindNative(started.handle,agentId);
  const origin=JSON.parse(await fs.readFile(dispatch.originFile,'utf8'));
  assert.equal(origin.requestSha256,dispatch.requestSha256);
  assert.equal(origin.requestSha256,digest(await fs.readFile(dispatch.requestFile)));
  await assert.rejects(captureCurrentExecution(f.specPath),error=>error.code==='OWNER_UNCERTAIN');
  const toolResult=path.join(f.root,'blocked-tool-result.json');
  const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result:{status:'BLOCKED'}});
  await fs.writeFile(toolResult,JSON.stringify({agentId,status:'completed',finalResponse})+'\n');
  await assert.rejects(captureNative(started.handle,toolResult),
    error=>error.code==='ENOENT'&&/round-1\.observation\.json/u.test(error.message));
  const waiting=await resume(started.handle);
  assert.equal(waiting.nextAction,'await-same-agent');
  assert.equal(waiting.captureSource,null);
});

test('EC-1 EXECUTE preserves stale evidence, then retries the same owner without treating stale as a verdict',async t=>{
  const f=await fixture({single:true,staleMode:'once'});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const {started,dispatch:first}=await reserved(f,'stnl-current-native-judgment-v1');
  const owner=JSON.parse(await fs.readFile(first.originFile,'utf8')).owner;
  await bindNative(started.handle,'stale-execute-first-agent');
  await assert.rejects(()=>verifyNative(first.originFile),error=>error.code==='EVIDENCE_STALE');
  const operationRoot=path.dirname(first.originFile);
  const divergence=JSON.parse(await fs.readFile(path.join(operationRoot,'round-1.divergence.json'),'utf8'));
  assert.equal(divergence.diagnostic,'EVIDENCE_STALE');
  assert.equal(divergence.owner.operationAttemptId,owner.operationAttemptId);
  assert.ok(divergence.diff.some(item=>item.path==='src/pay.mjs'));
  const divergent=await resume(started.handle);
  assert.equal(divergent.nextAction,'await-same-agent');
  assert.equal(divergent.captureSource,'divergence');
  await assert.rejects(begin({specPath:f.specPath,slice:owner.slice,operation:'EXECUTE_SLICE',
    expectedActivationId:owner.originActivationId}),error=>['OWNER_ACTIVE','OWNER_UNCERTAIN'].includes(error.code));
  const foreign=path.join(f.root,'foreign-tool.json');
  await fs.writeFile(foreign,JSON.stringify({agentId:'foreign-agent',status:'completed',finalResponse:'untrusted'})+'\n');
  await assert.rejects(()=>captureNative(started.handle,foreign),error=>error.code==='OWNER_MISMATCH');
  const concluded=path.join(f.root,'stale-tool.json');
  await fs.writeFile(concluded,JSON.stringify({agentId:'stale-execute-first-agent',status:'completed',finalResponse:'untrusted'})+'\n');
  const staleCapture=await captureNative(started.handle,concluded);
  assert.equal(staleCapture.captureClass,'verification-divergence');
  assert.equal(staleCapture.status,null);
  assert.equal((await resume(started.handle)).nextAction,'reserve-dispatch');
  const receipt=JSON.parse(await fs.readFile(path.join(operationRoot,'round-1.receipt.json'),'utf8'));
  assert.equal(receipt.status,'RUNNER_RESULT_BLOCKED');
  assert.equal(receipt.semanticResponseStatus,null);
  assert.equal(receipt.verification.status,'stale');

  const second=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  const secondOrigin=JSON.parse(await fs.readFile(second.originFile,'utf8'));
  assert.equal(second.round,2);
  assert.equal(secondOrigin.owner.operationAttemptId,owner.operationAttemptId);
  assert.equal(secondOrigin.admission.reservedActivation.activeAttempt.operationAttemptId,owner.operationAttemptId);
  await bindNative(started.handle,'stale-execute-second-agent');
  const measured=await verifyNative(second.originFile);
  const {head,...result}=initialPayload(2,'TESTS_PASS');
  result.commands=measured.commands;result.automaticCheckRound='2/5';
  const response=path.join(f.root,'second-tool.json');
  await fs.writeFile(response,JSON.stringify({agentId:'stale-execute-second-agent',status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})})+'\n');
  assert.equal((await captureNative(started.handle,response)).status,'TESTS_PASS');
  assert.equal((await resume(started.handle)).nextAction,'publish');
  const published=await publish(started.handle);
  assert.equal(published.publication,'confirmed');
  const image=await captureCurrentExecution(f.specPath);
  const continuity=JSON.parse(Buffer.from(image.files.get('continuity.json')));
  const current=continuity.deliveries.find(item=>item.deliveryId===owner.deliveryId);
  const bundle=JSON.parse(Buffer.from(image.files.get(current.evidence.path)));
  assert.equal(bundle.implementation.length,1,'stale invocation must not become an implementation check');
  assert.equal(bundle.support.length,1);
  assert.equal(bundle.support[0].diagnostic,'EVIDENCE_STALE');
  assert.equal(bundle.support[0].consumedInvocations,1);
  assert.equal(current.counters.implementationChecks,1,'only the completed verification consumes a check record');
});

test('EC-1 EXECUTE stale recovery blocks at the existing five-invocation limit',async t=>{
  const f=await fixture({single:true,staleMode:'always'});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const {started,dispatch:first}=await reserved(f,'stnl-current-native-judgment-v1');
  const owner=JSON.parse(await fs.readFile(first.originFile,'utf8')).owner;
  let dispatch=first;
  for(let round=1;round<=5;round++) {
    const agentId=`stale-limit-${round}`;await bindNative(started.handle,agentId);
    await assert.rejects(()=>verifyNative(dispatch.originFile),error=>error.code==='EVIDENCE_STALE');
    const staleFile=path.join(f.root,`stale-limit-tool-${round}.json`);
    await fs.writeFile(staleFile,JSON.stringify({agentId,status:'completed',finalResponse:'untrusted'})+'\n');
    assert.equal((await captureNative(started.handle,staleFile)).status,null);
    assert.equal((await resume(started.handle)).nextAction,round<5?'reserve-dispatch':'stop-and-diagnose');
    if(round<5) {
      const next=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
      assert.equal(next.round,round+1);
      const nextOrigin=JSON.parse(await fs.readFile(next.originFile,'utf8'));
      assert.equal(nextOrigin.owner.operationAttemptId,owner.operationAttemptId);
      dispatch=next;
    } else await assert.rejects(()=>reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'}),
      error=>error.code==='OWNER_UNCERTAIN');
  }
});

for(const skill of ['stnl-slice-executor','stnl-slice-quality-manager'])test(`B-T15 ${skill} CLI refuses ambiguous arguments before any effect`,async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));await installCurrentInitial(f);
  const image=await captureCurrentExecution(f.specPath),cli=path.resolve('skills/workflows',skill,'runtime/execution-current-operation.mjs');
  const handle=path.join(f.root,'must-not-read.json');
  const base=['begin','--spec-path',f.specPath,'--slice','slice-01','--expected-activation-id',image.inspection.activationId];
  const before=await captureExecutionTree(f.root);
  for(const args of [
    [...base,'--operation','EXECUTE_SLICE','--termnial'],base,
    [...base,'--operation','EXECUTE_SLICE','--operation','VALIDATE_SLICE'],
    [...base,'--operation'],[...base,'--operation','EXECUTE_SLICE','extra'],
    ['reserve-dispatch','--handle',handle,'--terminal','false'],
    ['reserve-dispatch','--handle',handle,'--termnial'],
    ['resume','--handle',handle,'--handle',handle],['resume','--handle','--terminal'],
    ['normalize','--handle',handle,'--spec-path',f.specPath]
  ]) {
    const result=await run(process.execPath,[cli,...args]).then(value=>({...value,code:0}),error=>error);
    assert.equal(result.code,1,JSON.stringify(args));
    assert.equal(JSON.parse(result.stdout).code,'INVALID_ARGUMENTS',JSON.stringify(args));
    assert.deepEqual(await captureExecutionTree(f.root),before,'invalid CLI must not reserve or mutate');
  }
  const admitted=JSON.parse((await run(process.execPath,[cli,...base,'--operation','EXECUTE_SLICE'])).stdout);
  assert.equal(admitted.owner.operation,'EXECUTE_SLICE');assert.equal(admitted.owner.originActivationId,image.inspection.activationId);
  await fs.writeFile(handle,JSON.stringify(admitted.handle));
  const dispatch=JSON.parse((await run(process.execPath,[cli,'reserve-dispatch','--handle',handle,
    '--response-variant','stnl-current-native-judgment-v1'])).stdout);
  const request=JSON.parse(await fs.readFile(dispatch.requestFile));assert.equal(Object.hasOwn(request,'terminal'),false);
});

test('owned formal launch proves pre-dispatch and permits only one provider intent',async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  const approved=await inspectCurrentExecution(f.specPath);
  const {handle}=await begin({specPath:f.specPath,slice:'slice-01',operation:'VALIDATE_SLICE',expectedActivationId:approved.activationId});
  const contractSha256='sha256:'+'a'.repeat(64), opts={contractSha256};
  const owned=()=>ownedFormalInitialDispatch(handle,opts);
  assert.deepEqual(await owned(),{state:'reserve-owned-initial'});
  await assert.rejects(ownedFormalInitialDispatch({...handle,ownershipToken:'foreign'},opts),{code:'OWNER_MISMATCH'});
  const dispatch=await reserveDispatch(handle,{responseVariant:'stnl-current-native-judgment-v1',ownedLaunchContractSha256:contractSha256});
  const bytes=await fs.readFile(dispatch.originFile);
  assert.equal((await owned()).state,'resume-owned-before-send');
  assert.equal((await resume(handle)).nextAction,'resume-owned-launch');
  assert.deepEqual(await owned(),await owned());
  assert.deepEqual(await fs.readFile(dispatch.originFile),bytes);
  await assert.rejects(bindNative(handle,'legacy-agent'),{code:'OWNER_UNCERTAIN'});
  await assert.rejects(ownedFormalInitialDispatch(handle,{contractSha256:'sha256:'+'b'.repeat(64)}),{code:'OWNER_MISMATCH'});
  const {workspace}=await resolveCurrentExecutionContext(f.specPath);
  const {withExecutionPublicationLock}=await import('../skills/workflows/stnl-slice-executor/runtime/execution-publication.mjs');
  await withExecutionPublicationLock(workspace,async()=>{
    await assert.rejects(ownedFormalInitialDispatch(handle,{...opts,claim:true}),/lock already exists/u);
  });
  const p=path.join(f.root,'src/pay.mjs'),prior=await fs.readFile(p);
  await fs.appendFile(p,'// Work changed beyond the reservation\n');
  await assert.rejects(ownedFormalInitialDispatch(handle,{...opts,claim:true}),e=>e.code==='EVIDENCE_STALE'||e.code==='STALE_BASE');
  await fs.writeFile(p,prior);
  const claim=()=>ownedFormalInitialDispatch(handle,{...opts,claim:true});
  const concurrent=await Promise.allSettled([claim(),claim()]);
  assert.equal(concurrent.filter(r=>r.status==='fulfilled'&&r.value.mayDispatch).length,1);
  assert.deepEqual(await claim(),{state:'provider-request-uncertain',mayDispatch:false});
  assert.deepEqual(await owned(),await claim());
  assert.equal((await resume(handle)).phase,'owned-dispatch-uncertain');
  assert.equal((await resume(handle)).nextAction,'stop-and-diagnose');
  assert.deepEqual(await fs.readFile(dispatch.originFile),bytes);
  await assert.rejects(bindNative(handle,'legacy-agent'),{code:'OWNER_UNCERTAIN'});
  await assert.rejects(reserveDispatch(handle,{responseVariant:'stnl-current-native-judgment-v1'}),{code:'OWNER_UNCERTAIN'});
});

test('owned launcher cannot adopt a legacy reservation as never sent',async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  const approved=await inspectCurrentExecution(f.specPath);
  const {handle}=await begin({specPath:f.specPath,slice:'slice-01',operation:'VALIDATE_SLICE',expectedActivationId:approved.activationId});
  await reserveDispatch(handle,{responseVariant:'stnl-current-native-judgment-v1'});
  assert.deepEqual(await ownedFormalInitialDispatch(handle,{claim:true,contractSha256:'sha256:'+'a'.repeat(64)}),
    {state:'owner-not-registered-for-optional-launch',mayDispatch:false});
  assert.equal((await bindNative(handle,'ordinary-native-agent')).phase,'running');
});

test('an interrupted formal bind finishes only the original agent and never repeats dispatch',async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  const {handle}=await begin({specPath:f.specPath,slice:'slice-01',operation:'VALIDATE_SLICE',
    expectedActivationId:(await inspectCurrentExecution(f.specPath)).activationId});
  assert.equal((await resume(handle)).nextAction,'reserve-dispatch');
  const dispatch=await reserveDispatch(handle,{responseVariant:'stnl-current-native-judgment-v1'});
  const agent='/root/original-reviewed-check';
  await assert.rejects(bindNative(handle,agent,{checkpoint:stage=>{
    if(stage==='native-claim-written')throw Object.assign(Error('controlled bind journal write failure'),{code:'EACCES'});
  }}),{code:'EACCES'});
  const dir=path.dirname(dispatch.originFile);
  const claim=path.join(dir,'round-1.claim.json'),agentFile=path.join(dir,'round-1.agent.json');
  const readProof=async()=>Promise.all([agentFile,claim].map(async file=>({bytes:await fs.readFile(file),ino:(await fs.stat(file)).ino})));
  const proof=await readProof();
  const state=await resume(handle);
  assert.equal(state.phase,'dispatch-reserved');
  assert.equal(state.agentId,agent);
  assert.equal(state.round,1);
  await assert.rejects(reserveDispatch(handle,{responseVariant:'stnl-current-native-judgment-v1'}));
  await assert.rejects(bindNative(handle,'/root/replacement'),{code:'OWNER_MISMATCH'});
  await assert.rejects(fs.stat(path.join(dir,'round-1.verification.json')),{code:'ENOENT'});
  await fs.rename(claim,claim+'.hold');
  assert.equal((await resume(handle)).nextAction,'stop-and-diagnose');
  await assert.rejects(bindNative(handle,agent),{code:'OWNER_UNCERTAIN'});
  await fs.rename(claim+'.hold',claim);
  const {context}=await resolveCurrentExecutionContext(f.specPath);
  await assert.rejects(bindNative(handle,agent,{providerBinding:{parentThreadId:'new',parentTurnId:'new1',
    agentThreadId:'new-child',childTurnId:'new-c1',agentPath:agent,cwd:context.productRoot}}),{code:'OWNER_MISMATCH'});
  const result=await bindNative(handle,agent);
  assert.equal(result.recovery,'original-native-bind');
  assert.equal(result.nextAction,'await-same-agent');
  assert.deepEqual(await readProof(),proof);
  assert.equal((await resume(handle)).agentId,agent);
  await assert.rejects(bindNative(handle,agent),{code:'OWNER_UNCERTAIN'});
  assert.equal((await verifyNative(dispatch.originFile)).status,'completed');
  assert.ok((await fs.readdir(dir)).every(name=>!name.startsWith('round-2.')));
});

test('hard-killed bind retakes only the matching dead common lease without replay',async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  const {handle}=await begin({specPath:f.specPath,slice:'slice-01',operation:'VALIDATE_SLICE',
    expectedActivationId:(await inspectCurrentExecution(f.specPath)).activationId});
  const dispatch=await reserveDispatch(handle,{responseVariant:'stnl-current-native-judgment-v1'});
  const agent='/root/original-dead-publisher-fixture';
  const marker=path.join(f.root,'tmp','bind-checkpoint-ready');
  const handleFile=path.join(f.root,'tmp','bind-recovery-handle.json');
  await fs.writeFile(handleFile,JSON.stringify(handle));
  const script='import fs from "node:fs/promises"; import {bindNative} from '+JSON.stringify(operationCli)
    +'; await bindNative(JSON.parse(process.argv[1]),process.argv[2],{checkpoint:async phase=>{if(phase==="native-claim-written"){'
    +'await fs.writeFile(process.argv[3],"ready"); await new Promise(resolve=>setTimeout(resolve,30000));}}});';
  const child=execFile(process.execPath,['--input-type=module','-e',script,JSON.stringify(handle),agent,marker]);
  t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');});
  const exit=new Promise((resolve,reject)=>{child.once('exit',(code,signal)=>resolve({code,signal}));child.once('error',reject);});
  await Promise.race([(async()=>{for(let n=0;n<300;n++){
    if(await fs.readFile(marker,'utf8').catch(e=>{if(e.code==='ENOENT')return null;throw e;})==='ready')return;
    await new Promise(resolve=>setTimeout(resolve,25));
  }throw Error('bind failed to reach exact checkpoint');})(),exit.then(result=>{throw Error('bind exited early: '+JSON.stringify(result));})]);
  await assert.rejects(bindNative(handle,agent),/common lease recovery owner is alive/u);
  const opRoot=path.dirname(dispatch.originFile);
  const lease=JSON.parse(await fs.readFile(path.join(opRoot,'owner.json'))).commonLease.lockPath;
  const leaseBytes=await fs.readFile(lease),leaseInode=(await fs.stat(lease)).ino;
  child.kill('SIGKILL');
  assert.deepEqual(await exit,{code:null,signal:'SIGKILL'});
  await assert.rejects(bindNative(handle,'/root/stand-in'),/not the recorded owner/u);
  const requestBytes=await fs.readFile(dispatch.requestFile);
  await fs.appendFile(dispatch.requestFile,' ');
  await assert.rejects(bindNative(handle,agent),{code:'OWNER_MISMATCH'});
  assert.deepEqual(await fs.readFile(lease),leaseBytes);
  assert.equal((await fs.stat(lease)).ino,leaseInode);
  assert.equal((await fs.stat(lease)).nlink,1);
  await fs.writeFile(dispatch.requestFile,requestBytes);
  const agentFile=path.join(opRoot,'round-1.agent.json');
  const actorInode=(await fs.stat(agentFile)).ino;
  const result=await run(process.execPath,[operationCli,'bind-native','--handle',handleFile,'--agent-id',agent]);
  assert.equal(JSON.parse(result.stdout).recovery,'original-native-bind');
  assert.equal((await fs.stat(agentFile)).ino,actorInode);
  await assert.rejects(fs.stat(lease),{code:'ENOENT'});
  assert.equal((await resume(handle)).agentId,agent);
  const proof=path.join(opRoot,'round-1.verification.json');
  await assert.rejects(fs.stat(proof),{code:'ENOENT'});
  assert.equal((await verifyNative(dispatch.originFile)).status,'completed');
  assert.ok((await fs.readdir(opRoot)).every(name=>!name.startsWith('round-2.')));
});

test('abandoned formal verifier diagnosis preserves receipts and only routes the original result',async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  const prior=await inspectCurrentExecution(f.specPath);
  const {handle}=await begin({specPath:f.specPath,slice:'slice-01',operation:'VALIDATE_SLICE',expectedActivationId:prior.activationId});
  const dispatch=await reserveDispatch(handle,{responseVariant:'stnl-current-native-judgment-v1'});
  const agentId='/root/formal-recovery-probe';
  const {context:{productRoot:cwd}}=await resolveCurrentExecutionContext(f.specPath);
  const providerBinding={parentThreadId:'native-parent',parentTurnId:'parent-turn',agentThreadId:'native-reviewer',
    childTurnId:'review-turn',agentPath:agentId,cwd};
  const operation={agentId,round:1,dispatchId:dispatch.dispatchId,
    operationAttemptId:JSON.parse(await fs.readFile(dispatch.originFile,'utf8')).owner.operationAttemptId,cwd};
  await bindNative(handle,agentId,{providerBinding});
  assert.equal((await resume(handle,{agentProbe:{agentId,round:1,status:'live'}})).nextAction,'await-same-agent');
  const missing=await resume(handle,{agentProbe:{agentId,round:1,status:'unreachable'}});
  assert.equal(missing.phase,'native-diagnosis-required');
  assert.equal(missing.mayReplay,false);
  assert.equal(missing.captureSource,null);
  assert.deepEqual(missing.evidence,{state:'not-observed',verdict:'not-captured',mayReplay:false});
  const measured=await verifyNative(dispatch.originFile);
  const root=path.dirname(dispatch.originFile);
  const before=await Promise.all((await fs.readdir(root)).sort().map(async name=>[name,await fs.readFile(path.join(root,name))]));
  const handleFile=path.join(f.root,'probe-handle.json');
  const probeFile=path.join(f.root,'probe.json');
  await fs.writeFile(handleFile,JSON.stringify(handle));
  for(const [status,nextAction] of [['live','await-same-agent'],['unreachable','stop-and-diagnose'],
    ['ended-without-verdict','stop-and-diagnose'],['verdict-available','capture-native']]) {
    await fs.writeFile(probeFile,JSON.stringify({agentId,round:1,status}));
    const {stdout}=await run(process.execPath,[operationCli,'resume','--handle',handleFile,'--agent-probe-file',probeFile]);
    const advisory=JSON.parse(stdout);
    assert.equal(advisory.nextAction,nextAction);
    assert.equal(advisory.phase,nextAction==='stop-and-diagnose'?'native-diagnosis-required':'running');
    assert.equal(advisory.captureSource,'observation');
    if(nextAction==='stop-and-diagnose') {
      assert.equal(advisory.mayReplay,false);
      assert.equal(advisory.evidence.state,'review-pending');
      assert.equal(advisory.evidence.checkCount,measured.commands.length);
      assert.equal(advisory.evidence.failedCheckCount,0);
      assert.equal(advisory.evidence.verdict,'not-captured');
      assert.equal(advisory.evidence.mayReplay,false);
    }
    assert.deepEqual(await resume(handle,{agentProbe:{agentId,round:1,status}}),advisory);
  }
  await assert.rejects(resume(handle,{agentProbe:{agentId:'/root/other',round:1,status:'unreachable'}}),{code:'OWNER_MISMATCH'});
  await assert.rejects(resume(handle,{agentProbe:{agentId,round:1,status:'PASS'}}),{code:'INVALID_ARGUMENTS'});
  assert.deepEqual(await Promise.all((await fs.readdir(root)).sort().map(async name=>[name,await fs.readFile(path.join(root,name))])),before);
  assert.ok(measured.commands.length>0);
  await assert.rejects(publish(handle));
  await assert.rejects(reserveDispatch(handle,{responseVariant:'stnl-current-native-judgment-v1'}));
  await assert.rejects(resume(handle,{agentProbe:{agentId,round:2,status:'ended-without-verdict'}}),{code:'OWNER_MISMATCH'});
  const officialFile=path.join(f.root,'official-probe-result.json');
  const result={status:'PASS',commands:measured.commands,evidence:'The independent assertion executed.',
    findingReferences:'none',findingDispositions:'none',blockers:'none',unexpectedWorkspaceEffects:'none',
    persistenceSummary:'No runner edits.'};
  const official={agentId,status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result,newFindings:[]})};
  await fs.writeFile(officialFile,JSON.stringify(official));
  const {fenceOwnedNativeInterruptedReviewer:fence}=await import('../agents/codex/runtime/native-interrupted-formal-inputs.mjs');
  const fenceArgs={handle,providerBinding,operation};
  let providerReads=0;
  const verdictAvailable={request:async(method,{threadId})=>{
    ++providerReads;
    if(threadId===providerBinding.parentThreadId)
      return {thread:{id:threadId,cwd,turns:[{id:providerBinding.parentTurnId,status:'completed',
        items:[{type:'subAgentActivity',kind:'started',agentPath:agentId,agentThreadId:providerBinding.agentThreadId}]}]}};
    return {thread:{id:threadId,cwd,parentThreadId:providerBinding.parentThreadId,
      turns:[{id:providerBinding.childTurnId,status:'interrupted',
        items:[{type:'agentMessage',phase:'final_answer',text:official.finalResponse}]}]}};
  }};
  await assert.rejects(fence(verdictAvailable,fenceArgs),{code:'OWNER_UNCERTAIN'});
  assert.ok(providerReads>0);

  const interrupt=stage=>async name=>{
    if(name===stage)throw Object.assign(Error('controlled capture write obstruction'),{code:'EACCES'});
  };
  await assert.rejects(captureNative(handle,officialFile,{checkpoint:interrupt('round-1.response.json')}),{code:'EACCES'});
  const previousReads=providerReads;
  await assert.rejects(fence(verdictAvailable,fenceArgs),{code:'OWNER_MISMATCH'});
  assert.equal(providerReads,previousReads,'the durable original capture wins before any provider read');
  const staged=await resume(handle);
  assert.equal(staged.phase,'capture-pending');
  assert.equal(staged.nextAction,'capture-native');
  const responseFile=path.join(root,'round-1.response.json');
  const firstResponse=await fs.readFile(responseFile);
  const firstIdentity=await fs.stat(responseFile);
  await assert.rejects(publish(handle));
  const foreignFile=path.join(f.root,'different-probe-result.json');
  await fs.writeFile(foreignFile,JSON.stringify({...official,finalResponse:official.finalResponse+' '}));
  await assert.rejects(captureNative(handle,foreignFile),{code:'OWNER_MISMATCH'});
  const proofFile=path.join(root,'round-1.verification.json');
  const originalProof=await fs.readFile(proofFile);
  await fs.appendFile(proofFile,' ');
  await assert.rejects(captureNative(handle,officialFile),{code:'OWNER_MISMATCH'});
  await fs.writeFile(proofFile,originalProof);
  await assert.rejects(captureNative(handle,officialFile,{checkpoint:interrupt('round-1.receipt.json')}),{code:'EACCES'});
  assert.equal(Object.hasOwn(staged,'toolResultFile'),false);
  const withRetained=await resume(handle);
  assert.deepEqual(withRetained,{...staged,toolResultFile:path.join(root,'round-1.tool-result.json')});
  const receiptFile=path.join(root,'round-1.receipt.json');
  const firstReceipt=await fs.readFile(receiptFile);
  const receiptIdentity=await fs.stat(receiptFile);
  assert.equal((await captureNative(handle,withRetained.toolResultFile)).status,'PASS');
  assert.deepEqual(await fs.readFile(responseFile),firstResponse);
  assert.equal((await fs.stat(responseFile)).ino,firstIdentity.ino);
  assert.deepEqual(await fs.readFile(receiptFile),firstReceipt);
  assert.equal((await fs.stat(receiptFile)).ino,receiptIdentity.ino);
  for(const [name,bytes] of before) {
    if(/\.(observation|verification)\.json$/u.test(name))
      assert.deepEqual(await fs.readFile(path.join(root,name)),bytes);
  }
  // A real killed process leaves the recorded common lease in place; a
  // thrown checkpoint alone would release it in the normal finally path.
  const marker=path.join(f.root,'permission-test-publication-ready');
  const script='import fs from "node:fs/promises"; import {publish} from '+JSON.stringify(operationCli)
    +'; await publish(JSON.parse(process.argv[1]),{checkpoint:async phase=>{if(phase==="after-activation"){'
    +'await fs.writeFile(process.argv[2],"ready"); await new Promise(resolve=>setTimeout(resolve,30000));}}});';
  const child=execFile(process.execPath,['--input-type=module','-e',script,JSON.stringify(handle),marker]);
  t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');});
  const exit=new Promise((resolve,reject)=>{child.once('exit',(code,signal)=>resolve({code,signal}));child.once('error',reject);});
  await Promise.race([(async()=>{for(let n=0;n<300;n++){
    if(await fs.readFile(marker,'utf8').catch(e=>{if(e.code==='ENOENT')return null;throw e;})==='ready')return;
    await new Promise(resolve=>setTimeout(resolve,25));
  }throw Error('publisher failed to reach install checkpoint');})(),exit.then(result=>{throw Error('publisher exited before checkpoint: '+JSON.stringify(result));})]);
  assert.equal((await resume(handle)).nextAction,'publish');
  // A matched active lease still cannot be transferred.
  await assert.rejects(publish(handle),/common lease recovery owner is alive/u);
  child.kill('SIGKILL');
  assert.deepEqual(await exit,{code:null,signal:'SIGKILL'});
  assert.equal((await resume(handle)).nextAction,'publish');
  const ownerState=JSON.parse(await fs.readFile(path.join(root,'owner.json')));
  const leaseFile=ownerState.commonLease.lockPath;
  const leaseBefore=await fs.readFile(leaseFile),leaseIdentity=await fs.stat(leaseFile);
  const {context}=await resolveCurrentExecutionContext(f.specPath);
  const planFile=path.join(context.logicalExecutionRoot,'plan.md');
  const originalPlan=await fs.readFile(planFile);
  await fs.appendFile(planFile,'\nsynthetic drift\n');
  await assert.rejects(publish(handle),/cannot prove installed and retained trees/u);
  assert.deepEqual(await fs.readFile(leaseFile),leaseBefore);
  const leases=await fs.stat(leaseFile);
  assert.equal(leases.ino,leaseIdentity.ino);
  assert.equal(leases.nlink,1,'an invalid tree must fail before claiming the old lease');
  await fs.writeFile(planFile,originalPlan);
  const {stdout}=await run(process.execPath,[operationCli,'publish','--handle',handleFile]);
  assert.equal(JSON.parse(stdout).publication,'confirmed');
  await assert.rejects(fs.stat(leaseFile),{code:'ENOENT'});
  assert.equal((await resume(handle)).nextAction,'none');
  assert.ok((await fs.readdir(root)).every(name=>!name.startsWith('round-2.')));
});

for(const {terminalVerdict,closeCase} of [{terminalVerdict:'BLOCKED'},{terminalVerdict:'PASS'},
  {terminalVerdict:'PASS',closeCase:true},{terminalVerdict:'BLOCKED',closeCase:true}])
test(`owned Codex host joins original checks to a separate ${terminalVerdict} review${closeCase?' (CLOSE preflight)':''}`,async t=>{
  const f=await fixture(closeCase?{kind:'lifecycle',single:true,closeReady:true,productRefs:true}:{});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const priorPay='export const pay=()=>"before";\n';
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),priorPay);
  await run('git',['-C',f.root,'add','src/pay.mjs']);
  await run('git',['-C',f.root,'-c','user.name=Sentinel','-c','user.email=sentinel@example.invalid','commit','-qm','controlled before-image']);
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  const started=await begin({specPath:f.specPath,slice:'slice-01',operation:'VALIDATE_SLICE',
    expectedActivationId:(await inspectCurrentExecution(f.specPath)).activationId});
  const dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  const agentId='/root/retained-check';
  const {context}=await resolveCurrentExecutionContext(f.specPath);
  if(closeCase)await assert.rejects(deriveCloseExecutionDisposition(path.dirname(f.specPath)),
    /requires current integral COMPLETE|cannot discard execution/u);
  const cwd=context.productRoot;
  const operation={agentId,round:1,dispatchId:dispatch.dispatchId,operationAttemptId:started.owner.operationAttemptId,cwd};
  const providerBinding={parentThreadId:'p',parentTurnId:'p1',agentPath:agentId,agentThreadId:'c',childTurnId:'c1',cwd};
  const installedHome=path.join(f.root,'tmp','paired-native-home');
  await fs.mkdir(installedHome);
  // The extracted historical producer does not install skills.
  const {applyInstallPlan,buildInstallPlan}=await import('./sentinel-install.mjs');
  const installation=await buildInstallPlan({repositoryRoot:repo,home:installedHome,targets:['codex','claude']});
  assert.equal((await applyInstallPlan(installation)).blocked,false);
  const installed=target=>path.join(installedHome,`.${target}`,'skills','stnl-slice-quality-manager','runtime','execution-current-operation.mjs');
  const execInstalled=async (target,command,...flags)=>JSON.parse((await run(process.execPath,[installed(target),command,...flags],{
    cwd:f.root,env:{...process.env,HOME:installedHome},
  })).stdout);
  const selectedClient=terminalVerdict==='PASS'?'codex':'claude';
  const otherClient=selectedClient==='codex'?'claude':'codex';
  // The simulated wire is not a live Codex/Claude login. Exercise the
  // delivered Codex readback boundary from an actual isolated install.
  const bridge=path.join(path.dirname(installed('codex')),'native-interrupted-formal-inputs.mjs');
  const {inspectNativeInterruptedFormalInputs:inspect,fenceOwnedNativeInterruptedReviewer:fence,bindOwnedCodexFormalReviewer:bindFromHost,
    retainOwnedIndependentReview:retainReview}=await import(pathToFileURL(bridge).href);
  const args={handle:started.handle,providerBinding,operation};
  let calls=0,interrupt=false,ambiguousChild=false,parentStatus='completed';
  const rpc={request:async(method,{threadId,includeTurns})=>{
    assert.equal(method,'thread/read');assert.equal(includeTurns,true);calls++;
    if(threadId==='p')return {thread:{id:'p',cwd,turns:[{id:'p1',status:parentStatus,items:[
      {type:'subAgentActivity',kind:'started',agentPath:agentId,agentThreadId:'c'}]}]}};
    assert.equal(threadId,'c');
    return {thread:{id:'c',parentThreadId:'p',cwd,turns:[...(ambiguousChild?[{id:'startup-copy',status:'completed',items:[]}]:[]),{id:'c1',status:interrupt?'interrupted':'inProgress',items:[]}]}};
  }};
  assert.equal((await bindFromHost(rpc,{handle:started.handle,providerBinding:{...providerBinding,childTurnId:'other'}})).state,'not-accepted');
  ambiguousChild=true;
  const ambiguous=await bindFromHost(rpc,{handle:started.handle,providerBinding});
  assert.equal(ambiguous.reason,'unexpected-child-turn-history');
  assert.equal(ambiguous.mayReplay,false);
  ambiguousChild=false;
  assert.equal((await bindFromHost(rpc,{handle:started.handle,providerBinding})).phase,'running');
  const boundReads=calls;
  assert.ok(boundReads>0);
  assert.equal((await inspect(rpc,args)).reason,'not-observed');
  assert.equal(calls,boundReads);
  await verifyNative(dispatch.originFile);
  assert.equal((await inspect(rpc,{...args,operation:{...operation,dispatchId:'foreign'}})).reason,'canonical-operation-unavailable');
  assert.equal(calls,boundReads);
  assert.equal((await inspect(rpc,{...args,providerBinding:{...providerBinding,parentThreadId:'foreign'}})).reason,'canonical-operation-unavailable');
  assert.equal(calls,boundReads);
  interrupt=false;
  assert.equal((await inspect(rpc,args)).reason,'no-positive-interruption');
  interrupt=true;
  const root=path.dirname(dispatch.originFile);
  const retained=async()=>Promise.all((await fs.readdir(root)).sort().map(async name=>[name,await fs.readFile(path.join(root,name))]));
  const before=await retained();
  const result=await inspect(rpc,args);
  assert.equal(result.state,'verified-handoff-inputs');
  assert.equal(result.terminal.childTurnId,'c1');
  assert.equal(result.proof.verdict,'not-captured');
  for(const key of ['mayPublish','mayReplay','mayRedispatch'])assert.equal(result[key],false);
  assert.deepEqual(await retained(),before);
  await assert.rejects(publish(started.handle));
  await assert.rejects(bindNative(started.handle,'/root/stand-in'));
  const prepare=()=>prepareInterruptedFormalReview({...operation,handle:started.handle,providerBinding});
  await assert.rejects(prepare(),{code:'OWNER_UNCERTAIN'});
  parentStatus='inProgress';
  await assert.rejects(fence(rpc,args),error=>error.code==='OWNER_UNCERTAIN'&&/originating Codex turn is still active/u.test(error.message));
  assert.deepEqual(await retained(),before,'a live parent must not mutate the owner or evidence');
  parentStatus='interrupted';
  ambiguousChild=true;
  await assert.rejects(fence(rpc,args),error=>error.code==='OWNER_UNCERTAIN'&&/history does not identify one exact original turn/u.test(error.message));
  assert.deepEqual(await retained(),before,'ambiguous history must not mutate the owner or evidence');
  ambiguousChild=false;
  interrupt=false;
  await assert.rejects(fence(rpc,args),{code:'OWNER_UNCERTAIN'});
  assert.deepEqual(await retained(),before);
  const delayed=Promise.withResolvers();
  let lateReads=0;
  await assert.rejects(fence({request:async(...rpcArgs)=>{
    lateReads++;await delayed.promise;return rpc.request(...rpcArgs);
  }},{...args,deadlineMs:10}),{code:'OWNER_UNCERTAIN'});
  delayed.resolve();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(lateReads,1,'expired readback does not start another native lookup');
  assert.deepEqual(await retained(),before,'expired readback does not write the owner marker');
  interrupt=true;
  const controlDir=path.join(f.root,'tmp');
  const toolResult=path.join(controlDir,'late-original-result.json');
  const handleFile=path.join(controlDir,'racing-original-handle.json');
  await fs.writeFile(toolResult,JSON.stringify({agentId,status:'completed',finalResponse:'late native result'}));
  await fs.writeFile(handleFile,JSON.stringify(started.handle));
  const captureFromOtherProcess=()=>run(process.execPath,[operationCli,'capture-native','--handle',handleFile,
    '--tool-result-file',toolResult]);
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  let enteredFirstRead=false;
  const fenced=fence({request:async(...rpcArgs)=>{
    if(!enteredFirstRead){enteredFirstRead=true;entered.resolve();await release.promise;}
    return rpc.request(...rpcArgs);
  }},args);
  fenced.catch(()=>{});
  try {
    await Promise.race([entered.promise,fenced.then(()=>{throw Error('fence did not read the provider');})]);
    await assert.rejects(captureFromOtherProcess(),error=>{
      const response=JSON.parse(error.stdout);
      return error.code===1&&response.code==='EXECUTION_PUBLICATION_BLOCKED';
    });
    assert.deepEqual(await retained(),before,'contending capture did not write any bytes');
  } finally {release.resolve();}
  const stopped=await fenced;
  assert.equal(stopped.state,'original-reviewer-fenced');
  assert.equal(stopped.receiptSha256,result.proof.receiptSha256);
  assert.equal(stopped.observationSha256,result.proof.observationSha256);
  const wait=await resume(started.handle);
  assert.equal(wait.phase,'review-interrupted');
  assert.equal(wait.nextAction,'stop-and-diagnose');
  assert.equal(wait.evidence.state,'review-pending');

  await assert.rejects(run(process.execPath,[operationCli,'verify-native','--origin-file',dispatch.originFile]),error=>{
    const response=JSON.parse(error.stdout);
    return error.code===1 && response.code==='OWNER_UNCERTAIN' && /original formal reviewer is fenced/u.test(response.reason);
  });
  await assert.rejects(captureFromOtherProcess(),error=>{
    const response=JSON.parse(error.stdout);
    return error.code===1&&response.code==='OWNER_UNCERTAIN'&&/original formal reviewer is fenced/u.test(response.reason);
  });
  await assert.rejects(publish(started.handle));
  await assert.rejects(reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'}));
  assert.deepEqual(await fence(rpc,args),stopped);
  const prepared=await prepare();
  assert.equal(prepared.state,'read-only-review-scope-prepared');
  assert.equal(prepared.originalAgentId,agentId);
  assert.equal(prepared.verification.sha256,stopped.receiptSha256);
  assert.equal(prepared.observation.sha256,stopped.observationSha256);
  for(const key of ['mayPublish','mayReplay','mayRedispatch'])assert.equal(prepared[key],false);
  assert.deepEqual(await prepare(),prepared);
  const requestBytes=await fs.readFile(prepared.request.file);
  await fs.appendFile(prepared.request.file,' ');
  await assert.rejects(prepare(),{code:'EVIDENCE_STALE'});
  await fs.writeFile(prepared.request.file,requestBytes);
  assert.deepEqual(await prepare(),prepared);
  const capsuleArgs={...operation,providerBinding,handle:started.handle,reviewId:prepared.reviewId};
  const unrelatedMarker='INTERNAL-UNSCOPED-TEST-SOURCE';
  await fs.writeFile(path.join(f.root,'tmp','irrelevant.md'),unrelatedMarker);
  const capsule=await prepareIndependentFormalReviewMaterial(capsuleArgs);
  assert.equal(capsule.state,'scoped-review-material-prepared');
  assert.equal(capsule.material.requestSha256,prepared.request.sha256);
  assert.equal(capsule.material.observationSha256,prepared.observation.sha256);
  assert.deepEqual(capsule.material.documents.map(entry=>entry.name),['plans/slice-01.md','tasks/slice-01.md']);
  assert.ok(capsule.material.approvedRequirements.includes('AC-001'));
  const pay=capsule.material.paths.find(entry=>entry.path==='src/pay.mjs');
  assert.equal(pay.before.text,priorPay);
  assert.equal(pay.before.sha256,digest(priorPay));
  assert.equal(pay.after.text,'export const pay=()=>"paid";\n');
  assert.equal(pay.after.sha256,digest(pay.after.text));
  assert.equal(JSON.stringify(capsule).includes(unrelatedMarker),false);
  assert.deepEqual(await prepareIndependentFormalReviewMaterial(capsuleArgs),capsule);
  const workFile=path.join(f.root,'src/pay.mjs');
  await fs.writeFile(workFile,pay.after.text+'// Controlled changed input\n');
  await assert.rejects(prepareIndependentFormalReviewMaterial(capsuleArgs),{code:'EVIDENCE_STALE'});
  await fs.writeFile(workFile,pay.after.text);
  await assert.rejects(prepareIndependentFormalReviewMaterial({...capsuleArgs,reviewId:'outside-scope'}),{code:'OWNER_MISMATCH'});
  await run('git',['-C',f.root,'-c','user.name=Sentinel','-c','user.email=sentinel@example.invalid','commit','--allow-empty','-qm','controlled HEAD drift']);
  try {await assert.rejects(prepareIndependentFormalReviewMaterial(capsuleArgs),{code:'EVIDENCE_STALE'});}
  finally {await run('git',['-C',f.root,'reset','--soft',capsule.material.head]);}
  assert.deepEqual(await prepareIndependentFormalReviewMaterial(capsuleArgs),capsule);
  const reviewer={threadId:'reviewer-separate',turnId:'reviewer-turn',cwd};
  const measuredReview=JSON.parse(await fs.readFile(prepared.verification.file,'utf8'));
  const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',newFindings:[],
    result:{status:terminalVerdict,commands:measuredReview.checks.map(item=>({command:item.command,exit:item.exit})),
      evidence:terminalVerdict==='PASS'?'AC-001 reconciles with the scoped pay source and passing original check.':'Command evidence was retained; a required review input is not present.',
      findingReferences:'none',findingDispositions:'none',blockers:terminalVerdict==='PASS'?'none':'Source diff must be provided',
      unexpectedWorkspaceEffects:'none',persistenceSummary:'No runner edits.'}});
  const reviewArgs={...args,reviewId:prepared.reviewId,reviewer};
  let approvedPrompt=prepared.reviewPrompt;
  const readReview=async (text=finalResponse,injectedItem=null,prompt=approvedPrompt)=>({thread:{
    id:reviewer.threadId,cwd,parentThreadId:null,forkedFromId:null,turns:[{id:reviewer.turnId,status:'completed',itemsView:'full',items:[
      {type:'userMessage',content:[{type:'text',text:prompt}]},
      ...(injectedItem?[injectedItem]:[]),
      {type:'agentMessage',phase:'final_answer',text}]}]}});
  await assert.rejects(retainReview({request:()=>readReview()},{
    ...reviewArgs,reviewer:{...reviewer,threadId:providerBinding.agentThreadId}}),{code:'OWNER_UNCERTAIN'});
  await assert.rejects(retainReview({request:()=>readReview(finalResponse,{type:'commandExecution',status:'completed'})},reviewArgs),{code:'OWNER_UNCERTAIN'});
  await assert.rejects(retainReview({request:()=>readReview(finalResponse,null,'foreign prompt')},reviewArgs),{code:'OWNER_UNCERTAIN'});
  if(terminalVerdict==='PASS') {
    await assert.rejects(retainReview({request:()=>readReview()},reviewArgs),{code:'EVIDENCE_INCOMPLETE'});
    const bound=await bindIndependentFormalReviewMaterial(capsuleArgs);
    assert.equal(bound.materialSha256,capsule.materialSha256);
    assert.deepEqual(await bindIndependentFormalReviewMaterial(capsuleArgs),bound);
    approvedPrompt=bound.reviewPrompt;
    const approvedLines=approvedPrompt.split('\n');
    const approvedInput=JSON.parse(approvedLines.at(-1));
    assert.deepEqual(approvedInput.reviewMaterial,capsule.material);
    const contract=JSON.parse(approvedLines.at(-3));
    assert.deepEqual(Object.keys(contract),['format','newFindings','result']);
    assert.equal(contract.format,'stnl-current-native-judgment-v1');
    assert.deepEqual(contract.newFindings,[]);
    assert.deepEqual(contract.result.commands,measuredReview.checks.map(({command,exit})=>({command,exit})));
    assert.equal(contract.result.status,'choose PASS or BLOCKED');
    await assert.rejects(retainReview({request:()=>readReview(finalResponse,null,prepared.reviewPrompt)},reviewArgs),{code:'OWNER_UNCERTAIN'});
  }
  const wrongChecks=JSON.parse(finalResponse);
  wrongChecks.result.commands[0].exit=91;
  await assert.rejects(retainReview({request:()=>readReview(JSON.stringify(wrongChecks))},reviewArgs),{code:'RUNNER_SEMANTIC_RESULT_INVALID'});
  let changingReads=0;
  await assert.rejects(retainReview({request:()=>readReview(finalResponse+(++changingReads===2?' ':''))},reviewArgs),{code:'OWNER_UNCERTAIN'});
  const reviewRpc={request:()=>readReview()};
  const separate=await retainReview(reviewRpc,reviewArgs);
  assert.equal(separate.state,'independent-review-retained');
  assert.deepEqual(separate.reviewer,reviewer);
  assert.equal(separate.mayReplay,false);
  assert.equal(separate.mayPublish,false);
  assert.equal(separate.finalResponseSha256,digest(finalResponse));
  assert.deepEqual(await retainReview(reviewRpc,reviewArgs),separate);
  await assert.rejects(retainReview({request:()=>readReview(finalResponse+' ')},reviewArgs),{code:'OWNER_MISMATCH'});
  await assert.rejects(publish(started.handle));
  await assert.rejects(execInstalled(selectedClient,'settle-retained-review','--handle',handleFile,
    '--review-id',prepared.reviewId,'--tool-result-file',toolResult),error=>JSON.parse(error.stdout).code==='INVALID_ARGUMENTS');
  const ready=await execInstalled(otherClient,'resume','--handle',handleFile);
  assert.deepEqual(ready,{phase:'independent-review-ready',nextAction:'settle-retained-review',
    reviewId:prepared.reviewId,mayReplay:false});
  assert.deepEqual((await retained()).filter(([name])=>name!=='owner.json'),
    before.filter(([name])=>name!=='owner.json'));
  await assert.rejects(settleInterruptedFormalReview(started.handle,'foreign-review'),{code:'OWNER_MISMATCH'});
  await assert.rejects(settleInterruptedFormalReview(started.handle,prepared.reviewId,{checkpoint:name=>{
    if(name==='round-1.response.json')throw Object.assign(Error('controlled interrupted settlement'),{code:'EACCES'});
  }}),{code:'EACCES'});
  const pendingReview=await resume(started.handle);
  assert.deepEqual(pendingReview,{phase:'independent-review-capture-pending',nextAction:'settle-retained-review',
    reviewId:prepared.reviewId,mayReplay:false});
  const childCapture=await execInstalled(selectedClient,'settle-retained-review','--handle',handleFile,'--review-id',prepared.reviewId);
  assert.equal(childCapture.status,terminalVerdict);
  assert.equal((await settleInterruptedFormalReview(started.handle,prepared.reviewId)).replayed,true);
  const capturedTool=JSON.parse(await fs.readFile(path.join(root,'round-1.tool-result.json'),'utf8'));
  assert.equal(capturedTool.agentId,reviewer.threadId);
  assert.equal(capturedTool.independentReview.fence.agentId,agentId);
  assert.equal(capturedTool.independentReview.verificationUtf8,await fs.readFile(prepared.verification.file,'utf8'));
  assert.equal(capturedTool.finalResponse,finalResponse);
  for(const [name,bytes] of before)if(name!=='owner.json')
    assert.deepEqual(await fs.readFile(path.join(root,name)),bytes,'original source remains unchanged');
  const capturedToolPath=path.join(root,'round-1.tool-result.json');
  const capturedToolBytes=await fs.readFile(capturedToolPath);
  await fs.writeFile(capturedToolPath,JSON.stringify({...capturedTool,agentId:agentId}));
  await assert.rejects(publish(started.handle),{code:'OWNER_MISMATCH'});
  await fs.writeFile(capturedToolPath,capturedToolBytes);
  if(terminalVerdict==='PASS') {
    const ownerFile=path.join(root,'owner.json'),ownership=await fs.readFile(ownerFile);
    const changed=JSON.parse(ownership);
    changed.interruptedFormalReviewMaterial.material.paths.find(item=>item.path==='src/pay.mjs').after.text+='// tampered\n';
    await fs.writeFile(ownerFile,JSON.stringify(changed));
    await assert.rejects(publish(started.handle),{code:'EVIDENCE_STALE'});
    await fs.writeFile(ownerFile,ownership);
    await run('git',['-C',f.root,'-c','user.name=Sentinel','-c','user.email=sentinel@example.invalid','commit','--allow-empty','-qm','controlled final HEAD drift']);
    try {await assert.rejects(publish(started.handle),{code:'EVIDENCE_STALE'});}
    finally {await run('git',['-C',f.root,'reset','--soft',capsule.material.head]);}
  }
  const published=await execInstalled(otherClient,'publish','--handle',handleFile);
  assert.equal(published.publication,'confirmed');
  const current=await execInstalled(selectedClient,'inspect','--spec-path',f.specPath),deliveries=current.deliveries;
  assert.equal(deliveries[0].formalStatus,terminalVerdict);
  if(closeCase) {
    assert.equal(current.state,terminalVerdict==='PASS'?'COMPLETE':'VALIDATION_BLOCKED');
    assert.equal(current.normalHandoff,null);
    const target=path.dirname(f.specPath);
    const before=await captureCurrentExecution(f.specPath);
    const readers=[deriveCloseExecutionDisposition];
    const proofReaders=[await import('../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/execution-evidence-proof.mjs')];
    for(const client of ['codex','claude']) {
      const installedRuntime=path.join(installedHome,`.${client}`,'skills','stnl-spec-lifecycle-manager','runtime','lib');
      readers.push((await import(pathToFileURL(path.join(installedRuntime,'lifecycle.mjs')).href)).deriveCloseExecutionDisposition);
      proofReaders.push(await import(pathToFileURL(path.join(installedRuntime,'execution-evidence-proof.mjs')).href));
    }
    for(const read of readers) {
      if(terminalVerdict==='BLOCKED') {
        await assert.rejects(read(target),/requires current integral COMPLETE/u);
      } else {
        const disposition=await read(target);
        assert.equal(disposition.kind,'discard-current-complete');
        assert.equal(disposition.activationId,before.inspection.activationId);
        assert.equal(disposition.requirementsAuthority,before.requirementsAuthority);
        const metadata=await fs.lstat(path.join(target,'execution'),{bigint:true});
        assert.deepEqual(disposition.executionIdentity,{dev:String(metadata.dev),ino:String(metadata.ino)});
        assert.equal(disposition.artifactManifestSha256,digest(JSON.stringify(JSON.parse(Buffer.from(before.activationBytes)).artifacts)));
      }
    }
    const after=await captureCurrentExecution(f.specPath);
    assert.deepEqual(after.activationBytes,before.activationBytes);
    assert.deepEqual(after.files,before.files);
    if(terminalVerdict==='PASS') {
      const continuity=JSON.parse(Buffer.from(before.files.get('continuity.json')));
      const member=continuity.deliveries.find(item=>item.slice==='slice-01');
      const bundle=JSON.parse(Buffer.from(before.files.get(member.evidence.path)));
      const objects=new Map(bundle.objects.map(item=>[item.id,Buffer.from(item.bytesBase64,'base64')]));
      const invalidDigest=digest('foreign sealed bytes');
      const parse=bytes=>JSON.parse(Buffer.from(bytes));
      const bytes=value=>Buffer.from(JSON.stringify(value));
      for(const proof of proofReaders) {
        const cap=proof.restoreCaptureSources('current-validation',bundle.validation,objects);
        const request=parse(cap.validationRequest),receipt=parse(cap.receipt),rawText=Buffer.from(cap.rawResponse).toString('utf8');
        const expectation={context,authority:request.authority,owner:request.owner};
        const verify=(source=cap,claimedReceipt=receipt)=>proof.verifyCapturedInvocation('current-validation',source,claimedReceipt,rawText,expectation,1,null);
        assert.equal(verify().producerTurns,2,'retained independent review is a distinct producer turn');
        const mutations=[
          ['wrong operation',v=>v.independentReview.draft.operationAttemptId='00000000-0000-4000-8000-000000000000','OWNER_MISMATCH'],
          ['wrong dispatch',v=>v.independentReview.fence.dispatchId='foreign-dispatch','OWNER_MISMATCH'],
          ['original host turn',v=>v.independentReview.reviewer.turnId=v.independentReview.fence.hostBinding.childTurnId,'OWNER_MISMATCH'],
          ['foreign reviewer',v=>v.independentReview.reviewer.threadId='foreign-thread','OWNER_MISMATCH'],
          ['request digest',v=>v.independentReview.draft.requestSha256=invalidDigest,'EVIDENCE_STALE'],
          ['observation digest',v=>v.independentReview.fence.observationSha256=invalidDigest,'EVIDENCE_STALE'],
          ['receipt digest',v=>v.independentReview.fence.receiptSha256=invalidDigest,'EVIDENCE_STALE'],
          ['prompt digest',v=>v.independentReview.reviewPromptSha256=invalidDigest,'EVIDENCE_STALE'],
          ['material digest',v=>v.independentReview.scoped.materialSha256=invalidDigest,'EVIDENCE_STALE'],
          ['missing independent proof',v=>delete v.independentReview,'OWNER_MISMATCH'],
        ];
        for(const [label,mutate,code] of mutations) {
          const forged=parse(cap.concludedToolResult);mutate(forged);
          assert.throws(()=>verify({...cap,concludedToolResult:bytes(forged)}),error=>error.code===code,label);
        }
        assert.throws(()=>verify(cap,{...receipt,threadId:'foreign-receipt'}),{code:'OWNER_MISMATCH'});
        // Make the result, recovered identity and receipt agree on the original agent:
        // equality alone must not bypass the explicit independent-agent prohibition.
        const reused=parse(cap.concludedToolResult);
        reused.agentId=reused.independentReview.reviewer.threadId=reused.independentReview.fence.agentId;
        assert.throws(()=>verify({...cap,concludedToolResult:bytes(reused)},{...receipt,threadId:reused.agentId}),{code:'OWNER_MISMATCH'});
        // Re-seal the correct unscoped prompt; otherwise a stale digest would mask
        // the separate rule that PASS must have complete approved scoped evidence.
        const unscoped=parse(cap.concludedToolResult),source=unscoped.independentReview;
        delete source.scoped;source.format='stnl-native-independent-blocked-v1';
        source.reviewPromptSha256=digest(proof.isolatedFormalReviewPrompt({draft:source.draft,request:cap.validationRequest,
          verification:Buffer.from(source.verificationUtf8),observed:cap.verificationObservation,scoped:null}));
        assert.throws(()=>verify({...cap,concludedToolResult:bytes(unscoped)}),{code:'EVIDENCE_INCOMPLETE',message:/PASS requires complete scoped material/u});
      }
      // A byte-tampered persisted proof must block admission, not erase evidence.
      const evidencePath=path.join(target,'execution',member.evidence.path);
      const original=await fs.readFile(evidencePath);
      await fs.appendFile(evidencePath,' ');
      try {for(const read of readers)await assert.rejects(read(target),/cannot discard execution/u);}
      finally {await fs.writeFile(evidencePath,original);}
      // Equivalent ordinary, single-slice completion: same admitted path, no recovery.
      const normal=await fixture({kind:'lifecycle',single:true,closeReady:true,productRefs:true});t.after(()=>fs.rm(normal.root,{recursive:true,force:true}));
      await fs.writeFile(path.join(normal.root,'src/pay.mjs'),priorPay);
      await run('git',['-C',normal.root,'add','src/pay.mjs']);
      await run('git',['-C',normal.root,'-c','user.name=Sentinel','-c','user.email=sentinel@example.invalid','commit','-qm','controlled before-image']);
      await installCurrentInitial(normal);
      await bConclude(normal,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(normal.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
      const normalRoot=path.dirname(normal.specPath);
      for(const read of readers)await assert.rejects(read(normalRoot),/requires current integral COMPLETE/u);
      await bConclude(normal,'VALIDATE_SLICE',{terminal:true});
      const normalBefore=await captureCurrentExecution(normal.specPath);
      assert.equal(normalBefore.inspection.state,'COMPLETE');
      for(const read of readers) {
        const disposition=await read(normalRoot);
        assert.equal(disposition.kind,'discard-current-complete');
        assert.equal(disposition.activationId,normalBefore.inspection.activationId);
        assert.equal(disposition.requirementsAuthority,normalBefore.requirementsAuthority);
        const metadata=await fs.lstat(path.join(normalRoot,'execution'),{bigint:true});
        assert.deepEqual(disposition.executionIdentity,{dev:String(metadata.dev),ino:String(metadata.ino)});
        assert.equal(disposition.artifactManifestSha256,digest(JSON.stringify(JSON.parse(Buffer.from(normalBefore.activationBytes)).artifacts)));
      }
      const normalAfter=await captureCurrentExecution(normal.specPath);
      assert.deepEqual(normalAfter.activationBytes,normalBefore.activationBytes);
      assert.deepEqual(normalAfter.files,normalBefore.files);
    }
    return;
  }
  if(terminalVerdict==='BLOCKED') {
    assert.equal(current.state,'VALIDATION_BLOCKED');
    assert.equal(current.normalHandoff,null);
  } else {
    assert.equal(current.normalHandoff?.slice,'slice-02');
    assert.equal(current.normalHandoff?.operation,'EXECUTE_SLICE');
  }
  assert.equal(deliveries[1].formalStatus,null);
  assert.equal(deliveries[1].persistedValidation,'unvalidated');
});

test('interrupted formal diagnosis distinguishes an executing check from complete proof without replay',async t=>{
  const f=await fixture({single:true,pauseFormalCheck:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  const started=await begin({specPath:f.specPath,slice:'slice-01',operation:'VALIDATE_SLICE',
    expectedActivationId:(await inspectCurrentExecution(f.specPath)).activationId});
  const dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  const agentId='/root/in-progress-proof';
  await bindNative(started.handle,agentId);
  const probe={agentId,round:1,status:'unreachable'};
  const status=()=>resume(started.handle,{agentProbe:probe});
  const root=path.dirname(dispatch.originFile);
  const receiptFile=path.join(root,'round-1.verification.json'),observationFile=path.join(root,'round-1.observation.json');
  const enter=path.join(f.root,'tmp','formal-entered'),release=path.join(f.root,'tmp','release-formal');
  await fs.writeFile(path.join(f.root,'tmp','pause-formal'),'');
  const checking=verifyNative(dispatch.originFile);
  checking.catch(()=>{});
  try {
    for(let i=0;i<300;i++){
      if((await fs.stat(enter).catch(()=>null))?.size>0)break;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    assert.equal(await fs.readFile(enter,'utf8'),'entered\n');
    const readReceipt=async()=>JSON.parse(await fs.readFile(receiptFile,'utf8'));
    const waitFor=async predicate=>{
      for(let i=0;i<300;i++){
        const receipt=await readReceipt();
        if(predicate(receipt))return receipt;
        await new Promise(resolve=>setTimeout(resolve,25));
      }
      assert.fail('expected running check checkpoint never persisted');
    };
    const pending=await waitFor(receipt=>Number.isSafeInteger(receipt.inFlight?.pid));
    assert.deepEqual((await status()).evidence,{state:'incomplete-or-running',verdict:'not-captured',mayReplay:false});
    await assert.rejects(reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'}));
    await assert.rejects(verifyNative(dispatch.originFile),/receipt has no terminal outcome.*never replay/u);
    const afterRetry=await readReceipt();
    const stableFields=({inFlight,...receipt})=>{
      const {stdout,stderr,outputTruncated,...identity}=inFlight;
      assert.equal(outputTruncated,false);
      return {...receipt,inFlight:identity};
    };
    assert.equal(pending.status,'started');
    assert.deepEqual(stableFields(afterRetry),stableFields(pending));
    for(const stream of ['stdout','stderr'])
      assert.ok(afterRetry.inFlight[stream].startsWith(pending.inFlight[stream]));
    assert.equal(await fs.readFile(enter,'utf8'),'entered\n');
    await assert.rejects(fs.lstat(observationFile),{code:'ENOENT'});
  } finally {
    await fs.writeFile(release,'');
    await checking;
  }
  assert.deepEqual(await fs.readFile(enter,'utf8'),'entered\n');
  const clean=await status();
  assert.equal(clean.evidence.state,'review-pending');
  assert.equal(clean.nextAction,'stop-and-diagnose');
  const retained=await fs.readFile(observationFile);
  await fs.rename(observationFile,`${observationFile}.held-by-test`);
  assert.equal((await status()).evidence.state,'receipt-without-observation');
  await fs.rename(`${observationFile}.held-by-test`,observationFile);
  const exact=await fs.readFile(receiptFile);
  const changed=JSON.parse(exact);
  changed.checks[0].stdout+='tampering';
  await fs.writeFile(receiptFile,JSON.stringify(changed));
  assert.equal((await status()).evidence.state,'unverified-proof');
  await fs.writeFile(receiptFile,exact);
  const product=path.join(f.root,'src/pay.mjs');
  await fs.appendFile(product,'// changed since test\n');
  assert.equal((await status()).evidence.state,'stale-proof');
  assert.deepEqual(await fs.readFile(observationFile),retained);
  assert.ok((await fs.readdir(root)).every(name=>!name.startsWith('round-2.')));
  await assert.rejects(publish(started.handle));
});

async function suspendPublicationFixture(t,handle,marker,checkpoint) {
  const script='import fs from "node:fs/promises"; import {publish} from '+JSON.stringify(operationCli)
    +'; await publish(JSON.parse(process.argv[1]),{checkpoint:async phase=>{if(phase===process.argv[3]){'
    +'await fs.writeFile(process.argv[2],"ready"); await new Promise(resolve=>setTimeout(resolve,30000));}}});';
  const child=execFile(process.execPath,['--input-type=module','-e',script,JSON.stringify(handle),marker,checkpoint]);
  t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');});
  const exit=new Promise((resolve,reject)=>{child.once('exit',(code,signal)=>resolve({code,signal}));child.once('error',reject);});
  await Promise.race([(async()=>{for(let n=0;n<300;n++){
    if(await fs.readFile(marker,'utf8').catch(e=>{if(e.code==='ENOENT')return null;throw e;})==='ready')return;
    await new Promise(resolve=>setTimeout(resolve,25));
  }throw Error('publisher failed to reach '+checkpoint);})(),exit.then(result=>{throw Error('publisher exited before checkpoint: '+JSON.stringify(result));})]);
  return async()=>{child.kill('SIGKILL');assert.deepEqual(await exit,{code:null,signal:'SIGKILL'});};
}

for(const [checkpoint,journal,rollback] of [
  ['after-backup','backup_created','rollback-a1-restored'],
  ['after-install','candidate_promoted','rollback-candidate-retained'],
  ['before-activation','candidate_promoted',null]
]) test(`pre-activation SIGKILL at ${checkpoint} restores only the owned images`,async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  const captured=await bConclude(f,'VALIDATE_SLICE',{captureOnly:true,terminal:true});
  const {handle}=captured.started;
  const {root}=captured;
  const handleFile=path.join(f.root,'early-recovery-handle.json');
  await fs.writeFile(handleFile,JSON.stringify(handle));
  const {context}=await resolveCurrentExecutionContext(f.specPath);
  const original=await captureExecutionTree(context.logicalExecutionRoot);
  const originalReceipts=new Map(await Promise.all((await fs.readdir(root)).filter(name=>/^round-1\./u.test(name))
    .map(async name=>{const file=path.join(root,name);return [file,{bytes:await fs.readFile(file),ino:(await fs.stat(file)).ino}];})));
  assert.ok(originalReceipts.size>=5);
  const kill=await suspendPublicationFixture(t,handle,path.join(f.root,'publisher-ready'),checkpoint);
  assert.equal((await resume(handle)).phase,journal);
  await assert.rejects(publish(handle),/common lease recovery owner is alive/u);
  await kill();
  const ownerState=JSON.parse(await fs.readFile(path.join(root,'owner.json')));
  const rootOfCandidate=journal==='backup_created'?path.join(root,'candidate'):context.logicalExecutionRoot;
  const foreign=path.join(rootOfCandidate,'plan.md');
  const authentic=await fs.readFile(foreign);
  const leaseFile=ownerState.commonLease.lockPath;
  const leaseBytes=await fs.readFile(leaseFile),leaseStat=await fs.stat(leaseFile);
  await fs.appendFile(foreign,'\nfixture changed\n');
  await assert.rejects(publish(handle),/cannot prove both owned trees/u);
  assert.deepEqual(await fs.readFile(leaseFile),leaseBytes);
  assert.equal((await fs.stat(leaseFile)).ino,leaseStat.ino);
  assert.equal((await fs.stat(leaseFile)).nlink,1);
  await fs.writeFile(foreign,authentic);
  if(rollback) {
    const killRecovery=await suspendPublicationFixture(t,handle,path.join(f.root,'rollback-ready'),rollback);
    await assert.rejects(publish(handle),/common lease recovery owner is alive/u);
    await killRecovery();
  }
  const cliPublish=async()=>JSON.parse((await run(process.execPath,[operationCli,'publish','--handle',handleFile])).stdout);
  assert.deepEqual(await cliPublish(),{publication:'not-started',phase:'prepared',
    recovery:'restored-pre-activation',nextAction:'publish'});
  assert.deepEqual(await captureExecutionTree(context.logicalExecutionRoot),original);
  assert.deepEqual(await captureExecutionTree(path.join(root,'candidate')),
    {identity:ownerState.candidate.identity,files:ownerState.candidate.tree});
  assert.equal(await captureExecutionTree(path.join(root,'previous')),null);
  if(checkpoint==='before-activation') {
    const product=path.join(f.root,'src/pay.mjs');
    const tested=await fs.readFile(product);
    await fs.writeFile(product,'export const pay=()=>"not the captured product";\n');
    await assert.rejects(publish(handle),{code:'EVIDENCE_STALE'});
    assert.deepEqual(await captureExecutionTree(context.logicalExecutionRoot),original);
    await fs.writeFile(product,tested);
  }
  assert.equal((await cliPublish()).publication,'confirmed');
  assert.equal((await resume(handle)).nextAction,'none');
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'COMPLETE');
  for(const [file,proof] of originalReceipts) {
    assert.deepEqual(await fs.readFile(file),proof.bytes);
    assert.equal((await fs.stat(file)).ino,proof.ino);
  }
  assert.ok((await fs.readdir(root)).every(name=>!name.startsWith('round-2.')));
});

async function sealedBlockingFormal(f) {
  await installCurrentInitial(f);
  const execute=await reserved(f,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  if(f.initialOnly)await fs.writeFile(path.join(f.root,'src/initial-only.mjs'),'export const initialOnly=true;\n');
  await bindNative(execute.started.handle,'controlled-apply-predecessor-execute');
  const executeMeasured=await verifyNative(execute.dispatch.originFile);
  const {head,...executeResult}=initialPayload(1);
  executeResult.commands=executeMeasured.commands;
  const executeFile=path.join(f.root,'controlled-apply-predecessor-execute.json');
  await fs.writeFile(executeFile,JSON.stringify({agentId:'controlled-apply-predecessor-execute',status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result:executeResult})})+'\n');
  await captureNative(execute.started.handle,executeFile);
  await publish(execute.started.handle);
  const prior=await inspectCurrentExecution(f.specPath);
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"broken";\n');
  if(f.normalizedFirst) {
    const {context}=await resolveCurrentExecutionContext(f.specPath);
    const {normalizedFormal}=await import('./fixtures/current-native-normalization.mjs');
    await normalizedFormal({...f,delivery:{slice:'slice-01'},view:{execution:context.logicalExecutionRoot}},
      {invalid:true,responseVariant:'stnl-current-native-judgment-v1'});
  }
  const formal=f.normalizedFirst?await normalizeSuccessor({specPath:f.specPath,slice:'slice-01',expectedActivationId:(await inspectCurrentExecution(f.specPath)).activationId}):await begin({specPath:f.specPath,slice:'slice-01',
    expectedActivationId:prior.activationId,operation:'VALIDATE_SLICE'});
  const formalDispatch=await reserveDispatch(formal.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await bindNative(formal.handle,'controlled-apply-predecessor-formal');
  const formalMeasured=await verifyNative(formalDispatch.originFile);
  const request=JSON.parse(await fs.readFile(formalDispatch.requestFile));
  const finding={id:'finding-01',severity:'blocking',originAttempt:request.attemptId,
    problem:'The pay export returns broken.',evidence:'The prepared assertion fails on the pay result.',
    impact:'AC-001 is unmet.',relatedAuthority:'AC-001',expectedCorrection:'Restore the pay result to paid.'};
  const formalResult={status:'NEEDS_FIX',commands:formalMeasured.commands,
    evidence:'The prepared pay assertion failed with the recorded exit.',
    findingReferences:'finding-01',findingDispositions:'finding-01=active',blockers:'none',
    unexpectedWorkspaceEffects:'none',persistenceSummary:'No runner edits.'};
  const formalFile=path.join(f.root,'controlled-apply-predecessor-formal.json');
  await fs.writeFile(formalFile,JSON.stringify({agentId:'controlled-apply-predecessor-formal',status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result:formalResult,newFindings:[finding]})})+'\n');
  await captureNative(formal.handle,formalFile);
  await publish(formal.handle);
  const inspection=await inspectCurrentExecution(f.specPath);
  assert.equal(inspection.normalHandoff.operation,'APPLY_FINDINGS');
  return inspection;
}

test('bench APPLY reads official findings, resumes one owner and publishes a scoped correction',async t=>{
  const scratch=path.join(repo,'benchmark-temp');
  await fs.mkdir(scratch,{recursive:true});
  const f=await fixture({kind:'lifecycle',entry:'directory',scratchRoot:scratch});
  t.after(async()=>{
    const bytesBefore=await run('/usr/bin/du',['-sk',f.root]);
    await fs.rm(f.root,{recursive:true,force:true});
    await assert.rejects(fs.lstat(f.root),{code:'ENOENT'});
    t.diagnostic(`Released ${bytesBefore.stdout.trim().split(/\s+/u)[0]} KiB of isolated fixture; 0 KiB remains`);
  });
  const predecessor=await sealedBlockingFormal(f);
  const authority={specPath:f.specPath,current:{exitCode:0,output:predecessor}};
  const inspectEvidence=(spec,id)=>JSON.parse(execFileSync(process.execPath,
    [operationCli,'inspect-evidence','--spec-path',spec,'--delivery-id',id],{cwd:f.root,encoding:'utf8'}));
  const findings=readApplyFindings({workspace:f.root,authority,inspectEvidence});
  assert.equal(findings.activationId,predecessor.activationId);
  assert.equal(findings.evidenceSha256,predecessor.deliveries[0].evidenceSha256);
  assert.deepEqual(findings.findings.map(({id,relatedAuthority,expectedCorrection})=>({id,relatedAuthority,expectedCorrection})),[
    {id:'finding-01',relatedAuthority:'AC-001',expectedCorrection:'Restore the pay result to paid.'}
  ]);
  const scope={workspace:f.root,root:f.root,runtime:operationCli,spec:f.specPath,activationId:findings.activationId,
    operation:'APPLY_FINDINGS',slice:findings.slice,deliveryId:findings.deliveryId,
    raw:path.join(f.root,'apply-begin.raw'),handleFile:path.join(f.root,'apply-begin.handle.json')};
  const receipt=beginWithReceipt(scope);
  assert.throws(()=>beginWithReceipt(scope,()=>assert.fail('Must not spawn begin twice')),/NATIVE_RECEIPT_EXISTS/);
  assert.deepEqual(readNativeReceipt(scope),receipt);
  const handle=JSON.parse(await fs.readFile(receipt.handleFile,'utf8'));
  const resumed=await resume(handle);
  assert.equal(resumed.nextAction,'reserve-dispatch');
  assert.equal(resumed.phase,'working');
  const {owner}=JSON.parse(await fs.readFile(scope.raw,'utf8'));
  assert.equal(owner.deliveryId,findings.deliveryId);
  assert.equal(owner.operation,'APPLY_FINDINGS');
  const flag='SENTINEL_BENCH_REQUIRE_AUTHORED_WORK',before=process.env[flag];
  process.env[flag]='1';
  t.after(()=>{if(before===undefined)delete process.env[flag];else process.env[flag]=before;});
  const opts={responseVariant:'stnl-current-native-judgment-v1'};
  await assert.rejects(reserveDispatch(handle,opts),{code:'AUTHORING_REQUIRED'});
  const stillWorking=await resume(handle);
  assert.equal(stillWorking.phase,'working');
  assert.equal(stillWorking.nextAction,'reserve-dispatch');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  const dispatch=await reserveDispatch(handle,opts);
  assert.equal(dispatch.owner.operationAttemptId,owner.operationAttemptId);
  assert.equal(JSON.parse(await fs.readFile(dispatch.requestFile)).round,1);
  const agentId='verified-findings-apply';
  await bindNative(handle,agentId);
  const observed=await verifyNative(dispatch.originFile);
  const {head,...correction}=applyPayload(1,'TESTS_PASS',0);
  correction.commands=observed.commands;
  correction.findingsVerified=findings.findings[0].id;
  correction.unsupportedActiveFindings='none';
  const envelope=path.join(f.root,'verified-findings-apply.json');
  await fs.writeFile(envelope,JSON.stringify({agentId,status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result:correction})})+'\n');
  await captureNative(handle,envelope);
  await publish(handle);
  const next=await inspectCurrentExecution(f.specPath);
  assert.equal(next.state,'FINDINGS_CORRECTED');
  assert.equal(next.normalHandoff.operation,'VALIDATE_SLICE');
  assert.equal(next.deliveries[0].counters.findingsChecks,1);
});

test('Initial first APPLY semantic refusal publishes from the same captured bytes after partial failure',async t=>{
  const f=await fixture();
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const predecessor=await sealedBlockingFormal(f);
  const started=await begin({specPath:f.specPath,slice:'slice-01',
    expectedActivationId:predecessor.activationId,operation:'APPLY_FINDINGS'});
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  const dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  const agentId='controlled-apply-refusal';
  await bindNative(started.handle,agentId);
  const measured=await verifyNative(dispatch.originFile);
  const {head,...result}=applyPayload(1,'TESTS_PASS',0);
  result.commands=measured.commands;
  result.coverage='none'; // controlled semantic defect after one verified APPLY recipe
  const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result});
  const file=path.join(f.root,'controlled-apply-refusal.json');
  await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse})+'\n');
  const foreign=path.join(f.root,'controlled-apply-refusal-foreign.json');
  await fs.writeFile(foreign,JSON.stringify({agentId:'foreign-agent',status:'completed',finalResponse})+'\n');
  await assert.rejects(captureNative(started.handle,foreign),error=>error.code==='OWNER_MISMATCH');
  const captured=await captureNative(started.handle,file);
  assert.equal(captured.captureClass,'findings-rejection');
  assert.equal(captured.nextAction,'publish');
  assert.equal(captured.rawResponseSha256,digest(Buffer.from(finalResponse)));
  assert.equal((await captureNative(started.handle,file)).replayed,true);
  const changed=path.join(f.root,'controlled-apply-refusal-changed.json');
  await fs.writeFile(changed,JSON.stringify({agentId,status:'completed',finalResponse:finalResponse+' '})+'\n');
  await assert.rejects(captureNative(started.handle,changed),error=>error.code==='OWNER_MISMATCH');
  const owned=path.dirname(dispatch.originFile);
  const responseBefore=await fs.readFile(path.join(owned,'round-1.response.json'));
  const observationBefore=await fs.readFile(path.join(owned,'round-1.observation.json'));
  assert.equal(digest(responseBefore),captured.rawResponseSha256);
  let interrupted=false;
  await assert.rejects(publish(started.handle,{checkpoint:phase=>{
    if(phase==='after-candidate-file') {interrupted=true;throw new Error('controlled APPLY partial candidate');}
  }}),/controlled APPLY partial candidate/u);
  assert.equal(interrupted,true);
  const handleFile=path.join(f.root,'controlled-apply-refusal-handle.json');
  await fs.writeFile(handleFile,JSON.stringify(started.handle)+'\n');
  const cli=async command=>JSON.parse((await run(process.execPath,[operationCli,command,'--handle',handleFile])).stdout);
  const resumed=await cli('resume');
  assert.equal(resumed.nextAction,'normalize');
  assert.equal(resumed.responseSha256,captured.rawResponseSha256);
  const normalized=await cli('normalize');
  assert.equal(normalized.rawResponseSha256,captured.rawResponseSha256);
  const published=await cli('publish');
  assert.equal(published.publication,'confirmed');
  assert.equal(published.cleanup,'complete');
  assert.equal(published.transition.outcome,'rejected');
  assert.equal(digest(await fs.readFile(path.join(owned,'round-1.response.json'))),captured.rawResponseSha256);
  assert.deepEqual(await fs.readFile(path.join(owned,'round-1.observation.json')),observationBefore);
  await assert.rejects(fs.lstat(path.join(owned,'round-2.origin.json')),error=>error.code==='ENOENT');
  const a=await inspectCurrentExecution(f.specPath),b=await inspectQualityExecution(f.specPath);
  assert.deepEqual(a,b);
  assert.equal(a.state,'VALIDATION_NEEDS_FIX');
  assert.equal(a.deliveries[0].formalStatus,'NEEDS_FIX','a recorded auxiliary refusal grants no formal acceptance');
  assert.equal(a.normalHandoff?.operation,'APPLY_FINDINGS');
  assert.equal(a.deliveries[0].persistedValidation,'revalidation-required');
  assert.deepEqual(a.deliveries[0].counters,
    {implementationChecks:1,findingsChecks:0,validationAttempts:1,findings:1});
  assert.deepEqual(a.deliveries[1].counters,
    {implementationChecks:0,findingsChecks:0,validationAttempts:0,findings:0});
  const corrected=await bConclude(f,'APPLY_FINDINGS',{successor:true});
  assert.equal(corrected.image.inspection.normalHandoff.operation,'VALIDATE_SLICE');
  assert.deepEqual(await fs.readFile(path.join(owned,'round-1.response.json')),responseBefore);
});

test('official Initial execution carries an output removal through one corrected refusal successor',async t=>{
  const f=await fixture({single:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const removable=path.join(f.root,'src/initial-only.mjs');
  const removedBytes=Buffer.from('export const initialOnly=true;\n');
  await fs.writeFile(removable,removedBytes);
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  await installCurrentInitial(f);
  const before=await inspectCurrentExecution(f.specPath);
  assert.equal(before.normalHandoff?.operation,'EXECUTE_SLICE',JSON.stringify(before.normalHandoff));
  assert.equal(before.normalHandoff?.slice,'slice-01',JSON.stringify(before.normalHandoff));
  const first=await begin({specPath:f.specPath,slice:'slice-01',operation:'EXECUTE_SLICE',
    expectedActivationId:before.activationId});
  await fs.rm(removable);
  const firstDispatch=await reserveDispatch(first.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await bindNative(first.handle,'official-initial-removal-first');
  const firstObservation=await verifyNative(firstDispatch.originFile),{head,...refused}=initialPayload(1);
  refused.commands=firstObservation.commands;refused.coverage='none';
  const firstFile=path.join(f.root,'official-initial-removal-first.json');
  await fs.writeFile(firstFile,JSON.stringify({agentId:'official-initial-removal-first',status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result:refused})})+'\n');
  await captureNative(first.handle,firstFile);
  const firstPublication=await publish(first.handle);
  assert.equal(firstPublication.transition.outcome,'rejected');

  const stopped=await inspectCurrentExecution(f.specPath);
  assert.equal(stopped.normalHandoff?.operation,'EXECUTE_SLICE');
  const successor=await normalizeSuccessor({specPath:f.specPath,slice:'slice-01',
    expectedActivationId:stopped.activationId});
  const nextDispatch=await reserveDispatch(successor.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await bindNative(successor.handle,'official-initial-removal-successor');
  const nextObservation=await verifyNative(nextDispatch.originFile),{head:ignored,...accepted}=initialPayload(2,'TESTS_PASS');
  accepted.commands=nextObservation.commands;accepted.automaticCheckRound='2/5';
  const nextFile=path.join(f.root,'official-initial-removal-successor.json');
  await fs.writeFile(nextFile,JSON.stringify({agentId:'official-initial-removal-successor',status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result:accepted})})+'\n');
  await captureNative(successor.handle,nextFile);
  await publish(successor.handle);
  const final=await inspectCurrentExecution(f.specPath);
  assert.equal(final.normalHandoff?.operation,'VALIDATE_SLICE');
  assert.equal(final.deliveries[0].counters.implementationChecks,1);
  assert.equal(final.deliveries[0].counters.validationAttempts,0);
  const image=await captureCurrentExecution(f.specPath);
  const current=JSON.parse(Buffer.from(image.files.get('continuity.json'))).deliveries[0];
  const bundle=JSON.parse(Buffer.from(image.files.get(current.evidence.path)));
  const removalId=[...bundle.implementation,...bundle.support]
    .flatMap(item=>item.sources.removalProofs??[]).find(id=>id);
  assert.ok(removalId);
  const proof=JSON.parse(Buffer.from(bundle.objects.find(item=>item.id===removalId).bytesBase64,'base64'));
  assert.equal(proof.path,'src/initial-only.mjs');
  assert.deepEqual(Buffer.from(proof.bytesBase64,'base64'),removedBytes);
  assert.ok(head);assert.ok(ignored);
});

test('official Initial history retains five implementation failures behind its first formal and findings cycle',async t=>{
  const f=await fixture({single:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const product=path.join(f.root,'src/pay.mjs');
  await fs.writeFile(product,'export const pay=()=>"wrong-0";\n');
  await installCurrentInitial(f);
  const before=await inspectCurrentExecution(f.specPath);
  const execute=await begin({specPath:f.specPath,slice:'slice-01',operation:'EXECUTE_SLICE',
    expectedActivationId:before.activationId});
  for(let round=1;round<=5;round++) {
    await fs.writeFile(product,`export const pay=()=>"wrong-${round}";\n`);
    const dispatch=await reserveDispatch(execute.handle,{responseVariant:'stnl-current-native-judgment-v1'});
    const agentId=`official-initial-anchor-execute-${round}`;
    await bindNative(execute.handle,agentId);
    const observation=await verifyNative(dispatch.originFile),{head,...result}=initialPayload(round,'TESTS_FAIL');
    result.commands=observation.commands;result.automaticCheckRound=`${round}/5`;
    const file=path.join(f.root,`${agentId}.json`);
    await fs.writeFile(file,JSON.stringify({agentId,status:'completed',
      finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})})+'\n');
    await captureNative(execute.handle,file);
    assert.ok(head);
  }
  await publish(execute.handle);
  const handoff=await inspectCurrentExecution(f.specPath);
  assert.equal(handoff.normalHandoff?.operation,'VALIDATE_SLICE');
  const firstFormal=await begin({specPath:f.specPath,slice:'slice-01',operation:'VALIDATE_SLICE',
    expectedActivationId:handoff.activationId});
  const formalDispatch=await reserveDispatch(firstFormal.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await bindNative(firstFormal.handle,'official-initial-anchor-first-formal');
  const formalObservation=await verifyNative(formalDispatch.originFile);
  const request=JSON.parse(await fs.readFile(formalDispatch.requestFile));
  const finding={id:'finding-01',severity:'blocking',originAttempt:request.attemptId,
    problem:'The pay export returns a wrong value.',evidence:'The approved test fails for all five captured implementation rounds.',
    impact:'AC-001 is unmet.',relatedAuthority:'AC-001',expectedCorrection:'Make the pay export return paid.'};
  const formalFile=path.join(f.root,'official-initial-anchor-first-formal.json');
  await fs.writeFile(formalFile,JSON.stringify({agentId:'official-initial-anchor-first-formal',status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result:{status:'NEEDS_FIX',
      commands:formalObservation.commands,evidence:'The prepared pay assertion failed.',findingReferences:'finding-01',
      findingDispositions:'finding-01=active',blockers:'none',unexpectedWorkspaceEffects:'none',
      persistenceSummary:'The native helper retained the failing product observation.'},newFindings:[finding]})})+'\n');
  await captureNative(firstFormal.handle,formalFile);
  await publish(firstFormal.handle);

  const applyState=await inspectCurrentExecution(f.specPath);
  const apply=await begin({specPath:f.specPath,slice:'slice-01',operation:'APPLY_FINDINGS',
    expectedActivationId:applyState.activationId});
  await fs.writeFile(product,'export const pay=()=>"paid";\n');
  const applyDispatch=await reserveDispatch(apply.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await bindNative(apply.handle,'official-initial-anchor-apply');
  const applyObservation=await verifyNative(applyDispatch.originFile),{head:applyHead,...correction}=applyPayload(1,'TESTS_PASS',0);
  correction.commands=applyObservation.commands;correction.findingsVerified='finding-01';
  correction.unsupportedActiveFindings='none';
  const applyFile=path.join(f.root,'official-initial-anchor-apply.json');
  await fs.writeFile(applyFile,JSON.stringify({agentId:'official-initial-anchor-apply',status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result:correction})})+'\n');
  await captureNative(apply.handle,applyFile);
  await publish(apply.handle);

  const validateState=await inspectCurrentExecution(f.specPath);
  const validate=await begin({specPath:f.specPath,slice:'slice-01',operation:'VALIDATE_SLICE',
    expectedActivationId:validateState.activationId});
  const validateDispatch=await reserveDispatch(validate.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await bindNative(validate.handle,'official-initial-anchor-final-formal');
  const validateObservation=await verifyNative(validateDispatch.originFile);
  const validateFile=path.join(f.root,'official-initial-anchor-final-formal.json');
  await fs.writeFile(validateFile,JSON.stringify({agentId:'official-initial-anchor-final-formal',status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result:{status:'PASS',
      commands:validateObservation.commands,evidence:'The corrected pay export passes the prepared test.',
      findingReferences:'finding-01',findingDispositions:'finding-01=resolved',blockers:'none',
      unexpectedWorkspaceEffects:'none',persistenceSummary:'The runner made no product edits.'},newFindings:[]})})+'\n');
  await captureNative(validate.handle,validateFile);
  await publish(validate.handle);
  const final=await inspectCurrentExecution(f.specPath);
  assert.equal(final.deliveries[0].formalStatus,'PASS');
  assert.deepEqual(final.deliveries[0].counters,
    {implementationChecks:5,findingsChecks:1,validationAttempts:2,findings:1});
  assert.ok(applyHead);
});

test('Initial first APPLY valid BLOCKED stays distinct from semantic refusal',async()=>{
  const f=await fixture();
  const predecessor=await sealedBlockingFormal(f);
  const started=await begin({specPath:f.specPath,slice:'slice-01',
    expectedActivationId:predecessor.activationId,operation:'APPLY_FINDINGS'});
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  const dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  const agentId='controlled-apply-blocked';
  await bindNative(started.handle,agentId);
  const measured=await verifyNative(dispatch.originFile);
  const {head,...result}=applyPayload(1,'BLOCKED',0);
  result.commands=measured.commands;
  const file=path.join(f.root,'controlled-apply-blocked.json');
  await fs.writeFile(file,JSON.stringify({agentId,status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})})+'\n');
  const captured=await captureNative(started.handle,file);
  assert.equal(captured.status,'BLOCKED');
  assert.equal(captured.nextAction,'publish');
  assert.equal((await resume(started.handle)).nextAction,'publish');
  assert.equal(captured.captureClass,'formal-response');
});

test('Initial first APPLY malformed native response retains refusal and admits only a correction',async t=>{
  const f=await fixture();
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const predecessor=await sealedBlockingFormal(f);
  const started=await begin({specPath:f.specPath,slice:'slice-01',
    expectedActivationId:predecessor.activationId,operation:'APPLY_FINDINGS'});
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  const dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  const agentId='controlled-apply-schema-defect';
  await bindNative(started.handle,agentId);
  await verifyNative(dispatch.originFile);
  const file=path.join(f.root,'controlled-apply-schema-defect.json');
  await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse:'{"invalid":'})+'\n');
  const captured=await captureNative(started.handle,file);
  assert.equal(captured.captureClass,'findings-rejection');assert.equal(captured.nextAction,'publish');
  assert.equal(captured.rawResponseSha256,digest(Buffer.from('{"invalid":')));
  assert.equal((await captureNative(started.handle,file)).replayed,true);
  const rejected=await publish(started.handle);assert.equal(rejected.transition.outcome,'rejected');
  const image=await inspectCurrentExecution(f.specPath);
  assert.equal(image.normalHandoff?.operation,'APPLY_FINDINGS');
  assert.equal(image.deliveries[0].counters.findingsChecks,0,'malformed content is never an accepted check');
  const corrected=await bConclude(f,'APPLY_FINDINGS',{successor:true});
  assert.equal(corrected.image.inspection.normalHandoff.operation,'VALIDATE_SLICE');
  const row=JSON.parse(Buffer.from(corrected.image.files.get('continuity.json'))).deliveries[0];
  const bundle=JSON.parse(Buffer.from(corrected.image.files.get(row.evidence.path)));
  assert.ok(bundle.objects.some(item=>Buffer.from(item.bytesBase64,'base64').toString('utf8')==='{"invalid":'));
});

test('Initial new native judgment binds HEAD without runner transcription',async()=>{
  const f=await fixture();
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
  assert.equal(dispatch.responseVariant,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  await bindNative(started.handle,'mechanical-initial-judgment');
  const measured=await verifyNative(dispatch.originFile);
  const {head,...result}=initialPayload(1);
  result.commands=measured.commands;
  const response=JSON.stringify({format:'stnl-current-native-judgment-v1',result});
  const file=path.join(f.root,'mechanical-tool.json');
  await fs.writeFile(file,JSON.stringify({agentId:'mechanical-initial-judgment',status:'completed',finalResponse:response})+'\n');
  const captured=await captureNative(started.handle,file);
  assert.equal(captured.status,'TESTS_PASS');
  assert.equal((await publish(started.handle)).publication,'confirmed');
  assert.equal((await inspectCurrentExecution(f.specPath)).normalHandoff.operation,'VALIDATE_SLICE');
});

test('Initial concluded semantic EXECUTE refusal publishes and resumes the same captured bytes',async()=>{
  const f=await fixture();
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  const agentId='controlled-initial-refusal';
  await bindNative(started.handle,agentId);
  const measured=await verifyNative(dispatch.originFile);
  const {head,...result}=initialPayload(1);
  result.commands=measured.commands;
  result.coverage='none'; // controlled semantic defect after a real verified recipe
  const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result});
  const file=path.join(f.root,'controlled-refusal-tool.json');
  await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse})+'\n');
  const foreign=path.join(f.root,'foreign-refusal-tool.json');
  await fs.writeFile(foreign,JSON.stringify({agentId:'foreign-agent',status:'completed',finalResponse})+'\n');
  await assert.rejects(captureNative(started.handle,foreign),error=>error.code==='OWNER_MISMATCH');
  const captured=await captureNative(started.handle,file);
  assert.equal(captured.captureClass,'initial-rejection');
  assert.equal(captured.rawResponseSha256,digest(Buffer.from(finalResponse)));
  assert.equal((await captureNative(started.handle,file)).replayed,true);
  const different=path.join(f.root,'different-refusal-tool.json');
  await fs.writeFile(different,JSON.stringify({agentId,status:'completed',finalResponse:finalResponse+' '})+'\n');
  await assert.rejects(captureNative(started.handle,different),error=>error.code==='OWNER_MISMATCH');
  const owned=path.dirname(dispatch.originFile);
  const rawBefore=await fs.readFile(path.join(owned,'round-1.response.json'));
  const observationBefore=await fs.readFile(path.join(owned,'round-1.observation.json'));
  assert.equal(digest(rawBefore),captured.rawResponseSha256);
  let fault=false;
  await assert.rejects(publish(started.handle,{checkpoint:phase=>{
    if(phase==='after-candidate-file') {fault=true;throw new Error('controlled partial candidate');}
  }}),/controlled partial candidate/u);
  assert.equal(fault,true);
  const handleFile=path.join(f.root,'controlled-refusal-handle.json');
  await fs.writeFile(handleFile,JSON.stringify(started.handle)+'\n');
  const cli=async command=>JSON.parse((await run(process.execPath,[operationCli,command,'--handle',handleFile])).stdout);
  const resumed=await cli('resume');
  assert.equal(resumed.nextAction,'normalize');
  assert.equal(resumed.responseSha256,captured.rawResponseSha256);
  const normalized=await cli('normalize');
  assert.equal(normalized.rawResponseSha256,captured.rawResponseSha256);
  const published=await cli('publish');
  assert.equal(published.publication,'confirmed');
  assert.equal(published.cleanup,'complete');
  assert.equal(published.transition.outcome,'rejected');
  assert.equal(digest(await fs.readFile(path.join(owned,'round-1.response.json'))),captured.rawResponseSha256);
  assert.deepEqual(await fs.readFile(path.join(owned,'round-1.observation.json')),observationBefore);
  await assert.rejects(fs.lstat(path.join(owned,'round-2.origin.json')),error=>error.code==='ENOENT');
  const a=await inspectCurrentExecution(f.specPath),b=await inspectQualityExecution(f.specPath);
  assert.deepEqual(a,b);
  assert.equal(a.state,'MATERIALIZED_PRISTINE');
  assert.equal(a.normalHandoff.operation,'EXECUTE_SLICE');
  assert.equal(a.deliveries[0].persistedValidation,'revalidation-required');
  assert.deepEqual(a.deliveries[0].counters,
    {implementationChecks:0,findingsChecks:0,validationAttempts:0,findings:0});
  assert.deepEqual(a.deliveries[1].counters,
    {implementationChecks:0,findingsChecks:0,validationAttempts:0,findings:0});
  await assert.rejects(()=>begin({specPath:f.specPath,slice:'slice-01',
    expectedActivationId:a.activationId,operation:'EXECUTE_SLICE'}));
  const successor=await normalizeSuccessor({specPath:f.specPath,slice:'slice-01',expectedActivationId:a.activationId});
  assert.notEqual(successor.owner.operationAttemptId,started.owner.operationAttemptId);
  const next=await reserveDispatch(successor.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  assert.equal(JSON.parse(await fs.readFile(next.requestFile)).round,2);
});

test('completed native recipe exposes the remaining independent review in the same bound request',async t=>{
  const scratchRoot=await fs.mkdtemp(path.join(process.env.TMPDIR??path.join(repo,'tmp'),'native-review-reminder-'));
  t.after(()=>fs.rm(scratchRoot,{recursive:true,force:false}));
  const f=await fixture({scratchRoot});
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  await bindNative(started.handle,'controlled-independent-review');
  const measured=await verifyNative(dispatch.originFile);
  assert.equal(measured.status,'completed');
  assert.ok(measured.commands.length&&measured.commands.every(x=>x.exit===0));
  assert.deepEqual(measured.independentReview,{
    requestFile:dispatch.requestFile,
    instruction:'Recipe completion is not a verdict. Before responding, finish authorized reads that remain: the bound request, approved Plan/Tasks and SPEC criteria, scoped product diff, code and tests. Do not repeat the recipe. Report BLOCKED only for a concrete impediment, not a read you have not attempted.',
  });
  assert.equal((await resume(started.handle)).nextAction,'await-same-agent');
  const observation=JSON.parse(await fs.readFile(measured.observationFile));
  assert.equal(observation.format,'stnl-runner-verification-v3');
  assert.equal(Object.hasOwn(observation,'independentReview'),false);
  const {head,...result}=initialPayload(1,'BLOCKED');
  result.commands=measured.commands;
  result.blockers='The inspected authority has an unresolved external dependency.';
  const toolResult=path.join(f.root,'review-reminder-blocked.json');
  await fs.writeFile(toolResult,JSON.stringify({agentId:'controlled-independent-review',status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})})+'\n');
  const captured=await captureNative(started.handle,toolResult);
  assert.equal(captured.status,'BLOCKED');
  assert.equal(captured.nextAction,'blocked');
  assert.equal((await resume(started.handle)).nextAction,'blocked');
});

test('Initial valid BLOCKED is distinct from semantic refusal and remains outside recovery scope',async()=>{
  const f=await fixture();
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  const agentId='controlled-initial-blocked';
  await bindNative(started.handle,agentId);
  const measured=await verifyNative(dispatch.originFile);
  const {head,...result}=initialPayload(1,'BLOCKED');
  result.commands=measured.commands;
  result.blockers='The inspected authority has an unresolved external dependency.';
  const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result});
  const file=path.join(f.root,'controlled-blocked-tool.json');
  await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse})+'\n');
  const captured=await captureNative(started.handle,file);
  assert.equal(captured.captureClass,'formal-response');
  assert.equal(captured.status,'BLOCKED');
  await assert.rejects(publish(started.handle),error=>error.code==='UNSUPPORTED_FORMAT'
    && /Initial BLOCKED requires operational recovery outside quiet profile/u.test(error.message));
  assert.equal((await captureNative(started.handle,file)).replayed,true);
});

test('Benchmark first EXECUTE refuses an unchanged baseline without consuming the same owner',async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const image=await inspectCurrentExecution(f.specPath);
  const started=await begin({specPath:f.specPath,slice:image.normalHandoff.slice,
    operation:'EXECUTE_SLICE',expectedActivationId:image.activationId});
  const flag='SENTINEL_BENCH_REQUIRE_AUTHORED_WORK',before=process.env[flag];
  process.env[flag]='1';
  try {
    const opts={responseVariant:'stnl-current-native-judgment-v1'};
    await assert.rejects(reserveDispatch(started.handle,opts),{code:'AUTHORING_REQUIRED'});
    const working=await resume(started.handle);
    assert.equal(working.phase,'working');assert.equal(working.nextAction,'reserve-dispatch');
    await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n// authored change after the owner opened\n');
    const first=await reserveDispatch(started.handle,opts);
    assert.equal(JSON.parse(await fs.readFile(first.requestFile)).round,1);
    const agentId='same-owner-first-authoring-check';
    await bindNative(started.handle,agentId);
    assert.equal((await verifyNative(first.originFile)).commands[0].exit,0);
    await assert.rejects(reserveDispatch(started.handle,opts),{code:'OWNER_UNCERTAIN'});
  } finally {
    if(before===undefined)delete process.env[flag];else process.env[flag]=before;
  }
});

for(const malformedHistory of [false,true])test(`Initial failed check then proved missing test ${malformedHistory?'rejects invalid round history':'uses only the existing third invocation'}`,async t=>{
  const f=await fixture({single:true,coverageOmission:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);const {started,dispatch:first}=await reserved(f,'stnl-current-native-judgment-v1');
  const responses=[];
  async function conclude(dispatch,round,status,omissions) {
    const agentId=`controlled-coverage-round-${round}`;await bindNative(started.handle,agentId);
    const measured=await verifyNative(dispatch.originFile);
    const authenticated=JSON.parse(await fs.readFile(measured.observationFile));
    const observedTest=authenticated.after.entries.find(file=>file.path==='src/pay.test.mjs');
    assert.deepEqual(measured.coverageProofFiles,[{testPath:observedTest.path,testedFileSha256:observedTest.sha256}]);
    const {head,...result}=initialPayload(round,status);result.commands=measured.commands;
    result.blockers=status==='BLOCKED'?'The approved zero-amount assertion is missing.':'none';
    if(omissions) {
      assert.deepEqual(measured.coverageProofFiles,omissions.map(({testPath,testedFileSha256})=>({testPath,testedFileSha256})));
      result.testCoverageOmissions=omissions;
    }
    if(malformedHistory&&round===2){result.priorRoundFailure='none';result.correctionApplied='none; runner is read-only.';}
    const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result});
    const file=path.join(f.root,`coverage-result-${round}.json`);await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse})+'\n');
    const captured=await captureNative(started.handle,file);responses.push({file,bytes:await fs.readFile(file),finalResponse});return captured;
  }
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"broken";\n');
  assert.equal((await conclude(first,1,'TESTS_FAIL')).nextAction,'reserve-dispatch');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=(amount=1)=>amount===0?"declined":"paid";\n');
  const second=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  const omission={obligationId:'obligation-01',testPath:'src/pay.test.mjs',testedFileSha256:digest(await fs.readFile(path.join(f.root,'src/pay.test.mjs'))),
    evidence:'The prepared assertion checks paid but never invokes pay(0), required by AC-001.',expectedCorrection:'Add the zero-amount declined assertion to this prepared test.'};
  const captured=await conclude(second,2,'BLOCKED',[omission]);
  if(malformedHistory) {
    assert.equal(captured.captureClass,'initial-rejection');assert.equal(captured.nextAction,'publish');
    const root=path.dirname(second.originFile),responseFile=path.join(root,'round-2.response.json');
    const raw=await fs.readFile(responseFile),observation=await fs.readFile(path.join(root,'round-2.observation.json'));
    assert.equal((await captureNative(started.handle,responses[1].file)).replayed,true);
    assert.equal((await resume(started.handle)).nextAction,'publish');
    const receiptFile=path.join(root,'round-2.receipt.json'),receiptBefore=await fs.readFile(receiptFile);
    const changed=JSON.parse(receiptBefore);changed.semanticResponseStatus='TESTS_PASS';await fs.writeFile(receiptFile,JSON.stringify(changed));
    await assert.rejects(publish(started.handle),{code:'OWNER_UNCERTAIN'},'a genuine receipt/payload status mismatch remains fatal');
    await fs.writeFile(receiptFile,receiptBefore);
    const published=await publish(started.handle);assert.equal(published.transition.outcome,'rejected');
    const image=await inspectCurrentExecution(f.specPath);assert.deepEqual(image,await inspectQualityExecution(f.specPath));
    assert.equal(image.state,'MATERIALIZED_PRISTINE');assert.equal(image.deliveries[0].counters.implementationChecks,1,'the preceding valid failed check remains counted');
    assert.deepEqual(await fs.readFile(responseFile),raw);assert.deepEqual(await fs.readFile(path.join(root,'round-2.observation.json')),observation);
    for(const response of responses)assert.deepEqual(await fs.readFile(response.file),response.bytes);
    await assert.rejects(fs.stat(path.join(root,'round-3.observation.json')),{code:'ENOENT'});
    const retained=await captureCurrentExecution(f.specPath);
    const current=JSON.parse(Buffer.from(retained.files.get('continuity.json'))).deliveries.find(item=>item.slice==='slice-01');
    assert.match(current.lastDiagnostic.reason,/priorRoundFailure is required for automatic check rounds after 1\/3/u);
    const bundle=JSON.parse(Buffer.from(retained.files.get(current.evidence.path)));
    const rejection=bundle.support.find(item=>item.kind==='rejection');
    assert.equal(rejection.diagnostic,current.lastDiagnostic.reason,'the public handoff retains the complete parser diagnostic');
    const objects=new Map(bundle.objects.map(item=>[item.id,Buffer.from(item.bytesBase64,'base64')]));
    assert.deepEqual(objects.get(rejection.sources.rawResponse),Buffer.from(responses[1].finalResponse));
    const successor=await normalizeSuccessor({specPath:f.specPath,slice:'slice-01',expectedActivationId:retained.inspection.activationId});
    const next=await reserveDispatch(successor.handle,{responseVariant:'stnl-current-native-judgment-v1'});
    const nextRequest=JSON.parse(await fs.readFile(next.requestFile)),nextOrigin=JSON.parse(await fs.readFile(next.originFile));
    assert.equal(nextRequest.round,3);assert.equal(nextRequest.previousCheck,null);
    assert.equal(nextOrigin.admission.binding.normalization.sourceEvidenceSha256,current.evidence.sha256,
      'the next producer is bound to the retained feedback sources, not an invented corrected verdict');
    return;
  }
  assert.equal(captured.status,'BLOCKED');assert.equal(captured.nextAction,'reserve-dispatch');
  const checkpoint=await resume(started.handle);
  assert.equal(checkpoint.nextAction,'reserve-dispatch');
  assert.equal(captured.capturedResponseFile,path.join(path.dirname(second.originFile),'round-2.response.json'));
  assert.equal(checkpoint.capturedResponseFile,captured.capturedResponseFile);
  const capturedBytes=await fs.readFile(checkpoint.capturedResponseFile);
  assert.deepEqual(capturedBytes,Buffer.from(responses[1].finalResponse));
  assert.equal(digest(capturedBytes),checkpoint.responseSha256);
  assert.equal(checkpoint.responseSha256,captured.rawResponseSha256);
  assert.notEqual(digest(Buffer.concat([capturedBytes,Buffer.from('\n')])),checkpoint.responseSha256);
  await assert.rejects(publish(started.handle),error=>error.code==='EVIDENCE_INCOMPLETE');
  const option={responseVariant:'stnl-current-native-judgment-v1'};
  await assert.rejects(reserveDispatch(started.handle,option),error=>error.code==='EVIDENCE_STALE'&&/correction must change/u.test(error.message));
  assert.equal((await resume(started.handle)).nextAction,'reserve-dispatch','an empty attempted reservation does not consume the next native invocation');
  await assert.rejects(fs.stat(path.join(path.dirname(second.originFile),'round-3.origin.json')),{code:'ENOENT'});
  await fs.appendFile(path.join(f.root,'src/pay.test.mjs'),'test("AC-001 zero amount",()=>assert.equal(pay(0),"declined"));\n');
  const third=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  assert.equal((await conclude(third,3,'TESTS_PASS')).nextAction,'publish');
  await publish(started.handle);
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'IMPLEMENTED_AWAITING_VALIDATION');
  for(const response of responses)assert.ok(response.bytes.equals(await fs.readFile(response.file)),'each original response remains unchanged');
  await assert.rejects(reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'}));
});

test('Coverage omission proof is closed, EXECUTE-only and never converts green commands to failure',()=>{
  const proof={obligationId:'obligation-01',testPath:'src/pay.test.mjs',testedFileSha256:`sha256:${'a'.repeat(64)}`,evidence:'AC-001 zero-amount assertion is absent.',expectedCorrection:'Add the missing assertion.'};
  const base=initialPayload(1,'BLOCKED');base.testCoverageOmissions=[proof];
  const parse=r=>parseSemanticExecutionPayload(JSON.stringify(r),'EXECUTE_SLICE');
  assert.equal(parse(base).status,'BLOCKED');assert.equal(parse(base).commands[0].exit,0);
  for(const mutate of [r=>{r.status='TESTS_PASS';},r=>{r.status='TESTS_FAIL';},r=>{r.commands[0].exit=1;},r=>{r.commands=[];},r=>{r.testCoverageOmissions=[];},r=>{r.testCoverageOmissions[0].testPath='../outside.test.mjs';},r=>{r.testCoverageOmissions[0].evidence='none';},r=>{r.testCoverageOmissions.push({...proof});},r=>{r.testCoverageOmissions[0].extra=true;}]) {
    const value=structuredClone(base);mutate(value);assert.throws(()=>parse(value));
  }
  assert.throws(()=>parseSemanticExecutionPayload(JSON.stringify({...applyPayload(1,'BLOCKED',0),testCoverageOmissions:[proof]}),'APPLY_FINDINGS'));
});

async function coveragePrefixFixture(t,{inputTest=false,mutate=null}={}) {
  const f=await fixture({single:true,coverageOmission:true,inputTest});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=(amount=1)=>amount===0?"declined":"paid";\n');
  const agentId='controlled-coverage-prefix';await bindNative(started.handle,agentId);const measured=await verifyNative(dispatch.originFile);
  const {head,...result}=initialPayload(1,'BLOCKED');result.commands=measured.commands;
  result.blockers='Approved zero-amount assertion is missing from the existing test.';
  result.testCoverageOmissions=[{obligationId:'obligation-01',testPath:'src/pay.test.mjs',testedFileSha256:digest(await fs.readFile(path.join(f.root,'src/pay.test.mjs'))),
    evidence:'The current test never asserts AC-001 for zero.',expectedCorrection:'Add the required zero-amount assertion to this test.'}];
  mutate?.(result);
  const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result}),file=path.join(f.root,'coverage-prefix-result.json');
  await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse})+'\n');
  return {...f,started,dispatch,file,finalResponse,captured:await captureNative(started.handle,file)};
}

test('draft coverage rejects a swapped observed SHA and admits a corrected first final without rerunning',async t=>{
  const f=await fixture({single:true,coverageOmission:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=(amount=1)=>amount===0?"declined":"paid";\n');
  const agentId='draft-coverage-hash-proof';await bindNative(started.handle,agentId);
  const measured=await verifyNative(dispatch.originFile),{head,...result}=initialPayload(1,'BLOCKED');
  const observationFile=path.join(path.dirname(dispatch.originFile),'round-1.observation.json');
  const saved=await fs.readFile(observationFile);
  const before=(await fs.stat(observationFile)).mtimeMs;
  const observed=JSON.parse(saved).after.entries;
  result.commands=measured.commands;result.blockers='Approved zero-amount assertion is missing.';
  result.testCoverageOmissions=[{obligationId:'obligation-01',testPath:'src/pay.test.mjs',
    testedFileSha256:observed.find(file=>file.path==='src/pay.mjs').sha256,
    evidence:'No assertion covers zero amount.',expectedCorrection:'Add an assertion for zero.'}];
  const draft=()=>JSON.stringify({format:'stnl-current-native-judgment-v1',result});
  await assert.rejects(validateNativeResponse(dispatch.originFile,draft()),{code:'COVERAGE_DRAFT_OBSERVATION_MISMATCH'});
  result.testCoverageOmissions[0].testedFileSha256=observed.find(file=>file.path==='src/pay.test.mjs').sha256;
  assert.equal((await validateNativeResponse(dispatch.originFile,draft())).status,'valid-envelope');
  assert.equal((await fs.stat(observationFile)).mtimeMs,before);
  assert.deepEqual(await fs.readFile(observationFile),saved);
  const file=path.join(f.root,'first-corrected-coverage-response.json');
  await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse:draft()}));
  const capture=await captureNative(started.handle,file);
  assert.equal(capture.status,'BLOCKED');
  assert.equal(capture.nextAction,'reserve-dispatch');
});

async function coverageClarificationFixture(t,{triageMutation=null,resultMutation=null,beforeCapture=null}={}) {
  const f=await fixture({single:true,coverageOmission:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=(amount=1)=>amount===0?"declined":"paid";\n');
  const agentId='same-coverage-proof-producer';await bindNative(started.handle,agentId);
  const measured=await verifyNative(dispatch.originFile),{head,...result}=initialPayload(1,'BLOCKED');
  result.commands=measured.commands;result.blockers='The approved zero-amount assertion is absent; structured proof was not provided.';
  resultMutation?.(result);
  const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result});
  const file=path.join(f.root,'incomplete-coverage.json');await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse}));
  const requestBytes=await fs.readFile(dispatch.requestFile),request=JSON.parse(requestBytes);
  const triage={format:'stnl-formal-review-triage-v1',owner:request.owner,requestSha256:digest(requestBytes),responseSha256:digest(Buffer.from(finalResponse)),
    category:'incomplete-review',inputsAvailable:true,externalBlockers:[],missingWork:[{obligationId:'obligation-01',
      evidence:'The approved zero-amount assertion is absent from the selected test, but its authenticated omission proof is missing.',
      remainingWork:'Provide testCoverageOmissions for this approved obligation only; do not change the product or grant a verdict.'}]};
  triageMutation?.(triage,result);
  const triageFile=path.join(f.root,'coverage-triage.json');await fs.writeFile(triageFile,JSON.stringify(triage));
  await beforeCapture?.({f,started,dispatch,file});
  return {...f,started,dispatch,file,finalResponse,result,agentId,triage,triageFile};
}

async function concludeCoverageClarification(f,{mutate=null,agentId=f.agentId,invalidText=null}={}) {
  const dispatch=await reserveDispatch(f.started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await bindNative(f.started.handle,agentId);
  const measured=await verifyNative(dispatch.originFile),{head,...result}=initialPayload(2,'BLOCKED');
  result.commands=measured.commands;result.blockers='Only the approved zero-amount assertion is missing.';
  result.priorRoundFailure='The preceding BLOCKED omitted the structured coverage proof.';
  result.correctionApplied='Clarified only the missing proof; no product or test changed.';
  result.inSliceRationale='The same producer authenticates the selected existing test for the approved obligation.';
  result.testCoverageOmissions=[{obligationId:'obligation-01',testPath:'src/pay.test.mjs',
    testedFileSha256:digest(await fs.readFile(path.join(f.root,'src/pay.test.mjs'))),
    evidence:'AC-001 requires pay(0), which the current selected test never calls.',expectedCorrection:'Add the missing zero-amount assertion.'}];
  mutate?.(result);
  const finalResponse=invalidText??JSON.stringify({format:'stnl-current-native-judgment-v1',result}),file=path.join(f.root,'clarified-coverage.json');
  await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse}));
  return {dispatch,measured,result,file,finalResponse,captured:await captureNative(f.started.handle,file)};
}

test('EXECUTE coverage clarification binds the same producer, preserves BLOCKED and admits correction only after proof',async t=>{
  const f=await coverageClarificationFixture(t,{resultMutation:r=>{r.unexpectedWorkspaceEffects='none observed';}});
  const first=await captureNative(f.started.handle,f.file,{reviewTriageFile:f.triageFile});
  assert.equal(first.nextAction,'reserve-dispatch');assert.ok(first.testCoverageClarification);assert.equal(first.testCoverageCorrection,undefined);
  assert.equal((await resume(f.started.handle)).testCoverageClarification.agentId,f.agentId);
  assert.equal((await captureNative(f.started.handle,f.file,{reviewTriageFile:f.triageFile})).replayed,true);
  await assert.rejects(captureNative(f.started.handle,f.file),{code:'OWNER_MISMATCH'});
  await assert.rejects(publish(f.started.handle));
  const second=await concludeCoverageClarification(f);
  assert.equal(second.captured.status,'BLOCKED');assert.ok(second.captured.testCoverageCorrection);
  assert.match(second.measured.correctionFeedback.diagnostic,/testCoverageOmissions/u);
  assert.equal(second.measured.correctionFeedback.previousResponse,f.finalResponse);
  await fs.appendFile(path.join(f.root,'src/pay.test.mjs'),'test("zero",()=>assert.equal(pay(0),"declined"));\n');
  const third=await reserveDispatch(f.started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await assert.rejects(bindNative(f.started.handle,f.agentId),{code:'OWNER_MISMATCH'});
  await bindNative(f.started.handle,'fresh-after-actual-test-correction');
  const measured=await verifyNative(third.originFile),{head,...result}=initialPayload(3,'TESTS_PASS');result.commands=measured.commands;
  const final=path.join(f.root,'final-coverage.json');await fs.writeFile(final,JSON.stringify({agentId:'fresh-after-actual-test-correction',status:'completed',finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})}));
  await captureNative(f.started.handle,final);await publish(f.started.handle);
  const view=await captureCurrentExecution(f.specPath),current=JSON.parse(Buffer.from(view.files.get('continuity.json'))).deliveries[0];
  assert.equal(current.counters.implementationChecks,3);assert.equal(view.inspection.state,'IMPLEMENTED_AWAITING_VALIDATION');
  const bundle=JSON.parse(Buffer.from(view.files.get(current.evidence.path)));
  assert.ok(bundle.objects.some(x=>Buffer.from(x.bytesBase64,'base64').toString('utf8')===f.finalResponse));
});

for(const fault of ['external-blocker','wrong-owner','wrong-request','wrong-response','unknown-obligation','no-inputs'])
test(`EXECUTE coverage clarification refuses triage ${fault}`,async t=>{
  const f=await coverageClarificationFixture(t,{triageMutation:triage=>{
    if(fault==='external-blocker')triage.externalBlockers=['Security policy denied required access'];
    if(fault==='wrong-owner')triage.owner={...triage.owner,ownershipToken:'foreign'};
    if(fault==='wrong-request')triage.requestSha256='sha256:'+'a'.repeat(64);
    if(fault==='wrong-response')triage.responseSha256='sha256:'+'a'.repeat(64);
    if(fault==='unknown-obligation')triage.missingWork[0].obligationId='obligation-999';
    if(fault==='no-inputs')triage.inputsAvailable=false;
  }});
  await assert.rejects(captureNative(f.started.handle,f.file,{reviewTriageFile:f.triageFile}),{code:'FORMAL_RECOVERY_NOT_ELIGIBLE'});
  await assert.rejects(reserveDispatch(f.started.handle,{responseVariant:'stnl-current-native-judgment-v1'}));
});

for(const fault of ['missing-proof','wrong-hash','untriaged-obligation','PASS','malformed','semantic','different-agent','product-change'])
test(`EXECUTE coverage clarification cannot authorize ${fault}`,async t=>{
  const f=await coverageClarificationFixture(t);await captureNative(f.started.handle,f.file,{reviewTriageFile:f.triageFile});
  if(fault==='product-change')await fs.appendFile(path.join(f.root,'src/pay.mjs'),'// changed before clarification\n');
  const conclusion=concludeCoverageClarification(f,{agentId:fault==='different-agent'?'foreign-clarifier':f.agentId,invalidText:fault==='malformed'?'{invalid clarification':null,mutate:result=>{
    if(fault==='missing-proof')delete result.testCoverageOmissions;
    if(fault==='wrong-hash')result.testCoverageOmissions[0].testedFileSha256='sha256:'+'a'.repeat(64);
    if(fault==='untriaged-obligation')result.testCoverageOmissions[0].obligationId='obligation-999';
    if(fault==='PASS'){result.status='TESTS_PASS';delete result.testCoverageOmissions;}
    if(fault==='semantic')result.coverage='pending';
  }});
  if(['different-agent','product-change'].includes(fault))await assert.rejects(conclusion);
  else {
    const refused=await conclusion;assert.equal(refused.captured.nextAction,'blocked');
    assert.equal(refused.captured.captureClass,'coverage-clarification-rejected');
    assert.equal((await resume(f.started.handle)).nextAction,'blocked');
    assert.equal((await captureNative(f.started.handle,refused.file)).replayed,true);
    const {context}=await resolveCurrentExecutionContext(f.specPath);
    const activation=JSON.parse(await fs.readFile(path.join(context.logicalExecutionRoot,'activation.json')));
    await assert.rejects(normalizeSuccessor({specPath:f.specPath,slice:'slice-01',expectedActivationId:activation.activationId}));
    await assert.rejects(fs.stat(path.join(path.dirname(f.dispatch.originFile),'round-3.origin.json')),{code:'ENOENT'});
  }
  await assert.rejects(publish(f.started.handle));
  await assert.rejects(reserveDispatch(f.started.handle,{responseVariant:'stnl-current-native-judgment-v1'}));
});

test('EXECUTE coverage clarification never attaches triage to a previously captured response',async t=>{
  const f=await coverageClarificationFixture(t);await captureNative(f.started.handle,f.file);
  const receipt=path.join(path.dirname(f.dispatch.originFile),'round-1.receipt.json'),before=await fs.readFile(receipt);
  await assert.rejects(captureNative(f.started.handle,f.file,{reviewTriageFile:f.triageFile}),{code:'OWNER_MISMATCH'});
  assert.deepEqual(await fs.readFile(receipt),before);assert.equal((await resume(f.started.handle)).nextAction,'blocked');
});

test('EXECUTE coverage clarification refuses an uncertain observation without a second dispatch',async t=>{
  const f=await coverageClarificationFixture(t,{beforeCapture:async({dispatch})=>{
    const file=path.join(path.dirname(dispatch.originFile),'round-1.observation.json'),observation=JSON.parse(await fs.readFile(file));
    observation.status='uncertain';await fs.writeFile(file,JSON.stringify(observation));
  }});
  await assert.rejects(captureNative(f.started.handle,f.file,{reviewTriageFile:f.triageFile}),{code:'OWNER_UNCERTAIN'});
  await assert.rejects(reserveDispatch(f.started.handle,{responseVariant:'stnl-current-native-judgment-v1'}));
});

test('EXECUTE coverage clarification shares the last remaining invocation with ordinary corrections',async t=>{
  const f=await fixture({single:true,coverageOmission:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);const {started,dispatch:first}=await reserved(f,'stnl-current-native-judgment-v1');
  let dispatch=first;
  for(let round=1;round<=5;round++) {
    if(round<=3)await fs.writeFile(path.join(f.root,'src/pay.mjs'),`export const pay=()=>"broken-${round}";\n`);
    if(round===4)await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
    if(round>1)dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
    const agentId=round===5?'shared-clarification-4':`shared-clarification-${round}`;await bindNative(started.handle,agentId);
    const measured=await verifyNative(dispatch.originFile),{head,...result}=initialPayload(round,round<=3?'TESTS_FAIL':'BLOCKED');
    result.automaticCheckRound=`${round}/5`;result.commands=measured.commands;result.blockers=round<=3?'none':'The approved zero-amount assertion is absent.';
    if(round===5)result.testCoverageOmissions=[{obligationId:'obligation-01',testPath:'src/pay.test.mjs',testedFileSha256:digest(await fs.readFile(path.join(f.root,'src/pay.test.mjs'))),evidence:'No assertion for pay(0).',expectedCorrection:'Add the approved zero-amount assertion.'}];
    const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result}),file=path.join(f.root,`shared-${round}.json`);
    await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse}));
    let reviewTriageFile=null;
    if(round===4) {
      const bytes=await fs.readFile(dispatch.requestFile),request=JSON.parse(bytes);
      reviewTriageFile=path.join(f.root,'shared-triage.json');await fs.writeFile(reviewTriageFile,JSON.stringify({format:'stnl-formal-review-triage-v1',owner:request.owner,
        requestSha256:digest(bytes),responseSha256:digest(Buffer.from(finalResponse)),category:'incomplete-review',inputsAvailable:true,externalBlockers:[],
        missingWork:[{obligationId:'obligation-01',evidence:'Structured proof of the absent zero-amount assertion is missing.',remainingWork:'Provide the authenticated omission proof for the approved requirement.'}]}));
    }
    const captured=await captureNative(started.handle,file,{reviewTriageFile});assert.equal(captured.nextAction,round<5?'reserve-dispatch':'blocked');
  }
  assert.equal((await resume(started.handle)).nextAction,'blocked');
  await assert.rejects(reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'}));
  await assert.rejects(publish(started.handle));
});

for(const defect of ['coverage','discoveryActions'])test(`Rejected BLOCKED ${defect} preserves semantic-refusal publication after resume`,async t=>{
  const f=await coveragePrefixFixture(t,{mutate:r=>{r[defect]='pending';}});
  const bytes=await fs.readFile(f.file);
  assert.equal(f.captured.captureClass,'initial-rejection');assert.equal(f.captured.nextAction,'publish');
  assert.equal((await resume(f.started.handle)).nextAction,'publish');
  assert.equal((await publish(f.started.handle)).publication,'confirmed');
  const state=await inspectCurrentExecution(f.specPath);assert.notEqual(state.normalHandoff?.operation,'VALIDATE_SLICE');
  assert.ok(bytes.equals(await fs.readFile(f.file)));
  await assert.rejects(reserveDispatch(f.started.handle,{responseVariant:'stnl-current-native-judgment-v1'}));
});

for(const phase of ['reserved','running'])test(`Coverage correction cannot use an unconfirmed ${phase} result`,async t=>{
  const f=await fixture({single:true,coverageOmission:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);const {started}=await reserved(f,'stnl-current-native-judgment-v1');
  if(phase==='running')await bindNative(started.handle,'coverage-unconfirmed');
  assert.notEqual((await resume(started.handle)).nextAction,'reserve-dispatch');
  await assert.rejects(reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'}));
  await assert.rejects(publish(started.handle));
});

for(const [name,options] of [
  ['unproved obligation',{mutate:r=>{r.testCoverageOmissions[0].obligationId='obligation-99';}}],
  ['unproved hash',{mutate:r=>{r.testCoverageOmissions[0].testedFileSha256=`sha256:${'0'.repeat(64)}`;}}],
  ['not a selected test',{mutate:r=>{r.testCoverageOmissions[0].testPath='src/pay.mjs';}}],
  ['immutable input test',{inputTest:true}],
  ['real external blocker',{mutate:r=>{delete r.testCoverageOmissions;r.blockers='Required external dependency is unavailable.';}}],
])test(`Initial coverage correction refuses ${name} without publication or a second origin`,async t=>{
  const f=await coveragePrefixFixture(t,options),before=await fs.readFile(f.file);
  assert.equal(f.captured.status,'BLOCKED');assert.equal(f.captured.nextAction,'blocked');
  assert.equal((await resume(f.started.handle)).nextAction,'blocked');
  await assert.rejects(reserveDispatch(f.started.handle,{responseVariant:'stnl-current-native-judgment-v1'}));
  await assert.rejects(publish(f.started.handle));
  assert.ok(before.equals(await fs.readFile(f.file)));
  await assert.rejects(fs.stat(path.join(path.dirname(f.dispatch.originFile),'round-2.origin.json')),{code:'ENOENT'});
});

for(const fault of ['no correction','implementation change','unrelated test','authority drift','changed response'])
test(`Initial coverage correction rejects ${fault} and preserves its first conclusion`,async t=>{
  const f=await coveragePrefixFixture(t),before=await fs.readFile(f.file);
  assert.equal(f.captured.nextAction,'reserve-dispatch');
  assert.equal((await captureNative(f.started.handle,f.file)).replayed,true);
  if(fault==='implementation change')await fs.appendFile(path.join(f.root,'src/pay.mjs'),'// unrelated implementation change\n');
  if(fault==='unrelated test')await fs.writeFile(path.join(f.root,'src/other.test.mjs'),'// not the attested test\n');
  if(fault==='authority drift')await fs.appendFile(f.specPath,'\nAC-002: changed authority.\n');
  if(fault==='changed response') {
    const altered=path.join(f.root,'altered-result.json');await fs.writeFile(altered,JSON.stringify({agentId:'controlled-coverage-prefix',status:'completed',finalResponse:f.finalResponse+' '}));
    await assert.rejects(captureNative(f.started.handle,altered),error=>error.code==='OWNER_MISMATCH');
  }
  await assert.rejects(reserveDispatch(f.started.handle,{responseVariant:'stnl-current-native-judgment-v1'}));
  assert.ok(before.equals(await fs.readFile(f.file)));
  await assert.rejects(fs.stat(path.join(path.dirname(f.dispatch.originFile),'round-2.origin.json')),{code:'ENOENT'});
});

test('Initial exhausted coverage correction remains BLOCKED after five calls and cannot publish',async t=>{
  const f=await fixture({single:true,coverageOmission:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);const {started,dispatch:first}=await reserved(f,'stnl-current-native-judgment-v1');let dispatch=first;
  for(const round of [1,2,3,4,5]) {
    await fs.writeFile(path.join(f.root,'src/pay.mjs'),round<5?`export const pay=()=>"broken${round}";\n`:'export const pay=()=>"paid";\n');
    if(round>1)dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
    const agentId=`exhausted-coverage-${round}`;await bindNative(started.handle,agentId);const measured=await verifyNative(dispatch.originFile);
    const {head,...result}=initialPayload(round,round<5?'TESTS_FAIL':'BLOCKED');result.commands=measured.commands;result.automaticCheckRound=`${round}/5`;
    if(round===5){result.blockers='Zero-amount assertion remains absent.';result.testCoverageOmissions=[{obligationId:'obligation-01',testPath:'src/pay.test.mjs',testedFileSha256:digest(await fs.readFile(path.join(f.root,'src/pay.test.mjs'))),evidence:'No assertion for the zero-amount requirement.',expectedCorrection:'Add the approved missing test.'}];}
    const file=path.join(f.root,`exhausted-${round}.json`);await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})})+'\n');
    const captured=await captureNative(started.handle,file);assert.equal(captured.nextAction,round<5?'reserve-dispatch':'blocked');
  }
  assert.equal((await resume(started.handle)).nextAction,'blocked');
  await assert.rejects(reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'}));
  await assert.rejects(publish(started.handle));
});

test('Initial malformed native response persists a refusal without granting acceptance',async t=>{
  const f=await fixture();
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f);
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  const agentId='controlled-initial-schema-defect';
  await bindNative(started.handle,agentId);
  await verifyNative(dispatch.originFile);
  const file=path.join(f.root,'controlled-schema-tool.json');
  await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse:'{"invalid":'})+'\n');
  const captured=await captureNative(started.handle,file);
  assert.equal(captured.captureClass,'initial-rejection');
  assert.equal((await captureNative(started.handle,file)).replayed,true);
  const published=await publish(started.handle);assert.equal(published.transition.outcome,'rejected');
  const image=await captureCurrentExecution(f.specPath);
  assert.equal(image.inspection.deliveries[0].counters.implementationChecks,0);
  assert.equal(image.inspection.normalHandoff?.operation,'EXECUTE_SLICE');
  const row=JSON.parse(Buffer.from(image.files.get('continuity.json'))).deliveries[0];
  const bundle=JSON.parse(Buffer.from(image.files.get(row.evidence.path)));
  assert.ok(bundle.objects.some(item=>Buffer.from(item.bytesBase64,'base64').toString('utf8')==='{"invalid":'));
});

for(const refusal of ['malformed bytes','TESTS_FAIL with zero exits'])
test(`Benchmark uses quiet native refusal to reserve and verify an independent successor (${refusal})`,async t=>{
 const f=await fixture();t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
 await installCurrentInitial(f);
 const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
 await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
 await bindNative(started.handle,'malformed-first-child');
 const firstMeasured=await verifyNative(dispatch.originFile);
 const {head:firstHead,...rejected}=initialPayload(1,'TESTS_FAIL');
 rejected.commands=firstMeasured.commands;rejected.automaticCheckRound='1/5';
 assert.ok(firstMeasured.commands.every(command=>command.exit===0));
 const firstFile=path.join(f.root,'bench-first-literal.json');
 const firstFinal=refusal==='malformed bytes'?'{"bad":"JSON"}"}':JSON.stringify({format:'stnl-current-native-judgment-v1',result:rejected});
 await fs.writeFile(firstFile,JSON.stringify({agentId:'malformed-first-child',status:'completed',finalResponse:firstFinal}));
 const captured=await captureNative(started.handle,firstFile);
 assert.equal(captured.captureClass,'initial-rejection');
 assert.equal(captured.nextAction,'publish');
 assert.equal((await resume(started.handle)).nextAction,'publish');
 await assert.rejects(()=>reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'}));
 assert.equal((await publish(started.handle)).transition.outcome,'rejected');
 const quiet=await inspectCurrentExecution(f.specPath),{operation,slice,deliveryId}=quiet.normalHandoff;
 const index=await inspectEvidence({specPath:f.specPath,deliveryId}),activationId=quiet.activationId;
 const selected=readNativeSuccessor({operation,slice,deliveryId,activationId},{current:{output:quiet}},index);
 assert.equal(selected.operationAttemptId,started.owner.operationAttemptId);
 assert.throws(()=>readNativeSuccessor({operation,slice,deliveryId,activationId:'wrong'},{current:{output:quiet}},index),/BINDING_MISMATCH/);
 await assert.rejects(()=>begin({specPath:f.specPath,slice,operation,expectedActivationId:activationId}));
 const stockPath=new URL('../skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs',import.meta.url);
 const scope={operation,slice,deliveryId,activationId,spec:f.specPath,workspace:f.root,root:f.root,
   runtime:stockPath.pathname,successor:selected,raw:path.join(f.root,'bench-normalize.raw'),handleFile:path.join(f.root,'bench-normalize.handle.json')};
 const receipt=beginWithReceipt(scope);
 assert.deepEqual(readNativeReceipt(scope),receipt);
 const normalized=JSON.parse(await fs.readFile(scope.raw)),handle=normalized.handle;
 assert.notEqual(normalized.owner.operationAttemptId,selected.operationAttemptId);
 const next=await reserveDispatch(handle,{responseVariant:'stnl-current-native-judgment-v1'});
 assert.equal(JSON.parse(await fs.readFile(next.requestFile)).round,2);
 await bindNative(handle,'independent-corrective-child');
 const measured=await verifyNative(next.originFile);
 const {head,...judgment}=initialPayload(2,'TESTS_PASS');judgment.commands=measured.commands;judgment.automaticCheckRound='2/5';
 const successful=path.join(f.root,'bench-successor-literal.json');
 await fs.writeFile(successful,JSON.stringify({agentId:'independent-corrective-child',status:'completed',
   finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result:judgment})}));
 await captureNative(handle,successful);
 assert.equal((await publish(handle)).transition.outcome,'recorded');
 const after=await inspectCurrentExecution(f.specPath);
 assert.equal(after.normalHandoff?.operation,'VALIDATE_SLICE');
 assert.equal(after.deliveries[0].counters.implementationChecks,1);
 assert.equal((await inspectEvidence({specPath:f.specPath,deliveryId})).successor,undefined);
});

for(const {priorPass,terminal,blockedTerminal,blockedLocal,retryScenario} of [
  ...[false,true,'legacy'].flatMap(priorPass=>(priorPass==='legacy'?[false]:[false,true]).map(terminal=>({priorPass,terminal}))),
  ...['plain','after-findings'].flatMap(blockedTerminal=>[false,true].flatMap(blockedLocal=>[false,true].map(retryScenario=>({priorPass:false,terminal:false,blockedTerminal,blockedLocal,retryScenario}))))
])test(`Initial native judgment EXECUTE, formal NEEDS_FIX, APPLY and new formal use one selected variant${terminal?' with terminal request binding':''}${priorPass?' after prior local PASS':''}${priorPass==='legacy'?' with authenticated historical recovery':''}${blockedTerminal?(blockedLocal?' local':' terminal')+' BLOCKED '+blockedTerminal:''}${retryScenario?' explicit blocked revalidation':''}`,async t=>{
  const f=await fixture({single:!!blockedTerminal,inputTest:!!retryScenario,blockedInput:!!retryScenario});
  // This negative deliberately leaves a dangling history link after archival.
  // Retire only the fixture we allocated before the next segment checks scratch.
  if(priorPass==='legacy') {
    const owned=await fs.lstat(f.root);
    t.after(async()=>{
      const current=await fs.lstat(f.root);
      assert.ok(current.isDirectory()&&current.dev===owned.dev&&current.ino===owned.ino);
      await fs.rm(f.root,{recursive:true});
    });
  }
  await installCurrentInitial(f);
  let ordinal=0,hasFindings=false,findingsResolved=false,historicalEvidenceFile=null,lastRunnerId=null;
  let legacyPublish=null;
  if(priorPass==='legacy') {
    // Reproduce the former producer in an isolated test-only runtime, rather
    // than editing a published evidence bundle or its activation controls.
    const runtime=path.join(f.root,'tmp','legacy-runtime');
    await fs.cp(new URL('../skills/workflows/stnl-slice-executor/runtime/',import.meta.url),runtime,{recursive:true});
    const stateFile=path.join(runtime,'current-evidence-state.mjs');
    const state=await fs.readFile(stateFile,'utf8');
    await fs.writeFile(stateFile,state.replace("if(base.bundle.implementation.length) {\n      const first=records.find", "if(base.cycle&&base.bundle.implementation.length) {\n      const first=records.find"));
    legacyPublish=(await import(pathToFileURL(path.join(runtime,'execution-current-operation.mjs')))).publish;
  }
  async function operation(kind,{before=null,after=null,status,findings=[],retry=false,terminalRequest=null}={}) {
    if(before!==null) await fs.writeFile(path.join(f.root,'src/pay.mjs'),before);
    const inspection=await inspectCurrentExecution(f.specPath);
    const started=retry&&blockedLocal&&blockedTerminal==='plain'
      ?JSON.parse((await run(process.execPath,[path.join(repo,'skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs'),
        'begin','--spec-path',f.specPath,'--slice','slice-01','--expected-activation-id',inspection.activationId,
        '--operation',kind,'--retry-blocked'])).stdout)
      :await begin({specPath:f.specPath,slice:'slice-01',
        expectedActivationId:inspection.activationId,operation:kind,retryBlocked:retry});
    if(retry)await assert.rejects(begin({specPath:f.specPath,slice:'slice-01',expectedActivationId:inspection.activationId,operation:kind,retryBlocked:true}));
    if(after!==null) await fs.writeFile(path.join(f.root,'src/pay.mjs'),after);
    if(terminal && kind!=='VALIDATE_SLICE')await assert.rejects(
      reserveDispatch(started.handle,{terminal:true}),error=>error.code==='INVALID_CURRENT_IMAGE');
    if(retry) {
      const output=path.join(f.root,'src/pay.mjs'),bytes=await fs.readFile(output);
      await fs.appendFile(output,'// forbidden output edit after admission\n');
      await assert.rejects(reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1',terminal:!blockedLocal}),/outputs and scope must stay unchanged/);
      await fs.writeFile(output,bytes);
    }
    const selectedTerminal=terminalRequest??((terminal||!!blockedTerminal&&!blockedLocal&&status==='BLOCKED') && kind==='VALIDATE_SLICE');
    if(retry)await assert.rejects(reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1',terminal:!selectedTerminal}),/preserve local versus terminal/);
    const dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1',terminal:selectedTerminal});
    const agentId=`mechanical-initial-cycle-${++ordinal}`;
    if(retry)await assert.rejects(bindNative(started.handle,lastRunnerId),/new independent agent/);
    await bindNative(started.handle,agentId);lastRunnerId=agentId;
    const measured=await verifyNative(dispatch.originFile);
    const request=JSON.parse(await fs.readFile(dispatch.requestFile));
    assert.equal(Object.hasOwn(request,'terminal'),selectedTerminal);
    let result;
    if(kind==='EXECUTE_SLICE') {
      const {head,...semantic}=initialPayload(1);
      result=semantic;
      result.commands=measured.commands;
    } else if(kind==='VALIDATE_SLICE') result={status,
      commands:measured.commands,evidence:'The prepared pay assertion was executed with its recorded exit.',
      findingReferences:findings.length?'finding-01':hasFindings&&!findingsResolved&&(status==='PASS'||status==='BLOCKED')?'finding-01':'none',
      findingDispositions:findings.length?'finding-01=active':status==='BLOCKED'&&hasFindings&&!findingsResolved?'finding-01=active':status==='PASS'&&hasFindings&&!findingsResolved?'finding-01=resolved':'none',
      blockers:status==='BLOCKED'?'Terminal acceptance requires unavailable independent QA proof.':'none',unexpectedWorkspaceEffects:'none',persistenceSummary:'No runner edits.'};
    else result={status:'TESTS_PASS',automaticCheckRound:'1/3',
      discoverySources:'Approved task, source and test.',discoveryActions:'Inspected approved source and test.',
      verificationTypesConsidered:'Approved Node module test.',nonApplicabilityRationale:'none',
      noVerificationCommandConfirmation:'An applicable check ran.',commands:measured.commands,
      resultOfEachCommandAndExitCode:'The approved module test completed.',
      selectedChecks:'Approved Node module test.',selectionRationale:'AC-001 coverage.',
      coverage:'The pay export is exercised by the prepared test.',findingsVerified:'finding-01',
      correctionsCovered:'The pay export now equals paid.',regressionsSelected:'Pay import assertion.',
      unsupportedActiveFindings:'none',failures:'none',evidenceOrFailureSummary:'The approved test exited zero.',
      affectedFilesOrBehaviors:'src/pay.mjs',blockers:'none',unexpectedWorkspaceEffects:'none',
      persistenceSummary:'The native helper retained the reviewed observation; the runner made no product changes.'};
    if(findings.length)hasFindings=true;
    if(kind==='VALIDATE_SLICE'&&status==='PASS'&&hasFindings)findingsResolved=true;
    const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result,
      ...(kind==='VALIDATE_SLICE'?{newFindings:findings.map(item=>({...item,originAttempt:request.attemptId}))}:{})});
    const file=path.join(f.root,`mechanical-initial-cycle-${ordinal}.json`);
    await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse})+'\n');
    const captured=await captureNative(started.handle,file);
    assert.equal(captured.status,kind==='APPLY_FINDINGS'?'TESTS_PASS':status??'TESTS_PASS');
    const capturedProof=await fs.readFile(dispatch.originFile.replace('.origin.json','.verification.json'));
    let published;
    if(priorPass==='legacy'&&kind==='APPLY_FINDINGS') {
      const proofFile=dispatch.originFile.replace('.origin.json','.verification.json');
      const proof=await fs.readFile(proofFile),response=await fs.readFile(file);
      const marker=path.join(path.dirname(dispatch.originFile),'owner.json'),ownerBytes=await fs.readFile(marker);
      await assert.rejects(publish(started.handle),/first formal anchor/);
      const badFile=path.join(f.root,'tmp','wrong-history.json');
      await fs.writeFile(badFile,(await fs.readFile(historicalEvidenceFile,'utf8'))+' ');
      await assert.rejects(publish(started.handle,{historicalEvidenceFile:badFile}),/sealed formal predecessor/);
      const altered=JSON.parse(await fs.readFile(historicalEvidenceFile,'utf8'));
      altered.validation.origin.deliveryId='foreign-owner';await fs.writeFile(badFile,JSON.stringify(altered));
      await assert.rejects(publish(started.handle,{historicalEvidenceFile:badFile}),/sealed formal predecessor/);
      const alias=path.join(f.root,'tmp','history-link.json');await fs.symlink(historicalEvidenceFile,alias);
      await assert.rejects(publish(started.handle,{historicalEvidenceFile:alias}));
      assert.deepEqual(await fs.readFile(marker),ownerBytes,'refused sources cannot mutate operation controls');
      await assert.rejects(fs.stat(path.join(path.dirname(dispatch.originFile),'candidate')),{code:'ENOENT'});
      await assert.rejects(publish(started.handle,{historicalEvidenceFile,checkpoint:phase=>{
        if(phase==='before-backup')throw new Error('controlled historical publication interruption');
      }}),/controlled historical publication interruption/);
      published=await publish(started.handle,{historicalEvidenceFile});
      await fs.rename(historicalEvidenceFile,historicalEvidenceFile+'.archived');
      assert.equal((await resume(started.handle)).phase,'committed','completed recovery does not need historical input');
      historicalEvidenceFile=null;
      assert.deepEqual(await fs.readFile(proofFile),proof,'recovery never reruns captured verification');
      assert.deepEqual(await fs.readFile(file),response,'literal conclusion is unchanged');
    } else {
      if(historicalEvidenceFile&&kind==='APPLY_FINDINGS')await assert.rejects(
        publish(started.handle,{historicalEvidenceFile}),/absent first formal anchor/);
      if(historicalEvidenceFile&&kind==='VALIDATE_SLICE')await assert.rejects(
        publish(started.handle,{historicalEvidenceFile}),/captured APPLY/);
      published=await (priorPass==='legacy'&&status==='NEEDS_FIX'?legacyPublish:publish)(started.handle);
    }
    assert.equal(published.publication,'confirmed');
    assert.deepEqual(await fs.readFile(dispatch.originFile.replace('.origin.json','.verification.json')),capturedProof,'publication cannot rerun verification');
    const continuity=JSON.parse(await fs.readFile(path.join(f.root,'specs/pay/requirements-execution/continuity.json')));
    const bundle=JSON.parse(await fs.readFile(path.join(f.root,'specs/pay/requirements-execution',continuity.deliveries[0].evidence.path)));
    for(const check of [...bundle.implementation,...bundle.findingsChecks])assert.equal(check.contract.terminal,null);
    if(kind==='VALIDATE_SLICE')assert.deepEqual(bundle.validation.contract.terminal,request.terminal??null);
    if(priorPass&&priorPass!=='legacy'&&kind==='VALIDATE_SLICE'&&status==='NEEDS_FIX') {
      assert.equal(bundle.validation.id,'attempt-02');
      assert.equal(bundle.support.find(item=>item.id==='attempt-01')?.kind,'validation',
        'later formal must preserve the first formal CAS anchor for subsequent APPLY');
    }
    if(priorPass&&kind==='VALIDATE_SLICE'&&status==='PASS'&&!hasFindings) {
      historicalEvidenceFile=path.join(f.root,'tmp','first-formal-history.json');
      await fs.copyFile(path.join(f.root,'specs/pay/requirements-execution',continuity.deliveries[0].evidence.path),historicalEvidenceFile);
    }
    return inspectCurrentExecution(f.specPath);
  }
  const paid='export const pay=()=>"paid";\n';
  const broken='export const pay=()=>"broken";\n';
  const execute=await operation('EXECUTE_SLICE',{after:paid});
  assert.equal(execute.normalHandoff.operation,'VALIDATE_SLICE');
  if(priorPass)await operation('VALIDATE_SLICE',{status:'PASS'});
  async function terminalBlocked() {
    const result=await operation('VALIDATE_SLICE',{status:'BLOCKED'});
    assert.equal(result.state,'VALIDATION_BLOCKED',JSON.stringify(result));
    assert.equal(result.deliveries[0].formalStatus,'BLOCKED');
    assert.equal(result.deliveries[0].observedValidation,'revalidation-required');
    assert.equal(result.normalHandoff,null);
    const task=await fs.readFile(path.join(f.root,'specs/pay/requirements-execution/tasks/slice-01.md'),'utf8');
    assert.match(task,/- Current action: blocked/);
    assert.match(task,/- Current validation: revalidation-required/);
    if(retryScenario) {
      const selected={specPath:f.specPath,slice:'slice-01',expectedActivationId:result.activationId,operation:'VALIDATE_SLICE'};
      await assert.rejects(begin(selected),'ordinary handoff cannot silently retry BLOCKED');
      await assert.rejects(begin({...selected,retryBlocked:true,operation:'APPLY_FINDINGS'}));
      const source=path.join(f.root,'src/pay.mjs'),sourceBytes=await fs.readFile(source);
      await fs.appendFile(source,'// unauthorized output change\n');
      await assert.rejects(begin({...selected,retryBlocked:true}),/outputs and scope must stay unchanged/);
      await fs.writeFile(source,sourceBytes);
      const specBytes=await fs.readFile(f.specPath);await fs.appendFile(f.specPath,'\nAC-002: another contract.\n');
      await assert.rejects(begin({...selected,retryBlocked:true}));await fs.writeFile(f.specPath,specBytes);
      const evidenceRoot=path.join(f.root,'specs/pay/requirements-execution');
      const c=JSON.parse(await fs.readFile(path.join(evidenceRoot,'continuity.json')));
      const beforeBundle=JSON.parse(await fs.readFile(path.join(evidenceRoot,c.deliveries[0].evidence.path)));
      const blockedRecord=beforeBundle.validation;
      const overlapping=path.join(f.root,'src/pay.test.mjs'),overlapBytes=await fs.readFile(overlapping);
      await fs.appendFile(overlapping,'// declared input also lies in authorized output area\n');
      await assert.rejects(begin({...selected,retryBlocked:true}),/outputs and scope must stay unchanged/);
      await fs.writeFile(overlapping,overlapBytes);
      const input=path.join(f.root,'docs/qa.html'),inputBytes=await fs.readFile(input),inputMode=(await fs.stat(input)).mode&0o777;
      await fs.chmod(input,inputMode===0o600?0o644:0o600);
      await assert.rejects(begin({...selected,retryBlocked:true}));await fs.chmod(input,inputMode);
      await fs.unlink(input);await assert.rejects(begin({...selected,retryBlocked:true}));
      await fs.writeFile(input,inputBytes,{mode:inputMode});
      const added=path.join(f.root,'src/unapproved.mjs');await fs.writeFile(added,'new output scope');
      await assert.rejects(begin({...selected,retryBlocked:true}));await fs.unlink(added);
      // Only an exclusive declared input outside all output areas may refresh.
      await fs.appendFile(input,'QA prerequisite addressed\n');
      const retried=await operation('VALIDATE_SLICE',{status:'PASS',retry:true,terminalRequest:!blockedLocal});
      assert.equal(retried.deliveries[0].formalStatus,'PASS');
      const nextC=JSON.parse(await fs.readFile(path.join(evidenceRoot,'continuity.json')));
      const nextBundle=JSON.parse(await fs.readFile(path.join(evidenceRoot,nextC.deliveries[0].evidence.path)));
      assert.deepEqual(nextBundle.support.find(record=>record.id===blockedRecord.id),blockedRecord,
        'explicit revalidation retains the literal authenticated BLOCKED record');
      const bundleFile=path.join(evidenceRoot,nextC.deliveries[0].evidence.path),finalBytes=await fs.readFile(bundleFile);
      const changed=structuredClone(nextBundle);changed.support.find(record=>record.id===blockedRecord.id).recordUtf8+='tampered';
      await fs.writeFile(bundleFile,JSON.stringify(changed));
      try{await assert.rejects(inspectCurrentExecution(f.specPath));}finally{await fs.writeFile(bundleFile,finalBytes);}
      assert.equal((await inspectCurrentExecution(f.specPath)).deliveries[0].formalStatus,'PASS');
      assert.equal(JSON.parse(await fs.readFile(path.join(evidenceRoot,'activation.json'))).activeAttempt,null);
      await assert.rejects(begin({...selected,expectedActivationId:retried.activationId,retryBlocked:true}),/recorded formal BLOCKED/);
    }
  }
  if(blockedTerminal==='plain') {
    // The first formal may request integral scope; do not manufacture a second
    // validation after a complete local PASS merely to exercise BLOCKED.
    await terminalBlocked();return;
  }
  const finding={id:'finding-01',severity:'blocking',problem:'The pay export returns broken.',
    evidence:'The prepared assertion fails on the pay result.',impact:'AC-001 is unmet.',
    relatedAuthority:'AC-001',expectedCorrection:'Restore the pay result to paid.'};
  const formal=await operation('VALIDATE_SLICE',{before:broken,status:'NEEDS_FIX',findings:[finding]});
  assert.equal(formal.normalHandoff.operation,'APPLY_FINDINGS');
  const apply=await operation('APPLY_FINDINGS',{after:paid});
  assert.equal(apply.normalHandoff.operation,'VALIDATE_SLICE');
  if(blockedTerminal==='after-findings'){await terminalBlocked();return;}
  const final=await operation('VALIDATE_SLICE',{status:'PASS'});
  assert.equal(final.deliveries[0].formalStatus,'PASS');
  assert.deepEqual(final.deliveries[0].counters,
    {implementationChecks:1,findingsChecks:1,validationAttempts:priorPass?3:2,findings:1});
});

test('Initial ingress installs reviewed bytes once and reads back pristine',async()=>{
  const f=await fixture();
  const installed=await installCurrentInitial(f);
  assert.equal(installed.publication,'confirmed');
  const image=await inspectCurrentExecution(f.specPath);
  assert.equal(image.state,'MATERIALIZED_PRISTINE');
  assert.deepEqual(image.normalHandoff.operation,'EXECUTE_SLICE');
  await assert.rejects(installCurrentInitial(f),error=>error.code==='STALE_BASE');
  assert.equal((await inspectCurrentExecution(f.specPath)).activationId,image.activationId);
});

test('shared ancestor file claim has consistent Initial baseline, readback and active capture',async t=>{
  const f=await fixture({kind:'lifecycle',sharedAncestor:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await fs.writeFile(path.join(f.root,'docs/unrelated.txt'),'protected sibling\n');
  await fs.symlink('unrelated.txt',path.join(f.root,'docs/unselected-link'));
  const before=await fs.readFile(f.specPath);
  const installed=await installCurrentInitial(f);
  assert.equal(installed.publication,'confirmed');assert.equal(installed.cleanup,'complete');
  const image=await captureCurrentExecution(f.specPath);
  assert.equal(image.inspection.state,'MATERIALIZED_PRISTINE');
  const current=JSON.parse(Buffer.from(image.files.get('continuity.json'))).deliveries[0];
  assert.deepEqual(current.baseline,image.observedByDelivery.get(current.deliveryId).manifest);
  assert.deepEqual(current.baseline.entries.find(x=>x.path==='docs'),{path:'docs',kind:'directory',children:[]});
  assert.deepEqual(current.baseline.entries.find(x=>x.path==='docs/report.md'),{path:'docs/report.md',kind:'absent'});
  assert.ok(!current.baseline.entries.some(x=>x.path==='docs/spec'||x.path.includes('unrelated')||x.path.includes('unselected')));
  const started=await begin({specPath:f.specPath,slice:'slice-01',expectedActivationId:image.inspection.activationId,operation:'EXECUTE_SLICE'});
  const active=await captureCurrentActiveExecution(f.specPath,started.owner);
  assert.deepEqual(active.observedByDelivery.get(current.deliveryId).manifest,current.baseline);
  assert.deepEqual(await fs.readFile(f.specPath),before);
  assert.equal(await fs.readFile(path.join(f.root,'docs/unrelated.txt'),'utf8'),'protected sibling\n');
});

test('future output with missing ancestor publishes without mkdir and preserves reviewed bytes',async t=>{
  const f=await fixture({kind:'lifecycle',sharedAncestor:true,missingAncestor:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const before=await captureExecutionTree(f.preparationRoot);
  const installed=await installCurrentInitial(f);
  assert.equal(installed.publication,'confirmed');
  const image=await captureCurrentExecution(f.specPath);
  assert.equal(image.inspection.state,'MATERIALIZED_PRISTINE');
  const current=JSON.parse(Buffer.from(image.files.get('continuity.json'))).deliveries[0];
  assert.deepEqual(current.baseline.entries.find(entry=>entry.path==='docs/missing'),{path:'docs/missing',kind:'absent'});
  assert.deepEqual(image.observedByDelivery.get(current.deliveryId).manifest,current.baseline);
  assert.deepEqual(await captureExecutionTree(f.preparationRoot),before);
  assert.equal(await fs.stat(path.join(f.root,'docs/missing')).catch(()=>null),null);
});

test('CLI installs present file and recovers the same activation from another cwd',async t=>{
  const f=await fixture({kind:'lifecycle',sharedAncestor:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await fs.writeFile(path.join(f.root,'docs/report.md'),'reviewed product document\n');
  const reviewFile=path.join(f.root,'review.json');await fs.writeFile(reviewFile,JSON.stringify(f.review));
  const installer=path.join(repo,'skills/workflows/stnl-slice-executor/runtime/install-current-initial.mjs');
  await assert.rejects(run(process.execPath,[installer,'--spec-path',f.specPath,
    '--preparation-root',f.preparationRoot,'--review-file',reviewFile],{cwd:'/tmp'}),error=>/STALE_APPROVAL/u.test(error.stderr));
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
  const allocated=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
  await fs.cp(f.preparationRoot,allocated.candidateExecutionRoot,{recursive:true});
  await approveSyntheticPreparation({specPath:f.specPath,candidateExecutionRoot:allocated.candidateExecutionRoot});
  const installed=JSON.parse((await run(process.execPath,[installer,'--spec-path',f.specPath,
    '--preparation-root',allocated.candidateExecutionRoot,'--review-file',reviewFile],{cwd:'/tmp'})).stdout);
  assert.equal(installed.publication,'confirmed');assert.equal(installed.cleanup,'complete');
  const image=await captureCurrentExecution(f.specPath);
  const current=JSON.parse(Buffer.from(image.files.get('continuity.json'))).deliveries[0];
  assert.deepEqual(current.baseline.entries.find(x=>x.path==='docs'),{path:'docs',kind:'directory',children:['report.md']});
  assert.equal(current.baseline.entries.find(x=>x.path==='docs/report.md').kind,'file');
  assert.deepEqual(image.observedByDelivery.get(current.deliveryId).manifest,current.baseline);

  const pending=await fixture({kind:'lifecycle',sharedAncestor:true});
  t.after(()=>fs.rm(pending.root,{recursive:true,force:true}));
  let allocation;
  await assert.rejects(installCurrentInitial({...pending,checkpoint:step=>{
    if(step==='after-activation')throw Error('controlled shared ancestor interruption');
  }}),error=>{allocation=error.allocation;return /controlled shared ancestor interruption/u.test(error.message)&&!!allocation;});
  const before=await captureCurrentExecution(pending.specPath);
  const {workspace}=await resolveCurrentExecutionContext(pending.specPath);
  const tree=await captureExecutionTree(workspace.executionRoot);
  const result=JSON.parse((await run(process.execPath,[installer,'--spec-path',pending.specPath,
    '--recover-allocation',allocation],{cwd:'/tmp'})).stdout);
  assert.equal(result.publication,'confirmed');assert.equal(result.cleanup,'complete');
  const after=await captureCurrentExecution(pending.specPath);
  assert.deepEqual(after.activationBytes,before.activationBytes);assert.deepEqual(after.files,before.files);
  assert.deepEqual((await captureExecutionTree(workspace.executionRoot)).identity,tree.identity);
  assert.equal(await fs.lstat(allocation).catch(()=>null),null);
});

for(const unsafe of ['target-symlink','ancestor-symlink','file-ancestor','hardlink','file-kind','recipe-kind'])
test(`refuses ${unsafe} before Initial writes`,async t=>{
  const f=await fixture({kind:'lifecycle',sharedAncestor:true,missingAncestor:['ancestor-symlink','file-ancestor'].includes(unsafe)});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  if(unsafe==='target-symlink')await fs.symlink('../src/pay.test.mjs',path.join(f.root,'docs/report.md'));
  if(unsafe==='ancestor-symlink')await fs.symlink('../src',path.join(f.root,'docs/missing'));
  if(unsafe==='file-ancestor')await fs.writeFile(path.join(f.root,'docs/missing'),'not a directory\n');
  if(unsafe==='hardlink')await fs.link(path.join(f.root,'src/pay.test.mjs'),path.join(f.root,'docs/report.md'));
  if(unsafe==='file-kind')await fs.mkdir(path.join(f.root,'docs/report.md'));
  if(unsafe==='recipe-kind'){
    await fs.unlink(path.join(f.root,'src/pay.test.mjs'));
    await fs.mkdir(path.join(f.root,'src/pay.test.mjs'));
  }
  const before=await captureExecutionTree(f.preparationRoot);
  await assert.rejects(installCurrentInitial(f),error=>['UNSAFE_PATH','EVIDENCE_STALE'].includes(error.code));
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
  assert.deepEqual(await captureExecutionTree(f.preparationRoot),before);
});

test('full Initial closure survives terminal proof and supported completed publication',async t=>{
  const f=await fixture({kind:'lifecycle',sharedAncestor:true,single:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const execute=await reserved(f,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  await fs.writeFile(path.join(f.root,'docs/report.md'),'product evidence\n');
  const agentId='mechanical-shared-closure';await bindNative(execute.started.handle,agentId);
  const measured=await verifyNative(execute.dispatch.originFile),{head,...result}=initialPayload(1);
  result.commands=measured.commands;result.affectedFilesOrBehaviors='src/pay.mjs; docs/report.md';
  const tool=path.join(f.root,'mechanical-shared-closure.json');
  await fs.writeFile(tool,JSON.stringify({agentId,status:'completed',finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})}));
  await captureNative(execute.started.handle,tool);await publish(execute.started.handle);
  const {context}=await resolveCurrentExecutionContext(f.specPath);
  const {normalizedFormal}=await import('./fixtures/current-native-normalization.mjs');
  await normalizedFormal({...f,view:{execution:context.logicalExecutionRoot},delivery:{slice:'slice-01'}},
    {terminal:true,responseVariant:'stnl-current-native-judgment-v1'});
  const source=await captureCurrentExecution(f.specPath);assert.equal(source.inspection.state,'COMPLETE');
  const prior=JSON.parse(Buffer.from(source.files.get('continuity.json'))).deliveries[0];
  const {createCurrentNativeValidationCapture}=await import('../skills/workflows/stnl-slice-executor/runtime/current-native-validation-capture.mjs');
  const contents=await fs.readdir(f.root);
  await assert.rejects(createCurrentNativeValidationCapture({specPath:f.specPath,deliveryId:prior.deliveryId,captureParent:f.root}),
    error=>error.code==='UNSUPPORTED_FORMAT'&&/Initial/u.test(error.message));
  assert.deepEqual(await fs.readdir(f.root),contents,'offline v3 refusal happens before capture allocation');
  const draft=await preparePreparationCandidate({specPath:f.specPath,operation:'REPLAN',completedDeliveryIds:[prior.deliveryId]});
  for(const name of ['plan.md','tasks.md'])await fs.writeFile(path.join(draft.candidateExecutionRoot,name),
    Buffer.from(Buffer.from(source.files.get(name)).toString('utf8').split('\n').filter(line=>!line.includes('| 01 -')).join('\n')));
  const {publishPreparationCandidate}=await import('../skills/workflows/stnl-execution-planner/runtime/publish-task-candidate.mjs');
  const options={specPath:f.specPath,candidateExecutionRoot:draft.candidateExecutionRoot};
  const proposal=await publishPreparationCandidate(options);
  const approve=request=>({...structuredClone(request),decision:'approved',summary:'Mechanical closure compatibility review.',
    evidenceDecisions:request.evidenceDecisions.map(item=>({...item,reason:'Retain exact source proof.'}))});
  const reviewDecision={globalReview:approve(proposal.reviewRequest.globalReview),
    deliveries:proposal.reviewRequest.deliveries.map(item=>({deliveryId:item.deliveryId,review:approve(item.review)}))};
  await assert.rejects(publishPreparationCandidate({...options,reviewDecision}),error=>error.code==='STALE_APPROVAL');
  await approveSyntheticPreparation(options);
  const published=await publishPreparationCandidate({...options,reviewDecision});
  assert.equal(published.publication,'confirmed');assert.equal(published.cleanup,'complete');
  const after=await captureCurrentExecution(f.specPath),completed=JSON.parse(Buffer.from(after.files.get('continuity.json'))).completed[0];
  assert.deepEqual(completed.baseline,prior.baseline);
  const retained=JSON.parse(Buffer.from(after.files.get(completed.evidence.path)));
  const original=JSON.parse(Buffer.from(source.files.get(prior.evidence.path)));
  assert.equal(digest(Buffer.from(JSON.stringify(retained.objects))),digest(Buffer.from(JSON.stringify(original.objects))));
  assert.equal(digest(Buffer.from(JSON.stringify(retained.validation))),digest(Buffer.from(JSON.stringify(original.validation))));
  assert.equal(after.inspection.completed[0].observedValidation,'current');
  assert.equal(after.inspection.completed[0].formalStatus,'PASS');
});

test('recovery preserves a literal earlier projected baseline without granting EXECUTE',async t=>{
  const f=await fixture({kind:'lifecycle',sharedAncestor:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const {context,workspace}=await resolveCurrentExecutionContext(f.specPath);
  const {approveInitialPreparation,validateCurrentPreparation}=await import('../skills/workflows/stnl-execution-planner/runtime/execution-preparation-current.mjs');
  const {observeCurrentDeliveryWork}=await import('../skills/workflows/stnl-execution-planner/runtime/execution-current-reader.mjs');
  const {validateCurrentCandidate}=await import('../skills/workflows/stnl-execution-planner/runtime/execution-current.mjs');
  const {publishExecutionUpdate}=await import('../skills/workflows/stnl-execution-planner/runtime/execution-publication.mjs');
  const {assertPreparationCandidate}=await import('../skills/workflows/stnl-execution-planner/runtime/prepare-plan-candidate.mjs');
  const artifacts=new Map();
  for(const item of (await captureExecutionTree(f.preparationRoot)).files)if(item.type==='file')
    artifacts.set(item.path,await fs.readFile(path.join(f.preparationRoot,item.path)));
  const requirementsAuthority=(await inspectCurrentExecution(f.specPath)).requirementsAuthority;
  const approved=approveInitialPreparation({context,requirementsAuthority,artifacts,review:f.review});
  const prepared=validateCurrentPreparation({context,requirementsAuthority,snapshotBytes:approved.bytes,artifacts});
  const deliveries=[];
  for(const [index,item] of approved.snapshot.deliveries.entries()) {
    const current={slice:item.slice,deliveryId:item.deliveryId,localRevision:1,authoritySha256:item.review.authoritySha256,
      validation:'unvalidated',evidence:null,counters:{implementationChecks:0,findingsChecks:0,validationAttempts:0,findings:0},
      baseline:{format:'stnl-current-work-v1',entries:[]},normalization:null,lastDiagnostic:null};
    // Author an earlier supported image as test setup, not a native proof or migration.
    current.baseline=(await observeCurrentDeliveryWork({context,delivery:approved.snapshot.normativeProjection.deliveries[index],
      sections:prepared.currentArtifacts.deliveries[index].sections,current,bundle:null})).manifest;
    deliveries.push(current);
  }
  assert.ok(deliveries[0].baseline.entries.some(item=>item.path==='docs/report.md'));
  assert.ok(!deliveries[0].baseline.entries.some(item=>item.path==='docs'));
  const files=new Map([...artifacts,['approved-preparation.json',Buffer.from(approved.bytes)],
    ['continuity.json',Buffer.from(JSON.stringify({format:'stnl-delivery-continuity-v2',nextSliceOrdinal:3,deliveries,completed:[]})+'\n')]]);
  validateCurrentCandidate({files});
  const draft=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
  for(const [name,bytes] of files) {
    const target=path.join(draft.candidateExecutionRoot,name);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,bytes);
  }
  const owned=await assertPreparationCandidate(draft.candidateExecutionRoot,f.specPath);
  let allocation;
  await assert.rejects(publishExecutionUpdate({workspace,candidateExecutionRoot:draft.candidateExecutionRoot,
    expectedTree:null,expectedActivationId:null,currentInitial:true,preparationRecord:owned.marker,
    authorizeDiff:async()=>{},validateCandidate:async()=>prepared.authority,
    readActivated:async()=>({activation:JSON.parse(Buffer.from((await captureCurrentExecution(f.specPath)).activationBytes))}),
    checkpoint:step=>{if(step==='after-activation')throw Error('controlled earlier Initial pending publication');}}),
    error=>{allocation=error.allocation;return /controlled earlier Initial pending publication/u.test(error.message)&&!!allocation;});
  const before=await captureCurrentExecution(f.specPath),tree=await captureExecutionTree(workspace.executionRoot);
  assert.equal(before.inspection.state,'EVIDENCE_STALE');assert.equal(before.inspection.normalHandoff?.operation,'VALIDATE_SLICE');
  const recovered=await recoverCurrentInitialPublication({specPath:f.specPath,allocation});
  assert.equal(recovered.publication,'confirmed');assert.equal(recovered.cleanup,'complete');
  const after=await captureCurrentExecution(f.specPath);
  assert.deepEqual(after.activationBytes,before.activationBytes);assert.deepEqual(after.files,before.files);
  assert.deepEqual((await captureExecutionTree(workspace.executionRoot)).identity,tree.identity);
  assert.deepEqual(JSON.parse(Buffer.from(after.files.get('continuity.json'))).deliveries,deliveries);
  await assert.rejects(begin({specPath:f.specPath,slice:'slice-01',expectedActivationId:after.inspection.activationId,operation:'EXECUTE_SLICE'}),
    error=>['UNSUPPORTED_FORMAT','EVIDENCE_STALE'].includes(error.code));
  await assert.rejects(begin({specPath:f.specPath,slice:'slice-01',expectedActivationId:after.inspection.activationId,operation:'VALIDATE_SLICE'}),
    error=>error.code==='EVIDENCE_INCOMPLETE');
});

test('terminal uses the other Initial full closure and retains removed in-domain leaves',async t=>{
  const f=await fixture({kind:'lifecycle',sharedAncestor:true,independentAreas:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await fs.writeFile(path.join(f.root,'src/retired.mjs'),'export const retired=true;\n');
  await installCurrentInitial(f);
  const {context}=await resolveCurrentExecutionContext(f.specPath);
  const {normalizedFormal}=await import('./fixtures/current-native-normalization.mjs');
  for(const [index,directory] of ['src','other'].entries()) {
    const slice=`slice-0${index+1}`,image=await captureCurrentExecution(f.specPath);
    const current=JSON.parse(Buffer.from(image.files.get('continuity.json'))).deliveries[index];
    assert.deepEqual(image.observedByDelivery.get(current.deliveryId).manifest,current.baseline,slice+' pristine');
    const execute=await reserved(f,'stnl-current-native-judgment-v1');
    assert.equal(execute.started.owner.slice,slice);
    await fs.writeFile(path.join(f.root,directory,'pay.mjs'),'export const pay=()=>"paid";\n');
    if(index===0)await fs.writeFile(path.join(f.root,'docs/report.md'),'nested file\n');
    const agentId='mechanical-closure-delivery-'+index;await bindNative(execute.started.handle,agentId);
    const measured=await verifyNative(execute.dispatch.originFile),{head,...result}=initialPayload(1);
    result.commands=measured.commands;result.affectedFilesOrBehaviors=directory+'/pay.mjs';
    const tool=path.join(f.root,agentId+'.json');await fs.writeFile(tool,JSON.stringify({agentId,status:'completed',
      finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})}));
    await captureNative(execute.started.handle,tool);await publish(execute.started.handle);
    await normalizedFormal({...f,view:{execution:context.logicalExecutionRoot},delivery:{slice}},
      {terminal:index===1,responseVariant:'stnl-current-native-judgment-v1'});
  }
  const source=await captureCurrentExecution(f.specPath);assert.equal(source.inspection.state,'COMPLETE');
  assert.equal(Object.hasOwn(source.inspection.deliveries[0],'initialObservation'),false);
  const first=JSON.parse(Buffer.from(source.files.get('continuity.json'))).deliveries[0];
  assert.ok(source.observedByDelivery.get(first.deliveryId).manifest.entries.some(item=>item.path==='docs'&&item.kind==='directory'));
  await fs.unlink(path.join(f.root,'src/retired.mjs'));
  const after=await captureCurrentExecution(f.specPath);
  assert.notEqual(after.inspection.state,'COMPLETE');
  assert.deepEqual(after.observedByDelivery.get(first.deliveryId).manifest.entries.find(item=>item.path==='src/retired.mjs'),
    {path:'src/retired.mjs',kind:'absent'});
});

test('Initial promotes the same registered PLAN inode and retires only its controls',async()=>{
  const f=await fixture();
  const {workspace}=await resolveCurrentExecutionContext(f.specPath);
  const prepared=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
  const candidate=prepared.candidateExecutionRoot;
  await fs.cp(f.preparationRoot,candidate,{recursive:true});
  const before=await captureExecutionTree(candidate),source=await captureExecutionTree(f.preparationRoot);
  const installed=await installCurrentInitial({...f,preparationRoot:candidate});
  assert.equal(installed.publication,'confirmed');assert.equal(installed.cleanup,'complete');
  assert.equal(installed.candidateRoot,candidate);assert.equal(installed.preparationDisposition,'retired');
  const live=await captureExecutionTree(workspace.executionRoot);
  assert.deepEqual(live.identity,before.identity,'Initial must rename the reviewed PLAN, not copy its tree');
  assert.deepEqual(live.files.filter(item=>!['activation.json','approved-preparation.json','continuity.json'].includes(item.path)),before.files);
  assert.deepEqual(await captureExecutionTree(f.preparationRoot),source,'external input remains unchanged');
  assert.equal(await fs.stat(candidate).catch(()=>null),null);
  assert.equal(await fs.stat(`${candidate}.owner.json`).catch(()=>null),null);
  assert.equal(await fs.stat(installed.allocation).catch(()=>null),null);
  const roots=await resolveExecutionFilesystemRoots(workspace);
  assert.deepEqual(JSON.parse(await fs.readFile(roots.preparationRegistry)).allocations,[]);
});

for(const point of ['after-install','after-activation-intent'])test(`Initial recovery restores absence and retires its same candidate at ${point}`,async()=>{
  const f=await fixture(),source=await captureExecutionTree(f.preparationRoot);
  let allocation;
  await assert.rejects(installCurrentInitial({...f,checkpoint:step=>{if(step===point)throw new Error('controlled Initial interruption');}}),error=>{
    allocation=error.allocation;return /controlled Initial interruption/.test(error.message)&&typeof allocation==='string';
  });
  const result=await recoverCurrentInitialPublication({specPath:f.specPath,allocation});
  assert.equal(result.publication,'aborted');assert.equal(result.cleanup,'complete');
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
  assert.deepEqual(await captureExecutionTree(f.preparationRoot),source);
});

for(const point of ['before-backup','after-backup'])test(`Initial rejects a byte-identical candidate replacement at ${point} before promotion`,async()=>{
  const f=await fixture();let candidate,saved;
  await assert.rejects(installCurrentInitial({...f,checkpoint:async(step,paths)=>{if(step===point){
    candidate=paths.stage;saved=candidate+'.original';await fs.rename(candidate,saved);await fs.cp(saved,candidate,{recursive:true});
  }}}),/identity|registered|candidate/i);
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
  assert.notDeepEqual((await captureExecutionTree(candidate)).identity,(await captureExecutionTree(saved)).identity);
  assert.deepEqual((await captureExecutionTree(candidate)).files,(await captureExecutionTree(saved)).files);
  await fs.access(`${candidate}.owner.json`);
});

for(const variant of ['rename','sync'])test(`Initial recovery retains its lease on uncertain ${variant} while restoring absence`,async()=>{
  const f=await fixture();let allocation;
  await assert.rejects(installCurrentInitial({...f,checkpoint:step=>{if(step==='after-activation-intent')throw new Error('controlled interruption');}}),error=>{allocation=error.allocation;return /controlled interruption/.test(error.message);});
  const record=JSON.parse(await fs.readFile(allocation)),{workspace}=await resolveCurrentExecutionContext(f.specPath);
  const rename=fs.rename,open=fs.open;let armed=false,injected=0,caught;
  fs.rename=async(from,to)=>{if(from===workspace.executionRoot&&to===record.candidate){
    if(variant==='rename'){injected++;throw Object.assign(Error('controlled rename uncertainty'),{code:'EIO'});}
    const result=await rename(from,to);armed=true;return result;
  }return rename(from,to);};
  fs.open=async(file,...args)=>{if(armed&&file===path.dirname(workspace.executionRoot)){injected++;throw Object.assign(Error('controlled sync uncertainty'),{code:'EIO'});}return open(file,...args);};
  try{await recoverCurrentInitialPublication({specPath:f.specPath,allocation});}catch(error){caught=error;}finally{fs.rename=rename;fs.open=open;}
  assert.equal(injected,1);assert.equal(caught?.retainExecutionLock,true);
  await fs.access(allocation);await fs.access(`${record.candidate}.owner.json`);
  await fs.access((await executionLockIdentity(workspace)).lockPath);
});

for(const entry of ['directory','file'])test(`Initial lifecycle ${entry} entry shares its canonical PLAN and authority`,async()=>{
  const f=await fixture({kind:'lifecycle',entry});
  const drafted=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
  await fs.cp(f.preparationRoot,drafted.candidateExecutionRoot,{recursive:true});
  const marker=JSON.parse(await fs.readFile(`${drafted.candidateExecutionRoot}.owner.json`));
  assert.equal(path.basename(marker.specPath),'feature_spec.md');
  const alternate=entry==='directory'?path.join(f.specPath,'feature_spec.md'):path.dirname(f.specPath);
  assert.equal((await preparePreparationCandidate({specPath:alternate,operation:'REVIEW_PLAN',candidateExecutionRoot:drafted.candidateExecutionRoot})).status,'AWAITING_REVIEW');
  const installed=await installCurrentInitial({...f,specPath:alternate,preparationRoot:drafted.candidateExecutionRoot});
  assert.equal(installed.cleanup,'complete');
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'MATERIALIZED_PRISTINE');
});

test('Initial controller seals explicit physical policy through handle and dispatch reentry',async()=>{
  const f=await fixture();await installCurrentInitial(f);
  const inspection=await inspectCurrentExecution(f.specPath);
  const temporaryRoot=path.join(f.root,'tmp','sentinel');
  const filesystemContext={productRoot:f.root,temporaryRoot,excludedRoots:[temporaryRoot]};
  const started=await begin({specPath:f.specPath,slice:'slice-01',operation:'EXECUTE_SLICE',expectedActivationId:inspection.activationId,filesystemContext});
  assert.deepEqual(started.handle.filesystemContext,filesystemContext);
  assert.equal((await resume(started.handle)).phase,'working');
  const dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  assert.equal(dispatch.phase,'dispatch-reserved');
  assert.equal(path.dirname(path.dirname(dispatch.originFile)),path.join(temporaryRoot,createHash('sha256').update(path.join(f.root,'specs/pay/requirements-execution')).digest('hex')));
  const origin=JSON.parse(await fs.readFile(dispatch.originFile));
  assert.deepEqual(origin.admission.binding.filesystemContext,filesystemContext);
  const changedRoot=path.join(f.root,'tmp','another controller');
  await assert.rejects(resume({...started.handle,filesystemContext:{...filesystemContext,temporaryRoot:changedRoot,excludedRoots:[changedRoot]}}));
  assert.equal(await fs.stat(changedRoot).catch(()=>null),null);
});

test('Initial resumes exact deterministic files on its same PLAN after a pre-publisher write failure',async()=>{
  const f=await fixture();const prepared=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
  const candidate=prepared.candidateExecutionRoot;await fs.cp(f.preparationRoot,candidate,{recursive:true});
  const identity=(await captureExecutionTree(candidate)).identity,open=fs.open;let injected=0,caught;
  fs.open=async(file,...args)=>{if(file===path.join(candidate,'continuity.json')){injected++;throw Object.assign(Error('controlled second generated write'),{code:'EIO'});}return open(file,...args);};
  try{await installCurrentInitial({...f,preparationRoot:candidate});}catch(error){caught=error;}finally{fs.open=open;}
  assert.equal(injected,1);assert.equal(caught?.candidateRoot,candidate);assert.equal(caught?.publication,'not-started');
  const approval=await fs.readFile(path.join(candidate,'approved-preparation.json'));
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
  const installed=await installCurrentInitial({...f,preparationRoot:candidate});
  const {workspace}=await resolveCurrentExecutionContext(f.specPath);
  assert.deepEqual((await captureExecutionTree(workspace.executionRoot)).identity,identity);
  assert.deepEqual(await fs.readFile(path.join(workspace.executionRoot,'approved-preparation.json')),approval);
  assert.equal(installed.cleanup,'complete');
});

test('Initial refuses stale generated files on a registered PLAN without overwriting them',async()=>{
  const f=await fixture();const prepared=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
  await fs.cp(f.preparationRoot,prepared.candidateExecutionRoot,{recursive:true});
  await approveSyntheticPreparation({specPath:f.specPath,candidateExecutionRoot:prepared.candidateExecutionRoot});
  const file=path.join(prepared.candidateExecutionRoot,'continuity.json');await fs.writeFile(file,'foreign generated bytes\n');
  const before=await captureExecutionTree(prepared.candidateExecutionRoot);
  await assert.rejects(installCurrentInitial({...f,preparationRoot:prepared.candidateExecutionRoot}),error=>error.code==='STALE_APPROVAL'&&/Initial generated bytes differ/u.test(error.message));
  assert.deepEqual(await captureExecutionTree(prepared.candidateExecutionRoot),before);
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
});

test('Initial interruption restores absence; explicit own recovery precedes a fresh reviewed install',async()=>{
  const f=await fixture();let interrupted;
  await assert.rejects(installCurrentInitial({...f,checkpoint:step=>{
    if(step==='before-activation') throw new Error('injected before activation');
  }}),error=>{interrupted=error;return /injected before activation/u.test(error.message);});
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
  assert.ok(interrupted.allocation);const source=await captureExecutionTree(f.preparationRoot);
  await assert.rejects(installCurrentInitial(f),/prior preparation publication or cleanup remains pending/u);
  assert.deepEqual(await captureExecutionTree(f.preparationRoot),source);
  const {workspace}=await resolveCurrentExecutionContext(f.specPath);
  const drafts=(await resolveExecutionFilesystemRoots(workspace)).materialRoot+'-drafts';
  const previous=(await fs.readdir(drafts)).find(file=>file.endsWith('.draft.approval.json'));
  const priorDigest=JSON.parse(await fs.readFile(path.join(drafts,previous),'utf8')).captureSha256;
  const recovered=await recoverCurrentInitialPublication({specPath:f.specPath,allocation:interrupted.allocation});
  assert.equal(recovered.publication,'aborted');assert.equal(recovered.cleanup,'complete');assert.deepEqual(await captureExecutionTree(f.preparationRoot),source);
  const fresh=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
  const options={specPath:f.specPath,candidateExecutionRoot:fresh.candidateExecutionRoot};
  const plan=path.join(path.dirname(f.specPath),'plan.md'), authored=await fs.readFile(plan);
  await fs.appendFile(plan,'\nForeign edit after recovery.\n');
  await assert.rejects(createPreparationDraft(options),{code:'STALE_APPROVAL'});
  await fs.writeFile(plan,authored);
  assert.equal((await createPreparationDraft(options)).draftRoot,path.dirname(f.specPath));
  assert.deepEqual(await fs.readFile(plan),authored);
  const captured=await capturePreparationDraft(options);
  assert.notEqual(captured.captureSha256,priorDigest);
  await assert.rejects(assertPreparationDraftApproval(options,{required:true}),{code:'STALE_APPROVAL',message:/approval is absent/u});
  await assert.rejects(approvePreparationDraft({...options,approvedCaptureSha256:priorDigest}),{code:'STALE_APPROVAL',message:/different capture/u});
  await approvePreparationDraft({...options,approvedCaptureSha256:captured.captureSha256});
  const installed=await installCurrentInitial({...f,preparationRoot:fresh.candidateExecutionRoot});
  assert.equal(installed.publication,'confirmed');
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'MATERIALIZED_PRISTINE');
  // The original rollback is consumed by the successor binding. Even if
  // the confirmed execution goes missing, do not treat it as a fresh retry.
  const held=workspace.executionRoot+'.held-test';await fs.rename(workspace.executionRoot,held);
  try{
    const later=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
    await assert.rejects(createPreparationDraft({specPath:f.specPath,candidateExecutionRoot:later.candidateExecutionRoot}),
      {code:'STALE_APPROVAL',message:/without a reusable registered draft/u});
  }finally{await fs.rename(held,workspace.executionRoot);}
});

test('a missing confirmed Initial is not a retired rollback',async t=>{
  const f=await fixture();t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  assert.equal((await installCurrentInitial(f)).publication,'confirmed');
  const {workspace}=await resolveCurrentExecutionContext(f.specPath);
  const held=workspace.executionRoot+'.held-test';
  await fs.rename(workspace.executionRoot,held);
  try {
    const fresh=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
    await assert.rejects(createPreparationDraft({specPath:f.specPath,candidateExecutionRoot:fresh.candidateExecutionRoot}),
      {code:'STALE_APPROVAL',message:/without a reusable registered draft/u});
  } finally {await fs.rename(held,workspace.executionRoot);}
});

for(const sourceKind of ['draft','capture'])test(`Initial rejects approved ${sourceKind} changed at before-backup under the publication lock`,async()=>{
  const f=await fixture(),externalBefore=await captureExecutionTree(f.preparationRoot);
  const prepared=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
  await fs.cp(f.preparationRoot,prepared.candidateExecutionRoot,{recursive:true});
  const options={specPath:f.specPath,candidateExecutionRoot:prepared.candidateExecutionRoot};
  await approveSyntheticPreparation(options);
  const controls=await preparationDraftPaths(options),binding=JSON.parse(await fs.readFile(controls.binding));
  const approvedRoot=sourceKind==='draft'?binding.draftRoot:prepared.candidateExecutionRoot;
  await assert.rejects(installCurrentInitial({...f,preparationRoot:prepared.candidateExecutionRoot,checkpoint:async step=>{
    if(step==='before-backup') await fs.appendFile(path.join(approvedRoot,'plan.md'),'\nlate edit\n');
  }}),error=>sourceKind==='capture'
    ?error.code==='EXECUTION_PUBLICATION_BLOCKED'&&/reviewed candidate changed before backup/u.test(error.message)
    :error.code==='STALE_APPROVAL');
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
  assert.deepEqual(await captureExecutionTree(f.preparationRoot),externalBefore,'the external import is not the approved source');
});

test('Initial rejects requirements changed at before-backup under the publication lock',async()=>{
  const f=await fixture();
  await assert.rejects(installCurrentInitial({...f,checkpoint:async step=>{
    if(step==='before-backup') await fs.appendFile(f.specPath,'\nlate requirement\n');
  }}),error=>error.code==='STALE_APPROVAL');
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
});

test('Initial rejects product input changed at before-backup under the publication lock',async()=>{
  const f=await fixture();
  await assert.rejects(installCurrentInitial({...f,checkpoint:async step=>{
    if(step==='before-backup') await fs.appendFile(path.join(f.root,'src/pay.test.mjs'),'// late input edit\n');
  }}),error=>error.code==='EVIDENCE_STALE');
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
});

test('Initial interruption after activation recovers the exact installed image',async()=>{
  const f=await fixture();
  let allocation;
  await assert.rejects(installCurrentInitial({...f,checkpoint:step=>{
    if(step==='after-activation') throw new Error('injected after activation');
  }}),error=>{
    allocation=error.allocation;
    return /activation outcome uncertain/u.test(error.message) && typeof allocation==='string';
  });
  const before=await inspectCurrentExecution(f.specPath);
  assert.equal(before.state,'MATERIALIZED_PRISTINE');
  const recovered=await recoverCurrentInitialPublication({specPath:f.specPath,allocation});
  assert.equal(recovered.publication,'confirmed');
  assert.equal(recovered.cleanup,'complete');
  assert.equal((await inspectCurrentExecution(f.specPath)).activationId,before.activationId);
});

test('Initial recovery refuses another execution allocation',async()=>{
  const first=await fixture();
  const second=await fixture();
  const installed=await installCurrentInitial({...first,checkpoint:step=>{if(step==='cleanup')throw new Error('retain pending publisher');}});
  assert.equal(installed.cleanup,'pending');
  const markerBefore=await fs.readFile(installed.allocation);
  await installCurrentInitial(second);
  await assert.rejects(recoverCurrentInitialPublication({specPath:second.specPath,
    allocation:installed.allocation}),/another execution/u);
  assert.deepEqual(await fs.readFile(installed.allocation),markerBefore);
});

test('Initial native recipe permits absent approved output after admission',async()=>{
  const f=await fixture();
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f);
  assert.equal(dispatch.round,1);
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  await bindNative(started.handle,'mechanical-initial-runner');
  const verified=await verifyNative(dispatch.originFile);
  assert.equal(verified.status,'completed');
  assert.deepEqual(verified.commands.map(item=>item.exit),[0]);
});

test('Initial native preflight blocks a changed Existing Input test before recipe',async()=>{
  const f=await fixture({inputTest:true});
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f);
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  await fs.appendFile(path.join(f.root,'src/pay.test.mjs'),'// foreign input edit\n');
  await bindNative(started.handle,'mechanical-initial-input-drift');
  await assert.rejects(verifyNative(dispatch.originFile),error=>error.code==='EVIDENCE_STALE');
  const verification=path.join(path.dirname(dispatch.originFile),'round-1.verification.json');
  await assert.rejects(fs.lstat(verification),error=>error.code==='ENOENT');
});

test('Initial native preflight blocks another delivery input change',async()=>{
  const f=await fixture({otherInput:true});
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f);
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  await fs.writeFile(path.join(f.root,'src/other.txt'),'changed independent input\n');
  await bindNative(started.handle,'mechanical-initial-other-drift');
  await assert.rejects(verifyNative(dispatch.originFile),error=>error.code==='EVIDENCE_STALE');
  const verification=path.join(path.dirname(dispatch.originFile),'round-1.verification.json');
  await assert.rejects(fs.lstat(verification),error=>error.code==='ENOENT');
});

for(const secondInvalid of [false,true])test(`formal refusal preserves bounded corrections (${secondInvalid?'two corrections exhausted':'PASS'})`,async()=>{
  const f=await fixture();await installCurrentInitial(f);
  const implementation=await reserved(f,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  await bindNative(implementation.started.handle,'mechanical-initial-implementation');
  const measured=await verifyNative(implementation.dispatch.originFile),{head,...result}=initialPayload(1);result.commands=measured.commands;
  const tool=path.join(f.root,'mechanical-initial-implementation.json');await fs.writeFile(tool,JSON.stringify({agentId:'mechanical-initial-implementation',status:'completed',finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})}));
  await captureNative(implementation.started.handle,tool);await publish(implementation.started.handle);
  const {context}=await resolveCurrentExecutionContext(f.specPath);
  const carrier={...f,head:(await run('git',['-C',f.root,'rev-parse','HEAD'])).stdout.trim(),
    delivery:{slice:'slice-01'},view:{execution:context.logicalExecutionRoot}};
  const{normalizedFormal}=await import('./fixtures/current-native-normalization.mjs');
  await normalizedFormal(carrier,{invalid:true,responseVariant:'stnl-current-native-judgment-v1'});
  assert.equal((await inspectCurrentExecution(f.specPath)).normalHandoff?.operation,'VALIDATE_SLICE');
  await normalizedFormal(carrier,{successor:true,invalid:secondInvalid,responseVariant:'stnl-current-native-judgment-v1'});
  if(secondInvalid) {
    assert.equal((await inspectCurrentExecution(f.specPath)).normalHandoff?.operation,'VALIDATE_SLICE');
    await normalizedFormal(carrier,{successor:true,invalid:true,responseVariant:'stnl-current-native-judgment-v1'});
  }
  const image=await inspectCurrentExecution(f.specPath),current=image.deliveries.find(item=>item.slice==='slice-01');
  assert.equal(current.counters.validationAttempts,secondInvalid?0:1);
  if(secondInvalid)assert.equal(image.normalHandoff,null);else assert.equal(current.formalStatus,'PASS');
});

async function formalRecoveryFixture() {
  const f=await fixture();await installCurrentInitial(f);
  const implementation=await reserved(f,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  await bindNative(implementation.started.handle,'mechanical-recovery-implementation');
  const measured=await verifyNative(implementation.dispatch.originFile),{head,...result}=initialPayload(1);result.commands=measured.commands;
  const tool=path.join(f.root,'implementation.json');await fs.writeFile(tool,JSON.stringify({agentId:'mechanical-recovery-implementation',status:'completed',finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})}));
  await captureNative(implementation.started.handle,tool);await publish(implementation.started.handle);
  const {context}=await resolveCurrentExecutionContext(f.specPath);
  return {...f,head:(await run('git',['-C',f.root,'rev-parse','HEAD'])).stdout.trim(),delivery:{slice:'slice-01'},view:{execution:context.logicalExecutionRoot}};
}
const incompleteReviewTriage=({request,requestBytes,finalResponse})=>({
  format:'stnl-formal-review-triage-v1',owner:request.owner,requestSha256:digest(requestBytes),responseSha256:digest(Buffer.from(finalResponse)),
  category:'incomplete-review',inputsAvailable:true,externalBlockers:[],
  missingWork:[{obligationId:request.authority.delivery.obligations[0].id,evidence:'The reviewer explicitly states it did not inspect the prepared AC-001 assertions.',remainingWork:'Independently inspect the prepared assertions against the AC-001 behavior.'}]});

test('formal recovery budget is shared by initialization and successor with no identity reset',()=>{
  const inherited={operation:'VALIDATE_SLICE',status:'settled',round:1,consumedInvocations:1};
  assert.deepEqual(formalRecoveryBudget(1),{consumedInvocations:1,resumable:true});
  assert.deepEqual(formalRecoveryBudget(2),{consumedInvocations:2,resumable:true});
  assert.deepEqual(formalRecoveryBudget(1,inherited),{consumedInvocations:2,resumable:true});
  assert.deepEqual(formalRecoveryBudget(2,inherited),{consumedInvocations:3,resumable:true});
  assert.deepEqual(formalRecoveryBudget(1,{...inherited,round:4,consumedInvocations:4}),{consumedInvocations:5,resumable:false});
  assert.deepEqual(formalRecoveryBudget(2,{...inherited,round:3,consumedInvocations:3}),{consumedInvocations:5,resumable:false});
  for(const [turns,lineage] of [[2,{...inherited,round:4,consumedInvocations:4}],
    [1,{...inherited,consumedInvocations:5}],[1,{...inherited,round:2}],
    [1,{...inherited,status:'exhausted'}],[3,null],[0,null]])
    assert.throws(()=>formalRecoveryBudget(turns,lineage),e=>e.code==='FORMAL_RECOVERY_NOT_ELIGIBLE');
});

test('formal recovery rejects foreign model metadata as content, preserving bytes and admitting one successor',async()=>{
  const f=await formalRecoveryFixture(),{normalizedFormal}=await import('./fixtures/current-native-normalization.mjs');
  const response=JSON.stringify({format:'stnl-current-native-judgment-v1',head:'unknown',result:{status:'BLOCKED',newFindings:[]}});
  const first=await normalizedFormal(f,{invalid:true,invalidText:response,responseVariant:'stnl-current-native-judgment-v1'});
  assert.equal(first.captured.captureClass,'formal-rejection');
  assert.equal(first.finalResponse,response);
  assert.equal((await inspectCurrentExecution(f.specPath)).normalHandoff.operation,'VALIDATE_SLICE');
  await normalizedFormal(f,{successor:true,responseVariant:'stnl-current-native-judgment-v1'});
  assert.equal((await inspectCurrentExecution(f.specPath)).deliveries[0].formalStatus,'PASS');
});

test('formal recovery cannot use invalid model content to hide actual Git HEAD drift',async()=>{
  const f=await formalRecoveryFixture(),{normalizedFormal}=await import('./fixtures/current-native-normalization.mjs');
  const first=await normalizedFormal(f,{invalid:true,captureOnly:true,responseVariant:'stnl-current-native-judgment-v1',
    beforeCapture:async()=>{await run('git',['-C',f.root,'-c','user.name=Mechanical fixture','-c','user.email=fixture@example.invalid','commit','--allow-empty','-qm','Unrelated HEAD drift']);}});
  assert.equal(first.captureError?.code,'RUNNER_RESULT_REJECTED');
  assert.equal((await resume(first.start.handle)).nextAction,'stop-and-diagnose');
  await assert.rejects(publish(first.start.handle));
});

test('formal recovery explicitly triages an incomplete valid review without changing its BLOCKED response',async()=>{
  const f=await formalRecoveryFixture(),{normalizedFormal}=await import('./fixtures/current-native-normalization.mjs');
  const first=await normalizedFormal(f,{status:'BLOCKED',blockers:'Independent inspection of the AC-001 test assertions was not completed.',reviewTriage:incompleteReviewTriage,responseVariant:'stnl-current-native-judgment-v1',
    beforePublish:async({start,dispatch,tool,reviewTriageFile})=>{
      const observed=await fs.readFile(path.join(path.dirname(dispatch.originFile),'round-1.observation.json'));
      assert.equal((await captureNative(start.handle,tool,{reviewTriageFile})).replayed,true);
      const wrong=path.join(f.root,'foreign-triage.json');await fs.writeFile(wrong,'{}');
      await assert.rejects(captureNative(start.handle,tool,{reviewTriageFile:wrong}),e=>e.code==='OWNER_MISMATCH');
      assert.deepEqual(await fs.readFile(path.join(path.dirname(dispatch.originFile),'round-1.observation.json')),observed);
    }});
  assert.equal(first.captured.captureClass,'formal-review-incomplete');
  assert.equal(JSON.parse(first.finalResponse).result.status,'BLOCKED');
  assert.equal((await inspectCurrentExecution(f.specPath)).normalHandoff.operation,'VALIDATE_SLICE');
  await normalizedFormal(f,{successor:true,responseVariant:'stnl-current-native-judgment-v1'});
  assert.equal((await inspectCurrentExecution(f.specPath)).deliveries[0].formalStatus,'PASS');
});

for(const fault of ['missing-work','unknown-obligation','no-inputs','external-blocker','wrong-owner','wrong-response','wrong-request','PASS','NEEDS_FIX','invalid-content'])test(`formal recovery refuses unsupported triage: ${fault}`,async()=>{
  const f=await formalRecoveryFixture(),{normalizedFormal}=await import('./fixtures/current-native-normalization.mjs');
  const first=await normalizedFormal(f,{captureOnly:true,status:['PASS','NEEDS_FIX'].includes(fault)?fault:'BLOCKED',
    blockers:'Review remains incomplete.',invalid:fault==='invalid-content',responseVariant:'stnl-current-native-judgment-v1',
    reviewTriage:input=>{
      const triage=incompleteReviewTriage(input);
      if(fault==='missing-work')triage.missingWork=[];
      if(fault==='unknown-obligation')triage.missingWork[0].obligationId='obligation-999';
      if(fault==='no-inputs')triage.inputsAvailable=false;
      if(fault==='external-blocker')triage.externalBlockers=['Access denied'];
      if(fault==='wrong-owner')triage.owner={...triage.owner,operationAttemptId:'foreign'};
      if(fault==='wrong-response')triage.responseSha256='sha256:'+'a'.repeat(64);
      if(fault==='wrong-request')triage.requestSha256='sha256:'+'a'.repeat(64);
      return triage;
    }});
  assert.equal(first.captureError?.code,'FORMAL_RECOVERY_NOT_ELIGIBLE');
  await assert.rejects(publish(first.start.handle));
});

test('formal recovery preserves three incomplete refusals and exhausts after two corrections across owners',async()=>{
  const f=await formalRecoveryFixture(),{normalizedFormal}=await import('./fixtures/current-native-normalization.mjs');
  const options={status:'BLOCKED',blockers:'Inspection of the prepared AC-001 assertions remains incomplete.',reviewTriage:incompleteReviewTriage,responseVariant:'stnl-current-native-judgment-v1'};
  const first=await normalizedFormal(f,options),second=await normalizedFormal(f,{...options,successor:true});
  const third=await normalizedFormal(f,{...options,successor:true});
  assert.notEqual(first.start.owner.operationAttemptId,second.start.owner.operationAttemptId);
  const image=await captureCurrentExecution(f.specPath),current=JSON.parse(Buffer.from(image.files.get('continuity.json'))).deliveries[0];
  assert.equal(image.inspection.normalHandoff,null);assert.equal(current.normalization.status,'exhausted');assert.equal(current.normalization.consumedInvocations,3);
  const bundle=JSON.parse(Buffer.from(image.files.get(current.evidence.path)));
  assert.deepEqual(bundle.support.filter(x=>x.kind==='rejection').map(x=>x.diagnostic.startsWith('FORMAL_REVIEW_INCOMPLETE:')),[true,true,true]);
  for(const response of [first.finalResponse,second.finalResponse,third.finalResponse])assert.ok(bundle.objects.some(x=>Buffer.from(x.bytesBase64,'base64').toString('utf8')===response));
  await assert.rejects(normalizeSuccessor({specPath:f.specPath,slice:'slice-01',expectedActivationId:image.inspection.activationId}));
});

for(const exhausted of [false,true])test(`formal recovery keeps terminal scope, identity and shared continuation margin (${exhausted?'last producer':'eligible correction'})`,async t=>{
  const f=await formalRecoveryFixture(),{normalizedFormal}=await import('./fixtures/current-native-normalization.mjs');
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  let first;
  for(let i=0;i<(exhausted?4:1);i++) {
    first=await normalizedFormal(f,{successor:i>0,responseVariant:'stnl-current-native-judgment-v1',responseMutation:value=>{
      const [key,replacement]=[['status','INVALID'],['commands',[]],['evidence',0],['findingReferences',{}]][i];
      value.result[key]=replacement;return value;
    }});
  }
  const image=await inspectCurrentExecution(f.specPath),next=await normalizeSuccessor({specPath:f.specPath,slice:'slice-01',expectedActivationId:image.activationId});
  await assert.rejects(reserveDispatch(next.handle,{terminal:true,responseVariant:'stnl-current-native-judgment-v1'}),e=>e.code==='FORMAL_RECOVERY_NOT_ELIGIBLE');
  const dispatch=await reserveDispatch(next.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  const source=JSON.parse(await fs.readFile(first.dispatch.originFile));
  const agent=JSON.parse(await fs.readFile(path.join(path.dirname(first.dispatch.originFile),'round-1.agent.json')));
  assert.notEqual(source.owner.operationAttemptId,next.owner.operationAttemptId);
  await assert.rejects(bindNative(next.handle,agent.agentId),e=>e.code==='OWNER_MISMATCH');
  await bindNative(next.handle,'fresh-independent-successor');
  const initialization=path.join(f.root,'successor-initialization.json');
  await fs.writeFile(initialization,JSON.stringify({agentId:'fresh-independent-successor',status:'completed',finalResponse:'Initialization only'}));
  const binding={parentThreadId:'mechanical-parent-thread',parentTurnId:'mechanical-parent-turn',
    agentPath:'fresh-independent-successor',agentThreadId:'mechanical-successor-thread',model:'gpt-6-luna',effort:'medium'};
  const options={toolResultFile:initialization,firstTurnId:'second-owner-initial-turn',binding};
  if(exhausted) {
    assert.equal(await prepareNativeContinuation(next.handle,options),null,'new owner cannot reset the four consumed producer turns');
  } else {
    await assert.rejects(prepareNativeContinuation(next.handle,{...options,binding:{}}),error=>{
      assert.equal(error.code,'INVALID_CURRENT_IMAGE');assert.match(error.message,/continuation public binding/u);return true;
    });
    assert.deepEqual(await prepareNativeContinuation(next.handle,{...options,commit:false}),{eligible:true});
    const admitted=await prepareNativeContinuation(next.handle,options);
    assert.equal(admitted.replayed,false);assert.deepEqual(admitted.grant.binding,binding);
    assert.equal(admitted.grant.firstToolResultSha256,digest(await fs.readFile(initialization)));
    const replay=await prepareNativeContinuation(next.handle,options);
    assert.equal(replay.replayed,true);assert.deepEqual(replay.grant,admitted.grant);
  }
  await assert.rejects(fs.stat(path.join(path.dirname(dispatch.originFile),'round-1.verification.json')),{code:'ENOENT'},'initialization observation must not execute the recipe');
});

for(const kind of ['standalone','lifecycle'])test(`Initial ${kind} pending cleanup excludes every fresh family until its own recovery finishes`,async()=>{
 const f=await fixture({kind});try{
  const result=await installCurrentInitial({...f,checkpoint:step=>{if(step==='cleanup')throw new Error('controlled pending cleanup');}});
  assert.equal(result.publication,'confirmed');assert.equal(result.cleanup,'pending');
  const image=await inspectCurrentExecution(f.specPath),{context}=await resolveCurrentExecutionContext(f.specPath),activationFile=path.join(context.logicalExecutionRoot,'activation.json'),before=await fs.readFile(activationFile);
  await assert.rejects(begin({specPath:f.specPath,slice:image.normalHandoff.slice,operation:'EXECUTE_SLICE',expectedActivationId:image.activationId}),/publication or cleanup remains pending/u);
  assert.deepEqual(await fs.readFile(activationFile),before);
  const {workspace}=await resolveCurrentExecutionContext(f.specPath),roots=await resolveExecutionFilesystemRoots(workspace),names=await fs.readdir(roots.materialRoot);
  const members=JSON.parse(await fs.readFile(path.join(context.logicalExecutionRoot,'continuity.json'))).deliveries.map(x=>x.deliveryId);
  await assert.rejects(preparePreparationCandidate({specPath:f.specPath,operation:'REPLAN',completedDeliveryIds:members}),/publication or cleanup remains pending/u);
  const {allocateCurrentLocalReviewCandidate}=await import('../skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs');
  await assert.rejects(allocateCurrentLocalReviewCandidate(context),/publication or cleanup remains pending/u);
  const {publishExecutionUpdate}=await import('../skills/workflows/stnl-slice-executor/runtime/execution-publication.mjs');
  await assert.rejects(publishExecutionUpdate({workspace,candidateExecutionRoot:f.preparationRoot,expectedTree:await captureExecutionTree(context.logicalExecutionRoot),expectedActivationId:image.activationId,currentReplacement:true,recheckRequirements:async()=>{},readActivated:async()=>{throw Error('must not read a new publisher base');}}),/publication or cleanup remains pending/u);
  if(kind==='lifecycle'){
   const {publishCandidate}=await import('../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/publisher.mjs');
   const manifest=path.join(f.root,'blocked-resume-input.json');await fs.writeFile(manifest,'{}');
   await assert.rejects(publishCandidate('RESUME',path.dirname(f.specPath),f.preparationRoot,{manifestPath:manifest}),/publication or cleanup remains pending/u);
  }
  assert.deepEqual(await fs.readdir(roots.materialRoot),names);assert.deepEqual(await fs.readFile(activationFile),before);
  const recovered=await recoverCurrentInitialPublication({specPath:f.specPath,allocation:result.allocation});
  assert.equal(recovered.cleanup,'complete');
  const next=await reserved(f);assert.equal(next.started.phase,'working');
 }finally{await fs.rm(f.root,{recursive:true,force:true});}
});

test('current reservation rejects an actual material-root replacement at common acquire before creating controls',async()=>{
 const f=await fixture();const open=fs.open;try{
  await installCurrentInitial(f);
  const {context,workspace}=await resolveCurrentExecutionContext(f.specPath),roots=await resolveExecutionFilesystemRoots(workspace);
  const image=await inspectCurrentExecution(f.specPath),activationFile=path.join(context.logicalExecutionRoot,'activation.json'),before=await fs.readFile(activationFile),beforeNames=await fs.readdir(roots.materialRoot);
  let swapped=false;
  fs.open=async function(file,...args){
   if(String(file)===roots.lockPath&&typeof args[0]==='number'&&!swapped){
    swapped=true;await fs.rename(roots.materialRoot,roots.materialRoot+'.test-original');await fs.mkdir(roots.materialRoot);
    for(const name of await fs.readdir(roots.materialRoot+'.test-original'))await fs.rename(path.join(roots.materialRoot+'.test-original',name),path.join(roots.materialRoot,name));
   }
   return open.call(this,file,...args);
  };
  await assert.rejects(begin({specPath:f.specPath,slice:image.normalHandoff.slice,operation:'EXECUTE_SLICE',expectedActivationId:image.activationId}),/filesystem binding changed/u);
  assert.ok(swapped);assert.deepEqual(await fs.readFile(activationFile),before);assert.deepEqual(await fs.readdir(roots.materialRoot),beforeNames);
 }finally{fs.open=open;await fs.rm(f.root,{recursive:true,force:true});}
});

test('lifecycle-family common barrier excludes controller with no orphan operation',async()=>{
 const f=await fixture();try{
  await installCurrentInitial(f);const {workspace,context}=await resolveCurrentExecutionContext(f.specPath);
  const roots=await resolveExecutionFilesystemRoots(workspace),beforeNames=await fs.readdir(roots.materialRoot);
  const {withExecutionPublicationLock}=await import('../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/execution-publication.mjs');
  const image=await inspectCurrentExecution(f.specPath),activationFile=path.join(context.logicalExecutionRoot,'activation.json'),before=await fs.readFile(activationFile);
  await withExecutionPublicationLock(workspace,async()=>{
   await assert.rejects(begin({specPath:f.specPath,slice:image.normalHandoff.slice,operation:'EXECUTE_SLICE',expectedActivationId:image.activationId}),/lock already exists/u);
   assert.deepEqual(await fs.readdir(roots.materialRoot),beforeNames);assert.deepEqual(await fs.readFile(activationFile),before);
  });
  assert.equal((await reserved(f)).started.phase,'working');
 }finally{await fs.rm(f.root,{recursive:true,force:true});}
});


// These carriers are synthetic mechanical tool results, never native qualification.
async function bConclude(f,kind,{edit=null,status='PASS',terminal=false,cliResume=false,resolved=false,successor=false,invalid=false,slice='slice-01',captureOnly=false,newFindings=[],retryBlocked=false,editBeforeReserve=false}={}) {
  const image=await inspectCurrentExecution(f.specPath);
  const start={specPath:f.specPath,slice,expectedActivationId:image.activationId,operation:kind,retryBlocked};
  const started=successor?await normalizeSuccessor(start):await begin(start);
  if(edit&&editBeforeReserve)await edit();
  const dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1',terminal});
  const requestBefore=await fs.readFile(dispatch.requestFile);
  if(edit&&!editBeforeReserve)await edit();
  const agentId='mechanical-initial-operation-'+started.handle.operationId;
  await bindNative(started.handle,agentId);
  const measured=await verifyNative(dispatch.originFile);
  let result;
  if(kind==='EXECUTE_SLICE') {const {head,...payload}=initialPayload(1);result={...payload,commands:measured.commands};}
  else if(kind==='APPLY_FINDINGS'){const {head,...payload}=applyPayload(JSON.parse(requestBefore).round,'TESTS_PASS',0);result={...payload,commands:measured.commands};if(invalid)result.coverage='none';}
  else result={status,commands:measured.commands,evidence:'The reviewed pay assertion executed.',findingReferences:resolved?'finding-01':newFindings.length?newFindings.map(item=>item.id).join(', '):'none',
    findingDispositions:resolved?'finding-01=resolved':newFindings.length?newFindings.map(item=>item.id+'=active').join(', '):'none',blockers:status==='BLOCKED'?'Controlled external prerequisite awaiting explicit retry.':'none',unexpectedWorkspaceEffects:'none',persistenceSummary:'No runner edits.'};
  const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result,...(kind==='VALIDATE_SLICE'?{newFindings}:{})});
  const file=path.join(f.root,agentId+'.json');await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse})+'\n');
  const captured=await captureNative(started.handle,file);
  assert.deepEqual(await fs.readFile(dispatch.requestFile),requestBefore,'capture never rewrites its frozen request');
  if(captureOnly)return {started,dispatch,captured,root:path.dirname(dispatch.originFile)};
  let published;
  if(cliResume) {
    const handleFile=path.join(f.root,'b-handle.json');await fs.writeFile(handleFile,JSON.stringify(started.handle));
    const call=async command=>{
      try{return JSON.parse((await run(process.execPath,[operationCli,command,'--handle',handleFile])).stdout);}
      catch(error){error.message+='\n'+(error.stdout??'')+'\n'+(error.stderr??'');throw error;}
    };
    assert.equal((await call('resume')).responseSha256,captured.rawResponseSha256);
    published=await call('publish');
  }else published=await publish(started.handle);
  assert.equal(published.publication,'confirmed');assert.equal(published.cleanup,'complete');
  assert.equal(digest(await fs.readFile(path.join(path.dirname(dispatch.originFile),'round-1.response.json'))),captured.rawResponseSha256);
  return {started,dispatch,captured,published,measured,root:path.dirname(dispatch.originFile),image:await captureCurrentExecution(f.specPath)};
}

for(const change of ['typed-new','typed-edit','unpredicted','still-absent'])test(`output semantics ${change} survives capture and terminal formal`,async t=>{
  const f=await fixture({single:true,productRefs:change.startsWith('typed-'),futureLeaf:change==='still-absent'});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  if(change==='typed-new')await fs.rm(path.join(f.root,'src/pay.test.mjs'));
  if(change==='typed-edit')await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"old";\n');
  await installCurrentInitial(f);
  const done=await bConclude(f,'EXECUTE_SLICE',{cliResume:true,edit:async()=>{
    await fs.writeFile(path.join(f.root,'src/pay.mjs'),change==='unpredicted'?'import {value} from "./helper.mjs";export const pay=()=>value;\n':'export const pay=()=>"paid";\n');
    if(change==='typed-new')await fs.writeFile(path.join(f.root,'src/pay.test.mjs'),'import test from "node:test";import assert from "node:assert/strict";import {pay} from "./pay.mjs";test("pay",()=>assert.equal(pay(),"paid"));\n');
    if(change==='typed-edit')await fs.appendFile(path.join(f.root,'src/pay.test.mjs'),'// authorized product test edit\n');
    if(change==='unpredicted')await fs.writeFile(path.join(f.root,'src/helper.mjs'),'export const value="paid";\n');
  }});
  const receipt=JSON.parse(await fs.readFile(path.join(done.root,'round-1.receipt.json')));
  if(change==='unpredicted')assert.ok(receipt.testedState.entries.some(item=>item.path.endsWith('/src/helper.mjs')));
  if(change==='still-absent')assert.ok(receipt.testedState.entries.every(item=>!item.path.endsWith('/optional.mjs')));
  const formal=await bConclude(f,'VALIDATE_SLICE',{terminal:true});assert.equal(formal.image.inspection.state,'COMPLETE');
});

for(const mutation of ['none','removed','removal-missing','request','request-missing','observation','verification','preimage','preimage-owner','preimage-round','preimage-path','preimage-mode','extra'])test(`normal Initial controls reach CLOSE (${mutation})`,async t=>{
  const f=await fixture({kind:'lifecycle',single:true,sharedAncestor:true,productRefs:true,futureLeaf:true,closeReady:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const specRoot=path.dirname(f.specPath);await fs.mkdir(path.join(specRoot,'annex'));await fs.writeFile(path.join(specRoot,'annex/keep.bin'),Buffer.from([0,1,255]));
  if(['removed','removal-missing'].includes(mutation))await fs.writeFile(path.join(f.root,'src/retired.mjs'),'real preimage\n');
  await installCurrentInitial(f);
  const execute=await bConclude(f,'EXECUTE_SLICE',{edit:async()=>{await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');await fs.writeFile(path.join(f.root,'docs/report.md'),'approved documentation\n');if(['removed','removal-missing'].includes(mutation))await fs.rm(path.join(f.root,'src/retired.mjs'));}});
  const formal=await bConclude(f,'VALIDATE_SLICE',{terminal:true});assert.equal(formal.image.inspection.state,'COMPLETE');
  const baseline=JSON.parse(await fs.readFile(path.join(execute.root,'round-1.baseline.json'))),observation=JSON.parse(await fs.readFile(path.join(execute.root,'round-1.observation.json')));
  assert.notEqual(digest(Buffer.from(JSON.stringify(baseline.manifest))),digest(Buffer.from(JSON.stringify(observation.before))));
  if(mutation==='request')await fs.appendFile(execute.dispatch.requestFile,' ');
  if(mutation==='request-missing')await fs.rm(execute.dispatch.requestFile);
  if(mutation==='observation'){const file=path.join(execute.root,'round-1.observation.json');const v=JSON.parse(await fs.readFile(file));v.binding.requestSha256='sha256:'+'0'.repeat(64);await fs.writeFile(file,JSON.stringify(v));}
  if(mutation.startsWith('preimage')){
    const file=path.join(execute.root,(await fs.readdir(execute.root)).find(name=>name.startsWith('round-1.removal-'))),v=JSON.parse(await fs.readFile(file));
    if(mutation==='preimage')v.bytesBase64=Buffer.from('unbound preimage').toString('base64');
    if(mutation==='preimage-owner')v.owner.operationAttemptId='00000000-0000-4000-8000-000000000000';
    if(mutation==='preimage-round')v.round=2;
    if(mutation==='preimage-path')v.path='src/foreign.mjs';
    if(mutation==='preimage-mode')v.mode^=64;
    await fs.writeFile(file,JSON.stringify(v));
  }
  if(mutation==='removal-missing'){
    const leaf='round-1.removal-'+createHash('sha256').update('src/retired.mjs').digest('hex')+'.json';await fs.rm(path.join(execute.root,leaf));
  }
  if(mutation==='verification'){const file=path.join(execute.root,'round-1.verification.json');const v=JSON.parse(await fs.readFile(file));v.workStateSha256=digest(Buffer.from(JSON.stringify(baseline.manifest)));await fs.writeFile(file,JSON.stringify(v)+'\n');}
  if(mutation==='extra')await fs.writeFile(path.join(execute.root,'sole-source.txt'),'preserve unique diagnostic');
  const before=await fs.readFile(f.specPath);
  if(!['none','removed'].includes(mutation)) {await assert.rejects(publishCandidate('CLOSE',specRoot,null),error=>error.code==='ENOENT'||/request|verification|replica|unique|extra|captured bytes|preimage/u.test(error.message));assert.deepEqual(await fs.readFile(f.specPath),before);assert.ok(await fs.lstat(execute.root));return;}
  const result=await publishCandidate('CLOSE',specRoot,null);assert.equal(result.publication,'confirmed');assert.equal(result.cleanup,'complete');assert.equal(validateWorkspace(specRoot).closed,true);
  assert.deepEqual(await fs.readFile(path.join(specRoot,'annex/keep.bin')),Buffer.from([0,1,255]));
  assert.equal((await inspectQualityExecution(f.specPath)).state,'SPEC_CLOSED');assert.equal((await inspectCurrentExecution(f.specPath)).normalHandoff,null);
});


for(const privateMutation of [false,true])test(`APPLY retains the original EXECUTE capture through CLOSE${privateMutation?' and refuses altered private source':''}`,async t=>{
  const f=await fixture({kind:'lifecycle',single:true,productRefs:true,futureLeaf:true,closeReady:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  f.initialOnly=true;
  const annex=path.join(path.dirname(f.specPath),'annex');await fs.mkdir(annex);await fs.writeFile(path.join(annex,'keep.bin'),Buffer.from([0,1,255]));
  await sealedBlockingFormal(f);
  const predecessor=await captureCurrentExecution(f.specPath);
  const predecessorRow=JSON.parse(Buffer.from(predecessor.files.get('continuity.json'))).deliveries[0];
  const predecessorBundle=JSON.parse(Buffer.from(predecessor.files.get(predecessorRow.evidence.path)));
  const applied=await bConclude(f,'APPLY_FINDINGS',{edit:async()=>{
    await fs.writeFile(path.join(f.root,'src/helper.mjs'),'export const value="paid";\n');
    await fs.writeFile(path.join(f.root,'src/pay.mjs'),'import {value} from "./helper.mjs";export const pay=()=>value;\n');
  }});
  const receipt=JSON.parse(await fs.readFile(path.join(applied.root,'round-1.receipt.json')));
  assert.ok(receipt.testedState.entries.some(item=>item.path.endsWith('/src/helper.mjs')));
  const formal=await bConclude(f,'VALIDATE_SLICE',{terminal:true,resolved:true});assert.equal(formal.image.inspection.state,'COMPLETE');
  const initial=JSON.parse(Buffer.from(formal.image.files.get('continuity.json'))).deliveries[0];
  const bundle=JSON.parse(Buffer.from(formal.image.files.get(initial.evidence.path)));
  assert.equal(bundle.implementation.length,1,'the original implementation record remains literal until CLOSE');
  assert.equal(bundle.implementation[0].origin.operation,'EXECUTE_SLICE');
  assert.deepEqual(bundle.implementation,predecessorBundle.implementation,'literal original records survive APPLY and terminal judgment');
  assert.deepEqual(bundle.support.find(record=>record.id==='attempt-01'),predecessorBundle.validation,'first formal anchor remains literal');
  const refs=new Set(Object.entries(predecessorBundle.implementation[0].sources).flatMap(([key,value])=>
    key==='transport'||value===null?[]:Array.isArray(value)?value:[value]));
  for(const object of predecessorBundle.objects.filter(item=>refs.has(item.id)))assert.deepEqual(bundle.objects.find(item=>item.id===object.id),object,'original source object bytes survive');
  if(!privateMutation) {
    const authority=JSON.parse(await fs.readFile(formal.dispatch.requestFile)).authority;
    const validate=(copy,counters=initial.counters)=>inspectCurrentEvidence({context:formal.image.context,authority,
      bundleBytes:Buffer.from(JSON.stringify(copy)+'\n'),counters,baseline:initial.baseline,
      observedWork:formal.image.observedByDelivery.get(initial.deliveryId).manifest});
    assert.ok(!validate(bundle).verifiedCorrections.includes('src/initial-only.mjs'),'retention does not relabel original implementation as APPLY correction');
    const prune=copy=>{const ids=new Set([...copy.implementation,...copy.findingsChecks,...copy.support,copy.validation].filter(Boolean).flatMap(record=>Object.entries(record.sources).flatMap(([key,value])=>key==='transport'||value===null?[]:Array.isArray(value)?value:[value])));copy.objects=copy.objects.filter(item=>ids.has(item.id));};
    for(const change of ['missing-object','changed-record','foreign-owner','duplicate-prefix','missing-anchor','rewound-counters','repacked-prefix','repacked-formal-admission'])await t.test(change,()=>{
      const copy=structuredClone(bundle);let counters=initial.counters;
      if(change==='missing-object')copy.objects=copy.objects.filter(item=>item.id!==copy.implementation[0].sources.receipt);
      if(change==='changed-record')copy.implementation[0].recordUtf8+='\nforeign record content';
      if(change==='foreign-owner')copy.implementation[0].origin.operationAttemptId='00000000-0000-4000-8000-000000000000';
      if(change==='duplicate-prefix')copy.implementation.push(structuredClone(copy.implementation[0]));
      if(change==='missing-anchor'){copy.support=copy.support.filter(item=>item.id!=='attempt-01');prune(copy);}
      if(change==='rewound-counters')counters={...initial.counters,implementationChecks:0};
      if(change==='repacked-formal-admission') {
        const record=copy.support.find(item=>item.kind==='validation');
        const object=copy.objects.find(item=>item.id===record.sources.origin);
        const capsule=JSON.parse(Buffer.from(object.bytesBase64,'base64'));
        const origin=JSON.parse(capsule.originUtf8);
        origin.admission={baseActivation:{artifacts:origin.admission.baseActivation.artifacts,
          approvedSnapshotSha256:origin.admission.baseActivation.approvedSnapshotSha256}};
        capsule.originUtf8=JSON.stringify(origin);
        const bytes=Buffer.from(JSON.stringify(capsule));object.id=digest(bytes);object.bytesBase64=bytes.toString('base64');
        record.sources.origin=object.id;copy.objects.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
      }
      if(change==='repacked-prefix') {
        const receipt=copy.objects.find(item=>item.id===copy.implementation[0].sources.receipt);
        const bytes=Buffer.concat([Buffer.from(receipt.bytesBase64,'base64'),Buffer.from(' ')]);
        receipt.id=digest(bytes);receipt.bytesBase64=bytes.toString('base64');copy.implementation[0].sources.receipt=receipt.id;
        copy.objects.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
        assert.throws(()=>validate(copy),/retained implementation first formal CAS/u);return;
      }
      assert.throws(()=>validate(copy,counters),error=>['EVIDENCE_STALE','OWNER_MISMATCH','EVIDENCE_INCOMPLETE','INVALID_CURRENT_IMAGE','CURRENT_FORMAT_REQUIRED'].includes(error.code));
    });
  }
  if(privateMutation) {
    const record=bundle.implementation[0];
    const receipt=JSON.parse(Buffer.from(bundle.objects.find(item=>item.id===record.sources.receipt).bytesBase64,'base64'));
    const response=receipt.semanticResponseFile;
    await fs.appendFile(response,' ');const before=await fs.readFile(f.specPath);
    await assert.rejects(publishCandidate('CLOSE',path.dirname(f.specPath),null),/captured bytes differ/u);
    assert.deepEqual(await fs.readFile(f.specPath),before);assert.ok(await fs.lstat(response));return;
  }
  const result=await publishCandidate('CLOSE',path.dirname(f.specPath),null);
  assert.equal(result.publication,'confirmed');assert.equal(result.cleanup,'complete');
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'SPEC_CLOSED');
  assert.equal((await inspectQualityExecution(f.specPath)).normalHandoff,null);
  assert.deepEqual(await fs.readFile(path.join(annex,'keep.bin')),Buffer.from([0,1,255]));
});


test('normalized formal NEEDS_FIX retains its anchor through rejected APPLY, correction and CLOSE',async t=>{
  const f=await fixture({kind:'lifecycle',single:true,closeReady:true,productRefs:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  f.normalizedFirst=true;
  await sealedBlockingFormal(f);
  const rejected=await bConclude(f,'APPLY_FINDINGS',{invalid:true,
    edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  assert.equal(rejected.published.transition.outcome,'rejected');
  const responseFile=path.join(rejected.root,'round-1.response.json');
  const responseBefore=await fs.readFile(responseFile);
  const row=JSON.parse(Buffer.from(rejected.image.files.get('continuity.json'))).deliveries[0];
  const bundle=JSON.parse(Buffer.from(rejected.image.files.get(row.evidence.path)));
  assert.equal(bundle.findingsChecks.length,0,'a refused first APPLY is not an accepted check');
  const authority=JSON.parse(await fs.readFile(rejected.dispatch.requestFile)).authority;
  const validate=copy=>inspectCurrentEvidence({context:rejected.image.context,authority,
    bundleBytes:Buffer.from(JSON.stringify(copy)+'\n'),counters:row.counters,baseline:row.baseline,
    observedWork:rejected.image.observedByDelivery.get(row.deliveryId).manifest});
  assert.equal(validate(bundle).rejection.origin.operation,'APPLY_FINDINGS');
  for(const mutation of ['missing-formal-refusal','foreign-formal-owner']) {
    const copy=structuredClone(bundle);
    const anchor=copy.support.find(item=>item.kind==='rejection'&&item.origin.operation==='VALIDATE_SLICE');
    assert.ok(anchor);
    if(mutation==='missing-formal-refusal')copy.support=copy.support.filter(item=>item!==anchor);
    else anchor.operationAttemptId=anchor.origin.operationAttemptId='00000000-0000-4000-8000-000000000000';
    assert.throws(()=>validate(copy),error=>{
      assert.equal(error.code,'EVIDENCE_INCOMPLETE',error.message);return true;
    },mutation);
  }
  const accepted=await bConclude(f,'APPLY_FINDINGS',{successor:true});
  assert.equal(accepted.image.inspection.normalHandoff.operation,'VALIDATE_SLICE');
  assert.deepEqual(await fs.readFile(responseFile),responseBefore,'correction retains the refused literal response');
  const formal=await bConclude(f,'VALIDATE_SLICE',{terminal:true,resolved:true});
  assert.equal(formal.image.inspection.state,'COMPLETE');
  assert.equal((await publishCandidate('CLOSE',path.dirname(f.specPath),null)).publication,'confirmed');
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'SPEC_CLOSED');
});

for(const laterNormalized of [false,true])test(`retained EXECUTE preserves a normalized first formal anchor through APPLY and ${laterNormalized?'normalized ':''}terminal PASS`,async t=>{
  const f=await fixture({single:true,productRefs:true,futureLeaf:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  f.normalizedFirst=true;
  await sealedBlockingFormal(f);
  await bConclude(f,'APPLY_FINDINGS',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  let formal;
  if(laterNormalized) {
    const {context}=await resolveCurrentExecutionContext(f.specPath);
    const {normalizedFormal}=await import('./fixtures/current-native-normalization.mjs');
    const carrier={...f,delivery:{slice:'slice-01'},view:{execution:context.logicalExecutionRoot}};
    await normalizedFormal(carrier,{invalid:true,responseVariant:'stnl-current-native-judgment-v1',terminal:true});
    const done=await normalizedFormal(carrier,{successor:true,responseVariant:'stnl-current-native-judgment-v1',terminal:true,references:'finding-01',dispositions:'finding-01=resolved'});
    formal={...done,image:await captureCurrentExecution(f.specPath)};
  }else formal=await bConclude(f,'VALIDATE_SLICE',{terminal:true,resolved:true});
  assert.equal(formal.image.inspection.state,'COMPLETE');
  const row=JSON.parse(Buffer.from(formal.image.files.get('continuity.json'))).deliveries[0];
  const bundle=JSON.parse(Buffer.from(formal.image.files.get(row.evidence.path)));
  assert.equal(bundle.implementation.length,1);
  assert.equal(bundle.support.filter(item=>item.kind==='rejection'&&item.origin.operation==='VALIDATE_SLICE').length,laterNormalized?2:1);
  const authority=JSON.parse(await fs.readFile(formal.dispatch.requestFile)).authority;
  const validate=copy=>inspectCurrentEvidence({context:formal.image.context,authority,bundleBytes:Buffer.from(JSON.stringify(copy)+'\n'),counters:row.counters,baseline:row.baseline,observedWork:formal.image.observedByDelivery.get(row.deliveryId).manifest});
  assert.equal(validate(bundle).formalStatus,'PASS');
  const missing=structuredClone(bundle);missing.support=missing.support.filter(item=>item.kind!=='rejection');
  const ids=new Set([...missing.implementation,...missing.findingsChecks,...missing.support,missing.validation].flatMap(record=>Object.entries(record.sources).flatMap(([key,value])=>key==='transport'||value===null?[]:Array.isArray(value)?value:[value])));missing.objects=missing.objects.filter(item=>ids.has(item.id));
  assert.throws(()=>validate(missing),error=>error.code==='EVIDENCE_INCOMPLETE');
});


test('bounded normalized EXECUTE retains all public Initial captures through integral CLOSE',async t=>{
 const f=await fixture({kind:'lifecycle',single:true,closeReady:true,productRefs:true});
 t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
 await installCurrentInitial(f);
 const first=await reserved(f,'stnl-current-native-judgment-v1');
 await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
 await bindNative(first.started.handle,'retirement-initial-refusal');const observed=await verifyNative(first.dispatch.originFile);
 const {head:ignoredHead,...refusal}=initialPayload(1);refusal.commands=observed.commands;refusal.coverage='none';
 const rejected=path.join(f.root,'retirement-initial-refusal.json');
 await fs.writeFile(rejected,JSON.stringify({agentId:'retirement-initial-refusal',status:'completed',finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result:refusal})})+'\n');
 const capture=await captureNative(first.started.handle,rejected);assert.equal(capture.captureClass,'initial-rejection');
 await publish(first.started.handle);
 const before=await inspectCurrentExecution(f.specPath);
 const successor=await normalizeSuccessor({specPath:f.specPath,slice:'slice-01',expectedActivationId:before.activationId});
 const dispatch=await reserveDispatch(successor.handle,{responseVariant:'stnl-current-native-judgment-v1'});
 await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
 await bindNative(successor.handle,'retirement-initial-successor');const measured=await verifyNative(dispatch.originFile);
 const {head,...result}=initialPayload(2);result.commands=measured.commands;
 const accepted=path.join(f.root,'retirement-initial-successor.json');
 await fs.writeFile(accepted,JSON.stringify({agentId:'retirement-initial-successor',status:'completed',finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})})+'\n');
 await captureNative(successor.handle,accepted);await publish(successor.handle);
 const formal=await bConclude(f,'VALIDATE_SLICE',{terminal:true});assert.equal(formal.image.inspection.state,'COMPLETE');
 const receipt=await publishCandidate('CLOSE',path.dirname(f.specPath),null);
 assert.equal(receipt.publication,'confirmed');assert.equal(receipt.cleanup,'complete');
 assert.equal((await inspectCurrentExecution(f.specPath)).state,'SPEC_CLOSED');
});


// A concluded tool result here is authored mechanical evidence, not a model
// conclusion. The live blocked episode is never used or mutated by these tests.
async function unstartedInitialFormal(t) {
  const f=await fixture({kind:'lifecycle',single:true,closeReady:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  const before=await captureCurrentExecution(f.specPath);
  const start=await begin({specPath:f.specPath,slice:'slice-01',expectedActivationId:before.inspection.activationId,operation:'VALIDATE_SLICE'});
  const dispatch=await reserveDispatch(start.handle,{terminal:true,responseVariant:'stnl-current-native-judgment-v1'});
  const agentId='mechanical-unstarted-Initial';await bindNative(start.handle,agentId);
  const tool=path.join(f.root,'tmp/concluded.json');
  const finalResponse='BLOCKED: verifier was never invoked. Preserve this first conclusion: Ω "literal".';
  await fs.writeFile(tool,JSON.stringify({agentId,status:'completed',finalResponse}));
  return {...f,before,start,dispatch,agentId,tool,finalResponse,operationRoot:path.dirname(dispatch.originFile)};
}

test('Initial unstarted abort retains EXECUTE and permits a new integral formal through public CLOSE/readers',async t=>{
  const f=await unstartedInitialFormal(t),base=JSON.parse(Buffer.from(f.before.activationBytes));
  const priorFiles=new Map(f.before.files),response=await fs.readFile(f.tool);
  const ended=await abort(f.start.handle,f.tool);
  assert.equal(ended.cleanup,'complete');assert.equal(ended.activation.lastAttempt.outcome,'aborted');
  assert.deepEqual(ended.activation.lastAttempt.abort.toolResultUtf8,response.toString());
  assert.deepEqual(JSON.parse(ended.activation.lastAttempt.abort.originUtf8).admission.baseActivation.lastAttempt,base.lastAttempt);
  const quiet=await captureCurrentExecution(f.specPath);
  assert.equal(quiet.inspection.state,'IMPLEMENTED_AWAITING_VALIDATION');
  assert.equal(quiet.inspection.deliveries[0].formalStatus,null);
  for(const [name,bytes]of priorFiles)assert.deepEqual(Buffer.from(quiet.files.get(name)),Buffer.from(bytes),name);
  assert.equal((await abort(f.start.handle,f.tool)).activation.activationId,ended.activation.activationId);
  await assert.rejects(verifyNative(f.dispatch.originFile));
  await assert.rejects(captureNative(f.start.handle,f.tool));
  const renamed=f.operationRoot+'.offline';await fs.rename(f.operationRoot,renamed);
  assert.equal((await inspectQualityExecution(f.specPath)).state,'IMPLEMENTED_AWAITING_VALIDATION');
  await fs.rename(renamed,f.operationRoot);
  const formal=await bConclude(f,'VALIDATE_SLICE',{terminal:true});
  assert.notEqual(formal.started.owner.operationAttemptId,f.start.owner.operationAttemptId);
  assert.equal(formal.image.inspection.state,'COMPLETE');
  // Distribution gate for the actual Git-native profile: only the copied
  // lifecycle skill is available to this CLI, without nonGit path workarounds.
  const installed=path.join(f.root,'tmp/copied-lifecycle');
  await fs.cp(path.resolve('skills/workflows/stnl-spec-lifecycle-manager'),installed,{recursive:true});
  const copiedCli=path.join(installed,'runtime/publish-spec-lifecycle.mjs');
  const closed=JSON.parse((await run(process.execPath,[copiedCli,'CLOSE',path.dirname(f.specPath)],{cwd:f.root})).stdout);
  assert.equal(closed.publication,'confirmed');assert.equal(closed.cleanup,'complete');
  assert.equal((await inspectQualityExecution(f.specPath)).state,'SPEC_CLOSED');
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'SPEC_CLOSED');
});

test('Initial unstarted abort retains a rejected formal without certifying completion',async t=>{
  const f=await unstartedInitialFormal(t),closed=await abort(f.start.handle,f.tool);
  await fs.rename(f.operationRoot,f.operationRoot+'.offline');
  const current={...f,view:{execution:f.before.context.logicalExecutionRoot},delivery:{slice:'slice-01'}};
  const rejected=await normalizedFormal(current,{terminal:true,responseVariant:'stnl-current-native-judgment-v1',invalid:true});
  assert.equal(rejected.published.publication,'confirmed');assert.equal(rejected.published.cleanup,'complete');
  assert.equal(rejected.published.activation.lastAttempt.outcome,'rejected');
  const image=await captureCurrentExecution(f.specPath);
  assert.notEqual(image.inspection.state,'COMPLETE');assert.equal(image.inspection.deliveries[0].formalStatus,null);
  assert.deepEqual((await inspectQualityExecution(f.specPath)),image.inspection);
  const continuity=JSON.parse(Buffer.from(image.files.get('continuity.json'))),currentDelivery=continuity.deliveries[0];
  assert.deepEqual(currentDelivery.counters,JSON.parse(Buffer.from(f.before.files.get('continuity.json'))).deliveries[0].counters);
  assert.equal(currentDelivery.lastDiagnostic.code,'RUNNER_RESULT_REJECTED');
  const bundle=JSON.parse(Buffer.from(image.files.get(currentDelivery.evidence.path))),record=bundle.support.findLast(item=>item.kind==='rejection');
  const object=bundle.objects.find(item=>item.id===record.sources.origin),capsule=JSON.parse(Buffer.from(object.bytesBase64,'base64'));
  assert.deepEqual(JSON.parse(capsule.originUtf8).admission.baseActivation.lastAttempt,closed.activation.lastAttempt);
});

for(const mutation of ['active','uncertain','foreign','blank','changed-origin','missing-claim','verification','observation','receipt','capture','candidate','drift','registry','authority','predecessor'])
test(`Initial unstarted abort refuses ${mutation} without effects`,async t=>{
  const f=await unstartedInitialFormal(t);
  if(['active','uncertain','foreign','blank'].includes(mutation)) {
    const v=JSON.parse(await fs.readFile(f.tool));
    if(mutation==='active')v.status='running';if(mutation==='uncertain')v.status='uncertain';
    if(mutation==='foreign')v.agentId='foreign';if(mutation==='blank')v.finalResponse='';
    await fs.writeFile(f.tool,JSON.stringify(v));
  } else if(mutation==='changed-origin') {
    const v=JSON.parse(await fs.readFile(f.dispatch.originFile));v.dispatchId='foreign';await fs.writeFile(f.dispatch.originFile,JSON.stringify(v));
  } else if(mutation==='missing-claim')await fs.rm(path.join(f.operationRoot,'round-1.claim.json'));
  else if(mutation==='drift')await fs.appendFile(path.join(f.root,'src/pay.mjs'),'// drift\n');
  else if(mutation==='registry') {
    const file=path.join(path.dirname(f.operationRoot),'registry.json'),v=JSON.parse(await fs.readFile(file));v.operations=[];await fs.writeFile(file,JSON.stringify(v));
  } else if(['authority','predecessor'].includes(mutation)) {
    const file=f.dispatch.originFile,v=JSON.parse(await fs.readFile(file));
    if(mutation==='authority')v.admission.baseActivation.normativeSha256='sha256:'+'0'.repeat(64);
    else v.admission.baseActivation.lastAttempt.outcome='aborted';
    await fs.writeFile(file,JSON.stringify(v));
  } else await fs.writeFile(path.join(f.operationRoot,`round-1.${mutation}.json`),'{}');
  const before=await captureExecutionTree(f.root);
  await assert.rejects(abort(f.start.handle,f.tool));
  assert.deepEqual(await captureExecutionTree(f.root),before);
});

for(const phase of ['after-abort-intent','after-abort-activation','after-abort-readback','before-abort-registry-completion','after-abort-registry-completion'])
test(`Initial unstarted abort resumes exact bytes after ${phase}`,async t=>{
  const f=await unstartedInitialFormal(t);let injected=0;
  try {await abort(f.start.handle,f.tool,{checkpoint:at=>{if(at===phase){injected++;throw Object.assign(Error('controlled Initial abort interruption'),{code:'CONTROLLED_ABORT_FAULT'});}}});}
  catch(error){assert.equal(error.code,'CONTROLLED_ABORT_FAULT');}
  assert.equal(injected,1);assert.equal((await resume(f.start.handle)).nextAction,'resume-abort');
  const handleFile=path.join(f.root,'tmp/abort-handle.json');await fs.writeFile(handleFile,JSON.stringify(f.start.handle));
  const result=JSON.parse((await run(process.execPath,[operationCli,'abort','--handle',handleFile])).stdout);
  assert.equal(result.publication,'aborted');assert.equal(result.cleanup,'complete');
  assert.equal((await abort(f.start.handle,f.tool)).activation.activationId,result.activation.activationId);
});

test('Initial abort rejects started/completed verification and a second unstarted formal, retaining both episodes',async t=>{
  const f=await unstartedInitialFormal(t);await abort(f.start.handle,f.tool);
  const next=await begin({specPath:f.specPath,slice:'slice-01',expectedActivationId:(await inspectCurrentExecution(f.specPath)).activationId,operation:'VALIDATE_SLICE'});
  const dispatch=await reserveDispatch(next.handle,{terminal:true,responseVariant:'stnl-current-native-judgment-v1'});
  await bindNative(next.handle,f.agentId);
  const before=await captureExecutionTree(f.root);await assert.rejects(abort(next.handle,f.tool));
  assert.deepEqual(await captureExecutionTree(f.root),before);
  await verifyNative(dispatch.originFile);
  await assert.rejects(abort(next.handle,f.tool));
});

test('resolved verifier arguments avoid same-invocation shell expansion and preserve literal paths',async t=>{
  const root=await fs.mkdtemp(path.join(repo,'tmp/verifier quote $ spaces '));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const helper=path.join(root,"helper 'literal.mjs"),origin=path.join(root,"origin 'literal.json"),marker=path.join(root,'observed.json');
  await fs.writeFile(origin,'{}');
  await fs.writeFile(helper,'import fs from "node:fs";if(process.argv[2]!=="verify-native"||process.argv[3]!=="--origin-file"||!process.argv[4])process.exit(2);fs.writeFileSync('+JSON.stringify(marker)+',JSON.stringify(process.argv.slice(2)));');
  const quote=value=>"'"+value.replaceAll("'","'\\''")+"'";
  const env={...process.env};delete env.NATIVE_VERIFICATION_HELPER;delete env.NATIVE_ORIGIN_FILE;
  const shell=(command)=>new Promise((resolve,reject)=>{const child=execFile('/bin/zsh',['-f','-c',command],{env,timeout:5000},(error,stdout,stderr)=>error?reject(error):resolve({stdout,stderr}));child.stdin.end();});
  await shell(`NATIVE_VERIFICATION_HELPER=${quote(helper)} NATIVE_ORIGIN_FILE=${quote(origin)} ${quote(process.execPath)} "$NATIVE_VERIFICATION_HELPER" verify-native --origin-file "$NATIVE_ORIGIN_FILE"`);
  await assert.rejects(fs.readFile(marker),{code:'ENOENT'});
  await run(process.execPath,[helper,'verify-native','--origin-file',origin],{env});
  assert.deepEqual(JSON.parse(await fs.readFile(marker)),['verify-native','--origin-file',origin]);
  await fs.rm(marker);
  await shell([process.execPath,helper,'verify-native','--origin-file',origin].map(quote).join(' '));
  assert.deepEqual(JSON.parse(await fs.readFile(marker)),['verify-native','--origin-file',origin]);
});


for(const phase of ['verification','captured','published'])test(`first Initial formal refuses unstarted abort after ${phase}`,async t=>{
  const f=await unstartedInitialFormal(t),measured=await verifyNative(f.dispatch.originFile);
  if(phase!=='verification') {
    const result={status:'PASS',commands:measured.commands,evidence:'Mechanical current AC-001 verification.',
      findingReferences:'none',findingDispositions:'none',blockers:'none',unexpectedWorkspaceEffects:'none',persistenceSummary:'No writes.'};
    const tool=path.join(f.root,'tmp/mechanical-PASS.json');
    await fs.writeFile(tool,JSON.stringify({agentId:f.agentId,status:'completed',finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result,newFindings:[]})}));
    await captureNative(f.start.handle,tool);
    if(phase==='published')await publish(f.start.handle);
  }
  const before=await captureExecutionTree(f.root);
  await assert.rejects(abort(f.start.handle,f.tool));
  assert.deepEqual(await captureExecutionTree(f.root),before);
});

test('first Initial verification start and abort serialize through the common lease',async t=>{
  const f=await unstartedInitialFormal(t),open=fs.open;
  let entered,release;const started=new Promise(resolve=>{entered=resolve;}),gate=new Promise(resolve=>{release=resolve;});
  const output=path.join(f.operationRoot,'round-1.verification.json');
  fs.open=async(file,...args)=>{if(file===output&&args[0]==='wx'){entered();await gate;}return open(file,...args);};
  const verifying=verifyNative(f.dispatch.originFile);
  try {await started;await assert.rejects(abort(f.start.handle,f.tool));}
  finally {release();fs.open=open;}
  assert.equal((await verifying).status,'completed');
  await assert.rejects(abort(f.start.handle,f.tool));
});


for(const mutation of ['origin','request','baseline','agent','claim','base','confirmation','consumption','identity','lease','extra','missing','registry','replica'])
test(`Initial abort retirement refuses ${mutation} and preserves unique controls`,async t=>{
  const f=await unstartedInitialFormal(t);await abort(f.start.handle,f.tool);
  await bConclude(f,'VALIDATE_SLICE',{terminal:true});
  const metadata=path.join(f.operationRoot,'owner.json');
  if(['confirmation','consumption','identity','lease'].includes(mutation)){
    const v=JSON.parse(await fs.readFile(metadata));
    if(mutation==='confirmation')v.confirmation.artifactManifestSha256='sha256:'+'0'.repeat(64);
    if(mutation==='consumption')v.runner.consumedInvocations=0;
    if(mutation==='identity')v.binding.owner.ownershipToken='00000000-0000-4000-8000-000000000000';
    if(mutation==='lease')v.commonLease.sha256='sha256:'+'0'.repeat(64);
    await fs.writeFile(metadata,JSON.stringify(v));
  } else if(mutation==='extra')await fs.writeFile(path.join(f.operationRoot,'sole-source.txt'),'preserve me');
  else if(mutation==='missing')await fs.rm(path.join(f.operationRoot,'round-1.claim.json'));
  else if(mutation==='registry'){
    const file=path.join(path.dirname(f.operationRoot),'registry.json'),v=JSON.parse(await fs.readFile(file));
    v.operations=[{operationId:'00000000-0000-4000-8000-000000000000',marker:metadata}];await fs.writeFile(file,JSON.stringify(v));
  } else if(mutation==='replica'){
    const current=await captureCurrentExecution(f.specPath),delivery=JSON.parse(Buffer.from(current.files.get('continuity.json'))).deliveries[0];
    const file=path.join(path.dirname(f.specPath),'execution',delivery.evidence.path),v=JSON.parse(await fs.readFile(file));
    const object=v.objects.find(item=>item.id===v.validation.sources.origin);
    const capsule=JSON.parse(Buffer.from(object.bytesBase64,'base64'));const origin=JSON.parse(capsule.originUtf8);
    delete origin.admission.baseActivation.lastAttempt.abort;capsule.originUtf8=JSON.stringify(origin);object.bytesBase64=Buffer.from(JSON.stringify(capsule)).toString('base64');
    await fs.writeFile(file,JSON.stringify(v));
  } else {
    const file=path.join(f.operationRoot,mutation==='base'?'base.activation.json':`round-1.${mutation}.json`);
    await fs.appendFile(file,' ');
  }
  const before=await captureExecutionTree(f.root);
  await assert.rejects(publishCandidate('CLOSE',path.dirname(f.specPath),null));
  const after=await captureExecutionTree(f.root),prior=new Map(before.files.map(row=>[row.path,row]));
  for(const row of before.files)assert.deepEqual(after.files.find(item=>item.path===row.path),row,'existing source/control retained: '+row.path);
  // CLOSE may retain its own diagnostic lock when preflight refuses. It must
  // not alter any preexisting source/control or create a stage/backup/journal.
  for(const row of after.files.filter(row=>!prior.has(row.path)))assert.match(row.path,/\/lifecycle\.lock$/u);
});

test('Initial aborted controls survive a CLOSE crash and retire through normal public recovery',async t=>{
  const f=await unstartedInitialFormal(t);await abort(f.start.handle,f.tool);
  await bConclude(f,'VALIDATE_SLICE',{terminal:true});
  const cli=PUBLISHER_CLI;
  await assert.rejects(run(process.execPath,[cli,'CLOSE',path.dirname(f.specPath)],{
    timeout:30000,env:{...process.env,[TEST_ONLY_ACK_ENV]:TEST_ONLY_ACK,[TEST_ONLY_CRASH_ENV]:'TERMINAL_WITNESS_DURABLE'}}),e=>e.signal==='SIGKILL');
  const {recoverIncompletePublication}=await import('../skills/workflows/stnl-spec-lifecycle-manager/runtime/lib/publisher.mjs');
  const recovered=await recoverIncompletePublication(path.dirname(f.specPath));
  assert.equal(recovered.cleanup,'complete');assert.equal((await inspectQualityExecution(f.specPath)).state,'SPEC_CLOSED');
});

// Synthetic CLOSE path: the Initial (preparation 1) EXECUTE proof is carried through Q18 (every slice completed)
// and the Q20 terminal reentry. Q18 re-renders the owner representation, so the proof's normative hash no
// longer equals the reopened delivery's authority even though its delivery and context are unchanged.
async function publishReviewedReplan({specPath,completedDeliveryIds,artifacts,terminalValidation=undefined,rejectSourceMutations=false}) {
  const draft=await preparePreparationCandidate({specPath,operation:'REPLAN',completedDeliveryIds,
    ...(terminalValidation===undefined?{}:{terminalValidation})});
  for(const [name,bytes] of artifacts) {
    const target=path.join(draft.candidateExecutionRoot,name);
    await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,bytes);
  }
  const options={specPath,candidateExecutionRoot:draft.candidateExecutionRoot};
  const prepared=await publishPreparationCandidate(options);
  assert.equal(prepared.status,'AWAITING_REVIEW');
  const approve=request=>({...structuredClone(request),decision:'approved',summary:'Controlled exact-artifact review for the Q18/Q20 regression.',
    evidenceDecisions:request.evidenceDecisions.map(item=>({...item,reason:'Bind the exact reviewed evidence and selected retention or revalidation.'}))});
  const reviewDecision={globalReview:approve(prepared.reviewRequest.globalReview),
    deliveries:prepared.reviewRequest.deliveries.map(item=>({deliveryId:item.deliveryId,review:approve(item.review)}))};
  if(rejectSourceMutations) {
    await approveSyntheticPreparation(options);
    const source=await captureCurrentExecution(specPath),root=source.context.physicalExecutionRoot;
    const continuity=JSON.parse(Buffer.from(source.files.get('continuity.json'))),completed=continuity.completed[0];
    assert.ok(completed);assert.ok(source.files.has(`plans/${completed.slice}.md`));
    const activationPath=path.join(root,'activation.json'),activationBytes=await fs.readFile(activationPath);
    // Rehash layout/evidence mutations too: filtering normative carriers must
    // not turn unreviewed Markdown into an accepted execution artifact.
    for(const mutation of [
      {name:'plans/slice-99.md',bytes:Buffer.from('foreign Markdown\n'),rehash:true},
      {name:`plans/${completed.slice}.md`,bytes:null,rehash:true},
      {name:`tasks/${completed.slice}.md`,bytes:Buffer.concat([source.files.get(`tasks/${completed.slice}.md`),Buffer.from('\nchanged retained document\n')])},
      {name:'plan.md',bytes:Buffer.concat([source.files.get('plan.md'),Buffer.from('\nchanged normative carrier\n')])},
      {name:completed.evidence.path,bytes:Buffer.concat([source.files.get(completed.evidence.path),Buffer.from(' ')]),rehash:true},
      {name:null,bytes:Buffer.from('# Changed authority\n\nAC-001: changed contract.\n')},
    ]) {
      const file=mutation.name===null?specPath:path.join(root,mutation.name);
      const original=await fs.readFile(file).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
      try {
        if(mutation.bytes===null)await fs.rm(file);else await fs.writeFile(file,mutation.bytes);
        if(mutation.rehash) {
          const activation=JSON.parse(activationBytes);
          activation.artifacts=activation.artifacts.filter(item=>item.path!==mutation.name);
          if(mutation.bytes!==null)activation.artifacts.push({path:mutation.name,sha256:digest(mutation.bytes)});
          activation.artifacts.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
          await fs.writeFile(activationPath,JSON.stringify(activation)+'\n');
        }
        const before=await captureExecutionTree(root);
        const invalidSource=error=>['INVALID_CURRENT_IMAGE','REQUIREMENTS_CHANGED','EVIDENCE_STALE'].includes(error.code);
        await assert.rejects(()=>captureCurrentExecution(specPath),invalidSource,
          `source mutation must fail full-image inspection: ${mutation.name??'requirements'}`);
        await assert.rejects(()=>publishPreparationCandidate({...options,reviewDecision}),
          error=>invalidSource(error)||error.message==='execution publication: preparation source/CAS is stale',
          `source mutation must not publish: ${mutation.name??'requirements'}`);
        assert.deepEqual(await captureExecutionTree(root),before,'rejected source mutation must not change execution');
      } finally {
        if(original===null)await fs.rm(file,{force:true});else await fs.writeFile(file,original);
        await fs.writeFile(activationPath,activationBytes);
      }
    }
  }
  const result=await publishPreparationCandidate({...options,reviewDecision});
  assert.equal(result.publication,'confirmed');
}
async function officialNative(f,slice,operation,agentId,result,{successor=false}={}) {
  const state=await inspectCurrentExecution(f.specPath);
  const options={specPath:f.specPath,slice,operation,expectedActivationId:state.activationId};
  const start=successor?await normalizeSuccessor(options):await begin(options);
  const dispatch=await reserveDispatch(start.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await bindNative(start.handle,agentId);
  const observation=await verifyNative(dispatch.originFile);
  const file=path.join(f.root,`${agentId}.json`);
  await fs.writeFile(file,JSON.stringify({agentId,status:'completed',finalResponse:JSON.stringify(
    {format:'stnl-current-native-judgment-v1',...result(observation)})})+'\n');
  await captureNative(start.handle,file);await publish(start.handle);
}
const executeResult=(round,mutate=()=>{})=>observation=>{
  const {head,...result}=initialPayload(round,'TESTS_PASS');result.commands=observation.commands;
  result.automaticCheckRound=`${round}/5`;mutate(result);assert.ok(head);return {result};
};
const formalPass=observation=>({result:{status:'PASS',commands:observation.commands,evidence:'The prepared pay test passes.',
  findingReferences:'none',findingDispositions:'none',blockers:'none',unexpectedWorkspaceEffects:'none',
  persistenceSummary:'The runner made no product edits.'},newFindings:[]});
test('Initial EXECUTE proof survives Q18 and the Q20 terminal formal after Q18 moved its normative hash',async t=>{
  const {legacyInitialQ20Proof}=await import('./fixtures/legacy-q20-proof.mjs');
  const {root,specPath,implementation}=await legacyInitialQ20Proof(t);
  const f={root,specPath};
  const {context}=await resolveCurrentExecutionContext(specPath);
  assert.equal(implementation.origin.preparationRevision,1);
  const final=await captureCurrentExecution(f.specPath);
  assert.equal(final.inspection.state,'COMPLETE');
  const current=JSON.parse(Buffer.from(final.files.get('continuity.json'))).deliveries[0];
  assert.notEqual(implementation.origin.normativeSha256,current.authoritySha256);
  assert.deepEqual(JSON.parse(Buffer.from(final.files.get(current.evidence.path))).implementation,[implementation]);
  const {completedEvidenceContext}=await import('../skills/workflows/stnl-slice-executor/runtime/current-evidence-state.mjs');
  const snapshotBytes=Buffer.from(final.files.get('approved-preparation.json'));
  const finalContinuity=JSON.parse(Buffer.from(final.files.get('continuity.json')));
  const inspected=await completedEvidenceContext({context,snapshotBytes,continuity:finalContinuity,files:final.files});
  assert.equal(inspected.fresh.has(current.deliveryId),true);
  // The new recognition path must use the exact reviewed predecessor, never
  // merely the presence of an old formal with a plausible authority.
  const forgedBundle=JSON.parse(Buffer.from(final.files.get(current.evidence.path)));
  const old=forgedBundle.support.find(item=>item.kind==='validation'&&item.id==='attempt-01');
  assert.ok(old);
  old.recordUtf8+='\n';
  const forgedFiles=new Map(final.files);
  forgedFiles.set(current.evidence.path,Buffer.from(JSON.stringify(forgedBundle)+'\n'));
  await assert.rejects(completedEvidenceContext({context,snapshotBytes,continuity:finalContinuity,files:forgedFiles}),
    {code:'OWNER_MISMATCH',message:/operational replacement lacks current native A0\/A1 admission/});
  const forgedSnapshot=JSON.parse(snapshotBytes);
  for(const decision of [...forgedSnapshot.globalReview.evidenceDecisions,
    ...forgedSnapshot.deliveries.flatMap(item=>item.review.evidenceDecisions)])
    if(decision.deliveryId===current.deliveryId)decision.evidenceSha256='sha256:'+'0'.repeat(64);
  await assert.rejects(completedEvidenceContext({context,snapshotBytes:Buffer.from(JSON.stringify(forgedSnapshot)+'\n'),
    continuity:finalContinuity,files:final.files}),{code:'OWNER_MISMATCH'});
});

for(const metadata of ['head','requestSha256']) test(`protocol refusal: Initial ${metadata} is published rejection, never uncertain ownership`,async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  await bindNative(started.handle,'metadata-refusal-agent');
  const measured=await verifyNative(dispatch.originFile);
  const {head,...result}=initialPayload(1);result.commands=measured.commands;
  result[metadata]=metadata==='head'?'a'.repeat(40):'sha256:'+'a'.repeat(64);
  const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result});
  const file=path.join(f.root,'metadata-refusal-tool.json');
  await fs.writeFile(file,JSON.stringify({agentId:'metadata-refusal-agent',status:'completed',finalResponse}));
  const captured=await captureNative(started.handle,file);
  assert.equal(captured.captureClass,'initial-rejection');
  assert.equal((await resume(started.handle)).nextAction,'publish');
  assert.equal(await fs.readFile(path.join(path.dirname(dispatch.originFile),'round-1.response.json'),'utf8'),finalResponse);
  await publish(started.handle);
  const image=await captureCurrentExecution(f.specPath);
  assert.equal(JSON.parse(Buffer.from(image.activationBytes)).activeAttempt,null);
  const continuity=JSON.parse(Buffer.from(image.files.get('continuity.json')));
  const bundle=JSON.parse(Buffer.from(image.files.get(continuity.deliveries[0].evidence.path)));
  assert.equal(bundle.implementation.length,0);
  assert.equal(bundle.support.at(-1).kind,'rejection');
  assert.ok(bundle.objects.some(item=>Buffer.from(item.bytesBase64,'base64').toString('utf8')===finalResponse));
});

test('protocol literal text: Initial capture and publication both accept <3 -> evidence',async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  await bindNative(started.handle,'literal-evidence-agent');const measured=await verifyNative(dispatch.originFile);
  const {head,...result}=initialPayload(1);result.commands=measured.commands;
  result.coverage='AC-001 literal <3 -> output inspected against the approved behavior.';
  const finalResponse=JSON.stringify({format:'stnl-current-native-judgment-v1',result});
  const file=path.join(f.root,'literal-evidence-tool.json');
  await fs.writeFile(file,JSON.stringify({agentId:'literal-evidence-agent',status:'completed',finalResponse}));
  await captureNative(started.handle,file);await publish(started.handle);
  const image=await captureCurrentExecution(f.specPath);
  assert.equal(JSON.parse(Buffer.from(image.activationBytes)).activeAttempt,null);
  const continuity=JSON.parse(Buffer.from(image.files.get('continuity.json')));
  const bundle=JSON.parse(Buffer.from(image.files.get(continuity.deliveries[0].evidence.path)));
  assert.equal(bundle.implementation.length,1);
  assert.ok(bundle.objects.some(item=>Buffer.from(item.bytesBase64,'base64').toString('utf8')===finalResponse));
});

// A real first PASS seals the shared baseline before the second implementation.
// The carrier must describe overlap from verified evidence, including v2 after
// a findings correction; merely sharing an authorized directory is insufficient.
for(const scenario of ['v1-overlap','v2-overlap','v1-disjoint'])
test(`Initial composer publishes verified prior PASS overlap (${scenario})`,async t=>{
  const f=await fixture();t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  if(scenario.startsWith('v2')) {
    await sealedBlockingFormal(f);
    await bConclude(f,'APPLY_FINDINGS',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  } else {
    await installCurrentInitial(f);
    await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  }
  const prior=await bConclude(f,'VALIDATE_SLICE',{resolved:scenario.startsWith('v2')});
  assert.equal(JSON.parse(await fs.readFile(prior.dispatch.requestFile)).format,
    scenario.startsWith('v2')?'stnl-current-validation-request-v2':'stnl-current-validation-request-v1');
  const continuity=JSON.parse(Buffer.from(prior.image.files.get('continuity.json')));
  const first=continuity.deliveries[0],priorEvidence=Buffer.from(prior.image.files.get(first.evidence.path));
  assert.equal(prior.image.inspection.normalHandoff.slice,'slice-02');
  const beforeNext={specPath:f.specPath,current:{exitCode:0,output:prior.image.inspection}};
  const packet=await readPriorProof({manifest:{workspace:f.root},authority:beforeNext,
    capture:(_m,spec)=>captureCurrentExecution(spec)});
  assert.equal(packet.dependencies.length,1);
  assert.equal(packet.dependencies[0].deliveryId,first.deliveryId);
  assert.equal(packet.dependencies[0].recordUtf8,JSON.parse(priorEvidence.toString('utf8')).validation.recordUtf8);
  const overlap=scenario.endsWith('overlap'),changed=overlap?'src/pay.mjs':'src/second.mjs';
  const current=await bConclude(f,'EXECUTE_SLICE',{slice:'slice-02',captureOnly:scenario==='v1-overlap',edit:()=>fs.writeFile(path.join(f.root,changed),
    overlap?'export const pay=()=>"paid"; // second delivery\n':'export const second=true;\n')});
  if(scenario==='v1-overlap') {
    const sourceNames=['response','receipt','observation','origin','request','tool-result','agent','claim'];
    const sources=new Map(await Promise.all(sourceNames.map(async name=>[name,await fs.readFile(path.join(current.root,`round-1.${name}.json`))])));
    const activationPath=path.join(path.dirname(f.specPath),'requirements-execution','activation.json');
    const admitted=await fs.readFile(activationPath);
    await assert.rejects(publish(current.started.handle,{checkpoint:phase=>{
      if(phase==='after-candidate-file')throw new Error('controlled Initial overlap candidate interruption');
    }}),/controlled Initial overlap candidate interruption/u);
    assert.deepEqual(await fs.readFile(activationPath),admitted);
    assert.equal((await resume(current.started.handle)).nextAction,'normalize');
    await normalize(current.started.handle);
    await assert.rejects(publish(current.started.handle,{checkpoint:phase=>{
      if(phase==='after-activation')throw new Error('controlled Initial overlap activation interruption');
    }}),/controlled Initial overlap activation interruption/u);
    assert.equal((await resume(current.started.handle)).phase,'activation_written');
    const recovered=await publish(current.started.handle);
    assert.equal(recovered.publication,'confirmed');assert.equal(recovered.cleanup,'complete');
    for(const [name,bytes]of sources)assert.deepEqual(await fs.readFile(path.join(current.root,`round-1.${name}.json`)),bytes,name);
    await assert.rejects(fs.lstat(path.join(current.root,'round-2.origin.json')),error=>error.code==='ENOENT');
    current.image=await captureCurrentExecution(f.specPath);
  }
  const body=Buffer.from(current.image.files.get('tasks/slice-02.md')).toString('utf8')
    .split('## Prior Validation Overlap\n\n')[1].split('\n## ')[0].trim();
  if(overlap)assert.match(body,/^- Slice 01 overlap: `\.\.\/\.\.\/\.\.\/\.\.\/src\/pay\.mjs`;/u);
  else assert.equal(body,'- none');
  assert.deepEqual(Buffer.from(current.image.files.get(first.evidence.path)),priorEvidence);
  assert.equal(current.image.inspection.deliveries[1].auxiliaryStatus,'TESTS_PASS');
  assert.equal(current.image.inspection.normalHandoff.operation,'VALIDATE_SLICE');
  assert.deepEqual(await inspectQualityExecution(f.specPath),current.image.inspection);
  if(scenario==='v1-overlap') {
    // The current slice owns this overlap; never reopen the historical PASS.
    assert.equal(current.image.inspection.normalHandoff.slice,'slice-02');
    const blocked=await bConclude(f,'VALIDATE_SLICE',{slice:'slice-02',status:'NEEDS_FIX',newFindings:[{
      id:'finding-01',severity:'blocking',originAttempt:'attempt-01',problem:'The controlled second-delivery review requests a correction.',
      evidence:'Mechanical formal finding for the overlapping current slice.',impact:'The controlled AC-001 review remains open.',relatedAuthority:'AC-001; obligation-01',
      expectedCorrection:'Restore paid.'}]});
    assert.equal(blocked.image.inspection.deliveries[1].formalStatus,'NEEDS_FIX');
    const applied=await bConclude(f,'APPLY_FINDINGS',{slice:'slice-02',edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid"; // corrected second delivery\n')});
    const task=Buffer.from(applied.image.files.get('tasks/slice-02.md')).toString('utf8');
    assert.match(task.split('## Prior Validation Overlap\n\n')[1].split('\n## ')[0],/Slice 01 overlap:.*src\/pay\.mjs/u);
    assert.equal(applied.image.inspection.deliveries[1].auxiliaryStatus,'TESTS_PASS');
    assert.equal(applied.image.inspection.normalHandoff.slice,'slice-02');
    assert.deepEqual(Buffer.from(applied.image.files.get(first.evidence.path)),priorEvidence);
    const resolved=await bConclude(f,'VALIDATE_SLICE',{slice:'slice-02',resolved:true});
    assert.equal(JSON.parse(await fs.readFile(resolved.dispatch.requestFile)).format,'stnl-current-validation-request-v2');
    assert.equal(resolved.image.inspection.deliveries[1].formalStatus,'PASS');
  }
});

for(const format of ['v3','v4'])test(`Initial EXECUTE accepts overlapping post-conversion prior PASS (${format})`,async t=>{
  const {currentImage}=await import('./fixtures/current-native-seed.mjs');
  const {normalizedFormal}=await import('./fixtures/current-native-normalization.mjs');
  // The authored current boundary has A/C awaiting formal and pristine B.
  const image=await currentImage(t,{kind:'three-s2',behaviorCheck:true,pristineLast:true}),f=image.f;
  const continuity=JSON.parse(image.candidate.files.get('continuity.json'));
  await bConclude(f,'VALIDATE_SLICE');
  let prior;
  if(format==='v4') {
    await fs.writeFile(path.join(f.root,'other/greeting.mjs'),'export const greeting="broken";\n');
    await normalizedFormal({image,root:f.root,specPath:f.specPath,delivery:continuity.deliveries[1]},
      {responseVariant:'stnl-current-native-judgment-v1',status:'NEEDS_FIX',responseMutation:response=>{
        response.result.findingReferences='finding-01';response.result.findingDispositions='finding-01=active';
        response.newFindings=[{id:'finding-01',severity:'blocking',originAttempt:'attempt-02',
          problem:'Greeting differs from AC-001.',evidence:'The prepared assertion observes broken.',
          impact:'AC-001 is unmet.',relatedAuthority:'AC-001; obligation-01',expectedCorrection:'Restore hello.'}];
        return response;
      }});
    await bConclude(f,'APPLY_FINDINGS',{slice:'slice-03',edit:()=>fs.writeFile(path.join(f.root,'other/greeting.mjs'),'export const greeting="hello";\n')});
    prior=await bConclude(f,'VALIDATE_SLICE',{slice:'slice-03',resolved:true});
  } else {
    await fs.writeFile(path.join(f.root,'other/greeting.mjs'),'export const greeting="hello"; // prior output\n');
    prior=await bConclude(f,'VALIDATE_SLICE',{slice:'slice-03'});
  }
  assert.equal(JSON.parse(await fs.readFile(prior.dispatch.requestFile)).format,`stnl-current-validation-request-${format}`);
  // A reviewed current preparation retires A and keeps the earlier active C
  // proof beside a fresh B baseline, as in the existing
  // completedPristineCase. This is authored fixture setup, not RECONCILE.
  const {retireActive}=await import('./fixtures/current-reader-campaign.mjs');
  const snapshot=JSON.parse(Buffer.from(prior.image.files.get('approved-preparation.json')));
  const view={project:f.root,execution:f.execution,specPath:f.specPath,source:f.specPath,spec:path.dirname(f.specPath),
    authority:prior.image.requirementsAuthority,activation:JSON.parse(Buffer.from(prior.image.activationBytes)),snapshot,
    files:new Map([...prior.image.files].map(([name,bytes])=>[name,Buffer.from(bytes)])),
    artifacts:new Map(snapshot.reviewedArtifacts.map(item=>[item.path,Buffer.from(item.utf8)])),
    continuity:JSON.parse(Buffer.from(prior.image.files.get('continuity.json')))};
  const b=view.continuity.deliveries.at(-1);
  b.baseline=prior.image.observedByDelivery.get(b.deliveryId).manifest;
  await retireActive(view,['slice-01']);
  assert.equal((await inspectCurrentExecution(f.specPath)).normalHandoff?.slice,'slice-02');
  const current=await bConclude(f,'EXECUTE_SLICE',{slice:'slice-02',edit:()=>fs.writeFile(path.join(f.root,'other/greeting.mjs'),'export const greeting="hello"; // later output\n')});
  const body=Buffer.from(current.image.files.get('tasks/slice-02.md')).toString('utf8')
    .split('## Prior Validation Overlap\n\n')[1].split('\n## ')[0].trim();
  assert.match(body,/^- Slice 03 overlap: `[^`]*other\/greeting\.mjs`;/u);
  assert.doesNotMatch(body,/Slice 01 overlap/u,'continuity order, not numeric slice order, defines predecessors');
  assert.equal(current.image.inspection.deliveries.at(-1).auxiliaryStatus,'TESTS_PASS');
  assert.deepEqual(await inspectQualityExecution(f.specPath),current.image.inspection);
});

test('current evidence composer and execution controller distributions remain synchronized',async()=>{
  const source=await fs.readFile(path.join(repo,'skills/workflows/stnl-slice-executor/runtime/current-evidence-state.mjs'));
  for(const [skill,subdir]of [
    ['stnl-slice-quality-manager','runtime'],['stnl-plan-reviewer','runtime'],['stnl-execution-planner','runtime'],
    ['stnl-spec-roadmap','runtime'],['stnl-spec-test-runbook','runtime'],['stnl-spec-lifecycle-manager','runtime/lib'],
  ])assert.deepEqual(await fs.readFile(path.join(repo,'skills/workflows',skill,subdir,'current-evidence-state.mjs')),source,skill);
  assert.deepEqual(await fs.readFile(path.join(repo,'skills/workflows/stnl-slice-quality-manager/runtime/execution-current-operation.mjs')),
    await fs.readFile(path.join(repo,'skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs')));
});

test('successor drift exception rejects added package metadata and still admits the owned retry',async t=>{
  const f=await fixture();t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  await bConclude(f,'VALIDATE_SLICE');
  const before=await inspectCurrentExecution(f.specPath);
  assert.equal(before.normalHandoff.slice,'slice-02');
  const started=await begin({specPath:f.specPath,slice:'slice-02',operation:'EXECUTE_SLICE',expectedActivationId:before.activationId});
  const dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid"; // owned second delivery change\n');
  await bindNative(started.handle,'successor-owned-drift-refusal');
  const measured=await verifyNative(dispatch.originFile);
  const {head,...result}=initialPayload(1);result.commands=measured.commands;result.coverage='none';
  const responseFile=path.join(f.root,'successor-owned-drift-refusal.json');
  await fs.writeFile(responseFile,JSON.stringify({agentId:'successor-owned-drift-refusal',status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})})+'\n');
  assert.equal((await captureNative(started.handle,responseFile)).captureClass,'initial-rejection');
  await publish(started.handle);
  const rejected=await captureCurrentExecution(f.specPath);
  assert.equal(rejected.inspection.normalHandoff.operation,'VALIDATE_SLICE');
  assert.equal(rejected.inspection.normalHandoff.slice,'slice-01');
  const activation=Buffer.from(rejected.activationBytes);
  const packageFile=path.join(f.root,'src/package.json');
  await fs.writeFile(packageFile,'{"type":"commonjs"}\n');
  await assert.rejects(()=>normalizeSuccessor({specPath:f.specPath,slice:'slice-02',
    expectedActivationId:rejected.inspection.activationId}),error=>error.code==='UNSUPPORTED_FORMAT');
  assert.deepEqual(Buffer.from((await captureCurrentExecution(f.specPath)).activationBytes),activation);
  await fs.rm(packageFile);
  const successor=await normalizeSuccessor({specPath:f.specPath,slice:'slice-02',
    expectedActivationId:rejected.inspection.activationId});
  assert.notEqual(successor.owner.operationAttemptId,started.owner.operationAttemptId);
  assert.equal(successor.owner.deliveryId,started.owner.deliveryId);
  const next=await reserveDispatch(successor.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await bindNative(successor.handle,'successor-owned-drift-corrected');
  const checked=await verifyNative(next.originFile);
  const {head:ignored,...corrected}=initialPayload(2);corrected.commands=checked.commands;
  const correctedFile=path.join(f.root,'successor-owned-drift-corrected.json');
  await fs.writeFile(correctedFile,JSON.stringify({agentId:'successor-owned-drift-corrected',status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result:corrected})})+'\n');
  await captureNative(successor.handle,correctedFile);
  assert.equal((await publish(successor.handle)).publication,'confirmed');
  const final=await captureCurrentExecution(f.specPath);
  assert.equal(final.inspection.deliveries[1].auxiliaryStatus,'TESTS_PASS');
  assert.equal(final.inspection.normalHandoff.slice,'slice-01');
});

test('planned distinct reports retain selected original absence after publication',async t=>{
  const f=await fixture({sharedAncestor:true,missingAncestor:true,reportPair:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const before=await captureCurrentExecution(f.specPath);
  const original=JSON.parse(Buffer.from(before.files.get('continuity.json')));
  assert.ok(original.deliveries.every(item=>item.baseline.entries.some(entry=>entry.path==='docs/missing'&&entry.kind==='absent')));
  await bConclude(f,'EXECUTE_SLICE',{edit:async()=>{
    await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
    await fs.mkdir(path.join(f.root,'docs/missing'));
    await fs.writeFile(path.join(f.root,'docs/missing/report-a.md'),'Report A.\n');
  }});
  const executed=await captureCurrentExecution(f.specPath);
  const executedContinuity=JSON.parse(Buffer.from(executed.files.get('continuity.json')));
  assert.deepEqual(executedContinuity.deliveries[0].baseline,original.deliveries[0].baseline);
  assert.ok(executedContinuity.deliveries[1].baseline.entries.some(item=>item.path==='docs/missing'&&item.kind==='absent'));
  await bConclude(f,'VALIDATE_SLICE');
  const validated=await captureCurrentExecution(f.specPath);
  const validatedContinuity=JSON.parse(Buffer.from(validated.files.get('continuity.json')));
  assert.deepEqual(validatedContinuity.deliveries[0].baseline,original.deliveries[0].baseline);
  assert.ok(validatedContinuity.deliveries[1].baseline.entries.some(item=>item.path==='docs/missing/report-b.md'&&item.kind==='absent'));
  const second=await bConclude(f,'EXECUTE_SLICE',{slice:'slice-02',edit:()=>fs.writeFile(path.join(f.root,'docs/missing/report-b.md'),'Report B.\n')});
  assert.equal(second.image.inspection.normalHandoff?.operation,'VALIDATE_SLICE');
  assert.equal(second.image.inspection.normalHandoff?.slice,'slice-02');
  assert.deepEqual(second.image.files.get(validatedContinuity.deliveries[0].evidence.path),validated.files.get(validatedContinuity.deliveries[0].evidence.path));
  const completed=await bConclude(f,'VALIDATE_SLICE',{slice:'slice-02',terminal:true});
  assert.equal(completed.image.inspection.state,'COMPLETE');
});

for(const depth of ['docs/missing','docs/missing/deep/nested'])test(`future output creates ${depth} without preparing directories`,async t=>{
  const f=await fixture({sharedAncestor:true,missingAncestor:true,outputRoot:depth,single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:async()=>{
    await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
    await fs.mkdir(path.join(f.root,depth),{recursive:true});
    await fs.writeFile(path.join(f.root,depth,'report.md'),'Approved report.\n');
  }});
  const final=await bConclude(f,'VALIDATE_SLICE',{terminal:true});assert.equal(final.image.inspection.state,'COMPLETE');
});

for(const stage of ['before-bind','before-verify','before-publish'])for(const extra of ['package.json','shadow.mjs','unowned.txt'])
test(`future output rejects ${extra} ${stage}`,async t=>{
  const f=await fixture({sharedAncestor:true,missingAncestor:true,single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const {started,dispatch}=await reserved(f,'stnl-current-native-judgment-v1');
  await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
  await fs.mkdir(path.join(f.root,'docs/missing'));
  await fs.writeFile(path.join(f.root,'docs/missing/report.md'),'Approved report.\n');
  const hidden=path.join(f.root,'docs/missing',extra),agentId='first-hidden-guard';
  if(stage==='before-bind') {
    await fs.writeFile(hidden,'{}\n');
    await assert.rejects(()=>bindNative(started.handle,agentId),error=>error.code==='EVIDENCE_STALE');
    await fs.rm(hidden);
  }
  await bindNative(started.handle,agentId);
  if(stage==='before-verify') {
    await fs.writeFile(hidden,'{}\n');
    await assert.rejects(()=>verifyNative(dispatch.originFile),error=>error.code==='EVIDENCE_STALE');
    await fs.rm(hidden);
  }
  const checked=await verifyNative(dispatch.originFile),{head,...result}=initialPayload(1);result.commands=checked.commands;
  const tool=path.join(f.root,'hidden-tool.json');await fs.writeFile(tool,JSON.stringify({agentId,status:'completed',finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})}));
  await captureNative(started.handle,tool);
  if(stage==='before-publish') {
    await fs.writeFile(hidden,'{}\n');await assert.rejects(()=>publish(started.handle),error=>error.code==='EVIDENCE_STALE');await fs.rm(hidden);
  }
  assert.equal((await publish(started.handle)).publication,'confirmed');
});

test('explicit missing-ancestor output admits semantic-refusal successor without hiding foreign children',async t=>{
  const f=await fixture({sharedAncestor:true,missingAncestor:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  await bConclude(f,'VALIDATE_SLICE');
  const before=await captureCurrentExecution(f.specPath);
  const current=JSON.parse(Buffer.from(before.files.get('continuity.json'))).deliveries[1];
  assert.ok(current.baseline.entries.some(entry=>entry.path==='docs/missing'&&entry.kind==='absent'));
  assert.ok(!current.baseline.entries.some(entry=>entry.path==='docs/missing/report.md'));
  const started=await begin({specPath:f.specPath,slice:'slice-02',operation:'EXECUTE_SLICE',expectedActivationId:before.inspection.activationId});
  const dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await fs.mkdir(path.join(f.root,'docs/missing'));
  await fs.writeFile(path.join(f.root,'docs/missing/report.md'),'Explicitly approved output.\n');
  await bindNative(started.handle,'missing-ancestor-refusal');
  const measured=await verifyNative(dispatch.originFile);
  const {head,...result}=initialPayload(1);result.commands=measured.commands;result.coverage='none';
  const tool=path.join(f.root,'missing-ancestor-refusal.json');
  await fs.writeFile(tool,JSON.stringify({agentId:'missing-ancestor-refusal',status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})})+'\n');
  assert.equal((await captureNative(started.handle,tool)).captureClass,'initial-rejection');
  await publish(started.handle);
  const rejected=await captureCurrentExecution(f.specPath);
  assert.equal(rejected.inspection.normalHandoff.slice,'slice-01');
  const activation=Buffer.from(rejected.activationBytes);
  // Both deliveries claim only report.md in this tree: their projected manifests
  // hide siblings. The successor must still inspect and refuse those siblings.
  for(const name of ['extra.txt','package.json','report.js','sibling.test.mjs']) {
    const extra=path.join(f.root,'docs/missing',name);await fs.writeFile(extra,'{}\n');
    await assert.rejects(()=>normalizeSuccessor({specPath:f.specPath,slice:'slice-02',
      expectedActivationId:rejected.inspection.activationId}),error=>error.code==='UNSUPPORTED_FORMAT');
    assert.deepEqual(Buffer.from((await captureCurrentExecution(f.specPath)).activationBytes),activation);
    await fs.rm(extra);
  }
  const link=path.join(f.root,'docs/missing/hidden-link');await fs.symlink('report.md',link);
  await assert.rejects(()=>normalizeSuccessor({specPath:f.specPath,slice:'slice-02',
    expectedActivationId:rejected.inspection.activationId}),error=>['UNSUPPORTED_FORMAT','UNSAFE_PATH','TEMP_ROOT_UNPROVEN'].includes(error.code));
  await fs.rm(link);
  const successor=await normalizeSuccessor({specPath:f.specPath,slice:'slice-02',expectedActivationId:rejected.inspection.activationId});
  const next=await reserveDispatch(successor.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await bindNative(successor.handle,'missing-ancestor-corrected');
  const checked=await verifyNative(next.originFile);
  const {head:ignored,...corrected}=initialPayload(2);corrected.commands=checked.commands;
  const accepted=path.join(f.root,'missing-ancestor-corrected.json');
  await fs.writeFile(accepted,JSON.stringify({agentId:'missing-ancestor-corrected',status:'completed',
    finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result:corrected})})+'\n');
  await captureNative(successor.handle,accepted);assert.equal((await publish(successor.handle)).publication,'confirmed');
  const final=await captureCurrentExecution(f.specPath);
  assert.equal(final.inspection.deliveries[1].auxiliaryStatus,'TESTS_PASS');
  assert.equal(final.inspection.normalHandoff.slice,'slice-01');
});


// Regression reproduced COMPLETE after a hidden package on checkpoint39e0404.
// Current context must stale independently of write claims and require a fresh
// formal judgment before terminal completion.
for(const addition of ['package.json','empty-directory','root-mode','chain-mode'])test(`future output foreign ${addition} after settled proof requires revalidation`,async t=>{
  const outputRoot=addition==='chain-mode'?'docs/missing/deep':'docs/missing';
  const f=await fixture({sharedAncestor:true,missingAncestor:true,outputRoot,single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:async()=>{
    await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
    await fs.mkdir(path.join(f.root,outputRoot),{recursive:true});
    await fs.writeFile(path.join(f.root,outputRoot,'report.md'),'Approved report.\n');
  }});
  const final=await bConclude(f,'VALIDATE_SLICE',{terminal:true});assert.equal(final.image.inspection.state,'COMPLETE');
  if(addition==='root-mode'||addition==='chain-mode')await fs.chmod(path.join(f.root,addition==='root-mode'?'docs/missing':outputRoot),0o700);
  else if(addition==='empty-directory')await fs.mkdir(path.join(f.root,'docs/missing/empty-directory'));
  else await fs.writeFile(path.join(f.root,'docs/missing/package.json'),'{}\n');
  const changed=await captureCurrentExecution(f.specPath);
  assert.notEqual(changed.inspection.state,'COMPLETE','an unowned package cannot inherit the earlier formal PASS');
  assert.equal(changed.inspection.normalHandoff?.operation,'VALIDATE_SLICE');
  const revalidated=await bConclude(f,'VALIDATE_SLICE',{terminal:true});
  assert.equal(revalidated.image.inspection.state,'COMPLETE');
  const current=JSON.parse(Buffer.from(revalidated.image.files.get('continuity.json'))).deliveries[0];
  const bundle=JSON.parse(Buffer.from(revalidated.image.files.get(current.evidence.path)));
  const original=JSON.parse(Buffer.from(final.image.files.get(current.evidence.path))).validation.testedWork;
  assert.notDeepEqual(bundle.validation.testedWork,original);
  if(addition.endsWith('-mode'))assert.equal(bundle.validation.testedWork.entries.find(entry=>entry.path===(addition==='root-mode'?'docs/missing':outputRoot)).mode,0o700);
  else assert.notEqual(bundle.validation.testedWork.entries.find(entry=>entry.path==='docs/missing').externalContextSha256,
    original.entries.find(entry=>entry.path==='docs/missing').externalContextSha256);
});

test('future output interrupted publication recovers its exact original capture',async t=>{
  const f=await fixture({sharedAncestor:true,missingAncestor:true,single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const done=await bConclude(f,'EXECUTE_SLICE',{captureOnly:true,edit:async()=>{
    await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
    await fs.mkdir(path.join(f.root,'docs/missing'));await fs.writeFile(path.join(f.root,'docs/missing/report.md'),'Approved report.\n');
  }});
  const observation=await fs.readFile(path.join(done.root,'round-1.observation.json'));
  await assert.rejects(publish(done.started.handle,{checkpoint:phase=>{
    if(phase==='after-candidate-file')throw Error('controlled future output candidate interruption');
  }}),/controlled future output candidate interruption/u);
  assert.equal((await resume(done.started.handle)).nextAction,'normalize');
  const hidden=path.join(f.root,'docs/missing/package.json');await fs.writeFile(hidden,'{}\n');
  await assert.rejects(()=>normalize(done.started.handle),error=>error.code==='EVIDENCE_STALE');
  await fs.rm(hidden);
  await normalize(done.started.handle);
  await assert.rejects(publish(done.started.handle,{checkpoint:phase=>{
    if(phase==='after-activation')throw Error('controlled future output activation interruption');
  }}),/controlled future output activation interruption/u);
  assert.equal((await resume(done.started.handle)).phase,'activation_written');
  const recovered=await publish(done.started.handle);assert.equal(recovered.publication,'confirmed');assert.equal(recovered.cleanup,'complete');
  assert.deepEqual(await fs.readFile(path.join(done.root,'round-1.observation.json')),observation);
  const formal=await bConclude(f,'VALIDATE_SLICE',{terminal:true});assert.equal(formal.image.inspection.state,'COMPLETE');
});

test('planned distinct output refusal admits only its own stable-context successor',async t=>{
  const f=await fixture({sharedAncestor:true,missingAncestor:true,reportPair:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:async()=>{
    await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
    await fs.mkdir(path.join(f.root,'docs/missing'));await fs.writeFile(path.join(f.root,'docs/missing/report-a.md'),'Report A.\n');
  }});
  await bConclude(f,'VALIDATE_SLICE');
  const before=await captureCurrentExecution(f.specPath);
  const started=await begin({specPath:f.specPath,slice:'slice-02',operation:'EXECUTE_SLICE',expectedActivationId:before.inspection.activationId});
  const dispatch=await reserveDispatch(started.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await fs.writeFile(path.join(f.root,'docs/missing/report-b.md'),'Report B.\n');
  await bindNative(started.handle,'distinct-output-refusal');
  const measured=await verifyNative(dispatch.originFile),{head,...result}=initialPayload(1);result.commands=measured.commands;result.coverage='none';
  const tool=path.join(f.root,'distinct-output-refusal.json');await fs.writeFile(tool,JSON.stringify({agentId:'distinct-output-refusal',status:'completed',finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result})}));
  assert.equal((await captureNative(started.handle,tool)).captureClass,'initial-rejection');await publish(started.handle);
  const rejected=await captureCurrentExecution(f.specPath);assert.equal(rejected.inspection.normalHandoff?.slice,'slice-01');
  const hidden=path.join(f.root,'docs/missing/package.json');await fs.writeFile(hidden,'{}\n');
  await assert.rejects(()=>normalizeSuccessor({specPath:f.specPath,slice:'slice-02',expectedActivationId:rejected.inspection.activationId}),
    error=>['UNSUPPORTED_FORMAT','EVIDENCE_STALE'].includes(error.code));
  await fs.rm(hidden);
  const successor=await normalizeSuccessor({specPath:f.specPath,slice:'slice-02',expectedActivationId:rejected.inspection.activationId});
  const next=await reserveDispatch(successor.handle,{responseVariant:'stnl-current-native-judgment-v1'});
  await bindNative(successor.handle,'distinct-output-corrected');
  const verified=await verifyNative(next.originFile),{head:ignored,...corrected}=initialPayload(2);corrected.commands=verified.commands;
  const accepted=path.join(f.root,'distinct-output-corrected.json');await fs.writeFile(accepted,JSON.stringify({agentId:'distinct-output-corrected',status:'completed',finalResponse:JSON.stringify({format:'stnl-current-native-judgment-v1',result:corrected})}));
  await captureNative(successor.handle,accepted);assert.equal((await publish(successor.handle)).publication,'confirmed');
  await bConclude(f,'VALIDATE_SLICE',{slice:'slice-01'});
  const final=await bConclude(f,'VALIDATE_SLICE',{slice:'slice-02',terminal:true});assert.equal(final.image.inspection.state,'COMPLETE');
});

for(const missing of ['input-file','input-ancestor'])test(`future-output absence never admits missing ${missing}`,async t=>{
  const f=await fixture({single:true,inputTest:true,sharedAncestor:true,missingAncestor:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  if(missing==='input-ancestor')await fs.rm(path.join(f.root,'src'),{recursive:true});
  else await fs.rm(path.join(f.root,'src/pay.test.mjs'));
  await assert.rejects(()=>installCurrentInitial(f),{
    code:'INVALID_CURRENT_IMAGE',reasonCode:'DRAFT_EXISTING_INPUT_UNAVAILABLE'
  });
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
  await assert.rejects(fs.lstat(path.join(f.root,'docs/missing')),error=>error.code==='ENOENT');
});

test('explicit reviewed reentry revalidates every stale completed structural contribution',async t=>{
  const f=await fixture({sharedAncestor:true,missingAncestor:true,reportPair:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:async()=>{
    await fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n');
    await fs.mkdir(path.join(f.root,'docs/missing'));await fs.writeFile(path.join(f.root,'docs/missing/report-a.md'),'A\n');
  }});
  await bConclude(f,'VALIDATE_SLICE');
  await bConclude(f,'EXECUTE_SLICE',{slice:'slice-02',edit:()=>fs.writeFile(path.join(f.root,'docs/missing/report-b.md'),'B\n')});
  const final=await bConclude(f,'VALIDATE_SLICE',{slice:'slice-02'});assert.equal(final.image.inspection.state,'COMPLETE');
  const original=final.image,prior=JSON.parse(Buffer.from(original.files.get('continuity.json'))),ids=prior.deliveries.map(i=>i.deliveryId);
  const oldProofs=new Map(prior.deliveries.map(d=>[d.deliveryId,JSON.parse(Buffer.from(original.files.get(d.evidence.path)))]));
  const approve=r=>({...r,decision:'approved',summary:'Controlled exact stale completed revalidation, not independent semantic qualification.',
    evidenceDecisions:r.evidenceDecisions.map(i=>({...i,reason:'Retain historical sources only; fresh independent validation is mandatory.'}))});
  const publishReviewed=async(root,{beforeApproval=null,expectRevalidation=false,interruptAt=null}={})=>{
    const options={specPath:f.specPath,candidateExecutionRoot:root},proposal=await publishPreparationCandidate(options);
    assert.equal(proposal.publication,'not-started');
    if(expectRevalidation)assert.ok(proposal.reviewRequest.deliveries.every(i=>i.review.evidenceDecisions.every(d=>d.disposition==='revalidate')));
    if(beforeApproval)await beforeApproval(options,proposal);
    const reviewDecision={globalReview:approve(proposal.reviewRequest.globalReview),deliveries:proposal.reviewRequest.deliveries.map(i=>({deliveryId:i.deliveryId,review:approve(i.review)}))};
    if(interruptAt) {
      const {recoverPreparationPublication}=await import('../skills/workflows/stnl-execution-planner/runtime/publish-task-candidate.mjs');
      let failure;try{await publishPreparationCandidate({...options,reviewDecision,checkpoint:phase=>{if(phase===interruptAt)throw Error('controlled stale reentry '+phase);}});}catch(error){failure=error;}
      assert.ok(failure?.allocation,`interrupted publisher must retain its exact producer allocation: ${failure?.stack??'no failure'}`);
      if(interruptAt==='before-backup') {
        let interrupted=0;
        await assert.rejects(()=>recoverPreparationPublication({specPath:f.specPath,allocation:failure.allocation,checkpoint:phase=>{
          if(phase==='after-preparation-entry-removal'){interrupted++;throw Error('controlled stale reentry cleanup interruption');}
        }}),/controlled stale reentry cleanup interruption/u);
        assert.equal(interrupted,1);
        await fs.access(failure.allocation);
      }
      const recovered=await recoverPreparationPublication({specPath:f.specPath,allocation:failure.allocation});
      assert.equal(recovered.publication,interruptAt==='after-activation'?'confirmed':'aborted');assert.equal(recovered.cleanup,'complete');
      return recovered;
    }
    assert.equal((await publishPreparationCandidate({...options,reviewDecision})).publication,'confirmed');
  };
  const write=async(root,files)=>{for(const[name,bytes]of files){const p=path.join(root,name);await fs.mkdir(path.dirname(p),{recursive:true});await fs.writeFile(p,bytes);}};
  const retiredDraft=await preparePreparationCandidate({specPath:f.specPath,operation:'REPLAN',completedDeliveryIds:ids});
  await write(retiredDraft.candidateExecutionRoot,new Map(['plan.md','tasks.md'].map(name=>[name,Buffer.from(Buffer.from(original.files.get(name)).toString().split('\n')
    .filter(line=>!prior.deliveries.some(d=>line.includes('| '+d.slice.slice(6)+' - '))).join('\n'))])));
  await publishReviewed(retiredDraft.candidateExecutionRoot);
  const retired=await captureCurrentExecution(f.specPath);assert.equal(retired.inspection.state,'COMPLETE');
  await fs.writeFile(path.join(f.root,'docs/missing/package.json'),'{}\n');
  await assert.rejects(()=>captureCurrentExecution(f.specPath),e=>e.code==='EVIDENCE_STALE');
  const activation=await fs.readFile(path.join(original.context.physicalExecutionRoot,'activation.json'));
  await assert.rejects(()=>preparePreparationCandidate({specPath:f.specPath,operation:'REPLAN',completedDeliveryIds:[]}),e=>e.code==='EVIDENCE_STALE');
  await assert.rejects(()=>preparePreparationCandidate({specPath:f.specPath,operation:'REPLAN',completedDeliveryIds:[ids[1]],revalidateCompletedIds:[ids[0]]}),e=>e.code==='EVIDENCE_STALE'||e.code==='REPLAN_REQUIRED');
  await assert.rejects(()=>preparePreparationCandidate({specPath:f.specPath,operation:'REPLAN',completedDeliveryIds:[],revalidateCompletedIds:ids,terminalValidation:true}),e=>e.code==='UNSUPPORTED_FORMAT');
  assert.deepEqual(await fs.readFile(path.join(original.context.physicalExecutionRoot,'activation.json')),activation);
  const artifacts=new Map([...original.files].filter(([name])=>name.endsWith('.md')).map(([name,bytes])=>[name,Buffer.from(Buffer.from(bytes).toString()
    .replace(/^- Plan revision: .+$/mu,'- Plan revision: 3').replace(/^- Local revision: .+$/mu,'- Local revision: 2')
    .replaceAll('| [x] |','| [ ] |').replaceAll('| PASS | PASS |','| pending | pending |'))]));
  for(const interruptAt of ['before-backup','after-install','after-activation']) {
    const draft=await preparePreparationCandidate({specPath:f.specPath,operation:'REPLAN',completedDeliveryIds:[],revalidateCompletedIds:ids});
    await write(draft.candidateExecutionRoot,artifacts);
    const marker=draft.candidateExecutionRoot+'.owner.json',originalMarker=await fs.readFile(marker),owned=JSON.parse(originalMarker);
    for(const change of [value=>{delete value.revalidateCompletedIds;},value=>{value.revalidateCompletedIds=[ids[0]];},value=>{value.revalidationBasisSha256='sha256:'+'0'.repeat(64);}]) {
      const changed=structuredClone(owned);change(changed);await fs.writeFile(marker,JSON.stringify(changed));
      await assert.rejects(()=>publishPreparationCandidate({specPath:f.specPath,candidateExecutionRoot:draft.candidateExecutionRoot}));
      await fs.writeFile(marker,originalMarker);
    }
    const packagePath=path.join(f.root,'docs/missing/package.json');await fs.writeFile(packagePath,'{"late":true}\n');
    await assert.rejects(()=>publishPreparationCandidate({specPath:f.specPath,candidateExecutionRoot:draft.candidateExecutionRoot}),e=>e.code==='EVIDENCE_STALE');
    await fs.writeFile(packagePath,'{}\n');
    await publishReviewed(draft.candidateExecutionRoot,{expectRevalidation:true,interruptAt,beforeApproval:async(options,proposal)=>{
      await assert.rejects(()=>captureCurrentExecution(f.specPath),e=>e.code==='EVIDENCE_STALE');
      assert.deepEqual(await fs.readFile(path.join(original.context.physicalExecutionRoot,'activation.json')),activation);
      await approveSyntheticPreparation(options);
      await fs.writeFile(packagePath,'{"changedAfterApproval":true}\n');
      const reviewDecision={globalReview:approve(proposal.reviewRequest.globalReview),deliveries:proposal.reviewRequest.deliveries.map(i=>({deliveryId:i.deliveryId,review:approve(i.review)}))};
      await assert.rejects(()=>publishPreparationCandidate({...options,reviewDecision}),e=>e.code==='EVIDENCE_STALE');
      await fs.writeFile(packagePath,'{}\n');
    }});
    if(interruptAt!=='after-activation') {
      await assert.rejects(()=>captureCurrentExecution(f.specPath),e=>e.code==='EVIDENCE_STALE');
      assert.deepEqual(await fs.readFile(path.join(original.context.physicalExecutionRoot,'activation.json')),activation);
    }
  }
  const opened=await captureCurrentExecution(f.specPath),next=JSON.parse(Buffer.from(opened.files.get('continuity.json')));
  assert.equal(next.completed.length,0);assert.equal(next.deliveries.length,2);assert.notEqual(opened.inspection.state,'COMPLETE');
  for(const d of next.deliveries){
    assert.equal(d.localRevision,2);assert.equal(d.validation,'revalidation-required');assert.equal(d.normalization,null);
    const old=oldProofs.get(d.deliveryId),now=JSON.parse(Buffer.from(opened.files.get(d.evidence.path)));
    for(const key of ['implementation','findingsChecks','support','validation','objects'])assert.deepEqual(now[key],old[key],key);
  }
  assert.ok(opened.inspection.deliveries.every(d=>d.formalStatus===null&&d.observedValidation==='revalidation-required'));
  const a=await bConclude(f,'VALIDATE_SLICE');assert.notEqual(a.image.inspection.state,'COMPLETE');
  const b=await bConclude(f,'VALIDATE_SLICE',{slice:'slice-02'});assert.equal(b.image.inspection.state,'COMPLETE');
  for(const d of JSON.parse(Buffer.from(b.image.files.get('continuity.json'))).deliveries)
    assert.equal(d.counters.validationAttempts,prior.deliveries.find(i=>i.deliveryId===d.deliveryId).counters.validationAttempts+1);
});

for(const winner of ['install','revise'])test(`Initial generation and revise are serialized when ${winner} wins`,async t=>{
  const f=await fixture({single:true});t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const prepared=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'}),candidate=prepared.candidateExecutionRoot;
  await fs.cp(f.preparationRoot,candidate,{recursive:true});
  await approveSyntheticPreparation({specPath:f.specPath,candidateExecutionRoot:candidate});
  const draftOptions={specPath:f.specPath,candidateExecutionRoot:candidate};
  const {revisePreparationDraft,capturePreparationDraft,approvePreparationDraft,assertPreparationDraftApproval}=await import('../skills/workflows/stnl-execution-planner/runtime/preparation-draft.mjs');
  const {installCurrentInitial:installRuntime}=await import('../skills/workflows/stnl-execution-planner/runtime/install-current-initial.mjs');
  const {workspace}=await resolveCurrentExecutionContext(f.specPath),lock=(await executionLockIdentity(workspace)).lockPath;
  const controls=await preparationDraftPaths(draftOptions),captureBefore=await fs.readFile(controls.capture),approvalBefore=await fs.readFile(controls.approval);
  const gatePath=winner==='install'?path.join(candidate,'approved-preparation.json'):lock;
  let signalEntered,releaseWrite,paused=false,pending;
  const entered=new Promise(resolve=>{signalEntered=resolve;}),gate=new Promise(resolve=>{releaseWrite=resolve;}),open=fs.open;
  fs.open=async function(file,...args){
    if(file===gatePath&&!paused){paused=true;signalEntered();await gate;}
    return open.call(this,file,...args);
  };
  try{
    pending=installRuntime({...f,preparationRoot:candidate});
    await Promise.race([entered,pending.then(()=>{throw new Error('Expected paused Initial generation');})]);
    if(winner==='install'){
      await assert.rejects(revisePreparationDraft(draftOptions),/lock|publication/iu);
      assert.deepEqual(await fs.readFile(controls.capture),captureBefore);
      assert.deepEqual(await fs.readFile(controls.approval),approvalBefore);
      releaseWrite();assert.equal((await pending).publication,'confirmed');
    }else{
      const revised=await revisePreparationDraft(draftOptions);
      assert.deepEqual(await fs.readFile(path.join(revised.archivedCapture,'capture.json')),captureBefore);
      releaseWrite();await assert.rejects(pending,/ENOENT|approval|capture/iu);
      for(const name of ['approved-preparation.json','continuity.json'])await assert.rejects(fs.stat(path.join(candidate,name)),{code:'ENOENT'});
      assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
      const captured=await capturePreparationDraft(draftOptions);
      await approvePreparationDraft({...draftOptions,approvedCaptureSha256:captured.captureSha256});
      assert.equal((await assertPreparationDraftApproval(draftOptions,{required:true})).captureSha256,captured.captureSha256);
      assert.equal((await installRuntime({...f,preparationRoot:candidate})).publication,'confirmed');
    }
  }finally{releaseWrite();fs.open=open;if(pending)await pending.catch(()=>{});}
  assert.equal(paused,true);
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'MATERIALIZED_PRISTINE');
});


test('explicit BLOCKED retry keeps authenticated predecessor overlap but rejects unowned drift',async t=>{
  const f=await fixture();t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const source=path.join(f.root,'src/pay.mjs');
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(source,'export const pay=()=>"paid";\n')});
  const first=await bConclude(f,'VALIDATE_SLICE');
  const continuity=JSON.parse(Buffer.from(first.image.files.get('continuity.json')));
  const predecessor=continuity.deliveries[0],predecessorBytes=Buffer.from(first.image.files.get(predecessor.evidence.path));
  await bConclude(f,'EXECUTE_SLICE',{slice:'slice-02',edit:()=>fs.writeFile(source,'export const pay=()=>"paid"; // second slice\n')});
  const blocked=await bConclude(f,'VALIDATE_SLICE',{slice:'slice-02',status:'BLOCKED'});
  assert.equal(blocked.image.inspection.deliveries[1].formalStatus,'BLOCKED');
  assert.equal(blocked.image.inspection.deliveries[0].diagnostics[0].reason,'EVIDENCE_STALE');
  assert.ok(blocked.image.milestoneDeliveryIds.includes(predecessor.deliveryId));
  assert.equal(Object.hasOwn(blocked.image.inspection,'milestoneDeliveryIds'),false);
  const selected={specPath:f.specPath,slice:'slice-02',operation:'VALIDATE_SLICE',
    expectedActivationId:blocked.image.inspection.activationId,retryBlocked:true};
  const bytes=await fs.readFile(source);await fs.appendFile(source,'// unauthorized later edit\n');
  const foreign=await captureCurrentExecution(f.specPath);
  assert.ok(!foreign.milestoneDeliveryIds.includes(predecessor.deliveryId));
  await assert.rejects(begin(selected),error=>error.code==='BLOCKED_REVALIDATION_NOT_ELIGIBLE'
    &&/other unresolved work/u.test(error.message));
  await fs.writeFile(source,bytes);
  const retried=await bConclude(f,'VALIDATE_SLICE',{slice:'slice-02',retryBlocked:true});
  assert.equal(retried.image.inspection.state,'COMPLETE');
  assert.equal(retried.image.inspection.deliveries[1].formalStatus,'PASS');
  assert.deepEqual(Buffer.from(retried.image.files.get(predecessor.evidence.path)),predecessorBytes);
  const final=JSON.parse(Buffer.from(retried.image.files.get('continuity.json'))).deliveries[1];
  const bundle=JSON.parse(Buffer.from(retried.image.files.get(final.evidence.path)));
  assert.ok(bundle.support.some(record=>record.kind==='validation'&&/Status: BLOCKED/u.test(record.recordUtf8)));
});

// Fresh approved SPECs only: exercise the approved controller handoff chain
// before CLOSE. Mechanical results prove guards/resume/archive, not an LLM
// orchestrator. No compatibility reset or manufactured historical approval.
async function assertFreshCloseRefused(f) {
  const before=await captureCurrentExecution(f.specPath),spec=await fs.readFile(f.specPath);
  await assert.rejects(publishCandidate('CLOSE',path.dirname(f.specPath),null),/requires current integral COMPLETE/u);
  const after=await captureCurrentExecution(f.specPath);
  assert.deepEqual(after.activationBytes,before.activationBytes);
  assert.deepEqual(after.files,before.files);
  assert.deepEqual(await fs.readFile(f.specPath),spec);
}
async function closeFreshProofAndCheckArchive(f) {
  const before=await captureCurrentExecution(f.specPath);
  assert.equal(before.inspection.state,'COMPLETE');assert.equal(before.inspection.normalHandoff,null);
  const result=await publishCandidate('CLOSE',path.dirname(f.specPath),null);
  assert.equal(result.publication,'confirmed');assert.equal(result.cleanup,'complete');
  const archive=JSON.parse(await fs.readFile(result.historicalArchive));
  const retained=new Map(archive.executionSnapshot.files.map(item=>[item.path,Buffer.from(item.bytesBase64,'base64')]));
  assert.deepEqual(retained.get('activation.json'),Buffer.from(before.activationBytes));
  for(const [name,value]of before.files)assert.deepEqual(retained.get(name),Buffer.from(value),name);
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'SPEC_CLOSED');
}

test('fresh SPEC approved EXECUTE and VALIDATE handoff chain permits CLOSE without rerunning captured checks',async t=>{
  const f=await fixture({kind:'lifecycle',single:true,productRefs:true,closeReady:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const counterRoot=await fs.mkdtemp('/tmp/sentinel-close-check-count-');
  t.after(()=>fs.rm(counterRoot,{recursive:true,force:true}));
  const counter=path.join(counterRoot,'checks');
  await fs.appendFile(path.join(f.root,'src/pay.test.mjs'),
    '\nimport {appendFileSync as countCloseCheck} from "node:fs";countCloseCheck('+JSON.stringify(counter)+',"check\\n");\n');
  await installCurrentInitial(f);
  const initial=await captureCurrentExecution(f.specPath);
  assert.equal(initial.inspection.preparationRevision,1);
  assert.equal(initial.inspection.normalHandoff.operation,'EXECUTE_SLICE');
  await assertFreshCloseRefused(f);
  const executed=await bConclude(f,initial.inspection.normalHandoff.operation,{captureOnly:true,
    slice:initial.inspection.normalHandoff.slice,
    edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  const checks=await fs.readFile(counter);
  assert.equal(checks.toString(),'check\n');
  const response=await fs.readFile(path.join(executed.root,'round-1.response.json'));
  assert.equal((await resume(executed.started.handle)).nextAction,'publish');
  assert.equal((await resume(executed.started.handle)).nextAction,'publish');
  assert.deepEqual(await fs.readFile(counter),checks,'resume must not repeat the captured verification');
  await publish(executed.started.handle);
  assert.deepEqual(await fs.readFile(counter),checks,'publishing captured proof must not rerun the checks');
  assert.deepEqual(await fs.readFile(path.join(executed.root,'round-1.response.json')),response);
  const implemented=await captureCurrentExecution(f.specPath);
  assert.equal(implemented.inspection.normalHandoff.operation,'VALIDATE_SLICE');
  await assertFreshCloseRefused(f);
  const validated=await bConclude(f,implemented.inspection.normalHandoff.operation,{slice:implemented.inspection.normalHandoff.slice});
  assert.equal(validated.image.inspection.state,'COMPLETE');
  assert.equal(validated.image.inspection.normalHandoff,null);
  await assert.rejects(() => begin({
    specPath:f.specPath,
    slice:implemented.inspection.normalHandoff.slice,
    expectedActivationId:validated.image.inspection.activationId,
    operation:'VALIDATE_SLICE',
  }), error => error.code==='UNSUPPORTED_FORMAT' && /exact official handoff/u.test(error.message),
  'a separate post-PASS QA must not reopen an already finalized slice to obtain a runner');
  const afterRefusal=await captureCurrentExecution(f.specPath);
  assert.deepEqual(afterRefusal.activationBytes,validated.image.activationBytes);
  assert.deepEqual(afterRefusal.files,validated.image.files);
  assert.equal((await fs.readFile(counter,'utf8')),'check\ncheck\n');
  await closeFreshProofAndCheckArchive(f);
});


test('Final QA duplicate selection cannot capture a digest; correcting the editable Plan admits review',async t=>{
  const f=await fixture({kind:'lifecycle',single:true,productRefs:true,closeReady:true,finalQa:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const {candidateExecutionRoot}=await preparePreparationCandidate({specPath:f.specPath,operation:'PLAN'});
  await fs.cp(f.preparationRoot,candidateExecutionRoot,{recursive:true});
  for(const sub of ['plans','tasks']){
    const file=path.join(candidateExecutionRoot,sub,'slice-01.md');
    const bytes=await fs.readFile(file,'utf8');
    await fs.writeFile(file,bytes.replace(/^- Delivery ID: [a-f0-9-]{36}$/mu,'- Delivery ID: runtime'));
  }
  const planner=path.join(repo,'skills/workflows/stnl-execution-planner/runtime/preparation-draft.mjs');
  const reviewer=path.join(repo,'skills/workflows/stnl-plan-reviewer/runtime/publish-task-candidate.mjs');
  const flags=['--spec-path',f.specPath,'--candidate-execution-root',candidateExecutionRoot];
  const cli=async (op,args=[])=>JSON.parse((await run(process.execPath,[planner,op,...flags,...args])).stdout);
  const {draftRoot}=await cli('create');
  const plan=path.join(draftRoot,'plan.md');
  const manual='"scenario":"TR-002","criterion":"AC-001","manual":true';
  const duplicate='"scenario":"TR-002","criterion":"AC-001","slice":"slice-01","check":"verification-01"';
  const original=await fs.readFile(plan,'utf8');
  assert.ok(original.includes(manual));
  const malformed=original.replace(manual,duplicate);
  await fs.writeFile(plan,malformed);
  await assert.rejects(cli('capture'),/TR-001.*TR-002.*slice-01\/verification-01/u);
  const paths=await preparationDraftPaths({specPath:f.specPath,candidateExecutionRoot});
  await assert.rejects(fs.stat(paths.capture),{code:'ENOENT'});
  await assert.rejects(fs.stat(paths.approval),{code:'ENOENT'});
  assert.equal(await fs.readFile(plan,'utf8'),malformed,'rejected capture never rewrites editable draft');
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
  await fs.writeFile(plan,original);
  const capture=await cli('capture');assert.equal(capture.status,'AWAITING_USER_APPROVAL');
  assert.equal((await cli('approve',['--approved-capture-sha256',capture.captureSha256])).status,'AWAITING_INDEPENDENT_REVIEW');
  const result=JSON.parse((await run(process.execPath,[reviewer,...flags])).stdout);
  assert.equal(result.status,'AWAITING_REVIEW');
  assert.equal((await inspectCurrentExecution(f.specPath)).state,'NO_EXECUTION');
});

test('Final QA distinct selectors run a synthetic import and produce separately bound Runbook cards',async t=>{
  const f=await fixture({kind:'lifecycle',single:true,productRefs:true,closeReady:true,finalQa:true,finalQaDistinct:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const testPath=path.join(f.root,'src/pay.test.mjs');
  await fs.appendFile(testPath,String.raw`
import fs from 'node:fs/promises';
import {importBatch} from './pay.mjs';
import {fileURLToPath} from 'node:url';
test('rejects_invalid_import',async()=>{
  const p=new URL('../tmp/inventory-reject.json',import.meta.url);
  try{
    await fs.writeFile(p,'[{"id":"kept"}]\n');
    await assert.rejects(importBatch(p,'[{"id":"new"},{"id":3}]'),/invalid batch/);
    await assert.rejects(importBatch(p,'[null]'),/invalid batch/);
    await assert.rejects(importBatch(p,'[["not-a-record"]]'),/invalid batch/);
    assert.equal(await fs.readFile(p,'utf8'),'[{"id":"kept"}]\n');
    await fs.chmod(p,0o1600);
    await assert.rejects(importBatch(p,'[{"id":"new"}]'),/invalid inventory file/);
    assert.equal(await fs.readFile(p,'utf8'),'[{"id":"kept"}]\n');
  } finally { await fs.rm(p,{force:true}); }
});
test('accepts_valid_import',async()=>{
  const p=new URL('../tmp/inventory-accept.json',import.meta.url);
  const alias=new URL('../tmp/inventory-link.json',import.meta.url);
  try{
    await fs.writeFile(p,'[{"id":"kept"}]\n',{mode:0o600});
    await fs.chmod(p,0o664);
    await fs.symlink(fileURLToPath(p),alias);
    await Promise.all([importBatch(p,'[{"id":"new"}]'),importBatch(fileURLToPath(alias),'[{"id":"simultaneous"},{"id":" "}]')]);
    assert.deepEqual(JSON.parse(await fs.readFile(p,'utf8')),[{id:'kept'},{id:'new'},{id:'simultaneous'},{id:' '}]);
    assert.equal((await fs.stat(p)).mode&0o777,0o664);
    assert.equal((await fs.lstat(alias)).isSymbolicLink(),true);
    const dir=await fs.mkdtemp(fileURLToPath(new URL('../tmp/alias-parent-',import.meta.url)));
    try{
      await fs.mkdir(dir+'/physical/sub',{recursive:true});
      await fs.symlink(dir+'/physical/sub',dir+'/link');
      await fs.writeFile(dir+'/inventory.json','[{"id":"lexical"}]');
      await fs.writeFile(dir+'/physical/inventory.json','[{"id":"physical"}]');
      await importBatch(dir+'/link/../inventory.json','[{"id":"new"}]');
      assert.deepEqual(JSON.parse(await fs.readFile(dir+'/physical/inventory.json','utf8')),[{id:'physical'},{id:'new'}]);
      assert.equal(await fs.readFile(dir+'/inventory.json','utf8'),'[{"id":"lexical"}]');
    }finally{await fs.rm(dir,{recursive:true,force:true});}
  } finally { await fs.rm(alias,{force:true}); await fs.rm(p,{force:true}); }
});
`);
  await fs.writeFile(path.join(f.root,'AGENTS.md'),[
    'This is a single-process synthetic inventory importer, not production service code.',
    'The owned local inventory starts with the same JSON schema as the batch. No other process writes it during imports.',
    'The inventory target must be a regular, single-link file with ordinary rwx mode bits only. Reject setuid, setgid, sticky files, and hard links before writing. A symbolic path alias may point to a supported target.',
    'The import takes JSON text, parsed using standard JSON.parse semantics. It must decode to an array of objects with exactly one nonempty string field, id.',
    'A valid batch appends its records. Separate concurrent calls are serialized; ID deduplication is not part of this fixture.',
    'Reject an invalid batch before any disk write; preserve the owned inventory permissions and symbolic-link target.',
  ].join('\n')+'\n');
  await run('git',['-C',f.root,'add','AGENTS.md']);
  await run('git',['-C',f.root,'-c','user.name=Synthetic fixture','-c','user.email=fixture@example.invalid','commit','-qm','Record synthetic inventory contract']);
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),`
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export const pay=()=>'paid';
// The synthetic CLI has one process and owns the inventory file.
let tail=Promise.resolve();
function parseRows(source,message){
  if(typeof source!=='string')throw new TypeError(message);
  const rows=JSON.parse(source);
  if(!Array.isArray(rows)||rows.some(record=>record===null||typeof record!=='object'||Array.isArray(record)
    ||Object.keys(record).length!==1||!Object.hasOwn(record,'id')
    ||typeof record.id!=='string'||record.id.length===0))throw new TypeError(message);
  return rows;
}
export async function importBatch(file,source){
  const rows=parseRows(source,'invalid batch');
  const location=typeof file==='string'?file:fileURLToPath(file);
  const write=tail.then(async()=>{
    const inventory=await fs.realpath(location);
    const info=await fs.lstat(inventory);
    if(!info.isFile()||info.nlink!==1||(info.mode&0o7000)!==0)throw new TypeError('invalid inventory file');
    const existing=parseRows(await fs.readFile(inventory,'utf8'),'invalid inventory');
    const directory=await fs.mkdtemp(path.join(path.dirname(inventory),'inventory-stage-'));
    const next=path.join(directory,'inventory.json');
    try {
      await fs.writeFile(next,JSON.stringify([...existing,...rows]),{flag:'wx',mode:0o600});
      await fs.chmod(next,info.mode&0o777);
      await fs.rename(next,inventory);
    } finally {
      await fs.rm(directory,{recursive:true,force:true}).catch(()=>{});
    }
  });
  tail=write.catch(()=>{});
  return write;
}
`)});
  const completed=await bConclude(f,'VALIDATE_SLICE');
  assert.equal(completed.image.inspection.state,'COMPLETE');
  const env={...process.env,...desktopSitesGit};
  const helper=path.join(repo,'skills/workflows/stnl-slice-quality-manager/runtime/execution-current-operation.mjs');
  const args=[helper,'final-qa','--spec-path',f.specPath];
  const issued=JSON.parse((await run(process.execPath,args,{env})).stdout);
  assert.deepEqual(issued.checks.map(row=>[row.scenario,row.status]),[['TR-001','observed'],['TR-002','observed']]);
  const report=JSON.parse((await run(process.execPath,[...args,'--report-only'],{env})).stdout);
  assert.deepEqual(report.checks.map(row=>[row.scenario,row.status]),[['TR-001','observed'],['TR-002','observed']]);
  assert.equal(new Set(report.checks.map(row=>row.receiptSha256)).size,2);
  for(const [index,row] of issued.checks.entries()){
    const result=JSON.parse(await fs.readFile(row.receipt,'utf8'));
    assert.equal(result.executionContext.invocation.binding.scenario,row.scenario);
    assert.equal(result.checks[0].exit,0);
    assert.match(result.checks[0].stdout,index===0?/rejects_invalid_import/u:/accepts_valid_import/u);
    assert.doesNotMatch(result.checks[0].stdout,index===0?/accepts_valid_import/u:/rejects_invalid_import/u);
  }
  const runtime=path.join(repo,'skills/workflows/stnl-spec-test-runbook/runtime');
  const {inspectWorkspace}=await import(pathToFileURL(path.join(runtime,'lib/core.mjs')));
  const inspection=await inspectWorkspace(f.specPath,'SPEC',{});
  const manifest={contract_version:1,title:'Synthetic inventory import',summary:'Independent accepted and rejected import checks.',
    scope:inspection.scope,configuration:inspection.configuration,
    sources:inspection.mandatory_sources.map(file=>({path:path.relative(inspection.source_root,file).split(path.sep).join('/'),
      role:'spec',ids:file.endsWith('/acceptance-criteria.md')?['AC-001']:[]})),
    scenarios:report.checks.map(({scenario,receiptSha256},index)=>({
      id:scenario,title:index?'Import valid records':'Reject invalid batch',objective:'Validate an inventory import',domain:'Import',
      types:['acceptance'],criticality:'high',initial_status:'not_run',origins:[{kind:'acceptance',ref:'AC-001'}],
      preconditions:['Previously saved inventory'],steps:[{action:'Import the selected batch',expected:'Existing records are preserved'}],
      evidence:['Scenario receipt'],approval_criteria:['Previously stored values are preserved'],
      final_result:{outcome:'passed',reason:'Observed and checked against the approved scenario',receipt_sha256:receiptSha256},
    })),
  };
  const manifestFile=path.join(f.root,'tmp','pilot-manifest.json'),reportFile=path.join(f.root,'tmp','pilot-report.json');
  await fs.writeFile(manifestFile,JSON.stringify(manifest));await fs.writeFile(reportFile,JSON.stringify(report));
  const generated=JSON.parse((await run(process.execPath,[path.join(runtime,'generate-runbook.mjs'),f.specPath,manifestFile,'{}',reportFile],{env})).stdout);
  assert.equal(generated.final_qa,'passed');
  const html=await fs.readFile(generated.output,'utf8');
  assert.equal([...html.matchAll(/data-scenario-id="TR-00[12]"/gu)].length,2);
  assert.match(html,/data-final-qa-verdict="passed"/u);
  const reviewArgs=[path.join(runtime,'review-runbook.mjs'),f.specPath,manifestFile,reportFile];
  const readPending=async args=>{
    try{await run(process.execPath,[...reviewArgs,...args],{env});assert.fail('expected non-terminal review');}
    catch(error){assert.equal(error.code,1);return JSON.parse(error.stdout);}
  };
  const prepared=await readPending(['--prepare-dispatch']);
  assert.equal(prepared.state,'NATIVE_REVIEW_DISPATCH_REQUIRED',JSON.stringify(prepared));
  assert.equal(prepared.targetSha256s.length,1);
  assert.deepEqual(await readPending(['--prepare-dispatch']),prepared);
  assert.equal((await readPending(['--host','codex','--executable','/no-such-host','--home','/no-such-home',
    '--expected-dispatch','sha256:'+'0'.repeat(64)])).reason,'REVIEW_DISPATCH_STALE');
  if(process.env.STNL_FINAL_QA_PILOT_CODEX){
    const result=JSON.parse((await run(process.execPath,[...reviewArgs,
      '--host','codex','--executable',process.env.STNL_FINAL_QA_PILOT_CODEX,
      '--home',process.env.STNL_FINAL_QA_PILOT_HOME,'--expected-dispatch',prepared.dispatchSha256],{env})).stdout);
    assert.equal(result.state,'AWAITING_HUMAN_CLOSE');
    assert.deepEqual(result.reviews.map(row=>[row.host,row.terminal,row.verdict]),[['codex','completed','clean']]);
    const readback=JSON.parse((await run(process.execPath,[path.join(runtime,'review-runbook.mjs'),
      f.specPath,manifestFile,reportFile,'--report-only'],{env})).stdout);
    assert.equal(readback.reviews[0].reused,true);
    assert.equal(readback.reviews[0].outputSha256,result.reviews[0].outputSha256);
    t.diagnostic(JSON.stringify({state:result.state,host:result.reviews[0].host,
      invocationId:result.reviews[0].invocationId,reviewResultSha256:result.reviews[0].outputSha256}));
  }
  if(process.env.STNL_FINAL_QA_PILOT_OUTPUT){
    const out=process.env.STNL_FINAL_QA_PILOT_OUTPUT;
    await fs.copyFile(generated.output,path.join(out,'index.html'),fs.constants.COPYFILE_EXCL);
    await fs.copyFile(reportFile,path.join(out,'report.json'),fs.constants.COPYFILE_EXCL);
  }
});

test('Final QA distinguishes green transport from the actual catalog report outcome', async t => {
  const runtime=path.join(repo,'skills/workflows/stnl-spec-test-runbook/runtime');
  const helper=path.join(repo,'skills/workflows/stnl-slice-quality-manager/runtime/execution-current-operation.mjs');
  const {inspectWorkspace}=await import(pathToFileURL(path.join(runtime,'lib/core.mjs')));
  const env={...process.env,...desktopSitesGit};
  await fs.mkdir(path.join(repo,'tmp'),{recursive:true});
  let wrongRevision;
  for (const expected of ['failed','passed']) await t.test(expected, async branch => {
    const f=await fixture({kind:'lifecycle',single:true,productRefs:true,closeReady:true,finalQa:true,finalQaDistinct:true,finalQaBusiness:true});
    branch.after(()=>fs.rm(f.root,{recursive:true,force:true}));
    const testPath=path.join(f.root,'src/pay.test.mjs');
    await fs.appendFile(testPath,`
import {importCatalog,report} from './pay.mjs';
test('rejects_invalid_import',()=>assert.throws(()=>importCatalog([{account:'A',kind:'actual',units:'3'}]),/invalid/));
test('accepts_valid_import',()=>{
  const imported=importCatalog([{account:'A',kind:'projected',units:7},{account:'A',kind:'actual',units:3}]);
  assert.equal(imported.length,2); // Transport-level check alone is green on either candidate.
  console.log('CATALOG_OBSERVED '+JSON.stringify(report(imported,'A')));
});
`);
    // Each candidate is a distinct, independently reviewed fixture activation.
    // Do not overwrite a failing receipt or use a regenerated report as a retest.
    await fs.writeFile(path.join(f.root,'candidate.txt'),expected+'\n');
    await run('git',['-C',f.root,'add','candidate.txt']);
    await run('git',['-C',f.root,'-c','user.name=Synthetic fixture','-c','user.email=fixture@example.invalid','commit','-qm','Bind catalog candidate']);
    await installCurrentInitial(f);
    const executed=await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),`
export const pay=()=>'paid';
export function importCatalog(rows){
  if(rows.some(x=>!Number.isInteger(x.units)))throw new TypeError('invalid units');
  return rows;
}
export function report(rows,account){
  const selected=rows.filter(r=>r.account===account);
  const sum=items=>items.reduce((total,row)=>total+row.units,0);
  return {projected:sum(selected.filter(r=>r.kind==='projected')),
    actual:sum(${expected==='failed'?'selected':"selected.filter(r=>r.kind==='actual')"})};
}
`)});
    const implementation=executed.measured.commands;
    assert.equal(implementation.length,2);
    assert.ok(implementation.every(check=>check.exit===0));
    assert.equal((await bConclude(f,'VALIDATE_SLICE')).image.inspection.state,'COMPLETE');
    const args=[helper,'final-qa','--spec-path',f.specPath];
    await run(process.execPath,args,{env});
    const report=JSON.parse((await run(process.execPath,[...args,'--report-only'],{env})).stdout);
    const [rejected,reportCard]=report.checks;
    assert.deepEqual(report.checks.map(x=>[x.scenario,x.criterion,x.status]),[
      ['TR-001','AC-001','observed'],['TR-002','AC-001','observed'],
    ]);
    const receipt=JSON.parse(await fs.readFile(reportCard.receipt,'utf8'));
    assert.equal(receipt.checks[0].exit,0,'observation command does not vote on the business result');
    assert.equal(receipt.executionContext.invocation.binding.scenario,reportCard.scenario);
    const observed=JSON.parse(receipt.checks[0].stdout.match(/CATALOG_OBSERVED (\{[^}]+\})/u)?.[1]);
    assert.deepEqual(observed,{projected:7,actual:expected==='failed'?10:3});
    const outcome=observed.projected===7&&observed.actual===3?'passed':'failed';
    assert.equal(outcome,expected);
    const inspection=await inspectWorkspace(f.specPath,'SPEC',{});
    const manifest={contract_version:1,title:'Synthetic catalog import',summary:'Project and actual units are separate.',
      scope:inspection.scope,configuration:inspection.configuration,
      sources:inspection.mandatory_sources.map(file=>({path:path.relative(inspection.source_root,file).split(path.sep).join('/'),
        role:'spec',ids:file.endsWith('/acceptance-criteria.md')?['AC-001']:[]})),
      scenarios:[rejected,reportCard].map(row=>({id:row.scenario,title:row===rejected?'Reject invalid units':'Separate projected and actual',
        objective:'Validate observable catalog behavior',domain:'Import',types:['acceptance'],criticality:'high',initial_status:'not_run',
        origins:[{kind:'acceptance',ref:'AC-001'}],preconditions:['A synthetic catalog account'],
        steps:[{action:'Run the selected import check',expected:row===rejected?'Reject invalid units':'7 projected and 3 actual'}],
        evidence:['Exact current scenario receipt'],approval_criteria:['Match the approved observable result'],
        ...(row===rejected?{final_result:{outcome:'passed',reason:'Invalid units correctly rejected',receipt_sha256:row.receiptSha256}}:{})})),
    };
    const manifestFile=path.join(f.root,'tmp','business-manifest.json'),reportFile=path.join(f.root,'tmp','business-report.json');
    const record=async()=>await fs.writeFile(manifestFile,JSON.stringify(manifest));
    await fs.writeFile(reportFile,JSON.stringify(report));
    const render=async()=>JSON.parse((await run(process.execPath,[path.join(runtime,'generate-runbook.mjs'),f.specPath,manifestFile,'{}',reportFile],{env})).stdout);
    const {readRunbookReviewEvidence}=await import(pathToFileURL(path.join(runtime,'generate-runbook.mjs')));
    const readReview=()=>readRunbookReviewEvidence(f.specPath,manifestFile,{},reportFile);
    await record();
    assert.equal((await render()).final_qa,'unresolved','green receipt alone cannot accept the report');
    assert.equal(await readReview(),null);
    manifest.scenarios[1].final_result={outcome,reason:'Expected projected=7 and actual=3; observed projected='+observed.projected+' and actual='+observed.actual,
      receipt_sha256:reportCard.receiptSha256};
    await record();
    const generated=await render();
    assert.equal(generated.final_qa,expected);
    const html=await fs.readFile(generated.output,'utf8');
    assert.match(html,new RegExp('data-final-qa-verdict="'+expected+'"','u'));
    if(expected==='failed')assert.match(html,/observed projected=7 and actual=10/u);
    const revision=reportCard.testedWork[0].revision;
    assert.equal(revision,(await run('git',['-C',f.root,'rev-parse','HEAD'])).stdout.trim());
    const {reviewCurrentRunbook}=await import(pathToFileURL(path.join(runtime,'lib/native-review.mjs')));
    const directory=path.join(f.root,'tmp','business-review'); await fs.mkdir(directory);
    let dispatched=0;
    const requestReview=()=>reviewCurrentRunbook({specPath:f.specPath,manifestPath:manifestFile,
      finalReportPath:reportFile,directory,describe:async({changes})=>({
        repositoryId:reportCard.testedWork[0].repository,base:revision,head:revision,
        diffSha256:digest(JSON.stringify(changes)),instructionsSha256:digest('catalog fixture instructions'),
      }),adapter:{available:async()=>true,async review({targetSha256}){
        dispatched++;
        return {targetSha256,host:'codex',invocationId:'catalog-fixture-review',terminal:'completed',
          verdict:'clean',outputSha256:digest('controlled fixture review result')};
      }}});
    if(expected==='failed'){
      wrongRevision=revision;
      assert.equal(await readReview(),null,'wrong business outcome must not admit structured review');
      assert.equal((await requestReview()).reason,'CURRENT_RUNBOOK_PASS_REQUIRED');
      assert.equal(dispatched,0);
    }else{
      assert.notEqual(revision,wrongRevision);
      const proof=await readReview(); assert.deepEqual(proof.testedWork,reportCard.testedWork);
      assert.equal((await requestReview()).state,'AWAITING_HUMAN_CLOSE');
      assert.equal(dispatched,1);
      await run('git',['-C',f.root,'-c','user.name=Synthetic fixture','-c','user.email=fixture@example.invalid','commit','--allow-empty','-qm','Advance beyond the reviewed revision']);
      assert.equal(await readReview(),null,'the same files at a different revision cannot inherit final acceptance');
      assert.equal((await render()).final_qa,'unresolved');
      assert.equal((await requestReview()).reason,'CURRENT_RUNBOOK_PASS_REQUIRED');
      assert.equal(dispatched,1,'stale evidence cannot launch another review');
    }
  });
});

test('Native Final QA binds an approved companion and rejects stale cross-repo evidence', async t=>{
  const scratch=path.join(repo,'tmp');await fs.mkdir(scratch,{recursive:true});
  const {readRunbookReviewEvidence}=await import('../skills/workflows/stnl-spec-test-runbook/runtime/generate-runbook.mjs');
  const {reviewCurrentRunbook}=await import('../skills/workflows/stnl-spec-test-runbook/runtime/lib/native-review.mjs');
  const runtime=path.join(repo,'skills/workflows/stnl-spec-test-runbook/runtime');
  const helper=path.join(repo,'skills/workflows/stnl-slice-quality-manager/runtime/execution-current-operation.mjs');
  const {inspectWorkspace}=await import(pathToFileURL(path.join(runtime,'lib/core.mjs')));
  const env={...process.env,...desktopSitesGit,STNL_QA_FIXTURE_HOST_ONLY:'must-not-reach-the-check'};
  const git=async(root,args)=>(await run('git',['-C',root,'-c','user.name=Multi fixture','-c','user.email=fixture@example.invalid',...args])).stdout.trim();
  for(const mode of ['failed','passed','finding','large restricted receipt'])await t.test(mode,async branch=>{
    const expected=mode==='failed'?'failed':'passed';
    const root=await fs.mkdtemp(path.join(scratch,'qa-multi-'));
    branch.after(async()=>{await fs.rm(root,{recursive:true,force:true});});
    const B=path.join(root,'producer'),C=path.join(root,'neighbor');
    for(const directory of [B,C]){await fs.mkdir(directory);await git(directory,['init','-q']);}
    async function commitContract(directory,version,units){
      await fs.writeFile(path.join(directory,'contract.json'),JSON.stringify({version,units})+'\n');
      await git(directory,['add','contract.json']);await git(directory,['commit','-qm','Set producer contract']);
      return await git(directory,['rev-parse','HEAD']);
    }
    const cRevision=await commitContract(C,42,999);
    await fs.writeFile(path.join(B,'.gitmodules'),'[submodule "hidden"]\n  path = hidden-link\n  url = ./not-used\n');
    await git(B,['add','.gitmodules']);
    await git(B,['config','submodule.hidden.ignore','all']);
    const base=await commitContract(B,0,3);
    const bRevision=await commitContract(B,expected==='passed'?1:2,3);
    const f=await fixture({kind:'lifecycle',single:true,productRefs:true,closeReady:true,finalQa:true,finalQaDistinct:true,
      finalQaCompanion:{directory:'producer',base,paths:['contract.json']},scratchRoot:root});
    const detachedControl=await fs.readFile(path.join(C,'contract.json'),'utf8');
    await fs.writeFile(path.join(f.root,'src/companion-reject.mjs'),`
import assert from 'node:assert/strict';
import {acceptContract} from './pay.mjs';
assert.equal(acceptContract({version:1,units:'3'}),null);
${mode==='large restricted receipt'?`if(process.permission)${emitLargeQa}`:''}
`);
    await fs.writeFile(path.join(f.root,'src/companion-read.mjs'),`
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {acceptContract} from './pay.mjs';
assert.equal(acceptContract({version:1,units:3}),3);
const producer=JSON.parse(await fs.readFile(new URL('../../producer/contract.json',import.meta.url)));
assert.equal(producer.units,3);
if(process.permission){
  assert.equal(process.env.STNL_QA_FIXTURE_HOST_ONLY,undefined,'do not inherit unrelated host variables');
  await assert.rejects(fs.readFile(new URL('../../neighbor/contract.json',import.meta.url)),{code:'ERR_ACCESS_DENIED'});
  await assert.rejects(fs.readFile(new URL('../../producer/not-approved.json',import.meta.url)),{code:'ERR_ACCESS_DENIED'});
  console.log('UNAPPROVED_INPUTS_DENIED');
}
console.log('INTEGRATION '+JSON.stringify({actual:acceptContract(producer)}));
`);
    await fs.writeFile(path.join(B,'not-approved.json'),'{}\n'); // untracked, never a declared input
    await installCurrentInitial(f);
    const executed=await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),`
export const pay=()=>'paid';
export const acceptContract=row=>row.version===1&&Number.isInteger(row.units)?row.units:null;
`)});
    assert.equal(executed.measured.commands.length,2);
    assert.ok(executed.measured.commands.every(check=>check.exit===0));
    assert.equal((await bConclude(f,'VALIDATE_SLICE')).image.inspection.state,'COMPLETE');
    const args=[helper,'final-qa','--spec-path',f.specPath];
    const qa=async(report=false)=>JSON.parse((await run(process.execPath,[...args,...(report?['--report-only']:[])],{env})).stdout);
    assert.equal((await qa()).state,'QA_OBSERVED');
    const readback=await qa(true),[rejected,integrated]=readback.checks;
    assert.deepEqual(readback.checks.map(x=>x.testedWork.map(y=>y.repository)),[[f.root,B],[f.root,B]]);
    assert.equal(integrated.testedWork[1].revision,bRevision);
    const receipt=JSON.parse(await fs.readFile(integrated.receipt,'utf8'));
    assert.match(receipt.checks[0].stdout,/UNAPPROVED_INPUTS_DENIED/u);
    const observed=JSON.parse(receipt.checks[0].stdout.match(/INTEGRATION (\{[^}]+\})/u)[1]);
    assert.equal(observed.actual,expected==='passed'?3:null);
    if(mode==='large restricted receipt'){
      const large=await assertLargeQaReceipt(rejected,branch);
      assert.equal(large.executionContext.invocation.binding.isolation,'node-permission-v1');
      const {args}=large.checks[0].request;
      assert.equal(args[0],'--permission');
      assert.equal(args.at(-1),path.join(f.root,'src/companion-reject.mjs'));
      assert.equal(integrated.status,'observed','later companion check reads the large receipt');
      return;
    }
    const inspection=await inspectWorkspace(f.specPath,'SPEC',{});
    const manifest={contract_version:1,title:'Synthetic producer and consumer',summary:'A consumes the explicit producer contract.',
      scope:inspection.scope,configuration:inspection.configuration,
      sources:inspection.mandatory_sources.map(file=>({path:path.relative(inspection.source_root,file).split(path.sep).join('/'),
        role:'spec',ids:file.endsWith('/acceptance-criteria.md')?['AC-001']:[]})),
      scenarios:readback.checks.map(row=>({id:row.scenario,title:row===rejected?'Reject invalid rows':'Consume the real producer contract',
        objective:'Validate the approved import',domain:'Import',types:['acceptance'],criticality:'high',initial_status:'not_run',
        origins:[{kind:'acceptance',ref:'AC-001'}],preconditions:['Two approved repositories'],
        steps:[{action:'Run the selected check',expected:row===rejected?'Reject invalid units':'Actual is 3'}],
        evidence:['Exact current scope and receipt'],approval_criteria:['Match the approved result'],
        final_result:{outcome:row===rejected||observed.actual===3?'passed':'failed',
          reason:row===rejected?'Invalid units rejected':'Expected actual=3; observed actual='+observed.actual,
          receipt_sha256:row.receiptSha256}})),
    };
    const manifestFile=path.join(f.root,'tmp','multi-manifest.json'),reportFile=path.join(f.root,'tmp','multi-report.json');
    await fs.writeFile(manifestFile,JSON.stringify(manifest));
    const save=async value=>fs.writeFile(reportFile,JSON.stringify(value));
    await save(readback);
    const render=async()=>JSON.parse((await run(process.execPath,[path.join(runtime,'generate-runbook.mjs'),f.specPath,manifestFile,'{}',reportFile],{env})).stdout);
    assert.equal((await render()).final_qa,expected);
    const {readReviewEvidence}=await import('./read-review-evidence.mjs');
    const diagnostic=await readReviewEvidence({specPath:f.specPath,manifestPath:manifestFile,finalReportPath:reportFile});
    assert.equal(diagnostic.finalRunbook.status,'observed');
    assert.equal(diagnostic.finalRunbook.observedFailedScenarios,expected==='failed'?1:0);
    assert.equal(diagnostic.finalRunbook.observations.length,2);
    assert.deepEqual(diagnostic.finalRunbook.observations.map(row=>row.evidenceSha256),readback.checks.map(row=>row.receiptSha256));
    assert.equal(diagnostic.finalDiffReview.status,'unobserved','no persisted diff review, even when Runbook passed');
    const directory=path.join(f.root,'tmp','controlled-review');await fs.mkdir(directory);
    const calls=[];
    const review=(interrupted=false)=>reviewCurrentRunbook({specPath:f.specPath,manifestPath:manifestFile,finalReportPath:reportFile,directory,
      describe:async({repository,revision,approvedBase,changes})=>({repositoryId:repository,base:approvedBase??revision,
        head:revision,diffSha256:changes.length?digest(JSON.stringify(changes)):null,instructionsSha256:digest('instructions')}),
      adapter:{available:async()=>true,async review({binding,targetSha256}){
        calls.push(binding.repositoryId);
        if(interrupted&&binding.repositoryId===B)return null;
        return {targetSha256,host:'codex',terminal:'completed',invocationId:'multi-'+calls.length,
          verdict:'clean',outputSha256:digest(binding.repositoryId)};
      }}});
    if(expected==='failed'){
      assert.equal((await review()).reason,'CURRENT_RUNBOOK_PASS_REQUIRED');
      assert.deepEqual(calls,[]);
      return;
    }
    const proof=await readRunbookReviewEvidence(f.specPath,manifestFile,{},reportFile);
    assert.deepEqual(proof.companionReviews.map(x=>[x.repository,x.changes.map(y=>y.path)]),[[B,['contract.json']]]);
    const injected=structuredClone(readback);
    for(const row of injected.checks)row.testedWork.push({...row.testedWork[1],repository:C,revision:cRevision});
    await save(injected);
    assert.equal((await review()).reason,'CURRENT_RUNBOOK_PASS_REQUIRED');
    assert.deepEqual(calls,[]);
    await save(readback);

    // Exercise the production CLI materializer and receipt readback, with a
    // controlled native executable which counts the actual isolated packets.
    const host=path.join(f.root,'tmp','fixture-codex.mjs'),home=path.join(f.root,'tmp','fixture-home'),log=path.join(f.root,'tmp','review-packets');
    await fs.mkdir(home);
    await fs.writeFile(host,String.raw`#!${process.execPath}
const fs=await import('node:fs');
if(process.argv.slice(2).join(' ')==='login status')process.exit(0);
const req=JSON.parse(fs.readFileSync(0,'utf8').split('\n').at(-1));
const name=req.patch.includes('src/pay.mjs')?'A':req.patch.includes('contract.json')?'B':'unknown';
fs.appendFileSync(${JSON.stringify(log)},name+'\n');
const found=${mode==='finding'}&&name==='B';
const response={targetSha256:req.targetSha256,verdict:found?'findings':'clean',summary:'Exact fixture patch',
  findings:found?[{path:'contract.json',line:1,message:'Synthetic unresolved contract review finding.'}]:[]};
for(const event of [{type:'thread.started',thread_id:name},{type:'turn.started'},
  {type:'item.completed',item:{id:'answer',type:'agent_message',text:JSON.stringify(response)}},{type:'turn.completed'}])console.log(JSON.stringify(event));
`,{mode:0o700});
    const reviewArgs=[path.join(runtime,'review-runbook.mjs'),f.specPath,manifestFile,reportFile];
    const executeReview=async flags=>{
      try{return JSON.parse((await run(process.execPath,[...reviewArgs,...flags],{env})).stdout);}
      catch(error){
        if(mode==='finding'&&error.stdout)return JSON.parse(error.stdout);
        throw new Error(error.stdout??error.message,{cause:error});
      }
    };
    const settled=await executeReview(['--host','codex','--executable',host,'--home',home]);
    assert.equal(settled.state,mode==='finding'?'NATIVE_REVIEW_PENDING':'AWAITING_HUMAN_CLOSE');
    if(mode==='finding')assert.equal(settled.reason,'NATIVE_REVIEW_FINDINGS');
    assert.deepEqual(settled.reviews.map(x=>x.repositoryId).sort(),[f.root,B].sort());
    assert.deepEqual((await fs.readFile(log,'utf8')).trim().split('\n').sort(),['A','B']);
    assert.ok((await executeReview(['--report-only'])).reviews.every(x=>x.reused));
    const inspectDiagnostic=()=>readReviewEvidence({specPath:f.specPath,manifestPath:manifestFile,finalReportPath:reportFile});
    const completedDiagnostic=await inspectDiagnostic();
    assert.equal(completedDiagnostic.finalDiffReview.status,'observed');
    assert.equal(completedDiagnostic.finalDiffReview.findingCount,mode==='finding'?1:0);
    assert.equal(completedDiagnostic.finalDiffReview.observations.length,2);
    assert.equal(JSON.stringify(completedDiagnostic).includes('Synthetic unresolved'),false);
    assert.deepEqual(await inspectDiagnostic(),completedDiagnostic,'readback is stable and has no extra dispatch');
    if(mode==='finding'){
      const publisher=path.join(repo,'skills/workflows/stnl-spec-lifecycle-manager/runtime/publish-spec-lifecycle.mjs');
      await assert.rejects(run(process.execPath,[publisher,'CLOSE',path.dirname(f.specPath),
        '--review-manifest',manifestFile,'--review-qa-report',reportFile],{env}),/CLOSE structured review blocked/u);
      assert.equal((await fs.readFile(log,'utf8')).trim().split('\n').length,2);
      return;
    }
    const settlement=path.join(proof.reviewMaterialRoot,'structured-review-v1',
      completedDiagnostic.finalDiffReview.observations[0].targetSha256.slice(7)+'.completed.json');
    const originalSettlement=await fs.readFile(settlement);
    const legacy=JSON.parse(originalSettlement);
    delete legacy.native.findings; delete legacy.native.summary;
    await fs.writeFile(settlement,JSON.stringify(legacy)+'\n');
    const verdictOnly=await inspectDiagnostic();
    assert.equal(verdictOnly.finalDiffReview.status,'partial');
    assert.equal(verdictOnly.finalDiffReview.findingCount,null);
    await fs.writeFile(settlement,JSON.stringify({...legacy,intentSha256:digest('foreign receipt')})+'\n');
    assert.equal((await inspectDiagnostic()).finalDiffReview.status,'unobserved');
    await fs.writeFile(settlement,originalSettlement);
    const contractPath=path.join(B,'contract.json'),exactBytes=await fs.readFile(contractPath);
    await fs.appendFile(contractPath,' ');
    assert.equal((await render()).final_qa,'unresolved','unstaged B input drift also invalidates the receipt');
    const staleDiagnostic=await inspectDiagnostic();
    assert.equal(staleDiagnostic.finalRunbook.status,'unobserved');
    assert.equal(staleDiagnostic.finalDiffReview.status,'unobserved');
    assert.equal((await qa(true)).reason,'FINAL_QA_REPOSITORY_UNPROVEN');
    assert.equal((await review()).reason,'CURRENT_RUNBOOK_PASS_REQUIRED');
    await fs.writeFile(contractPath,exactBytes);
    const publisher=path.join(repo,'skills/workflows/stnl-spec-lifecycle-manager/runtime/publish-spec-lifecycle.mjs');
    const close=()=>run(process.execPath,[publisher,'CLOSE',path.dirname(f.specPath),
      '--review-manifest',manifestFile,'--review-qa-report',reportFile],{env});
    await git(B,['commit','--allow-empty','-qm','Advance only B']);
    assert.equal((await render()).final_qa,'unresolved');
    assert.equal((await review()).reason,'CURRENT_RUNBOOK_PASS_REQUIRED');
    assert.equal((await qa(true)).checks[0].status,'pending');
    await assert.rejects(close(),/CLOSE structured review blocked/u);
    assert.equal(await git(C,['rev-parse','HEAD']),cRevision);
    assert.equal(await fs.readFile(path.join(C,'contract.json'),'utf8'),detachedControl);
    assert.deepEqual(calls,[]);
    assert.equal((await fs.readFile(log,'utf8')).trim().split('\n').length,2);
    await git(B,['reset','--hard',bRevision]); // fixture only: restore the exact tested revision
    await git(B,['update-index','--add','--cacheinfo','160000,'+cRevision+',hidden-link']);
    await git(B,['commit','-qm','Introduce out-of-scope gitlink']);
    assert.equal((await qa(true)).reason,'FINAL_QA_REPOSITORY_UNPROVEN','ignored gitlink changes are not hidden');
    await git(B,['reset','--hard',bRevision]);
    const blocked=await review(true);
    assert.equal(blocked.state,'NATIVE_REVIEW_PENDING');
    assert.equal(blocked.reason,'NATIVE_REVIEW_CONCLUSION_UNPROVEN');
    assert.equal((await review(true)).reason,'REVIEW_ALREADY_STARTED');
    assert.equal(calls.filter(x=>x===B).length,1);
    assert.deepEqual(calls,[B],'an interrupted first review cannot release the next repository');
    const closed=JSON.parse((await close()).stdout);
    assert.equal(closed.publication,'confirmed'); // explicit test close only
    assert.equal((await fs.readFile(log,'utf8')).trim().split('\n').length,2);
  });
});

test('final QA from a fresh CLI invocation requires COMPLETE and reuses the exact reviewed receipt',async t=>{
  const f=await fixture({kind:'lifecycle',single:true,productRefs:true,closeReady:true,finalQa:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const helper=path.join(repo,'skills/workflows/stnl-slice-quality-manager/runtime/execution-current-operation.mjs');
  const finalQa=async(report=false,readerEnv={})=>JSON.parse((await run(process.execPath,[helper,'final-qa','--spec-path',f.specPath,...(report?['--report-only']:[])],
    {env:{...process.env,...desktopSitesGit,...readerEnv}})).stdout);
  const counts=path.join(f.root,'tmp','final-qa-count');
  await fs.mkdir(path.dirname(counts),{recursive:true});
  const persisted=path.join(f.root,'tmp','persisted.json');
  const existing='[{"id":"existing"}]\n';
  await fs.writeFile(persisted,existing);
  await fs.appendFile(path.join(f.root,'src/pay.test.mjs'),`
import fs from 'node:fs/promises';
import {importBatch} from './pay.mjs';
test('invalid import is rejected without changing earlier data',async()=>{
  await fs.appendFile(${JSON.stringify(counts)},'check\\n');
  const dataPath=${JSON.stringify(persisted)};
  const before=await fs.readFile(dataPath,'utf8');
  await assert.rejects(importBatch(dataPath,[{id:'new'},{id:3}]),/invalid batch/);
  assert.equal(await fs.readFile(dataPath,'utf8'),before);
});
`);
  await fs.writeFile(path.join(f.root,'AGENTS.md'),'When reviewing the import, preserve previously saved data.\n');
  await run('git',['-C',f.root,'add','AGENTS.md']);
  await run('git',['-C',f.root,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','Bind review instructions']);
  await installCurrentInitial(f);
  assert.equal((await finalQa()).reason,'FINAL_PASS_REQUIRED');
  await assert.rejects(fs.stat(counts),{code:'ENOENT'});
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),`
import fs from 'node:fs/promises';
export const pay=()=>"paid";
export async function importBatch(file,records){
  if(records.some(record=>typeof record.id!=='string'))throw new TypeError('invalid batch');
  const previous=JSON.parse(await fs.readFile(file,'utf8'));
  await fs.writeFile(file,JSON.stringify([...previous,...records]));
}
`)});
  assert.equal((await finalQa()).reason,'FINAL_PASS_REQUIRED');
  const completed=await bConclude(f,'VALIDATE_SLICE');
  assert.equal(completed.image.inspection.state,'COMPLETE');
  const beforeReport=await fs.readFile(counts,'utf8');
  assert.deepEqual((await finalQa(true)).checks.map(row=>row.reason),['FINAL_QA_NOT_RUN','MANUAL_QA_REQUIRED']);
  assert.equal(await fs.readFile(counts,'utf8'),beforeReport);
  const first=await finalQa();
  assert.equal(first.state,'QA_UNRESOLVED');
  assert.deepEqual(first.checks.map(row=>row.status),['observed','pending']);
  assert.equal(first.checks[1].reason,'MANUAL_QA_REQUIRED');
  assert.match(first.checks[0].testedWork[0].revision,/^[0-9a-f]{40}$/u);
  assert.deepEqual(await finalQa(),first);
  const receipt=first.checks[0].receipt;
  const stored=JSON.parse(await fs.readFile(receipt,'utf8'));
  assert.equal(stored.status,'completed');
  assert.match(stored.checks[0].stdout,/invalid import is rejected without changing earlier data/u);
  assert.equal(await fs.readFile(persisted,'utf8'),existing);
  const readback=await finalQa(true,{STNL_TEST_FINAL_QA_READER_CONTEXT:'separate-cli-environment'});
  assert.equal(readback.checks[0].status,'observed','the report reader does not replay the completed test');
  assert.deepEqual(readback,await finalQa(true));
  assert.match(readback.checks[0].receiptSha256,/^sha256:[a-f0-9]{64}$/u);
  assert.deepEqual(readback.checks[1].testedWork,readback.checks[0].testedWork);
  const runbook=path.join(repo,'skills/workflows/stnl-spec-test-runbook/runtime');
  const {inspectWorkspace}=await import(pathToFileURL(path.join(runbook,'lib/core.mjs')));
  const inspection=await inspectWorkspace(f.specPath,'SPEC',{});
  const manifestFile=path.join(f.root,'tmp','final-runbook-manifest.json');
  const reportFile=path.join(f.root,'tmp','final-runbook-readback.json');
  const evidenceRel='qa/acceptance.json';
  const scenario=(id,initial_status,final_result)=>({
    id,title:'Check '+id,objective:'Verify the import',domain:'Import',types:['acceptance'],
    criticality:'high',initial_status,origins:[{kind:'acceptance',ref:'AC-001'}],
    preconditions:['An existing saved batch'],steps:[{action:'Import a mixed batch',expected:'Existing records remain'}],
    evidence:['Test result'],approval_criteria:['Existing records remain'],...(final_result?{final_result}:{}),
  });
  const manifest={contract_version:1,title:'Final import QA',summary:'Final QA of the approved import',
    scope:inspection.scope,configuration:inspection.configuration,
    sources:inspection.mandatory_sources.map(file=>({
      path:path.relative(inspection.source_root,file).split(path.sep).join('/'),
      role:'spec',ids:file.endsWith('/acceptance-criteria.md')?['AC-001']:[],
    })),
    scenarios:[scenario('TR-001','not_run',{outcome:'passed',reason:'Invalid data rejected and original bytes unchanged',
      receipt_sha256:readback.checks[0].receiptSha256}),scenario('TR-002','skipped')],
  };
  const render=async()=>JSON.parse((await run(process.execPath,[path.join(runbook,'generate-runbook.mjs'),
    f.specPath,manifestFile,'{}',reportFile],{env:{...process.env,...desktopSitesGit}})).stdout);
  const generate=async()=>{
    await fs.writeFile(reportFile,JSON.stringify(await finalQa(true)));
    await fs.writeFile(manifestFile,JSON.stringify(manifest));
    return render();
  };
  const {readRunbookReviewEvidence}=await import(pathToFileURL(path.join(runbook,'generate-runbook.mjs')));
  const readReview=()=>readRunbookReviewEvidence(f.specPath,manifestFile,{},reportFile);
  const unresolved=await generate();
  assert.equal(unresolved.final_qa,'unresolved');
  assert.equal(await readReview(),null,'a skipped required case cannot admit review');
  assert.match(await fs.readFile(unresolved.output,'utf8'),/data-final-qa-verdict="unresolved"/u);
  await fs.mkdir(path.dirname(path.join(inspection.source_root,evidenceRel)),{recursive:true});
  await fs.writeFile(path.join(inspection.source_root,evidenceRel),JSON.stringify({
    scenario:'TR-002',criterion:'AC-001',outcome:'passed',tester:'Fixture operator',
    observed:'Previously stored data unchanged after the invalid attempt.',
    testedWork:readback.checks[1].testedWork,
  }));
  manifest.sources.push({ path:evidenceRel, role:'manual QA evidence', ids:[] });
  manifest.scenarios[1].final_result={outcome:'passed',reason:'Reviewed fixture attestation',source:evidenceRel};
  const passed=await generate();
  assert.equal(passed.final_qa,'passed');
  const greenHtml=await fs.readFile(passed.output,'utf8');
  assert.match(greenHtml,/data-final-qa-verdict="passed"/u);
  const review=await readReview();
  assert.equal(review?.finalQa,'passed');
  assert.deepEqual(review.testedWork,readback.checks[0].testedWork);
  assert.deepEqual(review.reviewWitness.map(entry=>entry.path),['src/pay.mjs'],
    'only attested product changes, not the test or SPEC files, enter native review');
  const [changed]=review.reviewWitness;
  assert.equal(changed.after.sha256,digest(await fs.readFile(path.join(f.root,'src/pay.mjs'))));
  assert.notEqual(changed.before.sha256,changed.after.sha256);
  assert.match(review.runbookSha256,/^sha256:[0-9a-f]{64}$/u);
  assert.deepEqual(await readReview(),review);
  const {reviewCurrentRunbook}=await import(pathToFileURL(path.join(runbook,'lib/native-review.mjs')));
  const directory=path.join(f.root,'tmp','native-review');
  await fs.mkdir(directory);
  const work=review.testedWork[0];
  const describe=async({changes})=>({repositoryId:work.repository,base:work.revision,
    head:work.revision,diffSha256:digest(JSON.stringify(changes)),instructionsSha256:digest('instructions')});
  let dispatched=0;
  const coordinate=descriptorProvider=>reviewCurrentRunbook({specPath:f.specPath,manifestPath:manifestFile,
    finalReportPath:reportFile,directory,describe:descriptorProvider,adapter:{
      available:async()=>true,
      async review({targetSha256}){
        dispatched++;
        return {targetSha256,host:'codex',invocationId:'fixture-result',
          terminal:'completed',verdict:'clean',outputSha256:digest('fixture review')};
      },
    }});
  assert.equal((await coordinate(async input=>({...await describe(input),head:'2'.repeat(40)}))).reason,
    'CURRENT_RUNBOOK_PASS_REQUIRED','a foreign Git revision cannot dispatch from a real QA receipt');
  assert.equal(dispatched,0);
  assert.equal((await coordinate(describe)).state,'AWAITING_HUMAN_CLOSE');
  assert.equal((await coordinate(describe)).reviews[0].reused,true);
  assert.equal(dispatched,1);
  const publisher=path.join(repo,'skills/workflows/stnl-spec-lifecycle-manager/runtime/publish-spec-lifecycle.mjs');
  const publishClose=(extra=[])=>run(process.execPath,[publisher,'CLOSE',path.dirname(f.specPath),...extra],{env:{...process.env,...desktopSitesGit}});
  const reviewArgs=['--review-manifest',manifestFile,'--review-qa-report',reportFile];
  await assert.rejects(publishClose(),/CLOSE requires fresh Final QA and structured-review readback/u);
  await assert.rejects(publishClose(reviewArgs),/CLOSE structured review blocked/u);
  const host=path.join(f.root,'tmp','fixture-codex.mjs');
  const hostHome=path.join(f.root,'tmp','fixture-codex-home');
  const calls=path.join(f.root,'tmp','structured-calls');
  await fs.mkdir(hostHome);
  await fs.writeFile(host,String.raw`#!${process.execPath}
const fs=await import('node:fs');
if(process.argv.slice(2).join(' ')==='login status')process.exit(0);
const request=JSON.parse(fs.readFileSync(0,'utf8').split('\n').at(-1));
if(!request.patch.includes('importBatch')||!request.instructions.some(row=>row.path==='AGENTS.md'
  &&row.text.includes('preserve previously saved data')))process.exit(2);
if(!process.argv.includes('--ignore-user-config')||!process.argv.includes('shell_tool'))process.exit(3);
fs.appendFileSync(${JSON.stringify(calls)},'review\n');
const response={targetSha256:request.targetSha256,verdict:'clean',summary:'Preserves stored data.',findings:[]};
for(const event of [{type:'thread.started',thread_id:'fixture'},
  {type:'turn.started'},{type:'item.completed',item:{id:'item_1',type:'agent_message',text:JSON.stringify(response)}},
  {type:'turn.completed'}])console.log(JSON.stringify(event));
`,{mode:0o700});
  // The executable is a controlled process fixture, not live model acceptance.
  const reviewCli=path.join(runbook,'review-runbook.mjs');
  const reviewExec=(extra)=>run(process.execPath,[reviewCli,f.specPath,manifestFile,reportFile,...extra],{env:{...process.env,...desktopSitesGit}});
  const actualReview=JSON.parse((await reviewExec(['--host','codex','--executable',host,'--home',hostHome])).stdout);
  assert.equal(actualReview.state,'AWAITING_HUMAN_CLOSE');
  assert.equal(actualReview.reviews[0].reused,false);
  const sameReview=JSON.parse((await reviewExec(['--report-only'])).stdout);
  assert.equal(sameReview.reviews[0].reused,true);
  assert.equal(await fs.readFile(calls,'utf8'),'review\n');
  assert.equal(actualReview.reviews[0].summary,'Preserves stored data.');
  const manualFile=path.join(inspection.source_root,evidenceRel);
  const attestation=JSON.parse(await fs.readFile(manualFile,'utf8'));
  await fs.writeFile(manualFile,JSON.stringify({...attestation,observed:'A new manual observation'}));
  assert.notEqual((await readReview()).runbookSha256,review.runbookSha256);
  assert.equal(await fs.readFile(passed.output,'utf8'),greenHtml,'readback cannot publish or modify HTML');
  assert.equal(await fs.readFile(counts,'utf8'),'check\ncheck\ncheck\n');
  await fs.writeFile(receipt,JSON.stringify({...stored,status:'started'})+'\n');
  assert.equal(await readReview(),null,'green HTML is not proof of a current PASS');
  assert.equal((await coordinate(describe)).reason,'CURRENT_RUNBOOK_PASS_REQUIRED',
    'neither green HTML nor a settled review can override a canceled QA receipt');
  assert.equal(dispatched,1);
  assert.equal((await render()).final_qa,'unresolved','an old green report cannot override the interrupted receipt');
  await fs.writeFile(receipt,JSON.stringify(stored)+'\n');
  const testedHead=(await run('git',['-C',f.root,'rev-parse','HEAD'])).stdout.trim();
  await run('git',['-C',f.root,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid',
    'commit','--allow-empty','-m','Advance HEAD without changing approved inputs']);
  assert.notEqual((await run('git',['-C',f.root,'rev-parse','HEAD'])).stdout.trim(),testedHead);
  assert.equal(await readReview(),null);
  assert.equal((await render()).final_qa,'unresolved','same approved file bytes cannot make an old Git revision current');
  await fs.writeFile(receipt,JSON.stringify({...stored,status:'started'})+'\n');
  const interrupted=await finalQa();
  assert.equal(interrupted.checks[0].reason,'FINAL_QA_RECEIPT_UNRESOLVED');
  assert.equal(interrupted.state,'QA_UNRESOLVED');
  assert.equal(await fs.readFile(counts,'utf8'),'check\ncheck\ncheck\n');
  const after=await captureCurrentExecution(f.specPath);
  assert.deepEqual(after.activationBytes,completed.image.activationBytes);
  assert.deepEqual(after.files,completed.image.files);
  await run('git',['-C',f.root,'reset','--soft',testedHead]);
  await fs.writeFile(receipt,JSON.stringify(stored)+'\n');
  const closed=JSON.parse((await publishClose(reviewArgs)).stdout);
  assert.equal(closed.publication,'confirmed');
  assert.equal(closed.cleanup,'complete');
  assert.equal(await fs.readFile(calls,'utf8'),'review\n','explicit CLOSE does not launch a second review');
  const archive=JSON.parse(await fs.readFile(closed.historicalArchive,'utf8'));
  assert.ok(archive.entries.some(entry=>entry.role.path.startsWith('structured-review-v1/')&&entry.role.path.endsWith('.completed.json')));
  assert.ok(archive.entries.some(entry=>entry.role.path==='final-qa-v1/TR-001.json'));

});

for(const variant of ['before','after','reuse'])
test(`a settled final QA failure needs independent review and recovers ${variant==='reuse'?'before rename with proven QA reuse':variant+' rename'}`,async t=>{
  const reuse=variant==='reuse',interruption=reuse?'before':variant;
  const f=await fixture({kind:'lifecycle',independentAreas:true,productRefs:true,closeReady:true,finalQa:true,finalQaSecond:true,byteQaSecond:reuse});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const counter=path.join(f.root,'tmp','late-failure-count');
  await fs.mkdir(path.dirname(counter),{recursive:true});
  await fs.appendFile(path.join(f.root,'src/pay.test.mjs'),`
import fs from 'node:fs/promises';
test('the primary and secondary payment implementations agree when integrated',async()=>{
  await fs.appendFile(${JSON.stringify(counter)},'check\\n');
  // The secondary product is not installed during the first slice's checks.
  try { await fs.access(new URL('../other/pay.mjs', import.meta.url)); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  const {pay:secondaryPay}=await import('../other/pay.mjs');
  const {paymentStatus}=await import('./pay.mjs');
  assert.equal(paymentStatus(secondaryPay()),'paid');
});
`);
  const siblingCounter=path.join(f.root,'tmp','independent-count');
  await fs.appendFile(path.join(f.root,'other/pay.test.mjs'),`
import fs from 'node:fs/promises';
test('independent proof only uses its own module and counter',async()=>{
  assert.equal(pay(),'paid');
  await fs.appendFile(${JSON.stringify(siblingCounter)},'check\\n');
});
`);
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\nexport const paymentStatus=status=>status==="settled"?"paid":"pending";\n')});
  const firstPass=await bConclude(f,'VALIDATE_SLICE');
  assert.equal(firstPass.image.inspection.deliveries[0].formalStatus,'PASS');
  await bConclude(f,'EXECUTE_SLICE',{slice:'slice-02',
    edit:()=>fs.writeFile(path.join(f.root,'other/pay.mjs'),'export const pay=()=>"paid";\n')});
  const {image}=await bConclude(f,'VALIDATE_SLICE',{slice:'slice-02'});
  assert.equal(image.inspection.state,'COMPLETE');
  assert.deepEqual(image.inspection.deliveries.map(row=>row.formalStatus),['PASS','PASS']);
  assert.equal(await fs.readFile(siblingCounter,'utf8'),'check\ncheck\n');
  assert.equal(await fs.readFile(counter,'utf8'),'check\ncheck\n');

  const finalQa=async(reportOnly=false)=>JSON.parse((await run(process.execPath,
    [operationCli,'final-qa','--spec-path',f.specPath,...(reportOnly?['--report-only']:[])],
    {env:{...process.env,...desktopSitesGit}})).stdout);
  const inspectFailure=async scenario=>JSON.parse((await run(process.execPath,
    [operationCli,'inspect-final-qa-failure','--spec-path',f.specPath,'--scenario',scenario],
    {env:{...process.env,...desktopSitesGit}})).stdout);
  assert.deepEqual(await inspectFailure('TR-001'),
    {state:'NO_REPAIR_SOURCE',reason:'FINAL_QA_NOT_RUN',scenario:'TR-001'});
  const first=await finalQa();
  assert.equal(first.state,'QA_UNRESOLVED');
  assert.equal(first.checks[0].status,'failed');
  assert.equal(first.checks[0].exit,1);
  assert.equal(first.checks[1].status,'observed');
  assert.equal(first.checks[1].exit,0);
  const report=await finalQa(true);
  assert.equal(report.checks[0].status,'failed');
  assert.equal(report.checks[1].status,'observed');
  assert.match(report.checks[0].receiptSha256,/^sha256:[a-f0-9]{64}$/u);
  const source=await inspectFailure('TR-001');
  assert.deepEqual(source,{state:'FAILED_CHECK_REQUIRES_TRIAGE',scenario:'TR-001',criterion:'AC-001',
    exit:1,receiptSha256:report.checks[0].receiptSha256,activationId:image.inspection.activationId,
    testedWork:report.checks[0].testedWork});
  assert.deepEqual(await inspectFailure('TR-002'),
    {state:'NO_REPAIR_SOURCE',reason:'FINAL_QA_CHECK_DID_NOT_FAIL',scenario:'TR-002'});
  const preflight=async(scenario,files)=>JSON.parse((await run(process.execPath,
    [operationCli,'preflight-final-qa-repair','--spec-path',f.specPath,'--scenario',scenario,'--files-json',JSON.stringify(files)],
    {env:{...process.env,...desktopSitesGit}})).stdout);
  if(reuse){
    const pathB=first.checks[1].receipt;
    const bytes=await fs.readFile(pathB);
    await fs.unlink(pathB);
    assert.deepEqual(await preflight('TR-001',['src/pay.mjs']),
      {state:'REPAIR_NOT_ELIGIBLE',reason:'FINAL_QA_BYTE_ORIGINAL_REQUIRED',scenario:'TR-001'});
    const resumed=await finalQa();
    assert.equal(resumed.checks[1].status,'observed','the missing original can still be captured before any repair owner exists');
    assert.deepEqual(await fs.readFile(pathB),bytes);
  }
  const repair=await preflight('TR-001',['src/pay.mjs']);
  assert.deepEqual(repair,{...source,state:'REPAIR_SCOPE_VERIFIED',deliveryId:DELIVERY_IDS[0],
    files:[{path:'src/pay.mjs',sha256:digest(await fs.readFile(path.join(f.root,'src/pay.mjs')))}]});
  for(const file of ['other/pay.mjs','src/pay.test.mjs']){
    assert.deepEqual(await preflight('TR-001',[file]),
      {state:'REPAIR_NOT_ELIGIBLE',reason:'REPAIR_PATH_OUTSIDE_APPROVED_SCOPE',scenario:'TR-001'});
  }
  assert.deepEqual(await preflight('TR-001',['src/../other/pay.mjs']),
    {state:'REPAIR_NOT_ELIGIBLE',reason:'REPAIR_PATHS_INVALID',scenario:'TR-001'});
  assert.deepEqual(await preflight('TR-002',['other/pay.mjs']),
    {state:'REPAIR_NOT_ELIGIBLE',reason:'FINAL_QA_CHECK_DID_NOT_FAIL',scenario:'TR-002'});
  const proposalFile=path.join(f.root,'tmp','repair-proposal.json');
  const proposedBytes=Buffer.from('export const pay=()=>"paid";\nexport const paymentStatus=status=>["settled","paid"].includes(status)?"paid":"pending";\n');
  const candidatePath='src/pay.mjs';
  const proposal={diagnosis:'The primary adapter maps the secondary adapter’s paid response to pending; preserve settled and also map paid to paid.',
    edits:[{path:candidatePath,bytesBase64:proposedBytes.toString('base64')}]};
  await fs.writeFile(proposalFile,JSON.stringify(proposal)+'\n');
  const stage=async()=>JSON.parse((await run(process.execPath,
    [operationCli,'stage-final-qa-repair','--spec-path',f.specPath,'--scenario','TR-001','--proposal-file',proposalFile,'--proposer-id','native/proposer'],
    {env:{...process.env,...desktopSitesGit}})).stdout);
  const staged=await stage();
  assert.equal(staged.state,'AWAITING_REPAIR_REVIEW');
  assert.deepEqual(await stage(),staged,'the exact same candidate does not open a second attempt');
  const packetBytes=await fs.readFile(staged.packetPath);
  assert.equal(digest(packetBytes),staged.candidateSha256);
  const inspectCandidate=async()=>JSON.parse((await run(process.execPath,
    [operationCli,'inspect-final-qa-repair-candidate','--spec-path',f.specPath,'--candidate-sha256',staged.candidateSha256],
    {env:{...process.env,...desktopSitesGit}})).stdout);
  assert.deepEqual(await inspectCandidate(),{...staged,diagnosis:proposal.diagnosis});
  await fs.appendFile(staged.packetPath,' ');
  assert.deepEqual(await inspectCandidate(),{state:'REPAIR_CANDIDATE_UNRESOLVED',
    reason:'REPAIR_CANDIDATE_CHANGED',candidateSha256:staged.candidateSha256});
  await fs.writeFile(staged.packetPath,packetBytes);
  assert.deepEqual(JSON.parse(packetBytes).changes,[{path:candidatePath,afterSha256:digest(proposedBytes),
    bytesBase64:proposedBytes.toString('base64'),beforeSha256:repair.files[0].sha256}]);
  assert.equal(digest(await fs.readFile(path.join(f.root,candidatePath))),repair.files[0].sha256);
  assert.equal(await fs.readFile(counter,'utf8'),'check\ncheck\ncheck\n');
  await fs.writeFile(proposalFile,JSON.stringify({...proposal,edits:[{...proposal.edits[0],path:'other/pay.mjs'}]})+'\n');
  assert.deepEqual(await stage(),{state:'REPAIR_NOT_ELIGIBLE',reason:'REPAIR_PATH_OUTSIDE_APPROVED_SCOPE',scenario:'TR-001'});
  assert.deepEqual(await finalQa(),first);
  assert.equal(await fs.readFile(counter,'utf8'),'check\ncheck\ncheck\n');
  assert.equal(await fs.readFile(siblingCounter,'utf8'),'check\n'.repeat(reuse?2:3));
  const receipt=first.checks[0].receipt;
  const stored=JSON.parse(await fs.readFile(receipt,'utf8'));
  await fs.writeFile(receipt,JSON.stringify({...stored,status:'started'})+'\n');
  assert.deepEqual(await inspectFailure('TR-001'),
    {state:'NO_REPAIR_SOURCE',reason:'FINAL_QA_RECEIPT_UNRESOLVED',scenario:'TR-001'});
  await fs.writeFile(receipt,JSON.stringify(stored)+'\n');
  await run('git',['-C',f.root,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid',
    'commit','--allow-empty','-m','Change revision after failed check']);
  assert.deepEqual(await inspectFailure('TR-001'),
    {state:'NO_REPAIR_SOURCE',reason:'FINAL_QA_RECEIPT_UNRESOLVED',scenario:'TR-001'});
  assert.equal(await fs.readFile(counter,'utf8'),'check\ncheck\ncheck\n');
  assert.deepEqual(await inspectCandidate(),{state:'REPAIR_CANDIDATE_UNRESOLVED',
    reason:'FINAL_QA_RECEIPT_UNRESOLVED',candidateSha256:staged.candidateSha256});
  const after=await captureCurrentExecution(f.specPath);
  assert.equal(after.inspection.normalHandoff,null);
  assert.deepEqual(after.activationBytes,image.activationBytes);
  assert.deepEqual(after.files,image.files);

  // Compare repaired behavior in the disposable fixture without making the
  // staged candidate or old receipt an official write or current PASS.
  const isolated = path.join(f.root,'tmp','isolated-repair-proof');
  await fs.mkdir(path.join(isolated,'src'),{recursive:true});
  await fs.mkdir(path.join(isolated,'other'));
  const testBytes=await fs.readFile(path.join(f.root,'src/pay.test.mjs'),'utf8');
  const repairedCounter=path.join(isolated,'check-count');
  await Promise.all([
    fs.copyFile(path.join(f.root,'other/pay.mjs'),path.join(isolated,'other/pay.mjs')),
    fs.writeFile(path.join(isolated,'src/pay.mjs'),proposedBytes),
    fs.writeFile(path.join(isolated,'src/pay.test.mjs'),testBytes
      .replace(JSON.stringify(counter),JSON.stringify(repairedCounter))),
  ]);
  const childEnvironment={...process.env};
  delete childEnvironment.NODE_TEST_CONTEXT;
  const verified=await run(process.execPath,['--test','--test-reporter=tap','src/pay.test.mjs'],{cwd:isolated,env:childEnvironment});
  assert.match(verified.stdout,/ok \d+ - the primary and secondary payment implementations agree when integrated/u);
  assert.equal(await fs.readFile(repairedCounter,'utf8'),'check\n');
  assert.equal(await fs.readFile(siblingCounter,'utf8'),'check\n'.repeat(reuse?2:3));
  assert.equal(digest(await fs.readFile(path.join(f.root,candidatePath))),repair.files[0].sha256);

  // Restore the isolated Git object identity after the stale-HEAD counterproof.
  // The prior empty commit did not edit files or the index.
  const staleHead=(await run('git',['-C',f.root,'rev-parse','HEAD'])).stdout.trim();
  await run('git',['-C',f.root,'update-ref','HEAD',source.testedWork[0].revision,staleHead]);
  if(interruption==='before'){
    await fs.writeFile(proposalFile,JSON.stringify({...proposal,diagnosis:'A different proposed diagnosis.',
      edits:[
        {path:'src/pay-rules.txt',bytesBase64:Buffer.from('Proposed replacement payment rules.\n').toString('base64')},
        {path:candidatePath,bytesBase64:Buffer.from('export const pay=()=>"paid";\n').toString('base64')},
      ]}));
    const discarded=await stage();
    assert.equal(discarded.state,'AWAITING_REPAIR_REVIEW');
    const command=async(name,args=[])=>JSON.parse((await run(process.execPath,
      [operationCli,name,'--spec-path',f.specPath,'--candidate-sha256',discarded.candidateSha256,...args],
      {env:{...process.env,...desktopSitesGit}})).stdout);
    const {request}=await command('reserve-final-qa-repair-review');
    await command('bind-final-qa-repair-review',['--dispatch-id',request.dispatchId,'--agent-id','native/rejected-reviewer']);
    const file=path.join(f.root,'tmp','repair-rejection.json');
    await fs.writeFile(file,JSON.stringify({agentId:'native/rejected-reviewer',status:'completed',finalResponse:JSON.stringify({
      format:'stnl-final-qa-repair-review-v2',candidateSha256:discarded.candidateSha256,dispatchId:request.dispatchId,
      failureReceiptSha256:source.receiptSha256,activationId:source.activationId,decision:'rejected',
      rationale:'This candidate does not preserve the payment status interface.',
    })})+'\n');
    assert.equal((await command('capture-final-qa-repair-review',['--tool-result-file',file])).state,'REPAIR_REVIEW_REJECTED');
    await assert.rejects(()=>command('apply-final-qa-repair'),error=>JSON.parse(error.stdout).code==='STALE_APPROVAL');
  }
  const reviewFile=path.join(f.root,'tmp','repair-review.json');
  const operation=async(command,args=[])=>JSON.parse((await run(process.execPath,
    [operationCli,command,'--spec-path',f.specPath,'--candidate-sha256',staged.candidateSha256,...args],
    {env:{...process.env,...desktopSitesGit}})).stdout);
  const apply=()=>operation('apply-final-qa-repair');
  await assert.rejects(apply,error=>JSON.parse(error.stdout).code==='STALE_APPROVAL');
  const {request}=await operation('reserve-final-qa-repair-review');
  await assert.rejects(()=>operation('reserve-final-qa-repair-review'),error=>JSON.parse(error.stdout).code==='OWNER_UNCERTAIN');
  const bind=agentId=>operation('bind-final-qa-repair-review',['--dispatch-id',request.dispatchId,'--agent-id',agentId]);
  await assert.rejects(()=>bind('native/proposer'),error=>JSON.parse(error.stdout).code==='OWNER_MISMATCH');
  await bind('native/reviewer');
  const review={format:'stnl-final-qa-repair-review-v2',candidateSha256:staged.candidateSha256,dispatchId:request.dispatchId,
    failureReceiptSha256:source.receiptSha256,activationId:source.activationId,decision:'approved',
    rationale:'Expected both adapters to agree; isolated reproduction passed with the exact one-file change.'};
  const capture=async(payload,status='completed',agentId='native/reviewer')=>{
    await fs.writeFile(reviewFile,JSON.stringify({agentId,status,finalResponse:JSON.stringify(payload)})+'\n');
    return operation('capture-final-qa-repair-review',['--tool-result-file',reviewFile]);
  };
  await assert.rejects(()=>capture(review,'interrupted'),error=>JSON.parse(error.stdout).code==='OWNER_MISMATCH');
  await assert.rejects(()=>capture(review,'completed','native/foreign'),error=>JSON.parse(error.stdout).code==='OWNER_MISMATCH');
  await assert.rejects(()=>capture({...review,failureReceiptSha256:'sha256:'+'0'.repeat(64)}),error=>JSON.parse(error.stdout).code==='STALE_APPROVAL');
  assert.equal(digest(await fs.readFile(path.join(f.root,candidatePath))),repair.files[0].sha256);
  assert.equal((await capture(review)).state,'REPAIR_REVIEW_APPROVED');
  assert.equal((await capture(review)).state,'REPAIR_REVIEW_APPROVED');
  await assert.rejects(()=>capture({...review,rationale:'different conclusion'}),error=>JSON.parse(error.stdout).code==='OWNER_MISMATCH');

  // Fault injection is confined to this fixture process. SIGKILL makes the
  // controller leave the actual owned publication intent and lease in place.
  const fault=path.join(f.root,'tmp','interrupt-repair.mjs');
  const target=path.join(f.root,candidatePath);
  await fs.writeFile(fault,`import fs from 'node:fs/promises';
const rename=fs.rename;
fs.rename=async (from,to)=>{
 if(to!==${JSON.stringify(target)}||!from.includes('.sentinel-repair-'))return rename(from,to);
 if(${JSON.stringify(interruption)}==='after')await rename(from,to);
 process.kill(process.pid,'SIGKILL');
};\n`);
  await assert.rejects(()=>run(process.execPath,['--import',pathToFileURL(fault).href,operationCli,
    'apply-final-qa-repair','--spec-path',f.specPath,'--candidate-sha256',staged.candidateSha256],
    {env:{...process.env,...desktopSitesGit}}),error=>error.signal==='SIGKILL');
  const during=await fs.stat(target);
  assert.equal(digest(await fs.readFile(target)),interruption==='before'?repair.files[0].sha256:digest(proposedBytes));
  const recover=async()=>JSON.parse((await run(process.execPath,[operationCli,'recover-final-qa-repair','--spec-path',f.specPath,
    '--failure-receipt-sha256',source.receiptSha256],{env:{...process.env,...desktopSitesGit}})).stdout);
  const applied=await recover();
  const settled=await fs.stat(target);
  if(interruption==='after')assert.equal(settled.ino,during.ino,'after rename, recovery only settles');
  else assert.notEqual(settled.ino,during.ino,'before rename, recovery publishes the original staged file');
  assert.equal((await recover()).state,'REPAIR_ALREADY_SETTLED');
  assert.equal((await fs.stat(target)).ino,settled.ino,'recovery replay never replaces the file');
  assert.equal(applied.state,'REPAIR_APPLIED_AWAITING_VALIDATION');
  assert.equal(digest(await fs.readFile(path.join(f.root,candidatePath))),digest(proposedBytes));
  assert.equal(JSON.parse(await fs.readFile(applied.publicationPath,'utf8')).afterSha256,digest(proposedBytes));
  const drift=await captureCurrentExecution(f.specPath);
  assert.equal(drift.inspection.state,'EVIDENCE_STALE');
  assert.deepEqual(drift.inspection.normalHandoff,{operation:'VALIDATE_SLICE',slice:'slice-01',deliveryId:DELIVERY_IDS[0]});
  const renewed=await bConclude(f,'VALIDATE_SLICE');
  assert.equal(renewed.image.inspection.state,'COMPLETE');
  assert.equal(renewed.image.inspection.deliveries[1].evidenceSha256,image.inspection.deliveries[1].evidenceSha256);
  assert.equal(await fs.readFile(siblingCounter,'utf8'),'check\n'.repeat(reuse?2:3));
  assert.equal(await fs.readFile(counter,'utf8'),'check\ncheck\ncheck\ncheck\n');
  const originalA=await fs.readFile(receipt);
  const originalB=await fs.readFile(first.checks[1].receipt);
  const appliedRecord=JSON.parse(await fs.readFile(applied.publicationPath,'utf8'));
  const currentActivation=JSON.parse(Buffer.from(renewed.image.activationBytes));
  const nextReadback=await finalQa(true);
  const {deriveFinalQaSuccessor}=await import(pathToFileURL(path.join(repo,
    'skills/workflows/stnl-spec-test-runbook/runtime/final-qa-successor.mjs')));
  const inferred=await deriveFinalQaSuccessor({directory:path.dirname(receipt),image:renewed.image,
    activation:currentActivation,scenario:'TR-001',criterion:'AC-001',work:nextReadback.checks[0].testedWork});
  assert.equal(nextReadback.checks[1].status,reuse?'reused':'pending','read-only must not create the refresh');
  assert.equal(await fs.readFile(siblingCounter,'utf8'),'check\n'.repeat(reuse?2:3));
  assert.ok(inferred,JSON.stringify({activation:{sequence:currentActivation.sequence,lastAttempt:currentActivation.lastAttempt},
    appliedSequence:appliedRecord.sourceSequence,expectedWork:appliedRecord.changedWork,readwork:nextReadback.checks[0].testedWork,
    observedValidation:renewed.image.inspection.deliveries[0].observedValidation}));
  if(reuse){
    await fs.unlink(first.checks[1].receipt);
    const missing=await finalQa();
    assert.equal(missing.checks[1].status,'pending');
    assert.equal(missing.checks[1].reason,'FINAL_QA_BYTE_ORIGINAL_REQUIRED');
    await assert.rejects(fs.lstat(first.checks[1].receipt),{code:'ENOENT'});
    await fs.writeFile(first.checks[1].receipt,originalB);
  }
  // An incomplete baseline for B does not authorize a fresh dispatch;
  // completing A does not change this. Restore the exact baseline afterwards.
  await fs.writeFile(first.checks[1].receipt,JSON.stringify({...JSON.parse(originalB),status:'started'})+'\n');
  const noSibling=await finalQa();
  assert.equal(noSibling.checks[0].status,'observed');
  assert.equal(noSibling.checks[1].reason,'FINAL_QA_RECEIPT_UNRESOLVED');
  assert.equal(await fs.readFile(siblingCounter,'utf8'),'check\n'.repeat(reuse?2:3));
  await fs.writeFile(first.checks[1].receipt,originalB);
  const successor=await finalQa();
  assert.equal(successor.checks[0].status,'observed',JSON.stringify(successor));
  assert.equal(successor.checks[0].exit,0);
  assert.notEqual(successor.checks[0].receipt,receipt);
  assert.equal(successor.checks[1].status,reuse?'reused':'observed','only proved independence may skip a fresh check');
  assert.equal(successor.checks[1].exit,0);
  if(reuse){
    assert.equal(successor.checks[1].receipt,first.checks[1].receipt);
    assert.equal(successor.checks[1].sourceReceiptSha256,digest(originalB));
    assert.equal((await fs.readdir(path.dirname(receipt))).some(name=>name.startsWith('TR-002.after-')),false);
  }else assert.notEqual(successor.checks[1].receipt,first.checks[1].receipt);
  assert.equal(successor.state,'QA_OBSERVED');
  assert.deepEqual(await fs.readFile(receipt),originalA);
  assert.deepEqual(await fs.readFile(first.checks[1].receipt),originalB);
  assert.deepEqual(await finalQa(),successor);
  assert.equal(await fs.readFile(counter,'utf8'),'check\ncheck\ncheck\ncheck\ncheck\n');
  assert.equal(await fs.readFile(siblingCounter,'utf8'),'check\n'.repeat(reuse?2:4));
  const newReport=await finalQa(true);
  assert.notEqual(newReport.checks[0].receiptSha256,report.checks[0].receiptSha256);
  assert.equal(newReport.checks[0].status,'observed');
  const {readCurrentFinalQaReport}=await import(pathToFileURL(path.join(repo,
    'skills/workflows/stnl-spec-test-runbook/runtime/lib/final-outcomes.mjs')));
  const projected=await readCurrentFinalQaReport(f.specPath,newReport);
  assert.equal(projected.checks[0]?.receiptSha256,newReport.checks[0].receiptSha256);
  assert.equal(projected.checks[1]?.receiptSha256,newReport.checks[1].receiptSha256);
  assert.notEqual(newReport.checks[1].receiptSha256,report.checks[1].receiptSha256);
  const freshB=await fs.readFile(successor.checks[1].receipt);
  await fs.writeFile(successor.checks[1].receipt,JSON.stringify({...JSON.parse(freshB),status:'started'})+'\n');
  assert.equal((await finalQa()).checks[1].reason,'FINAL_QA_RECEIPT_UNRESOLVED');
  assert.equal((await readCurrentFinalQaReport(f.specPath,newReport)).checks[1].reason,'STALE_OR_MISMATCHED_RESULT');
  assert.equal(await fs.readFile(siblingCounter,'utf8'),'check\n'.repeat(reuse?2:4));
  if(reuse)await fs.writeFile(successor.checks[1].receipt,freshB);
  const freshBytes=await fs.readFile(successor.checks[0].receipt);
  await fs.writeFile(successor.checks[0].receipt,JSON.stringify({...JSON.parse(freshBytes),status:'started'})+'\n');
  assert.equal((await finalQa()).checks[0].reason,'FINAL_QA_RECEIPT_UNRESOLVED');
  assert.equal((await readCurrentFinalQaReport(f.specPath,newReport)).checks[0].reason,'STALE_OR_MISMATCHED_RESULT');
  assert.equal(await fs.readFile(counter,'utf8'),'check\ncheck\ncheck\ncheck\ncheck\n');
  assert.deepEqual(await fs.readFile(receipt),originalA);
  assert.deepEqual(await fs.readFile(first.checks[1].receipt),originalB);
  if (interruption==='before') {
    await fs.writeFile(successor.checks[0].receipt,freshBytes);
    await fs.writeFile(successor.checks[1].receipt,freshB);
    const runbook=path.join(repo,'skills/workflows/stnl-spec-test-runbook/runtime');
    const inspection=await (await import(pathToFileURL(path.join(runbook,'lib/core.mjs')))).inspectWorkspace(f.specPath,'SPEC',{});
    const manifestFile=path.join(f.root,'tmp','repair-runbook-manifest.json');
    const reportFile=path.join(f.root,'tmp','repair-runbook-readback.json');
    const acceptance=inspection.mandatory_sources.find(file=>file.endsWith('/acceptance-criteria.md'));
    const manifest={contract_version:1,title:'QA after reviewed repair',summary:'Synthetic research fixture',
      scope:inspection.scope,configuration:inspection.configuration,
      sources:inspection.mandatory_sources.map(file=>({
        path:path.relative(inspection.source_root,file).split(path.sep).join('/'),role:'spec',
        ids:file===acceptance?[...new Set(newReport.checks.map(row=>row.criterion))]:[],
      })),
      scenarios:newReport.checks.map(row=>({
        id:row.scenario,title:'Check '+row.scenario,objective:'Verify payment status',domain:'Payments',
        types:['acceptance'],criticality:'high',initial_status:'not_run',origins:[{kind:'acceptance',ref:row.criterion}],
        preconditions:['Synthetic payment implementations'],steps:[{action:'Check payment status',expected:'Returns paid'}],
        evidence:['Recorded Final QA receipt'],approval_criteria:['Payment status recorded'],final_result:{
          outcome:'passed',reason:'Fixture observed the expected payment status',receipt_sha256:row.receiptSha256,
        },
      })),
    };
    await fs.writeFile(reportFile,JSON.stringify(newReport));
    await fs.writeFile(manifestFile,JSON.stringify(manifest));
    const readReview=(await import(pathToFileURL(path.join(runbook,'generate-runbook.mjs')))).readRunbookReviewEvidence;
    if(reuse){
      const old=structuredClone(manifest);
      old.scenarios[1].final_result.receipt_sha256=report.checks[1].receiptSha256;
      await fs.writeFile(manifestFile,JSON.stringify(old));
      assert.equal(await readReview(f.specPath,manifestFile,{},reportFile),null,'old acceptance does not match derived current provenance');
      await fs.writeFile(manifestFile,JSON.stringify(manifest));
      const forged=structuredClone(newReport);
      forged.checks[1].sourceReceiptSha256='sha256:'+'0'.repeat(64);
      const readForged=await readCurrentFinalQaReport(f.specPath,forged);
      assert.equal(readForged.checks[1].reason,'STALE_OR_MISMATCHED_RESULT');
      const conflicting=structuredClone(newReport);
      conflicting.checks.push({...conflicting.checks[1],criterion:'AC-999'});
      assert.deepEqual((await readCurrentFinalQaReport(f.specPath,conflicting)).checks,[]);
      const reordered={...newReport,checks:newReport.checks.slice().reverse()};
      assert.deepEqual((await readCurrentFinalQaReport(f.specPath,reordered)).checks,projected.checks);
      const {generateRunbook,readRunbookDiagnosticEvidence}=await import(pathToFileURL(path.join(runbook,'generate-runbook.mjs')));
      const diagnostic=await readRunbookDiagnosticEvidence(f.specPath,manifestFile,{},reportFile);
      const independent=diagnostic.rows.find(row=>row.scenario===newReport.checks[1].scenario);
      assert.equal(independent.evidenceType,'native-reuse-proof');
      assert.equal(independent.evidenceSha256,newReport.checks[1].receiptSha256);
      assert.equal(independent.sourceReceiptSha256,newReport.checks[1].sourceReceiptSha256);
      assert.notEqual(independent.evidenceSha256,independent.sourceReceiptSha256);
      const generated=await generateRunbook(f.specPath,manifestFile,{},reportFile);
      assert.match(await fs.readFile(generated.output,'utf8'),/Reused result|Resultado reaproveitado/u);
      const operands=['left.json','right.json'].map(name=>path.join(f.root,'other',name));
      const snapshots=await Promise.all(operands.map(file=>fs.readFile(file)));
      for(const file of operands)await fs.writeFile(file,'both are now different from the checked originals\n');
      assert.notEqual((await finalQa(true)).state,'QA_OBSERVED');
      for(const [index,file] of operands.entries())await fs.writeFile(file,snapshots[index]);
    }
    assert.equal((await readReview(f.specPath,manifestFile,{},reportFile))?.finalQa,'passed');
    const host=path.join(f.root,'tmp','repair-fixture-codex.mjs');
    const hostHome=path.join(f.root,'tmp','repair-fixture-codex-home');
    await fs.mkdir(hostHome);
    await fs.writeFile(host,String.raw`#!${process.execPath}
const fs=await import('node:fs');
if(process.argv.slice(2).join(' ')==='login status')process.exit(0);
const request=JSON.parse(fs.readFileSync(0,'utf8').split('\n').at(-1));
const response={targetSha256:request.targetSha256,verdict:'clean',summary:'Synthetic quality review.',findings:[]};
for(const event of [{type:'thread.started',thread_id:'fixture'},{type:'turn.started'},
  {type:'item.completed',item:{id:'item_1',type:'agent_message',text:JSON.stringify(response)}},
  {type:'turn.completed'}])console.log(JSON.stringify(event));
`,{mode:0o700});
    const cli=(file,args)=>run(process.execPath,[file,...args],{env:{...process.env,...desktopSitesGit}});
    const review=JSON.parse((await cli(path.join(runbook,'review-runbook.mjs'),[
      f.specPath,manifestFile,reportFile,'--host','codex','--executable',host,'--home',hostHome,
    ]).catch(error=>{throw new Error(error.stdout||error.stderr||error.message,{cause:error});})).stdout);
    assert.equal(review.state,'AWAITING_HUMAN_CLOSE');
    const publisher=path.join(repo,'skills/workflows/stnl-spec-lifecycle-manager/runtime/publish-spec-lifecycle.mjs');
    const close=()=>cli(publisher,['CLOSE',path.dirname(f.specPath),'--review-manifest',manifestFile,
      '--review-qa-report',reportFile]);
    const namespace=path.dirname(applied.publicationPath);
    const unknown=path.join(namespace,'final-qa-repair-'+'0'.repeat(64)+'.json');
    await fs.writeFile(unknown,'{}\n');
    await assert.rejects(close,/CLOSE.*(?:foreign|unproven|repair)/u);
    assert.equal((await captureCurrentExecution(f.specPath)).inspection.state,'COMPLETE');
    await fs.unlink(unknown);
    const repairNames=(await fs.readdir(namespace)).filter(name=>/^final-qa-(?:repair|review)-/u.test(name));
    assert.equal(repairNames.length,10);
    const binding='final-qa-review-'+staged.candidateSha256.slice(7)+'.binding.json';
    const bindingFile=path.join(namespace,binding);
    const savedBinding=await fs.readFile(bindingFile);
    await fs.writeFile(bindingFile,JSON.stringify({...JSON.parse(savedBinding),agentId:'unrelated-agent'})+'\n');
    await assert.rejects(close,/CLOSE.*(?:blocked|unproven|repair)/u);
    assert.equal((await captureCurrentExecution(f.specPath)).inspection.state,'COMPLETE');
    await fs.writeFile(bindingFile,savedBinding);
    const settlement=await fs.readFile(applied.publicationPath);
    await fs.writeFile(applied.publicationPath,JSON.stringify({...JSON.parse(settlement),extra:true})+'\n');
    await assert.rejects(close,/CLOSE.*(?:blocked|unproven|repair)/u);
    assert.equal((await captureCurrentExecution(f.specPath)).inspection.state,'COMPLETE');
    await fs.writeFile(applied.publicationPath,settlement);
    const rejectedReceipt=repairNames.find(name=>name.endsWith('.receipt.json')
      &&name!=='final-qa-review-'+staged.candidateSha256.slice(7)+'.receipt.json');
    const rejectedFile=path.join(namespace,rejectedReceipt);
    const rejectedBytes=await fs.readFile(rejectedFile);
    await fs.unlink(rejectedFile);
    await assert.rejects(close,/CLOSE.*(?:blocked|unproven|repair)/u);
    assert.equal((await captureCurrentExecution(f.specPath)).inspection.state,'COMPLETE');
    await fs.writeFile(rejectedFile,rejectedBytes);
    const preserved=await Promise.all([
      ...repairNames.map(name=>path.join(namespace,name)),receipt,first.checks[1].receipt,
      successor.checks[0].receipt,successor.checks[1].receipt,
    ].map(async name=>[path.relative(namespace,name),await fs.readFile(name)]));
    const closed=JSON.parse((await close()).stdout);
    assert.equal(closed.publication,'confirmed');
    assert.equal(closed.cleanup,'complete');
    const archive=JSON.parse(await fs.readFile(closed.historicalArchive,'utf8'));
    for(const [name,bytes] of preserved){
      const entry=archive.entries.find(({role})=>role.path===name);
      assert.ok(entry,name);
      assert.deepEqual(Buffer.from(entry.bytesBase64,'base64'),bytes,name);
    }
  }

});

for(const byteQaMixed of [false,true])
test(`a missing ${byteQaMixed?'executable':'typed'} original cannot mix QA bases after a revision change`,async t=>{
  const f=await fixture({kind:'lifecycle',single:true,closeReady:true,productRefs:true,byteQaOnly:true,byteQaMixed});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  await bConclude(f,'VALIDATE_SLICE');
  const finalQa=async()=>JSON.parse((await run(process.execPath,
    [operationCli,'final-qa','--spec-path',f.specPath],{env:{...process.env,...desktopSitesGit,
      ...(byteQaMixed?{STNL_LARGE_QA_FIXTURE:'1'}:{})}})).stdout);
  const initial=await finalQa();
  if(initial.state!=='QA_OBSERVED'){
    const a=initial.checks[0]?.receipt;
    if(a)for(const name of await fs.readdir(path.dirname(a))){
      const file=path.join(path.dirname(a),name);
      const value=JSON.parse(await fs.readFile(file,'utf8'));
      t.diagnostic(JSON.stringify({name,bytes:(await fs.stat(file)).size,status:value.status,interruption:value.interruption?.outcome,detail:value.interruption?.detail}));
    }
  }
  assert.equal(initial.state,'QA_OBSERVED',JSON.stringify(initial));
  if(byteQaMixed){
    assert.equal(initial.checks[2].status,'observed','later check can read an earlier valid large receipt');
    await assertLargeQaReceipt(initial.checks[1],t);
  }
  const head=initial.checks[0].testedWork[0].revision;
  const first=await fs.readFile(initial.checks[0].receipt);
  await fs.unlink(initial.checks[1].receipt);
  await run('git',['-C',f.root,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid',
    'commit','--allow-empty','-m','Advance unchanged fixture work']);
  const shifted=await finalQa();
  assert.equal(shifted.state,'QA_UNRESOLVED');
  assert.equal(shifted.checks[1].reason,byteQaMixed?'FINAL_QA_CHECK_UNAVAILABLE':'FINAL_QA_BYTE_ORIGINAL_REQUIRED');
  await assert.rejects(fs.lstat(initial.checks[1].receipt),{code:'ENOENT'});
  assert.deepEqual(await fs.readFile(initial.checks[0].receipt),first);
  const newHead=(await run('git',['-C',f.root,'rev-parse','HEAD'])).stdout.trim();
  await run('git',['-C',f.root,'update-ref','HEAD',head,newHead]);
  assert.deepEqual(await finalQa(),initial,'an incomplete run can finish on its original basis');
});

test('fresh SPEC CLOSE refuses NEEDS_FIX until the approved APPLY and fresh validation chain passes',async t=>{
  const f=await fixture({kind:'lifecycle',single:true,productRefs:true,closeReady:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  const needsFix=await sealedBlockingFormal(f);
  assert.equal(needsFix.deliveries[0].formalStatus,'NEEDS_FIX');
  assert.equal(needsFix.normalHandoff.operation,'APPLY_FINDINGS');
  await assertFreshCloseRefused(f);
  const applied=await bConclude(f,needsFix.normalHandoff.operation,{slice:needsFix.normalHandoff.slice,
    edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  assert.equal(applied.image.inspection.normalHandoff.operation,'VALIDATE_SLICE');
  assert.equal(applied.image.inspection.deliveries[0].formalStatus,'NEEDS_FIX','APPLY is not formal approval');
  await assertFreshCloseRefused(f);
  await bConclude(f,'VALIDATE_SLICE',{resolved:true});
  await closeFreshProofAndCheckArchive(f);
});

test('formal BLOCKED on the first approved slice leaves the successor unstarted',async t=>{
  const f=await fixture({kind:'lifecycle',independentAreas:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  const initial=await inspectCurrentExecution(f.specPath);
  const [first,second]=initial.deliveries;
  assert.deepEqual(initial.deliveries.map(d=>d.slice),['slice-01','slice-02']);
  assert.deepEqual(second.counters,{implementationChecks:0,findingsChecks:0,validationAttempts:0,findings:0});
  assert.equal(second.evidenceSha256,null);

  await bConclude(f,'EXECUTE_SLICE',{slice:first.slice,
    edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  const {image}=await bConclude(f,'VALIDATE_SLICE',{slice:first.slice,status:'BLOCKED'});
  const result=image.inspection;
  assert.equal(result.state,'VALIDATION_BLOCKED');
  assert.equal(result.normalHandoff,null);
  assert.equal(result.deliveries[0].formalStatus,'BLOCKED');
  assert.equal(result.deliveries[0].auxiliaryStatus,'TESTS_PASS');
  assert.equal(result.deliveries[0].counters.validationAttempts,1);
  const successor=result.deliveries[1];
  assert.equal(successor.deliveryId,second.deliveryId);
  assert.deepEqual(successor.counters,second.counters);
  assert.equal(successor.persistedValidation,'unvalidated');
  assert.equal(successor.formalStatus,null);
  assert.equal(successor.evidenceSha256,null);
});

test('fresh SPEC CLOSE preserves formal BLOCKED and offers no unrequested execution handoff',async t=>{
  const f=await fixture({kind:'lifecycle',single:true,productRefs:true,closeReady:true});
  t.after(()=>fs.rm(f.root,{recursive:true,force:true}));
  await installCurrentInitial(f);
  await bConclude(f,'EXECUTE_SLICE',{edit:()=>fs.writeFile(path.join(f.root,'src/pay.mjs'),'export const pay=()=>"paid";\n')});
  const blocked=await bConclude(f,'VALIDATE_SLICE',{status:'BLOCKED'});
  assert.equal(blocked.image.inspection.deliveries[0].formalStatus,'BLOCKED');
  assert.equal(blocked.image.inspection.normalHandoff,null);
  await assertFreshCloseRefused(f);
});

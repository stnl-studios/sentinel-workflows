import{test}from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import path from'node:path';import{spawnSync}from'node:child_process';import{fileURLToPath}from'node:url';import{sha256}from'../core.mjs';import{inspectAuthority,reviseRejectedPlan,reviseAfterIndependentReview,recoverUncapturedDraft,callPreparationExport,nextOperation,capturePlan,approvePlan,parseApproval,bindPlanVerdict,nativeInitialWorkPrompt,stagePrompt,planApproverPrompt}from'../workflow.mjs';
const base=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../temp/bench-workflow-tests');
const ready=(current)=>({specPath:'/work/specs/case',lifecycle:{exitCode:0,output:{lifecycle_status:'ready',execution_state:'EMPTY',legal_execution_operations:['PLAN']}},current:{exitCode:0,output:current}});
const closed={specPath:'/work/specs/case',lifecycle:{exitCode:0,output:{lifecycle_status:'closed',execution_state:'NOT_APPLICABLE',normal_handoff:null}},current:{exitCode:0,output:{state:'SPEC_CLOSED'}}};
const roles=Object.fromEntries(['plan_review','execute_check','formal_validate'].map(x=>[x,{model:'m',effort:'high'}]));
const manifest={runnerContract:{path:'/frozen/source/runner.toml',sha256:'a'.repeat(64)},workspace:'/work',codexHome:'/home/.codex',profile:{roles}};
async function mock(t){fs.mkdirSync(base,{recursive:true});const dir=fs.mkdtempSync(path.join(base,'run-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const m={home:path.join(dir,'home'),codexHome:path.join(dir,'home/.codex'),workspace:path.join(dir,'work'),tmpDir:path.join(dir,'tmp'),caseId:'case'};for(const p of [m.home,m.workspace,m.tmpDir])fs.mkdirSync(p,{recursive:true});const spec=path.join(m.workspace,'specs/case'),root=path.join(m.workspace,'tmp/sentinel/candidate');fs.mkdirSync(spec,{recursive:true});fs.mkdirSync(root,{recursive:true});const snapshot={format:'stnl-draft-capture-v1',candidateExecutionRoot:root,specPath:path.join(spec,'feature_spec.md'),artifacts:[{path:'plan.md',utf8:'Full plan',sha256:'sha256:'+sha256('Full plan')},{path:'tasks.md',utf8:'Full tasks',sha256:'sha256:'+sha256('Full tasks')}]};const file=path.join(m.workspace,'snapshot.json'),bytes=JSON.stringify(snapshot);fs.writeFileSync(file,bytes);const capture={status:'AWAITING_USER_APPROVAL',snapshotPath:file,candidateExecutionRoot:root,captureSha256:'sha256:'+sha256(bytes)};const runtime=path.join(m.codexHome,'skills','stnl-execution-planner','runtime','preparation-draft.mjs');fs.mkdirSync(path.dirname(runtime),{recursive:true});fs.writeFileSync(runtime,`export async function capturePreparationDraft(){return ${JSON.stringify(capture)}}; if(process.argv[2]==='approve')console.log(JSON.stringify({status:'AWAITING_INDEPENDENT_REVIEW'}));`);return{m,spec,root,file,capture,snapshot};}
test('authoritative transitions, no invented next slice',()=>{assert.equal(nextOperation({lifecycle:null}),'INIT');assert.equal(nextOperation(ready({state:'NO_EXECUTION'})),'PLAN');assert.equal(nextOperation(ready({state:'COMPLETE',normalHandoff:null})),'CLOSE');assert.equal(nextOperation(ready({state:'COMPLETE',normalHandoff:{operation:'EXECUTE_SLICE',slice:'slice-99'}})),'BLOCKED');assert.equal(nextOperation(ready({state:'IMPLEMENTED_AWAITING_VALIDATION',normalHandoff:{operation:'VALIDATE_SLICE',slice:'slice-03'}})),'VALIDATE_SLICE');assert.equal(nextOperation(ready({state:'VALIDATION_BLOCKED',normalHandoff:null})),'BLOCKED')});
test('closed requires both runtime sources and does not imply feature proof',()=>{assert.equal(nextOperation(closed),'CLOSED');assert.equal(nextOperation({...closed,current:{exitCode:1,output:{state:'SPEC_CLOSED'}}}),'BLOCKED');assert.equal(nextOperation({...closed,current:{exitCode:0,output:{state:'NO_EXECUTION'}}}),'BLOCKED')});
test('draft must pass readiness, not skip into PLAN',()=>{assert.equal(nextOperation({...ready({state:'NO_EXECUTION'}),lifecycle:{exitCode:0,output:{lifecycle_status:'draft'}}}),'READINESS')});
test('slice prompt consumes exact handoff; missing or mismatched blocks',()=>{const a=ready({state:'MATERIALIZED_PRISTINE',normalHandoff:{operation:'EXECUTE_SLICE',slice:'slice-07'}});assert.match(stagePrompt({manifest,operation:'EXECUTE_SLICE',authority:a}),/SLICE=slice-07/);assert.throws(()=>stagePrompt({manifest,operation:'VALIDATE_SLICE',authority:a}),/handoff/);assert.throws(()=>stagePrompt({manifest,operation:'CLOSE',authority:a}),/handoff/)});
test('native dispatch binds immediately and gives the official verifier to the first child turn',()=>{
 for(const operation of ['EXECUTE_SLICE','APPLY_FINDINGS','VALIDATE_SLICE']){
  const authority=ready({state:'MATERIALIZED_PRISTINE',normalHandoff:{operation,slice:'slice-07'}});
  const prompt=stagePrompt({manifest,operation,authority});
  assert.match(prompt,/prompt original do spawn/);
  assert.match(prompt,/primeira ação depois do spawn é bind-native/);
  assert.match(prompt,/handle anterior pertence à fase concluída/);
 }
});
test('initial owner recovery keeps implementation and diff ahead of the first independent check',()=>{
 const resume=(operation,phase,nextAction)=>nativeInitialWorkPrompt({operation},{phase,nextAction});
 const prompt=resume('EXECUTE_SLICE','working','reserve-dispatch');
 assert.match(prompt,/complete somente o trabalho restante/);
 assert.match(prompt,/Não despache verificador sobre a base intacta/);
 assert.match(prompt,/Não repita begin/);
 for(const [operation,phase,action] of [['APPLY_FINDINGS','working','reserve-dispatch'],['EXECUTE_SLICE','captured','reserve-dispatch'],['EXECUTE_SLICE','running','await-same-agent']]){
  assert.equal(resume(operation,phase,action),'');
 }
});
test('multi-slice plan authors check whole-draft ownership without reassigning regression coverage',async t=>{
 const {m}=await mock(t),operation='PLAN',authority=ready({state:'NO_EXECUTION'});
 const prompt=stagePrompt({manifest:{...manifest,...m,trajectory:{minSlices:2,description:'serial'}},
  operation,authority,plan:{candidateExecutionRoot:'existing',captureRepairs:1}});
 assert.match(prompt,/exatamente uma slice é full owner com contribution: complete/);
 assert.match(prompt,/partial só cabe em slice anterior da qual o full owner depende/);
 assert.match(prompt,/testar uma obrigação já concluída como regressão, sem se declarar dona/);
 assert.match(prompt,/a cada correção de captura/);
 assert.match(prompt,/NÃO aprove, revise, ative ou execute/);
});
test('native runner checksum command uses exact bytes and an exit status, not transcription',async t=>{
 const {m}=await mock(t), operation='EXECUTE_SLICE', file=path.join(m.workspace,"runner's contract.toml");
 const content='full runner instructions\n';fs.writeFileSync(file,content);
 const authority=ready({state:'MATERIALIZED_PRISTINE',normalHandoff:{operation,slice:'slice-01'}});
 const prompt=stagePrompt({manifest:{...manifest,runnerContract:{path:file,sha256:sha256(content)}},operation,authority});
 const command=prompt.split('\n').find(line=>line.startsWith('printf ')&&line.endsWith('shasum -a 256 -c'));
 assert.ok(command);assert.match(prompt,/checksum não substitui o cat integral/);
 assert.equal(spawnSync('/bin/sh',['-c',command],{encoding:'utf8'}).status,0);
 fs.appendFileSync(file,'\n');
 assert.notEqual(spawnSync('/bin/sh',['-c',command],{encoding:'utf8'}).status,0);
});
test('formal terminal comparison opens only the two authorized files before a first read',async t=>{
 const {m}=await mock(t),operation='VALIDATE_SLICE';
 const authority=ready({state:'IMPLEMENTED_AWAITING_VALIDATION',normalHandoff:{operation,slice:'slice-01'}});
 const prompt=stagePrompt({manifest:{...manifest,...m},operation,authority});
 assert.match(prompt,/dois arquivos concretos e autorizados/);
 assert.match(prompt,/compare os bytes em memória/);
 assert.match(prompt,/Não use substituição de processo <\(\.\.\.\), \/dev\/fd/);
 assert.match(prompt,/não uma rota alternativa após negativa de permissão/);
 assert.match(prompt,/preserve a negativa/);
});
test('formal reservation takes terminal only on the exact last ready delivery, not the first of several',async t=>{
 const {m,spec}=await mock(t),operation='VALIDATE_SLICE',a={slice:'slice-02',deliveryId:'a'},b={slice:'slice-10',deliveryId:'b'};
 const passed={...a,formalStatus:'PASS',persistedValidation:'current',observedValidation:'current',evidenceSha256:'sha256:'+'a'.repeat(64)};
 const next={...b,formalStatus:null};
 const scope={operation,runtime:path.join(m.codexHome,'quality.mjs'),handleFile:path.join(m.tmpDir,'exact-handle.json'),
  activationId:'binding',spec};
 const p=(selected,deliveries,completed,successor=false)=>stagePrompt({manifest:{...manifest,...m,deadline:Date.now()+30000},operation,
  authority:ready({state:'IMPLEMENTED_AWAITING_VALIDATION',normalHandoff:{operation,...selected},deliveries,completed}),
  nativeScope:{...scope,...selected,...(successor?{successor:true}:{})}});
 const command=prompt=>prompt.split('\n').find(line=>line.includes('chamada oficial de reserva:'));
 const local=p(a,[next,a],[]),terminal=p(b,[next,passed],[]);
 assert.match(local,/Seleção formal da bancada: LOCAL/);
 assert.doesNotMatch(command(local),/--terminal/);
 assert.match(terminal,/Seleção formal da bancada: TERMINAL/);
 assert.match(command(terminal),/'reserve-dispatch'.+'--terminal'$/u);
 assert.match(p(b,[next],[passed]),/Seleção formal da bancada: TERMINAL/);
 for(const [selected,active,archived] of [[b,[next,a],[]],[b,[next,{...passed,observedValidation:'revalidation-required'}],[]],
  [b,[next,{...passed,slice:'slice-010'}],[]],[b,[next,{...passed,deliveryId:'b'}],[]],[b,[passed],[]],[b,[next],null]]){
  const unknown=p(selected,active,archived);
  assert.match(unknown,/Seleção formal da bancada: LOCAL/);
  assert.doesNotMatch(command(unknown),/--terminal/);
 }
 const successor=p(b,[next,passed],[],true);
 assert.match(successor,/preserve exatamente a seleção local ou terminal/);
 assert.equal(command(successor),undefined);
});
test('Initial execution reserves the response variant, not the Initial request format',async t=>{
 const {m,spec}=await mock(t),operation='EXECUTE_SLICE',slice='slice-01';
 const scope={operation,slice,spec,activationId:'selected-activation',deliveryId:'selected-delivery',
  runtime:'/fixture/execution-current-operation.mjs',handleFile:'/fixture/my handle.json'};
 const authority=ready({state:'EXECUTE_NEXT_SLICE',normalHandoff:{operation,slice,deliveryId:scope.deliveryId}});
 const args={manifest:{...manifest,...m,deadline:Date.now()+30000},authority,operation};
 const text=stagePrompt({...args,nativeScope:scope});
 assert.match(text,/'reserve-dispatch' '--handle' '\/fixture\/my handle\.json' '--response-variant' 'stnl-current-native-judgment-v1'/);
 assert.match(text,/bind-native use apenas --handle e --agent-id/);
 assert.match(text,/'bind-native' '--handle' '\/fixture\/my handle\.json' '--agent-id' 'CAMINHO_EXATO_DO_AGENTE'/);
 assert.match(text,/uma vez e dentro do prazo original, para o MESMO filho/);
 assert.match(text,/Não repita a reserva, o spawn ou a receita/);

 assert.doesNotMatch(stagePrompt({...args,nativeScope:{...scope,successor:true}}),/Quando a reserva estiver admitida, use esta chamada literal/);
});
test('quiet APPLY starts this activation once, never looks for a previous formal handle',async t=>{
 const {m,spec}=await mock(t),operation='APPLY_FINDINGS',slice='slice-03';
 const scope={operation,slice,spec,activationId:'selected-activation',deliveryId:'selected-delivery'};
 const authority=ready({state:'VALIDATION_NEEDS_FIX',normalHandoff:{operation,slice,deliveryId:scope.deliveryId}});
 const args={manifest:{...manifest,...m,deadline:Date.now()+30000},authority,operation};
 const cold=stagePrompt({...args,nativeScope:scope});
 assert.match(cold.split('\n')[0],/^Handoff APPLY_FINDINGS novo.*antes de editar.*Não liste nem faça resume.*'--scope'/);
 assert.match(cold.split('\n')[0],/somente esse handle e não repita begin/);
 const successor=stagePrompt({...args,nativeScope:{...scope,successor:true}});
 assert.doesNotMatch(successor,/^Handoff APPLY_FINDINGS novo/);
 assert.match(successor,/Não use begin/);
});
test('capture uses official sha256 prefix, complete artifacts and binding',async t=>{const f=await mock(t);const c=capturePlan(f.m,f.spec,f.root);assert.deepEqual(c.snapshot.artifacts,f.snapshot.artifacts);const p=planApproverPrompt({requirements:'OS',capture:c});assert.ok(p.includes('Full plan'));assert.ok(p.includes('Full tasks'));assert.equal(c.captureSha256,f.capture.captureSha256)});
test('approval fails on stale digest before invoking official writer',async t=>{const f=await mock(t);const c=capturePlan(f.m,f.spec,f.root),decision={decision:'APPROVE',captureSha256:c.captureSha256,reasons:['All covered'],missingCriteria:[]};assert.equal(approvePlan(f.m,f.spec,f.root,c,decision).status,'AWAITING_INDEPENDENT_REVIEW');fs.appendFileSync(f.file,' ');assert.throws(()=>approvePlan(f.m,f.spec,f.root,c,decision),/changed/) });
test('strict external approval shape and truthful rejection',()=>{const d={decision:'APPROVE',captureSha256:'sha256:'+'a'.repeat(64),reasons:['complete'],missingCriteria:[]};assert.equal(parseApproval(JSON.stringify(d)).decision,'APPROVE');assert.throws(()=>parseApproval(JSON.stringify({...d,missingCriteria:['AC']})));assert.throws(()=>parseApproval(JSON.stringify({...d,extra:'authority'})));assert.throws(()=>parseApproval(JSON.stringify({...d,captureSha256:'a'.repeat(64)})));assert.equal(parseApproval(JSON.stringify({...d,decision:'REJECT',missingCriteria:['AC']})).decision,'REJECT')});
test('inspect nonexistent spec stays INIT with confined manifest path',async t=>{const f=await mock(t);const a=inspectAuthority(f.m);assert.equal(nextOperation(a),'INIT');assert.throws(()=>inspectAuthority({...f.m,specPath:'../../outside'}),/escapes/) });
async function recoveryMock(t,{code='INVALID_CURRENT_IMAGE',state='NO_EXECUTION',revisionCode=null,reasonCode=null}={}){
 const f=await mock(t),paths={binding:path.join(f.root,'draft.owner.json'),capture:path.join(f.root,'draft.capture.json'),approval:path.join(f.root,'draft.approval.json')};
 fs.writeFileSync(path.join(f.spec,'feature_spec.md'),'# spec');
 const writeRuntime=(skill,file,code)=>{const p=path.join(f.m.codexHome,'skills',skill,'runtime',file);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,code);};
 writeRuntime('stnl-spec-lifecycle-manager','validate-spec-lifecycle.mjs',`console.log(JSON.stringify({lifecycle_status:'ready',execution_state:'EMPTY',legal_execution_operations:['PLAN']}));`);
 writeRuntime('stnl-slice-executor','execution-current-reader.mjs',`console.log(JSON.stringify({state:${JSON.stringify(state)}}));`);
 writeRuntime('stnl-execution-planner','preparation-draft.mjs',`export async function capturePreparationDraft(){throw Object.assign(Error('Expected Tests: placeholder'),{code:${JSON.stringify(code)},reasonCode:${JSON.stringify(reasonCode)}})};export async function preparationDraftPaths(){return ${JSON.stringify(paths)}};export async function revisePreparationDraft(){${revisionCode?`throw Object.assign(Error('official owner or publication refusal'),{code:${JSON.stringify(revisionCode)}});`:`return {status:'EDITABLE_DRAFT',draftRoot:${JSON.stringify(f.root)},executionAuthority:false};`}}`);
 return {...f,paths};
}
const quiet={providerTurnCompleted:true,transportIdle:true};
function failedCapture(f){try{capturePlan(f.m,f.spec,f.root);assert.fail('expected failure');}catch(e){return e;}}
test('capture preserves exact official structural error code without stack parsing',async t=>{const f=await recoveryMock(t),error=failedCapture(f);assert.equal(error.code,'INVALID_CURRENT_IMAGE');assert.equal(error.operation,'capturePreparationDraft');assert.equal(error.message,'Expected Tests: placeholder');const r=recoverUncapturedDraft(f.m,f.spec,f.root,error,quiet);assert.equal(r.status,'EDITABLE_DRAFT');assert.equal(r.executionAuthority,false);});
test('recovery rejects wrong class and captured/approved controls without deleting them',async t=>{const f=await recoveryMock(t),error=failedCapture(f);assert.throws(()=>recoverUncapturedDraft(f.m,f.spec,f.root,{code:'STALE_APPROVAL',operation:'capturePreparationDraft'},quiet),/not recoverable/);for(const field of ['capture','approval']){fs.writeFileSync(f.paths[field],'preserve');assert.throws(()=>recoverUncapturedDraft(f.m,f.spec,f.root,error,quiet),e=>e.code==='RECOVERY_CONTROL_PRESENT');assert.equal(fs.readFileSync(f.paths[field],'utf8'),'preserve');fs.unlinkSync(f.paths[field]);}});
test('recovery rejects active authority and respects official publication/owner refusal',async t=>{const f=await recoveryMock(t,{state:'COMPLETE'});assert.throws(()=>recoverUncapturedDraft(f.m,f.spec,f.root,failedCapture(f),quiet),e=>e.code==='RECOVERY_AUTHORITY_BLOCKED');const g=await recoveryMock(t,{revisionCode:'PREPARATION_INSTALL_PENDING'});assert.throws(()=>recoverUncapturedDraft(g.m,g.spec,g.root,failedCapture(g),quiet),e=>e.code==='PREPARATION_INSTALL_PENDING');});
test('export helper rejects non-whitelist exports and deadline without invocation',async t=>{const f=await recoveryMock(t);assert.throws(()=>callPreparationExport(f.m,'createPreparationDraft',f.spec,f.root),e=>e.code==='WRAPPER_OPERATION_BLOCKED');assert.throws(()=>capturePlan({...f.m,deadline:0},f.spec,f.root),/DEADLINE/);});
test('recovery rejects canonical control symlink',async t=>{const f=await recoveryMock(t),error=failedCapture(f);fs.symlinkSync(f.file,f.paths.capture);assert.throws(()=>recoverUncapturedDraft(f.m,f.spec,f.root,error,quiet),/symlink/);assert.equal(fs.lstatSync(f.paths.capture).isSymbolicLink(),true);});

test('recovery requires live quiet-provider observation, not merely an old error',async t=>{const f=await recoveryMock(t),error=failedCapture(f);for(const observation of [undefined,{}, {providerTurnCompleted:true,transportIdle:false}])assert.throws(()=>recoverUncapturedDraft(f.m,f.spec,f.root,error,observation),e=>e.code==='RECOVERY_PROVIDER_NOT_QUIET');});

async function rejectedMock(t){
 const f=await recoveryMock(t);fs.copyFileSync(f.file,f.paths.capture);f.capture={...f.capture,snapshotPath:f.paths.capture};
 const runtime=path.join(f.m.codexHome,'skills','stnl-execution-planner','runtime','preparation-draft.mjs');
 fs.writeFileSync(runtime,`import fs from 'node:fs';export async function preparationDraftPaths(){return ${JSON.stringify(f.paths)}};export async function revisePreparationDraft(){const archive=${JSON.stringify(f.paths.capture+'.history/rejected')};fs.mkdirSync(archive,{recursive:true});fs.copyFileSync(${JSON.stringify(f.paths.capture)},archive+'/capture.json');fs.unlinkSync(${JSON.stringify(f.paths.capture)});const approval=${JSON.stringify(f.paths.approval)};if(fs.existsSync(approval)){fs.copyFileSync(approval,archive+'/approval.json');fs.unlinkSync(approval);}return {status:'EDITABLE_DRAFT',draftRoot:${JSON.stringify(f.root)},archivedCapture:archive,approvalRequired:true,executionAuthority:false};}`);
 const decision={decision:'REJECT',captureSha256:f.capture.captureSha256,reasons:['Missing criterion'],missingCriteria:['AC2']};return{...f,decision};
}
test('rejected capture revision archives exact bytes and demands fresh approval',async t=>{const f=await rejectedMock(t),bytes=fs.readFileSync(f.paths.capture);const r=reviseRejectedPlan(f.m,f.spec,f.root,f.capture,f.decision,quiet);assert.equal(r.status,'EDITABLE_DRAFT');assert.equal(r.approvalRequired,true);assert.deepEqual(fs.readFileSync(path.join(r.archivedCapture,'capture.json')),bytes);assert.equal(fs.existsSync(f.paths.capture),false);assert.equal(fs.existsSync(f.paths.approval),false);});
test('rejected revision refuses changed or missing capture',async t=>{const f=await rejectedMock(t);fs.appendFileSync(f.paths.capture,' ');assert.throws(()=>reviseRejectedPlan(f.m,f.spec,f.root,f.capture,f.decision,quiet),e=>e.code==='REJECTED_CAPTURE_CHANGED');fs.unlinkSync(f.paths.capture);assert.throws(()=>reviseRejectedPlan(f.m,f.spec,f.root,f.capture,f.decision,quiet),e=>e.code==='ENOENT');});
test('rejected revision refuses old approval, wrong decision and active provider',async t=>{const f=await rejectedMock(t);fs.writeFileSync(f.paths.approval,'preserved');assert.throws(()=>reviseRejectedPlan(f.m,f.spec,f.root,f.capture,f.decision,quiet),e=>e.code==='RECOVERY_CONTROL_PRESENT');assert.equal(fs.readFileSync(f.paths.approval,'utf8'),'preserved');assert.throws(()=>reviseRejectedPlan(f.m,f.spec,f.root,f.capture,{...f.decision,captureSha256:'sha256:'+'0'.repeat(64)},quiet),e=>e.code==='REJECTED_PLAN_DECISION_INVALID');assert.throws(()=>reviseRejectedPlan(f.m,f.spec,f.root,f.capture,f.decision,{providerTurnCompleted:true,transportIdle:false}),e=>e.code==='RECOVERY_PROVIDER_NOT_QUIET');});

test('preparation helper comes from selected engine snapshot, not current engine',async t=>{
 const f=await mock(t),engineRoot=path.join(f.m.tmpDir,'engine');fs.mkdirSync(engineRoot,{recursive:true});
 fs.writeFileSync(path.join(engineRoot,'call-runtime.mjs'),'console.log(JSON.stringify({ok:true,result:{selectedSnapshot:true}}));');
 assert.deepEqual(callPreparationExport({...f.m,engineRoot},'preparationDraftPaths',f.spec,f.root),{selectedSnapshot:true});
});

test('runner source binding is explicit and missing binding cannot dispatch',()=>{const a=ready({state:'MATERIALIZED_PRISTINE',normalHandoff:{operation:'EXECUTE_SLICE',slice:'slice-01'}});const p=stagePrompt({manifest,operation:'EXECUTE_SLICE',authority:a});assert.ok(p.includes('/frozen/source/runner.toml'));assert.ok(p.includes('a'.repeat(64)));assert.match(p,/checkout externo/);assert.throws(()=>stagePrompt({manifest:{...manifest,runnerContract:null},operation:'EXECUTE_SLICE',authority:a}),/RUNNER_CONTRACT_BINDING_MISSING/);});

test('only the exact authenticated unpublished first check avoids looking for its future published record',()=>{
 const row={deliveryId:'actual',slice:'slice-02',evidenceSha256:null,persistedValidation:'unvalidated',counters:{implementationChecks:0,findingsChecks:0,validationAttempts:0,findings:0}};
 const prompt=(operation,rows)=>stagePrompt({manifest,operation,authority:ready({
  state:'MATERIALIZED_PRISTINE',normalHandoff:{operation,slice:'slice-02',deliveryId:'actual'},deliveries:rows
 })});
 const p=prompt('EXECUTE_SLICE',[row]);
 assert.match(p,/round=1, previousCheck=null/);
 assert.match(p,/mesmo owner\.deliveryId de authority\.delivery\.deliveryId/);
 assert.match(p,/não é BLOCKED nem prova PASS/);
 assert.match(p,/Dependências, evidências anteriores efetivamente exigidas/);
 for(const rows of [[],[row,row],[{...row,evidenceSha256:undefined}],[{...row,evidenceSha256:'sha256:published'}],
  [{...row,deliveryId:'other'}],[{...row,slice:'slice-01'}],[{...row,counters:{...row.counters,implementationChecks:1}}]])
  assert.doesNotMatch(prompt('EXECUTE_SLICE',rows),/previousCheck=null/);
 for(const operation of ['APPLY_FINDINGS','VALIDATE_SLICE']){
  const other=prompt(operation,[row]);
  assert.doesNotMatch(other,/previousCheck=null/);
  assert.match(other,/quando uma evidência publicada for exigida/);
 }
});

test('official verification calls preserve shell launch shape without rewriting environment',()=>{const prompt=stagePrompt({manifest,operation:'EXECUTE_SLICE',authority:ready({state:'ACTIVE',normalHandoff:{operation:'EXECUTE_SLICE',slice:'slice-01'}})});assert.match(prompt,/Node como último comando/);assert.match(prompt,/sem cat\/echo\/exit após Node/);assert.match(prompt,/Não normalize nem reescreva variáveis/);assert.match(prompt,/preserve e pare sem repetir receita/);});

test('typed draft input cause is preserved without admitting generic stale evidence',async t=>{
 const reasonCode='DRAFT_EXISTING_INPUT_UNAVAILABLE';
 const f=await recoveryMock(t,{reasonCode}),error=failedCapture(f);
 assert.equal(error.code,'INVALID_CURRENT_IMAGE'); assert.equal(error.reasonCode,reasonCode);
 assert.equal(recoverUncapturedDraft(f.m,f.spec,f.root,error,quiet).status,'EDITABLE_DRAFT');
 for(const code of ['EVIDENCE_STALE','EVIDENCE_INCOMPLETE']) {
  const g=await recoveryMock(t,{code,reasonCode}),rejected=failedCapture(g);
  assert.equal(rejected.code,code);assert.equal(rejected.reasonCode,reasonCode);
  assert.throws(()=>recoverUncapturedDraft(g.m,g.spec,g.root,rejected,quiet),e=>e.code==='RECOVERY_CLASS_BLOCKED');
 }
});

test('local contract bytes are referenced or directly copied, never model-transcribed as a reading receipt',()=>{
 const prompt=stagePrompt({manifest,operation:'EXECUTE_SLICE',authority:ready({state:'ACTIVE',normalHandoff:{operation:'EXECUTE_SLICE',slice:'slice-01'}})});
 for(const expected of ['passe caminho canônico e hash ao filho, sem retranscrever','heredocs, literais de comandos ou novas configurações','O próprio filho deve ler integralmente','hash isolado não provam leitura independente','cat da fonte canônica para contract.toml','shasum para contract.sha256','tee arbitrário não comprova','não torna capture-native um recibo genérico','contexto novo, alteração, truncamento ou identidade incerta'])assert.ok(prompt.includes(expected),expected);
 assert.ok(prompt.includes('finalResponse é uma string com o texto inteiro literal'));
 assert.ok(prompt.includes('sem redirecionamento, encadeamento ou composição de comandos'));
});

test('model verdict rejects literal and escaped duplicate keys without changing native format',()=>{
 const hash='sha256:'+'0'.repeat(64);
 const verdict={decision:'APPROVE',reasons:['"decision": quoted'],missingCriteria:[]};
 assert.deepEqual(bindPlanVerdict(JSON.stringify(verdict),hash),{...verdict,captureSha256:hash});
 for(const key of ['decision',String.raw`decisi\u006fn`])assert.throws(()=>bindPlanVerdict(`{"decision":"REJECT","${key}":"APPROVE","reasons":["x"],"missingCriteria":[]}`,hash),/INVALID_PLAN_APPROVER_VERDICT/);
});


test('review-blocked preparation archives exact capture and approval, never reuses either',async t=>{
 const f=await rejectedMock(t),bytes=fs.readFileSync(f.paths.capture);
 const approved={...f.capture,approvedCaptureSha256:f.capture.captureSha256};
 const approval=JSON.stringify({format:'stnl-user-draft-approval-v1',captureSha256:approved.captureSha256})+'\n';
 fs.writeFileSync(f.paths.approval,approval);
 const verdict={format:'stnl-bench-plan-correction-v1',decision:'REVISE_DRAFT',captureSha256:approved.captureSha256,reason:'Proof targets the wrong obligation.'};
 assert.throws(()=>reviseAfterIndependentReview(f.m,f.spec,f.root,approved,{...verdict,captureSha256:'other'},quiet),/PLAN_REVIEW_CORRECTION_INVALID/);
 assert.equal(fs.readFileSync(f.paths.approval,'utf8'),approval);
 const r=reviseAfterIndependentReview(f.m,f.spec,f.root,approved,verdict,quiet);
 assert.equal(fs.readFileSync(path.join(r.archivedCapture,'approval.json'),'utf8'),approval);
 assert.deepEqual(fs.readFileSync(path.join(r.archivedCapture,'capture.json')),bytes);
 assert.equal(fs.existsSync(f.paths.approval),false);
 assert.equal(fs.existsSync(f.paths.capture),false);
});

test('scoped native handoff has one receipt source and never directs the coordinator to copy its handle',async t=>{
 const {m,spec}=await mock(t),slice='slice-01',activationId='selected-activation',deliveryId='selected-delivery';
 for(const [operation,state] of [['EXECUTE_SLICE','MATERIALIZED_PRISTINE'],['APPLY_FINDINGS','VALIDATION_NEEDS_FIX'],['VALIDATE_SLICE','IMPLEMENTED_AWAITING_VALIDATION']]){
  const authority={...ready({state,activationId,normalHandoff:{operation,slice,deliveryId}}),specPath:spec};
  const args={manifest:{...manifest,...m,deadline:Date.now()+30000},operation,authority};
  const scope={spec,operation,slice,activationId,deliveryId,runtime:path.join(m.codexHome,'native.mjs'),handleFile:path.join(m.tmpDir,'exact-handle.json')};
  for(const variant of [{...scope,raw:path.join(m.tmpDir,'fresh.raw.json')},{...scope,successor:true}]){
   const prompt=stagePrompt({...args,nativeScope:variant});
   assert.doesNotMatch(prompt,/Para begin, planeje antes da chamada um arquivo privado novo/);
   assert.doesNotMatch(prompt,/grave também exatamente o campo handle extraído por parse/);
   assert.match(prompt,/Não copie, não serialize novamente e não salve uma segunda via/u);
   assert.match(prompt,/Use exatamente este arquivo em todo controle com --handle/u);
   assert.ok(prompt.includes(scope.handleFile));
  }
  assert.match(stagePrompt(args),/Para begin, planeje antes da chamada um arquivo privado novo/);
 }
});

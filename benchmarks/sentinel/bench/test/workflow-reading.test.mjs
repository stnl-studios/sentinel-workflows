import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeReceiptScope} from '../native-operation-receipt.mjs';
import {stagePrompt,nativeCoverageRepairPrompt,nativeInitialWorkPrompt,planApproverPrompt} from '../workflow.mjs';
const manifest={workspace:'/isolated/workspace',codexHome:'/isolated/home/.codex',profile:{roles:Object.fromEntries(['execute_check','formal_validate','plan_review'].map(r=>[r,{model:'gpt-test',effort:'high'}]))},runnerContract:{path:'/isolated/source/runner.toml',sha256:'a'.repeat(64)}};
const authority={specPath:'/isolated/workspace/specs/import'};
const executionAuthority={...authority,lifecycle:{exitCode:0,output:{lifecycle_status:'ready'}},current:{exitCode:0,output:{state:'ACTIVE',normalHandoff:{operation:'EXECUTE_SLICE',slice:'slice-01'}}}};
test('planning preserves state-sensitive reads without leaking native-only requirements',()=>{
 for(const operation of ['INIT','READINESS','PLAN','REVIEW_PLAN']){
  const p=stagePrompt({manifest,operation,authority,plan:{candidateExecutionRoot:'/isolated/draft',captureSha256:'sha256:'+'b'.repeat(64)}});
  for(const text of ['mesmo contexto','mesmo estado confirmado','saída integral já persistida','mudança, truncamento, dúvida de identidade ou contexto novo','campos necessários','leitura do coordenador não conta como leitura do filho'])assert(p.includes(text),operation+': '+text);
  assert.match(p,/não exija contrato\/checksum do runner nativo/);
  assert.doesNotMatch(p,/verify-native|bind-native|capture-native|shasum/);
 }
});
test('author and independent review require concrete admissible evidence for each obligation',()=>{
 for(const operation of ['PLAN','REVIEW_PLAN']){
  const p=stagePrompt({manifest,operation,authority,plan:{candidateExecutionRoot:'/isolated/draft',captureSha256:'sha256:'+'b'.repeat(64)}});
  assert.match(p,/asserção concreta|asserção\/teste/);
  assert.match(p,/não prova cobertura|não demonstra cobertura/);
 }
 const m={...manifest,tmpDir:'/isolated/repository/benchmark-temp/case/temp',engineRoot:'/isolated/engine'};
 const plan={candidateExecutionRoot:'/isolated/draft',captureSha256:'sha256:'+'b'.repeat(64)};
 const review=stagePrompt({manifest:m,operation:'REVIEW_PLAN',authority,plan});
 assert.ok(review.includes(m.tmpDir));
 assert.ok(review.includes('mktemp -d "$TMPDIR/stnl-review.XXXXXXXX"'));
 assert.match(review,/revisor independente: o TMPDIR já concedido/);
 assert.match(review,/redirecionamento sem sobrescrita/);
 assert.match(review,/não tente outro caminho, outro modo de permissão/);
 assert.ok(!stagePrompt({manifest:m,operation:'PLAN',authority,plan}).includes(m.tmpDir));
 assert.match(review,/review-plan-lint\.mjs.*isolated\/draft/);
 assert.match(review,/somente as chaves deliveryId e review/);
 assert.match(review,/FORMAT_VALID não é uma decisão de revisão/);

 assert.match(planApproverPrompt({requirements:'requirement',capture:{snapshot:{}}}),/não esteja descrita em uma asserção existente concreta ou planejada em teste que o dono está autorizado a modificar/);
});
test('PLAN preserves official structure and explicit canonical YAML spacing without approval',()=>{
 const p=stagePrompt({manifest,operation:'PLAN',authority,plan:{candidateExecutionRoot:'/isolated/draft'}});
 for(const rule of ['sem marcadores angulares do template','sem prefixos file: ou directory:',
  'exatamente cinco pipes por linha de obrigação','nunca com pipes em condition ou proof'])
  assert(p.includes(rule),rule);
 assert(p.includes('exatamente uma linha em branco'));assert(p.includes('Não aloque outro candidato'));assert(p.includes('NÃO aprove, revise, ative ou execute'));assert(p.includes('preencha o conteúdo sem renomear sua estrutura'));
});
test('delegated validation retains complete candidate runner contract and stopping boundary',()=>{
 const a={...authority,lifecycle:{exitCode:0,output:{lifecycle_status:'ready'}},current:{exitCode:0,output:{state:'ACTIVE',normalHandoff:{operation:'VALIDATE_SLICE',slice:'slice-01'}}}};
 const p=stagePrompt({manifest,operation:'VALIDATE_SLICE',authority:a});
 assert(p.includes('arquivo COMPLETO por cat direto'));assert(p.includes('max_output_tokens 20000'));assert(p.includes(manifest.runnerContract.sha256));assert(p.includes('leitura do coordenador não conta como leitura do filho'));assert(p.includes('Não altere implementação. Pare antes CLOSE'));
});
test('native identity operations preserve transport stdout and forbid evidentiary replay',()=>{
 const p=stagePrompt({manifest,operation:'EXECUTE_SLICE',authority:executionAuthority});
 for(const text of ['Para reserve-dispatch e bind-native','chamada canônica direta de Node','argumentos literais e stdout disponível no transporte','sem redirecionamento, encadeamento ou composição','não dispensa quoting seguro quando necessário','Não repita operações já concluídas só para coletar logs','se a saída oficial faltar, preserve o estado e pare bloqueado'])assert(p.includes(text),text);
});

test('begin retains original receipt and handle without replay or renewed budget',()=>{
 const p=stagePrompt({manifest,operation:'EXECUTE_SLICE',authority:executionAuthority});
 for(const text of ['arquivo privado novo e exclusivo sob o TMPDIR autorizado','stdout original integral','sem sobrescrever outro recibo','readback/parse JSON','antes de qualquer próxima operação Sentinel','recibo original integral foi observado mas ainda não salvo','use somente o handle real com resume oficial','Nunca repita begin para recuperar handle','nem reconstrua recibo por inferência','Saída ausente, truncada, conflitante','não renovam prazo, orçamento ou tentativa','envelope {handle,...}','preserve esse stdout bruto integral','exatamente o campo handle extraído por parse','outro arquivo privado novo e exclusivo para --handle, não o envelope inteiro','sem inferir, acrescentar ou alterar campos','não autoriza redirecionar reserve-dispatch/bind-native','sem redirecionamento, encadeamento ou composição','Node como último comando da shell'])assert(p.includes(text),text);
});

test('execution and close route to exact already-installed skill entrypoints',()=>{
 for(const [operation,skill,entry]of [['EXECUTE_SLICE','stnl-slice-executor','execution-current-operation.mjs'],['APPLY_FINDINGS','stnl-slice-executor','execution-current-operation.mjs'],['VALIDATE_SLICE','stnl-slice-quality-manager','execution-current-operation.mjs'],['CLOSE','stnl-spec-lifecycle-manager','publish-spec-lifecycle.mjs']]){
  const a={...authority,lifecycle:{exitCode:0,output:{lifecycle_status:'ready'}},current:{exitCode:0,output:{state:operation==='CLOSE'?'COMPLETE':'ACTIVE',normalHandoff:operation==='CLOSE'?null:{operation,slice:'slice-01'}}}};
  const p=stagePrompt({manifest,operation,authority:a});
  assert(p.includes(`${manifest.codexHome}/skills/${skill}/SKILL.md`));assert(p.includes(`${manifest.codexHome}/skills/${skill}/runtime/${entry}`));
  assert(p.includes('nem exija Sentinel ou SDK no package.json do produto'));assert(p.includes('Não instale dependências para descobrir o controlador'));assert(p.includes('realmente ausente ou ilegível'));assert(p.includes('Nunca repita begin para recuperar handle'));assert(p.includes('sem redirecionamento, encadeamento ou composição'));
 }
});

test('capture envelope keeps original final response string and requires real completion',()=>{
 const p=stagePrompt({manifest,operation:'EXECUTE_SLICE',authority:executionAuthority});
 for(const text of ['somente após conclusão real comprovada do filho','{agentId,status:"completed",finalResponse:<STRING original>}','finalResponse é uma string','nunca um objeto JSON','Não faça JSON.parse/stringify do conteúdo da resposta','serialize apenas o envelope externo','não fabrique completion','não repita o trabalho do filho'])assert(p.includes(text),text);
});

test('PLAN finalizes structural readiness without granting approval or publication authority',()=>{
 const p=stagePrompt({manifest,operation:'PLAN',authority,plan:{candidateExecutionRoot:'/isolated/draft'}});
 for(const text of ['Antes de encerrar a autoria para captura','status: ready nos File Purpose Headers','Plan/Tasks globais e detalhados','Review state: approved nos Plans','metadados de prontidão documental','não aprovação do usuário, decisão do revisor independente, autorização de execução nem autoaprovação','Não escreva recibos de aprovação nem invoque approve/review/publish','vinculada aos bytes capturados','revisão nativa continuará obrigatória','NÃO aprove, revise, ative ou execute'])assert(p.includes(text),text);
 const init=stagePrompt({manifest,operation:'INIT',authority});assert(!init.includes('status: ready nos File Purpose Headers'));
});

test('native handoff transmits official paths without reconstructing helper identity',()=>{
 const p=stagePrompt({manifest,operation:'EXECUTE_SLICE',authority:executionAuthority});
 for(const text of ['transmita literalmente verificationHelper, originFile e requestFile','retornados pela reserva oficial','não reconstrua nomes ou caminhos','sem substituir helpers','bind-native oficial','Não repita operações já concluídas'])assert(p.includes(text),text);
});

test('only the terminal formal handoff requests bounded reads without replay or reduced authority',()=>{
 const validation={...authority,lifecycle:{exitCode:0,output:{lifecycle_status:'ready'}},current:{exitCode:0,output:{state:'ACTIVE',normalHandoff:{operation:'VALIDATE_SLICE',slice:'slice-02'}}}};
 const p=stagePrompt({manifest,operation:'VALIDATE_SLICE',authority:validation});
 for(const text of ['Somente para o filho formal da reserva oficial com projeção terminal','inclua no dispatch os originFile/requestFile oficiais','requestSha256 literal retornado pela reserva, separado do conteúdo dos arquivos','bytes do request contra esse valor','se a reserva não o fornecer, preserve o diagnóstico e não invente substituto','Não faça cat conjunto','terminalPreparationUtf8','provas normativas integrais','sem substituir conteúdo por índices ou hashes','somente para a própria entrega','releia a mesma fonte vinculada em partes menores read-only','ausência, divergência ou cobertura ainda incompleta bloqueiam','não autoriza repetir turno, reserva, dispatch, captura ou receita','chamada oficial única de verify-native','independência do julgamento'])assert(p.includes(text),text);
 for(const operation of ['INIT','EXECUTE_SLICE','APPLY_FINDINGS']){
  const a={...validation,current:{...validation.current,output:{...validation.current.output,normalHandoff:{operation,slice:'slice-02'}}}};
  assert(!stagePrompt({manifest,operation,authority:a}).includes('Não faça cat conjunto'));
 }
});

test('EXECUTE dispatch gives its child a reservation-bound verification, not generic inspection',()=>{
 const active=operation=>({...authority,lifecycle:{exitCode:0,output:{lifecycle_status:'ready'}},
  current:{exitCode:0,output:{state:'ACTIVE',normalHandoff:{operation,slice:'slice-01'}}}});
 const p=stagePrompt({manifest,operation:'EXECUTE_SLICE',authority:active('EXECUTE_SLICE')});
 for(const text of ['SLICE=slice-01','No dispatch do filho execute_check','no primeiro turno independente',
  'o próprio filho chama uma única vez node VERIFICATION_HELPER verify-native --origin-file ORIGIN_FILE',
  'caminhos literais retornados pela mesma reserva','Inspect genérico do SPEC não autentica o owner ativo',
  'não substitui verify-native nem sua observação','BLOCKED sem a observação oficial',
  'preserve a resposta literal e o diagnóstico','não deduza owner divergente',
  'não fabrique observação ou aceite','não repita reserva, dispatch ou receita','Pare antes validação formal'])assert(p.includes(text),text);
 for(const operation of ['APPLY_FINDINGS','VALIDATE_SLICE'])
  assert(!stagePrompt({manifest,operation,authority:active(operation)}).includes('No dispatch do filho execute_check'));
});

test('delegated readers separate official control paths from workspace paging',()=>{
 const operation='EXECUTE_SLICE';
 const a={...authority,lifecycle:{exitCode:0,output:{lifecycle_status:'ready'}},
  current:{exitCode:0,output:{state:'ACTIVE',normalHandoff:{operation,slice:'slice-01'}}}};
 const p=stagePrompt({manifest,operation,authority:a});
 assert.match(p,/não use review-page para originFile, requestFile, capturedResponseFile nem qualquer caminho de controle tmp\/sentinel/);
 assert.match(p,/caminhos literais da reserva ou captura com jq/);
 assert.match(p,/a partir da raiz do workspace, com caminho relativo \(nunca absoluto\)/);
 assert.match(p,/next=null/);
});
test('fresh quiet native handoff puts the one-time begin before any possible resume',t=>{
 const scratch=fileURLToPath(new URL('../../../../benchmark-temp/',import.meta.url));
 fs.mkdirSync(scratch,{recursive:true});
 const root=fs.mkdtempSync(path.join(scratch,'native-entry-order-'));
 t.after(()=>fs.rmSync(root,{recursive:true}));
 const workspace=path.join(root,'work space'),codexHome=path.join(root,'.codex'),tmpDir=path.join(root,'tmp');
 const specPath=path.join(workspace,'specs','pay');
 for(const dir of [specPath,codexHome,tmpDir])fs.mkdirSync(dir,{recursive:true});
 const m={...manifest,workspace,codexHome,tmpDir,nativeHandoffAlias:true,deadline:Date.now()+12000};
 const a={...executionAuthority,specPath,current:{exitCode:0,output:{state:'MATERIALIZED_PRISTINE',
  activationId:'952b7631-4d29-4f53-bf19-87840a67a1ab',normalHandoff:{operation:'EXECUTE_SLICE',slice:'slice-01',deliveryId:'ebec6bef-2c3e-4581-be5a-c154cfdd653c'}}}};
 const scope=nativeReceiptScope(m,a);
 const build=()=>stagePrompt({manifest:m,operation:'EXECUTE_SLICE',authority:a,nativeScope:scope});
 const p=build();
 assert.match(p,/^PRIMEIRO COMANDO DO CONTROLADOR: ABRIR/);
 const begin=p.indexOf('native-operation-receipt.mjs');
 assert(begin>0);
 assert(!p.slice(0,begin).includes(scope.handleFile));
 assert.match(p.slice(begin),/não repita o resume/);
 assert.equal(fs.existsSync(scope.raw),false);
 const changed={...a,current:{...a.current,output:{...a.current.output,activationId:'a398b7c0-be49-4a22-9afc-17ae90981129'}}};
 assert.throws(()=>stagePrompt({manifest:m,operation:'EXECUTE_SLICE',authority:changed,nativeScope:scope}),/NATIVE_BEGIN_AUTHORITY_CHANGED/);
 fs.writeFileSync(scope.raw,'incomplete',{mode:0o600});
 assert.throws(build,/NATIVE_BEGIN_RECEIPT_NOT_FRESH/);
 assert.equal(fs.readFileSync(scope.raw,'utf8'),'incomplete');
 fs.unlinkSync(scope.raw);fs.symlinkSync(path.join(tmpDir,'absent'),scope.handleFile);
 assert.throws(build,/symlink in owned path|NATIVE_BEGIN_RECEIPT_NOT_FRESH/);
});

test('same working owner uses a literal Node resume and the approved task artifact base',()=>{
 const operation='EXECUTE_SLICE',scope={operation,workspace:'/bench/work space',spec:'/bench/work space/specs/pay',slice:'slice-01',
  runtime:'/bench/work space/home/execution-current-operation.mjs',handleFile:'/bench/work space/tmp/native.handle.json'};
 const owner={phase:'working',nextAction:'reserve-dispatch'};
 const p=nativeInitialWorkPrompt(scope,owner);
 assert(p.includes([process.execPath,scope.runtime,'resume','--handle',scope.handleFile].map(x=>"'"+x+"'").join(' ')));
 for(const text of ['snapshot artifact tasks/slice-01.md','productClaimBase','não use realpath -e','não volte a begin'])
  assert(p.includes(text),text);
 assert.equal(nativeInitialWorkPrompt(scope,{phase:'captured',nextAction:'publish'}),'');
});

test('same-owner Initial recovery distinguishes the captured predecessor from the unpublished check',()=>{
 const scope={operation:'EXECUTE_SLICE'};
 const owner={phase:'captured',nextAction:'reserve-dispatch',testCoverageCorrection:{paths:['test/cli.test.mjs']}};
 const p=nativeCoverageRepairPrompt(scope,owner);
 for(const text of ['mesma entrega, a rodada corretiva e previousCheck=null','captura anterior autenticada e a nova observação oficial',
  'Não chame inspect-evidence para procurar o próprio check ainda não publicado','não dispensa evidências anteriores que a autoridade realmente exija'])
  assert(p.includes(text),text);
 assert.equal(nativeCoverageRepairPrompt(scope,{...owner,testCoverageClarification:{}}),'');
 assert.equal(nativeCoverageRepairPrompt({...scope,operation:'VALIDATE_SLICE'},owner),'');
});

test('the reviewer can correct only local literal contract read typos before verification',()=>{
 const a={...authority,lifecycle:{exitCode:0,output:{lifecycle_status:'ready'}},current:{exitCode:0,output:{state:'ACTIVE',normalHandoff:{operation:'VALIDATE_SLICE',slice:'slice-01'}}}};
 const prompt=stagePrompt({manifest,operation:'VALIDATE_SLICE',authority:a});
 assert.match(prompt,/No such file or directory.*linha tentada divergir/);
 assert.match(prompt,/antes de iniciar verify-native, repita apenas a leitura no mesmo turno/);
 assert.match(prompt,/cat literal também falhar, o acesso for negado, a saída estiver incompleta ou os bytes divergirem, pare/);
});

test('case-bound read-only mirror removes source path transcription from the literal commands',()=>{
 const a={...authority,lifecycle:{exitCode:0,output:{lifecycle_status:'ready'}},current:{exitCode:0,output:{state:'ACTIVE',normalHandoff:{operation:'VALIDATE_SLICE',slice:'slice-01'}}}};
 const m={...manifest,runnerContract:{...manifest.runnerContract,readAlias:'/isolated/runner-contract.toml'}};
 const prompt=stagePrompt({manifest:m,operation:'VALIDATE_SLICE',authority:a});
 assert.match(prompt,/cat '\.\.\/runner-contract\.toml'/);
 assert.match(prompt,/'\.\.\/runner-contract\.toml' \| shasum -a 256 -c/);
 const withAlias=stagePrompt({manifest:{...m,nativeHandoffAlias:true},operation:'VALIDATE_SLICE',authority:a});
 assert.match(withAlias,/cat '\.\.\/runner-contract\.toml'\nnode \.\.\/native-handoff\.mjs contract-check\n/);
 assert.doesNotMatch(withAlias,/shasum -a 256 -c/);
 for(const specPath of ['/isolated/work/specs/example','/isolated/work/specs/example/feature_spec.md']){
  const p=stagePrompt({manifest:{...m,nativeHandoffAlias:true},operation:'VALIDATE_SLICE',authority:{...a,specPath}});
  assert.match(p,/diretório canônico desta SPEC é "\/isolated\/work\/specs\/example"/);
  assert.match(p,/Canonica[l] Artifact Index são relativos a esse diretório, nunca à raiz/);
  assert.match(p,/repita só a leitura com a base correta/);
 }

 assert.ok(prompt.includes(manifest.runnerContract.path));
});

test('native contract reads pin the workspace root even when the reservation supplies a different cwd',()=>{
 const workspace='/isolated/case/workspace',reservation=path.join(workspace,'tmp/sentinel/spec-hash/attempt');
 const m={...manifest,workspace,nativeHandoffAlias:true,
  runnerContract:{...manifest.runnerContract,readAlias:path.join(path.dirname(workspace),'runner-contract.toml')}};
 assert.notEqual(path.resolve(reservation,'../runner-contract.toml'),m.runnerContract.readAlias);
 assert.equal(path.resolve(workspace,'../runner-contract.toml'),m.runnerContract.readAlias);
 for(const operation of ['EXECUTE_SLICE','APPLY_FINDINGS','VALIDATE_SLICE']){
  const a={...executionAuthority,current:{exitCode:0,output:{state:'ACTIVE',normalHandoff:{operation,slice:'slice-01'}}}};
  const prompt=stagePrompt({manifest:m,operation,authority:a});
  assert.ok(prompt.includes('workdir='+JSON.stringify(workspace)),operation);
  assert.ok(prompt.includes('Não herde o cwd da reserva'),operation);
  assert.match(prompt,/No such file or directory.*a linha tentada divergir.*workdir incorreto/);
  assert.match(prompt,/repita apenas a leitura no mesmo turno.*uma única vez/);
  assert.match(prompt,/cat literal também falhar, o acesso for negado, a saída estiver incompleta ou os bytes divergirem, pare/);
 }
});

test('same-verifier artifact recovery is included in the exact native spawn instruction only',t=>{
 const base=fileURLToPath(new URL('../../../../benchmark-temp/',import.meta.url));
 fs.mkdirSync(base,{recursive:true});
 const tmpDir=fs.mkdtempSync(path.join(base,'offline-verifier-prompt-'));
 t.after(()=>fs.rmSync(tmpDir,{recursive:true}));
 const m={...manifest,tmpDir,deadline:Date.now()+12000,nativeHandoffAlias:true};
 for(const operation of ['EXECUTE_SLICE','APPLY_FINDINGS','VALIDATE_SLICE']){
  const a={...executionAuthority,current:{exitCode:0,output:{...executionAuthority.current.output,
   normalHandoff:{operation,slice:'slice-01'}}}};
  const nativeScope={workspace:m.workspace,runtime:'/isolated/controller.mjs',handleFile:'/isolated/handle.json'};
  const p=stagePrompt({manifest:m,operation,authority:a,nativeScope});
  assert.match(p,/Passe literalmente ao próprio verificador no spawn:.*node \.\.\/native-handoff\.mjs artifact requirements e node \.\.\/native-handoff\.mjs artifact acceptance_criteria/u);
  assert.match(p,/exit 0 de um comando composto, corrija só a leitura na mesma autoridade e no mesmo turno/u);
  assert.match(p,/não repita verify-native nem abra outro verificador/u);
  assert.match(p,/Recusa real de autoridade, escopo, acesso ou arquivo bloqueia/u);
  assert.doesNotMatch(stagePrompt({manifest:m,operation,authority:a}),/native-handoff\.mjs artifact (?:requirements|acceptance_criteria)/u);
 }
 assert.doesNotMatch(stagePrompt({manifest:m,operation:'INIT',authority}),/native-handoff\.mjs artifact (?:requirements|acceptance_criteria)/u);
});


test('native successor tells its own verifier to finish concrete review without inheriting rejected judgment',t=>{
 const base=fileURLToPath(new URL('../../../../benchmark-temp/',import.meta.url));
 const tmpDir=fs.mkdtempSync(path.join(base,'offline-successor-prompt-'));
 t.after(()=>fs.rmSync(tmpDir,{recursive:true}));
 const m={...manifest,tmpDir,deadline:Date.now()+12000,nativeHandoffAlias:true};
 for(const operation of ['EXECUTE_SLICE','APPLY_FINDINGS','VALIDATE_SLICE']){
  const a={...executionAuthority,current:{exitCode:0,output:{...executionAuthority.current.output,
   normalHandoff:{operation,slice:'slice-01'}}}};
  const nativeScope={workspace:m.workspace,runtime:'/isolated/controller.mjs',handleFile:'/isolated/handle.json'};
  const p=stagePrompt({manifest:m,operation,authority:a,nativeScope:{...nativeScope,successor:{operationAttemptId:'previous',episodeId:'native'}}});
  assert.match(p,/rejeição anterior não comprova nenhuma leitura do novo filho/);
  assert.match(p,/código, testes, diff e prova da dependência exigida.*antes da receita/);
  assert.match(p,/única chamada autorizada de verify-native, use correctionFeedback do próprio controlador/);
  assert.match(p,/não adote o parecer anterior.*termine as inspeções obrigatórias.*BLOCKED por impedimento concreto ou prazo vencido/);
  assert.match(p,/devolva o mesmo JSON validado sem reescrever nem anexar texto/);
  assert.doesNotMatch(stagePrompt({manifest:m,operation,authority:a,nativeScope}),/rejeição anterior não comprova nenhuma leitura/);
 }
});

test('native spawn supplies exactly the resolved profile arguments for the current operation',t=>{
 const base=fileURLToPath(new URL('../../../../benchmark-temp/',import.meta.url));
 const tmpDir=fs.mkdtempSync(path.join(base,'offline-model-prompt-'));
 t.after(()=>fs.rmSync(tmpDir,{recursive:true}));
 const roles={execute_check:{model:'gpt-6-luna',effort:'medium'},formal_validate:{model:'gpt-6.1-sol',effort:'high'},plan_review:{model:'gpt-plan-review',effort:'low'}};
 const m={...manifest,tmpDir,deadline:Date.now()+12000,nativeHandoffAlias:true,profile:{roles}};
 for(const [operation,expected] of [['EXECUTE_SLICE','execute_check'],['APPLY_FINDINGS','execute_check'],['VALIDATE_SLICE','formal_validate']]){
  const a={...executionAuthority,current:{...executionAuthority.current,output:{...executionAuthority.current.output,normalHandoff:{operation,slice:'slice-01'}}}};
  const scope={workspace:m.workspace,operation,runtime:'/isolated/runtime.mjs',handleFile:'/isolated/handle.json'};
  for(const nativeScope of [scope,{...scope,successor:{operationAttemptId:'previous',episodeId:'native'}}]){
   const p=stagePrompt({manifest:m,operation,authority:a,nativeScope});
   const lines=p.split('\n').filter(v=>v.startsWith('Parâmetros obrigatórios de spawn_agent: '));
   assert.equal(lines.length,1,operation);
   const args=JSON.parse(lines[0].split(': ')[1]);
   assert.deepEqual(args,{fork_turns:'none',model:roles[expected].model,reasoning_effort:roles[expected].effort});
   assert.match(p,/Aplique esses valores nos campos da chamada, não apenas no nome ou no prompt/);
   for(const [role,pair] of Object.entries(roles)) if(role!==expected)assert(!p.includes(pair.model),role+' leaked into '+operation);
  }
 }
});

test('initial coordinator and recovery read approved authority before reserving the independent verifier',t=>{
 const operation='EXECUTE_SLICE',slice='slice-07';
 const base=fileURLToPath(new URL('../../../../benchmark-temp/',import.meta.url));
 const tmpDir=fs.mkdtempSync(path.join(base,'offline-coordinator-prompt-'));
 t.after(()=>fs.rmSync(tmpDir,{recursive:true}));
 const scope={operation,slice,workspace:manifest.workspace,runtime:'/isolated/runtime.mjs',handleFile:'/isolated/handle.json'};
 const a={...executionAuthority,current:{exitCode:0,output:{state:'ACTIVE',normalHandoff:{operation,slice}}}};
 const m={...manifest,tmpDir,deadline:Date.now()+12000,nativeHandoffAlias:true};
 const owner={phase:'working',nextAction:'reserve-dispatch'};
 for(const p of [stagePrompt({manifest:m,operation,authority:a,nativeScope:scope}),nativeInitialWorkPrompt(scope,owner)]){
  assert.match(p,/Como coordenador, antes de reserve-dispatch/);
  for(const cmd of ['snapshot authority','snapshot artifact plans/slice-07.md','snapshot artifact tasks/slice-07.md'])
   assert(p.includes('node ../native-handoff.mjs '+cmd),cmd);
  assert.match(p,/artifact requirements e artifact acceptance_criteria são exclusivos do verificador independente já vinculado/);
  assert.match(p,/OBSERVED_READ_PENDING.*corrija só a leitura com snapshot authority.*não espere nem abra outra reserva/);
  assert.match(p,/sem contornar negativa real de autoridade/);
 }
 assert.equal(nativeInitialWorkPrompt(scope,{...owner,phase:'captured'}),'');
 assert.equal(nativeInitialWorkPrompt({...scope,operation:'VALIDATE_SLICE'},owner),'');
});

test('an observed native verifier has one short invocation route, never a hybrid command',t=>{
 const base=fileURLToPath(new URL('../../../../benchmark-temp/',import.meta.url));
 const tmpDir=fs.mkdtempSync(path.join(base,'offline-verify-route-'));
 t.after(()=>fs.rmSync(tmpDir,{recursive:true}));
 const m={...manifest,tmpDir,deadline:Date.now()+12000,nativeHandoffAlias:true};
 for(const operation of ['EXECUTE_SLICE','APPLY_FINDINGS','VALIDATE_SLICE']){
  const slice='slice-01';
  const a={...executionAuthority,current:{exitCode:0,output:{state:'ACTIVE',normalHandoff:{operation,slice}}}};
  const scope={operation,slice,workspace:m.workspace,runtime:'/isolated/runtime.mjs',handleFile:'/isolated/handle.json'};
  for(const nativeScope of [scope,{...scope,successor:{operationAttemptId:'previous',episodeId:'native'}}]){
   const p=stagePrompt({manifest:m,operation,authority:a,nativeScope});
   assert.doesNotMatch(p,/verificationHelper verify-native --origin-file/iu);
   assert.match(p,/spawn-and-bind, passe somente a chamada curta literal.*sem acrescentar argumentos/);
   assert.match(p,/bind-same-agent, preserve o comando oficial da clarificação e não use o alias/);
  }
  const ordinary=stagePrompt({manifest:{...m,nativeHandoffAlias:false},operation,authority:a,nativeScope:scope});
  assert.match(ordinary,/verificationHelper verify-native --origin-file/iu);
 }
});

/** Every planned cell remains visible. Classification strata are never pooled. */
const FIELDS=['inputTokens','cachedInputTokens','newInputTokens','outputTokens','reasoningOutputTokens','totalTokens'];
const PUBLIC_TERMINATIONS=new Set(['DEADLINE','PREPARATION_DEADLINE','ENVIRONMENT_PREFLIGHT_DEADLINE','NATIVE_RESULT_WAIT_DEADLINE','TURN_DEADLINE','CASE_DEADLINE','CAMPAIGN_DEADLINE','TURN_LIMIT','NO_PROGRESS','OBSERVED_TOKEN_LIMIT','CAMPAIGN_OBSERVED_TOKEN_LIMIT']);
const PUBLIC_STATUSES=new Set(['PASS','FAIL','BLOCKED','TIMEOUT','INTERRUPTED','PREPARATION_FAILED','HARNESS_FAILED']);
const DIFFICULTY={rename:'pequena',query:'média',import:'transversal'};
const known=value=>Number.isSafeInteger(value)&&value>=0;
function observation(row,field){
 if(field==='newInputTokens'){
  const input=observation(row,'inputTokens'),cached=observation(row,'cachedInputTokens');
  if(input.value===null||cached.value===null||cached.value>input.value)return {value:null,complete:false,gap:cached.value!==null&&input.value!==null?'CACHE_EXCEEDS_INPUT':'INPUT_OR_CACHE_UNKNOWN'};
  return {value:input.value-cached.value,complete:input.complete&&cached.complete,gap:null};
 }
 const metric=row.tokenMetrics?.[field];
 if(metric&&known(metric.value))return {value:metric.value,complete:metric.complete===true&&row.unreportedUsagePossible!==true,gap:null};
 if(field==='totalTokens'&&!metric&&known(row.observedTokens))return {value:row.observedTokens,complete:false,gap:'LEGACY_TOTAL_ONLY'};
 return {value:null,complete:false,gap:'UNREPORTED'};
}
function tokenSummary(rows){return Object.fromEntries(FIELDS.map(field=>{
 const values=rows.map(r=>observation(r,field)),present=values.filter(v=>v.value!==null);
 return [field,{value:present.length?present.reduce((sum,v)=>sum+v.value,0):null,knownRuns:present.length,missingRuns:values.length-present.length,partialRuns:present.filter(v=>!v.complete).length,complete:values.length>0&&values.every(v=>v.complete),gaps:[...new Set(values.map(v=>v.gap).filter(Boolean))]}];
}));}
function latency(rows){const successes=rows.filter(r=>r.status==='PASS'),durations=successes.map(r=>r.durationMs).filter(v=>Number.isFinite(v)&&v>=0).sort((a,b)=>a-b),n=durations.length;return {value:n?{median:n%2?durations[(n-1)/2]:(durations[n/2-1]+durations[n/2])/2,min:durations[0],max:durations.at(-1),n}:null,unknownRuns:successes.length-n};}
function stats(rows){const time=latency(rows);return {started:rows.length,passed:rows.filter(r=>r.status==='PASS').length,failed:rows.filter(r=>r.status==='FAIL').length,blocked:rows.filter(r=>r.status==='BLOCKED').length,invalid:rows.filter(r=>['PREPARATION_FAILED','HARNESS_FAILED'].includes(r.status)).length,otherOutcomes:rows.filter(r=>!['PASS','FAIL','BLOCKED','PREPARATION_FAILED','HARNESS_FAILED'].includes(r.status)).length,successLatencyMs:time.value,latencyUnknownRuns:time.unknownRuns,tokens:tokenSummary(rows)};}
function classification(row){return row.measurement==='official'&&row.harnessValid!==false?'official':'diagnostic';}
function campaignCells(campaign){
 const cells=new Map((campaign.results??[]).filter(row=>row&&typeof row==='object').map((original,i)=>[
  Number.isSafeInteger(original.repetition)?`${original.caseId}-${original.repetition}`:`${original.caseId}-unidentified-${i}`,
  {original,latest:original}
 ]));
 for(const recovery of campaign.recoveries??[]){
  const next=recovery?.result;
  if(!next||!Object.hasOwn(DIFFICULTY,next.caseId)||!Number.isSafeInteger(next.repetition)||
   next.repetition<1||recovery.cell!==`${next.caseId}-${next.repetition}`)continue;
  let entry=cells.get(recovery.cell);
  if(!entry){
   if(!campaign.caseIds?.includes(next.caseId)||next.repetition>campaign.repetitions)continue;
   entry={original:null,latest:next};
   cells.set(recovery.cell,entry);
  }
  // A recovery is a new observation, not proof of facts belonging to the original attempt.
  entry.latest=next;
 }
 return [...cells.values()];
}
export function summarizeCampaign(campaign){
 const original=(campaign.results??[]).filter(row=>row&&typeof row==='object');
 const rows=campaignCells(campaign).map(cell=>cell.latest),cases={};
 for(const id of campaign.caseIds??[...new Set(rows.map(r=>r.caseId))]){
  const rs=rows.filter(r=>r.caseId===id),all=stats(rs),official=stats(rs.filter(r=>classification(r)==='official')),diagnostic=stats(rs.filter(r=>classification(r)==='diagnostic'));
  cases[id]={...all,planned:campaign.repetitions??campaign.profile?.repetitions??null,difficulty:DIFFICULTY[id]??'não informada',officialCount:official.started,diagnosticCount:diagnostic.started,classificationMissingRuns:rs.filter(r=>!['official','diagnostic'].includes(r.measurement)).length,classificationConflicts:rs.filter(r=>r.measurement==='official'&&r.harnessValid===false).length,measurements:{official,diagnostic},successLatencyMs:official.started&&diagnostic.started?null:all.successLatencyMs,latencyScope:official.started&&diagnostic.started?'separate-classifications-only':official.started?'official':'diagnostic',allObservedTokens:all.tokens.totalTokens.value,tokenUnknownRuns:all.tokens.totalTokens.missingRuns};
 }
 return {id:campaign.id,mode:campaign.mode,recoveries:(campaign.recoveries??[]).length,originalStops:original.filter(r=>r.status!=='PASS').length,providerStarted:rows.filter(r=>(r.turns??0)>0).length,terminated:rows.length,completedWorkflow:rows.filter(r=>r.closed===true).length,planned:campaign.planned,started:rows.length,notStarted:Math.max(0,campaign.planned-rows.length),finished:rows.filter(r=>r.status==='PASS'||r.status==='FAIL').length,officialCount:rows.filter(r=>classification(r)==='official').length,diagnosticCount:rows.filter(r=>classification(r)==='diagnostic').length,cases,limitations:['Official and diagnostic latency/token summaries are separate; overall observed totals are labeled all observations.','Rows lacking measurement classification default to diagnostic, never inferred official from campaign mode.','Latency summaries cover successes only; failures stay in denominators.','Token sums cover reported responses, not billing or guaranteed complete consumption. Unknown is null, never fabricated zero.','New input equals reported input minus cached input only when both are known and cache does not exceed input.','Different difficulties are not repetitions of one task; small samples do not establish ranking.']};
}
const display=metric=>metric.value===null?'sem dado':String(metric.value)+(metric.complete?'':' + lacunas');
const label=value=>String(value).replaceAll('|','\\|').replace(/[\r\n]/g,' ');

const failureLabels=new Map(Object.entries({
 product:'Produto',infrastructure:'Infraestrutura',transport:'Transporte',
 harness:'Bancada',budget:'Limite da bancada','provider-availability':'Capacidade do provedor',
 'sentinel-boundary':'Guarda do Sentinel (defeito não comprovado)',
 'model-output':'Saída do modelo (defeito do Sentinel não comprovado)'
}));
const namedStatus=value=>PUBLIC_STATUSES.has(value)?value:'sem dado';
const publicTermination=row=>[row?.stopReason,row?.failure?.termination?.code,row?.failure?.code,row?.errorCode,row?.error].find(code=>PUBLIC_TERMINATIONS.has(code));
const causeOf=row=>{
 if(row?.failure?.domain==='provider-availability')return row.failure.termination?.domain==='budget'?
  'Limite da bancada (aviso do provedor observado)':'desconhecida (aviso do provedor observado)';
 return failureLabels.get(row?.failure?.domain)??(row?.status==='PASS'?'—':'desconhecida');
};
const publicHash=(value,length)=>typeof value==='string'&&value.length===length&&/^[a-f0-9]+$/.test(value)?value:'sem dado';
const publicRevision=campaign=>publicHash(campaign.identity?.sentinelRevision??campaign.profile?.sentinelRevision,40);
const publicVersion=value=>typeof value==='string'&&/^v?[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]{1,40})?$/.test(value)?value:'sem dado';
function publicEnvironment(env){
 const platform=['darwin','linux','win32','freebsd','openbsd','aix','sunos','android'].includes(env?.platform)?env.platform:null;
 const arch=['arm','arm64','ia32','loong64','mips','mipsel','ppc','ppc64','riscv64','s390','s390x','x64'].includes(env?.arch)?env.arch:null;
 const node=typeof env?.node==='string'&&/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(env.node)?env.node:null;
 return platform||arch||node?`${platform??'sem dado'}/${arch??'sem dado'} · Node ${node??'sem dado'}`:'sem dado';
}
function outcomeLines(campaign){
 const rows=campaignCells(campaign);
 if(!rows.length)return [];
 const revision=publicRevision(campaign);
 const lines=['','### Parada original e resultado por caso','',
  `Revisão Sentinel registrada: ${revision}. Avisos de capacidade não comprovam a causa da parada. O aceite descreve a última observação.`,
  '','| Caso / repetição | Parada original | Causa original | Último resultado | Causa mais recente | Aceite independente | Perfil efetivo (digest) | Ambiente registrado |',
  '|---|---|---|---|---|---|---|---|'];
 for(const {original,latest:observation} of rows){
  const cell=Object.hasOwn(DIFFICULTY,observation.caseId)&&Number.isSafeInteger(observation.repetition)&&observation.repetition>0?
   `${observation.caseId} / ${observation.repetition}`:'não identificado';
  const stop=publicTermination(original);
  const originalStatus=namedStatus(original?.status);
  const originalStop=original?.status==='PASS'?'sem parada':stop?`${originalStatus} / ${stop}`:originalStatus;
  const oracle=['PASS','FAIL'].includes(observation.oracle)?observation.oracle:'não observado';
  lines.push(`| ${cell} | ${originalStop} | ${causeOf(original)} | ${namedStatus(observation.status)} | ${causeOf(observation)} | ${oracle} | ${publicHash(observation.effectiveProfileDigest,64)} | ${publicEnvironment(observation.measurementEnvironment)} |`);
 }
 return lines;
}

/** Requested configuration only; actual acknowledgments remain in per-cell usage/cycle proofs. */
export function requestedConfigurationRows(campaign){
 const rows=[];const stages=['INIT','READINESS','PLAN','REVIEW_PLAN','EXECUTE_SLICE','APPLY_FINDINGS','VALIDATE_SLICE','CLOSE'];
 for(const [caseId,entry]of Object.entries(campaign.caseProfiles??{})){
  const p=entry.profile;if(!p?.roles)continue;
  for(const stage of stages){const role=p.stageRoles?.[stage]??'coordinator',config=p.roles[role];if(config)rows.push({caseId,stage,actor:'coordinator',role,...config});}
  for(const [stage,actor,role]of [['APPROVE_PLAN','independent-approver','plan_approver'],['REVIEW_PLAN','native-child','plan_review'],['EXECUTE_SLICE','native-child','execute_check'],['APPLY_FINDINGS','native-child','execute_check'],['VALIDATE_SLICE','native-child','formal_validate'],['CLOSE','native-child-if-needed','formal_validate']])if(p.roles[role])rows.push({caseId,stage,actor,role,...p.roles[role]});
 }
 return rows;
}
function overlapPeak(windows){
 const points=windows.flatMap(w=>Number.isFinite(w.startedAt)&&Number.isFinite(w.finishedAt)&&w.finishedAt>w.startedAt?[[w.startedAt,1],[w.finishedAt,-1]]:[]);
 let active=0,peak=0;
 for(const [,delta] of points.sort((a,b)=>a[0]-b[0]||a[1]-b[1])){active+=delta;peak=Math.max(peak,active);}
 return points.length?peak:null;
}
export function executionOverlap(dispatches=[]){
 return overlapPeak(dispatches.flatMap(d=>Array.isArray(d.providerWindows)?d.providerWindows:[]));
}
export function renderReport(campaign){
 const latestRows=campaignCells(campaign).map(cell=>cell.latest);
 const report=summarizeCampaign(campaign),lines=[`# Bancada Sentinel: ${label(report.id)}`,'',`Modo solicitado: **${label(report.mode)}**. Planejadas: ${report.planned}; iniciadas: ${report.started}; não iniciadas: ${report.notStarted}. Observações oficiais: ${report.officialCount}; diagnósticas: ${report.diagnosticCount}.`,'','| Tarefa / dificuldade | Oficiais | Diagnósticas | Não iniciadas |','|---|---:|---:|---:|'];
 if(campaign.dispatches?.length){
  const overlap=executionOverlap(campaign.dispatches);
  const cellOverlap=overlapPeak(campaign.dispatches);
  const elapsed=Number.isFinite(campaign.finishedAt)&&Number.isFinite(campaign.startedAt)&&
   campaign.finishedAt>=campaign.startedAt?campaign.finishedAt-campaign.startedAt:null;
  lines.splice(4,0,`Slots configurados: ${campaign.profile.concurrency}. Pico de células simultâneas (inclui preparo): ${cellOverlap??'sem dado'}. Pico de turnos aceitos e concluídos simultaneamente: ${overlap??'sem dado'}. Tempo de parede total: ${elapsed===null?'em andamento':elapsed+' ms'}.`,'');
 }
 for(const [id,c]of Object.entries(report.cases))lines.push(`| ${label(id)} / ${c.difficulty} | ${c.officialCount} | ${c.diagnosticCount} | ${c.planned===null?'sem dado':Math.max(0,c.planned-c.started)} |`);
 lines.push('','| Tarefa | Classificação | PASS | FAIL | Bloqueadas | Inválidas/preparo | Outros | Mediana dos sucessos (ms) |','|---|---|---:|---:|---:|---:|---:|---:|');
 for(const [id,c]of Object.entries(report.cases))for(const [kind,s]of Object.entries(c.measurements))if(s.started)lines.push(`| ${label(id)} | ${kind} | ${s.passed} | ${s.failed} | ${s.blocked} | ${s.invalid} | ${s.otherOutcomes} | ${s.successLatencyMs?.median??'sem dado'}${s.latencyUnknownRuns?' + lacunas':''} |`);
 lines.push(...outcomeLines(campaign));
 lines.push('','### Tokens reportados por classificação','', '| Tarefa | Classificação | Input | Cache (subconjunto) | Input novo | Output | Reasoning (subconjunto) | Total |','|---|---|---:|---:|---:|---:|---:|---:|');
 for(const [id,c]of Object.entries(report.cases))for(const [kind,s]of Object.entries(c.measurements))if(s.started)lines.push(`| ${label(id)} | ${kind} | ${FIELDS.map(f=>display(s.tokens[f])).join(' | ')} |`);
 const missing=Object.values(report.cases).reduce((sum,c)=>sum+c.classificationMissingRuns,0),conflicts=Object.values(report.cases).reduce((sum,c)=>sum+c.classificationConflicts,0);
 lines.push('',`Retomadas: ${report.recoveries}; paradas originais preservadas: ${report.originalStops}. Usa-se o último resultado cumulativo de cada célula, sem somar snapshots.`,missing?`${missing} observação(ões) sem classificação explícita ficam diagnósticas.`:'',conflicts?`${conflicts} declaração(ões) official com harness inválido foram separadas como diagnósticas.`:'','Não há seleção da melhor repetição nem média misturando official e diagnostic. Falhas oficiais válidas continuam observações oficiais; sucessos diagnósticos não viram oficiais. Latência cobre sucessos; tokens incluem também tentativas malsucedidas.',`Sentinel: ${publicRevision(campaign)}; CLI: ${publicVersion(campaign.profile?.cliVersion)}.`,'','Cache é subconjunto de input, reasoning é subconjunto de output: não somar novamente. Input novo é input reportado menos cache, não estimativa de cobrança. “+ lacunas” indica observação parcial ou completude não comprovada; uso em voo pode faltar. Tarefas de dificuldades diferentes não são agrupadas. Amostra pequena não sustenta ranking estatístico.','');
 if(campaign.profile?.limits?.tokenPolicy==='observe-only')lines.push('','Tokens: somente telemetria, sem teto de tokens por tarefa ou campanha. Prazos e guardas de progresso continuam ativos.');
 const recoveryRows=latestRows.filter(row=>row.recovery&&Array.isArray(row.recovery.attempts));
 if(recoveryRows.length){
  lines.push('','### Resultado e custo das retomadas auditadas','',
   '| Tarefa / repetição | Resultado | Ação | Origem observada | Tempo (ms) | Tokens reportados vinculados |',
   '|---|---|---|---|---:|---:|');
  for(const row of recoveryRows){
   const cell=label(row.caseId)+' / '+label(row.repetition),outcome=label(row.recovery.outcome);
   if(!row.recovery.attempts.length)lines.push(`| ${cell} | ${outcome} | — | — | — | — |`);
   for(const a of row.recovery.attempts)lines.push(`| ${cell} | ${outcome} | ${label(a.action)} | ${label(a.origin??'inconclusiva')} | ${known(a.durationMs)?a.durationMs:'sem dado'} | ${known(a.observedTokens?.value)?a.observedTokens.value+' + lacunas':'sem dado'} |`);
  }
  lines.push('','Contagem de respostas vinculadas ao turno, não cobrança. Uma espera registrada não é tentativa de correção. Custos sem vínculo verificável ficam sem dado.');
 }
 const stageNames={planReview:'Revisão do plano',sliceValidation:'Validação formal',finalRunbook:'Runbook Final',finalDiffReview:'Revisão final do diff'};
 const reviewRows=latestRows.filter(row=>row.reviewEvidence?.schemaVersion===1||PUBLIC_STATUSES.has(row.status));
 if(reviewRows.length){
  const statusNames={observed:'Observada',partial:'Parcial',unobserved:'Não observada'};
  lines.push('','### Evidência das etapas de revisão','','| Caso / repetição | Etapa | Situação | Observações vinculadas | Achados |','|---|---|---|---:|---:|');
  for(const row of reviewRows){
   for(const [key,name] of Object.entries(stageNames)){
    const stage=row.reviewEvidence?.schemaVersion===1?row.reviewEvidence.stages?.[key]:null;
    const status=statusNames[stage?.status]??statusNames.unobserved;
    const visible=status!==statusNames.unobserved;
    lines.push(`| ${label(row.caseId)} / ${label(row.repetition)} | ${name} | ${status} | ${visible&&Array.isArray(stage.observations)?stage.observations.length:'sem dado'} | ${visible&&known(stage.findingCount)?stage.findingCount:'sem dado'} |`);
   }
  }
  lines.push('','O PASS da bancada não comprova etapas separadas. Sem dado não significa zero achados.');
 }
 const correctionRows=latestRows.flatMap(row=>(row.correctionTimeline?.rows??[])
  .filter(step=>step.kind!=='provider-cycle').map(step=>({row,step})));
 if(correctionRows.length){
  const kinds={'native-rejection':'Check rejeitado','same-attempt-wait':'Espera na mesma tentativa',
   'wait-observed':'Espera sem vínculo comprovado','settlement-dispatched':'Encaminhamento de resultado',
   'findings-application':'Aplicação de correção','recovery-dispatched':'Retomada despachada','formal-pass-observed':'PASS formal novo'};
  lines.push('','### Linha do tempo das correções','',
   '| Caso / repetição | Etapa / fatia | Observação | Evidência | Tempo observado (ms) | Tokens do turno |',
   '|---|---|---|---|---:|---:|');
  for(const {row,step} of correctionRows){
   const codes=(step.rejections??[]).map(r=>r.code).filter(Boolean);
   const conflicts=(step.cycleGaps??[]).filter(g=>/^CONFLICTING_/.test(g.code)).map(g=>g.code);
   const why=[step.formalEvidence?.evidenceSha256,...codes,...new Set(conflicts)].filter(Boolean).join(', ');
   const tokens=step.observedUsage;
   lines.push(`| ${label(row.caseId)} / ${label(row.repetition)} | ${label(step.stage??'—')} / ${label(step.slice??'—')} | ${label(kinds[step.kind]??step.kind)} | ${label(why||'—')} | ${known(step.durationMs)?step.durationMs:'sem dado'} | ${known(tokens?.value)?tokens.value+(tokens.completeness==='complete'?'':' + lacunas'):'sem dado'} |`);
  }
  lines.push('','Diagnóstico por turno. Espera e encaminhamento não contam como nova correção; os tempos não são somados e os tokens reportados não representam cobrança. Fim de turno não é PASS.');
 }
 const checkpointReads=latestRows.flatMap(row=>(row.correctionTimeline?.checkpointReads??[]).map(read=>({row,read})));
 if(checkpointReads.length){
  lines.push('','### Leituras de checkpoint sem novo turno','',
   '| Caso / repetição | Leitura | Resultado |',
   '|---|---|---|');
  for(const {row,read} of checkpointReads){
   const action=read.action==='RECHECK_AUTHORITY'?'Reconsulta de estado':'Releitura de evidência';
   lines.push(`| ${label(row.caseId)} / ${label(row.repetition)} | ${action} | ${label(read.outcome??'sem dado')} |`);
  }
  lines.push('','Essas leituras não são tentativas e não têm custo de turno atribuído.');
 }
 const automatic=latestRows.flatMap(row=>Array.isArray(row.automaticRecovery)?row.automaticRecovery:[]);
 if(automatic.length){
  const count=event=>automatic.filter(row=>row.event===event).length;
  lines.push('',`Recuperação automática: ${count('observed')} consultas concluídas, ${count('wait-dispatched')} esperas por resultado pendente, ${count('conclusion-observed')} resultados literais recuperados do transporte, ${count('settlement-dispatched')} encaminhamentos de resultados já concluídos, ${count('dispatched')} retomadas despachadas, ${count('successor-reserved')} reservas de sucessor confirmadas e ${count('settled')} retomadas com conclusão observada. Consulta, encaminhamento e despacho não equivalem a correção nem PASS.`);
 }
 const config=requestedConfigurationRows(campaign);if(config.length){lines.push('','### Configuração solicitada por tarefa, etapa e ator','','Esta tabela não afirma execução. ACKs e uso por ciclo comprovam a configuração efetivamente observada.','', '| Tarefa | Etapa | Ator | Papel | Modelo | Esforço |','|---|---|---|---|---|---|');for(const row of config)lines.push(`| ${[row.caseId,row.stage,row.actor,row.role,row.model,row.effort].map(label).join(' | ')} |`);}
 const affected=(campaign.results??[]).filter(row=>row&&Array.isArray(row.failure?.childAvailabilityObservations)&&row.failure.childAvailabilityObservations.length);
 if(affected.length){
  lines.push('','### Capacidade do provedor nas tentativas originais','', 'Somente tentativas originais da campanha; não inclui sessões de retomada. Os eventos podem ser observados até o encerramento do App Server; não atestam ocorrência antes do corte. A observação é separada do motivo da parada: não comprova causa exclusiva nem autoriza retomada.','', '| Caso | Término original | Turnos delegados com aviso |','|---|---|---:|');
  for(const row of affected){
   const id=typeof row.caseId==='string'&&Object.hasOwn(DIFFICULTY,row.caseId)&&Number.isSafeInteger(row.repetition)&&row.repetition>0?row.caseId+'-'+row.repetition:'não identificado';
   const termination=publicTermination(row)??(PUBLIC_STATUSES.has(row.status)?row.status:'não informado');
   lines.push(`| ${id} | ${termination} | ${row.failure.childAvailabilityObservations.length} |`);
  }
 }
 return lines.join('\n');
}

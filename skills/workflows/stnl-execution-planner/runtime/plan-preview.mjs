#!/usr/bin/env node
// Portable, non-authoritative view of an exact existing preparation capture.
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import {inspectPreparationDraftForPreview} from './preparation-draft.mjs';
import {parseStrictJson,resolveExecutionFilesystemRoots} from './execution-publication.mjs';

import {escape,flowCss,inspectMacro,macroView,presentationPaths,readFlowJson,specRoot,technicalView} from './flow-preview.mjs';
const capturePattern = /^sha256:[a-f0-9]{64}$/u;
const absent = 'Não informado no planejamento.';
function sections(text) {
 const entries = text.replaceAll('\r\n','\n').split(/^## ([^\n]+)$/mu);
 return new Map(entries.slice(1).flatMap((value, index) =>
  index%2 ? [] : [[value,entries[index+2].trim()]]));
}
function flowFrom(risks) {
 const rows = risks.split('\n').filter(line=>line.startsWith('- Preview flow: '));
 if(!rows.length) return null;
 if(rows.length!==1) throw new Error('Plan preview: one Preview flow entry is allowed');
 const flow=parseStrictJson(rows[0].slice('- Preview flow: '.length));
 const label=value=>typeof value==='string'&&value===value.trim()&&value.length>0&&
  value.length<=180&&!/[\u0000-\u001f]/u.test(value);
 const sequence=value=>Array.isArray(value)&&value.length>0&&value.length<=16&&value.every(label);
 if(!flow||Object.keys(flow).sort().join(',')!=='current,kind,proposed'||
    !['change','new'].includes(flow.kind)||!sequence(flow.proposed)||
    (flow.kind==='new'?flow.current!==null:flow.current!==null&&!sequence(flow.current)))
  throw new Error('Plan preview: invalid documented component flow');
 return flow;
}
const value=(map,key)=>map.get(key)||absent;
const excerpt=(id,label,file,section,body)=>`<div class="excerpt" id="${id}"><h3>${escape(label)}</h3><small>${escape(file)} · ${escape(section)}</small><pre>${escape(body)}</pre></div>`;
const chain=(label,steps,comparison)=>`<div class="chain"><h3>${label}</h3><ol>${steps.map(step=>`<li>${escape(step)}${comparison&&!comparison.includes(step)?'<small class="change">Novo ou alterado</small>':''}</li>`).join('')}</ol></div>`;

function render({captureSha256,artifacts},macro) {
 const files=new Map(artifacts.map(({path,utf8})=>[path,utf8]));
 const global=sections(files.get('plan.md'));
 const globalContext=value(global,'Global Context');
 const field=key=>globalContext.split('\n').find(line=>line.startsWith(`- ${key}: `))?.slice(key.length+4)||absent;
 let flow=null, unverifiedFlow=false;
 try{flow=flowFrom(value(global,'Global Risks and Integration'));}catch{unverifiedFlow=true;}
 const order=(global.get('Serial Slice Order')||'').split('\n').slice(2).map(line=>
  line.trim().slice(1,-1).split('|').at(-1).trim());
 const cards=order.map(name=>{
  const slice=/^plans\/(slice-[0-9]{2,})\.md$/u.exec(name)?.[1];
  if(!slice||!files.has(name))throw new Error('Preview delivery differs from the captured plan table');
  const plan=files.get(name),detail=sections(plan),taskFile=`tasks/${slice}.md`,task=sections(files.get(taskFile));
  const title=plan.split(/\r?\n/u).find(line=>/^# Slice /u.test(line))?.slice(2)||slice;
  const deps=value(detail,'Dependencies').split('\n').map(line=>/^- (slice-[0-9]{2,})$/u.exec(line)?.[1]).filter(Boolean);
  return {slice,name,taskFile,title,detail,task,deps};
 });
 const known=new Set(cards.map(c=>c.slice));
 const technicalRows=value(global,'Global Risks and Integration').split('\n').filter(line=>line.startsWith('- Technical preview: '));
 let technical='';
 if (technicalRows.length) {
  try {
   if(technicalRows.length!==1)throw new Error('ambiguous technical flow');
   technical=technicalView(parseStrictJson(technicalRows[0].slice('- Technical preview: '.length)),known);
  } catch {technical='<p>O mapa técnico da captura não pôde ser exibido. Consulte as entregas e provas por slice.</p>';}
 }
 const graph=cards.map(c=>`<li><a href="#${c.slice}-scope">${escape(c.title)}</a><small>${c.deps.length?`Depende de: ${c.deps.map(dep=>known.has(dep)?`<a href="#${dep}-scope">${dep}</a>`:escape(dep)).join(', ')}`:'Sem dependência listada'}</small></li>`).join('');
 const details=cards.map(({slice,name,taskFile,title,detail,task,deps})=>`<details id="${slice}">
 <summary>${escape(title)} <span>${escape(value(task,'Result'))}</span></summary>
 ${chain('Da dependência à prova', [deps.length?deps.join(', '):'Sem dependência listada',value(task,'Result'),'Verificação planejada abaixo'])}
 ${excerpt(slice+'-scope','O que muda',name,'Included Scope',value(detail,'Included Scope'))}
 ${excerpt(slice+'-boundary','O que fica de fora',name,'Out of Scope and Boundaries',value(detail,'Out of Scope and Boundaries'))}
 ${excerpt(slice+'-risk','Risco e abordagem',name,'Risks and Strategy',value(detail,'Risks and Strategy'))}
 ${excerpt(slice+'-proof','Como provar o aceite',taskFile,'Acceptance Obligations',value(task,'Acceptance Obligations'))}
 ${excerpt(slice+'-tests','Testes planejados',taskFile,'Expected Tests',value(task,'Expected Tests'))}
 </details>`).join('');
 const current=flow?.kind==='new'?'':flow?.current?chain('Atual',flow.current):'<p>Fluxo atual não documentado nesta captura.</p>';
 const proposed=flow?chain('Proposto',flow.proposed,flow.current):
  '<p>'+(unverifiedFlow?'O fluxo de componentes registrado não pode ser exibido.':'Fluxo de componentes não documentado nesta captura.')+' Consulte o mapa de slices e o Plan.</p>';
 const example=cards[0];
 const sources=artifacts.map(({path,sha256,utf8},i)=>`<details id="source-${i}"><summary>${escape(path)}</summary><code>${escape(sha256)}</code><pre>${escape(utf8)}</pre></details>`).join('');
 return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
 <meta name="viewport" content="width=device-width, initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
 <title>Sentinel · Proposta do planejamento</title>
 <style>
 :root{color-scheme:light;--ink:#19283a;--muted:#455b70;--line:#9fb2c6;--paper:#fff;--tint:#eef6ff}
 *{box-sizing:border-box}body{margin:0;background:#f3f6fa;color:var(--ink);font:1rem/1.55 system-ui,sans-serif}main{max-width:64rem;margin:auto;padding:clamp(1rem,4vw,3rem)}
 header,section{background:var(--paper);border:1px solid #d5e0eb;border-radius:1rem;margin-bottom:1rem;padding:clamp(.85rem,3vw,1.5rem)}
 h1,h2,h3,p{margin:.25em 0 .6em}h1{font-size:clamp(1.7rem,5vw,2.6rem);line-height:1.15}h2{font-size:1.3rem}h3{font-size:1rem}
 small,summary span{display:block;color:var(--muted)}a{color:#104d8e}a:focus-visible,summary:focus-visible{outline:3px solid #1e6bc2;outline-offset:3px}
 code,pre,summary,li{overflow-wrap:anywhere}pre{white-space:pre-wrap;margin:.25rem 0 .7rem;font:inherit}
 ${flowCss}
 .badge,.change{font-weight:bold;color:#104d8e}.flows{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(17rem,100%),1fr));gap:.9rem}
 ol{list-style:none;margin:.25rem 0 .8rem;padding:0}.chain li,.graph li{position:relative;background:var(--tint);border:1px solid var(--line);border-radius:.55rem;padding:.48rem .65rem}
 .chain li+li,.graph li+li{margin-top:1.1rem}.chain li+li:before,.graph li+li:before{content:'↓';position:absolute;top:-1.2rem;left:.8rem;color:var(--muted);line-height:1}
 details{padding:.45rem .65rem;border:1px solid #d5e0eb;border-radius:.55rem;margin:.55rem 0}details:target{border-color:#1966ab}summary{cursor:pointer;font-weight:650;padding:.45rem 0}.excerpt{border-left:2px solid var(--line);padding-left:.7rem;margin:.6rem 0}
 </style></head><body><main>
 <header><p class="badge">SENTINEL · PROPOSTA, NÃO É RESULTADO</p><h1>Proposta do planejamento</h1>
 <p><strong>O que queremos resolver:</strong> ${escape(field('Objective'))}</p>
 <p><strong>Sua decisão:</strong> revise o fluxo e os testes planejados. Se estiver de acordo, aprove no chat do Sentinel a captura exibida lá.</p>
 <small>Arquivo offline: mostra esta captura, mas não consegue dizer se ela ainda é a vigente.</small>
 <p><code>${captureSha256}</code></p><a href="#sources">Conferir Plan e Tasks exatos</a></header>
 ${macro?`<section aria-label="Fluxo da demanda"><h2>Contexto da SPEC · fluxo da demanda</h2>${macro}</section>`:''}
 <section aria-label="Fluxo de componentes"><h2>Plano técnico · mudanças no código</h2>${technical||`<div class="flows">${current}${proposed}</div>`}
 <p><strong>Estratégia:</strong> ${escape(field('Strategy'))}</p>
 ${example?`<p><strong>Primeira entrega:</strong> ${escape(value(example.task,'Result'))} <a href="#${example.slice}-proof">Ver como será provada</a>.</p>`: ''}
 <a href="#source-0">Fonte no Plan</a></section>
 <section><h2>Entregas e dependências</h2><p>A ordem é a do plano. Dependências estão identificadas em cada entrega.</p><ol class="graph">${graph}</ol>${details}</section>
 <section id="sources"><h2>Fontes desta captura</h2><p>Versões exatas capturadas. Nenhuma ação aqui aprova ou inicia execução.</p>${sources}</section>
 </main></body></html>\n`;
}

export async function createPlanPreview(options) {
 if(!capturePattern.test(options.captureSha256||'')) throw new Error('Expected exact capture SHA-256');
 const captured=await inspectPreparationDraftForPreview(options);
 let macro='';
 let specMap=options.specMap, sourceRoot=options.sourceRoot;
 if(!specMap&&(path.basename(options.specPath)==='feature_spec.md'||fs.lstatSync(options.specPath,{throwIfNoEntry:false})?.isDirectory())){
  const root=specRoot(options.specPath);
  try{
   const roots=await resolveExecutionFilesystemRoots({specRoot:root,executionRoot:path.join(root,'execution')},options.filesystemContext);
   specMap=presentationPaths(roots).record;sourceRoot=roots.productRoot;
  }catch{/* A missing preview location does not alter approval authority. */}
 }
 if(specMap){
  try{macro=macroView(inspectMacro(options.specPath,readFlowJson(specMap),sourceRoot));}
  catch(error){
   if(error.code!=='ENOENT'||options.specMap)macro='<p>Mapa da SPEC indisponível ou fontes não verificadas. Veja o plano técnico abaixo.</p>';
  }
  await inspectPreparationDraftForPreview(options);
 }
 const html=render(captured,macro);
 if(Buffer.byteLength(html)>2*1024*1024)
  throw Object.assign(new Error('Preview exceeds HTML byte limit'),{code:'PREVIEW_LIMIT'});
 return html;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const args=process.argv.slice(2),options={};
  const keys={'--spec-path':'specPath','--candidate-execution-root':'candidateExecutionRoot','--capture-sha256':'captureSha256','--spec-map':'specMap','--source-root':'sourceRoot'};
  for(let i=0;i<args.length;i+=2){
   const key=Object.hasOwn(keys,args[i])&&keys[args[i]];
   if(!key||!args[i+1]||Object.hasOwn(options,key))throw new Error('Invalid or duplicate preview arguments');
   options[key]=args[i+1];
  }
  if(!options.specPath||!options.candidateExecutionRoot||!options.captureSha256||(options.sourceRoot&&!options.specMap))throw new Error('Expected --spec-path, --candidate-execution-root and --capture-sha256');
  process.stdout.write(await createPlanPreview(options));
 }catch(error){
  process.stderr.write(`Plan preview unavailable: ${error.message}\n`);
  process.exitCode=error.code==='PREVIEW_LIMIT'?3:1;
 }
}

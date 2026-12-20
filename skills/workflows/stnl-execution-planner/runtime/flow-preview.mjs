import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

const documentary = ['feature_spec.md', ...['requirements','acceptance-criteria','decisions','constraints','risks','questions'].map(x=>'shared/'+x+'.md')];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const sameKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
 JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
const invariant = (condition, message) => { if (!condition) throw new Error('Flow preview: '+message); };
const label = value => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 220 &&
 !/[\x00-\x1f\x7f]/u.test(value);
const id = value => typeof value === 'string' && /^[a-z][a-z0-9-]{0,31}$/u.test(value);
const relative = file => typeof file === 'string' && file.length <= 180 &&
 file.split('/').every(part=>/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/u.test(part)) &&
 !/^(?:\.env|credentials\.json|auth\.json|id_(?:rsa|ed25519))(?:$|\/)/iu.test(file.split('/').at(-1));
const states = new Map([['added','Criado'],['changed','Modificado'],['removed','Removido'],['preserved','Preservado']]);
export const escape = value => String(value).replace(/[&<>"']/gu,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function boundedRead(file,maxBytes,optional=false) {
 try {
  invariant(fs.realpathSync(file)===file,'symlink or noncanonical file');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try {
   const st=fs.fstatSync(fd);
   invariant(st.isFile()&&st.size<=maxBytes,'not a bounded regular file');
   const bytes=Buffer.alloc(st.size+1), size=fs.readSync(fd,bytes,0,bytes.length,0);
   invariant(size===st.size&&fs.fstatSync(fd).mtimeMs===st.mtimeMs,'source changed while reading');
   return bytes.subarray(0,size);
  } finally {fs.closeSync(fd);}
 } catch(error) {if (optional&&error.code==='ENOENT')return null;throw error;}
}
export const readFlowJson = file => JSON.parse(boundedRead(path.resolve(file),64*1024).toString('utf8'));

function validateGraph(graph, technical) {
 invariant(sameKeys(graph,['nodes','edges'])&&Array.isArray(graph.nodes)&&graph.nodes.length>0&&graph.nodes.length<=20&&
  Array.isArray(graph.edges)&&graph.edges.length<=40,'invalid graph size or shape');
 const ids=new Set();
 for (const node of graph.nodes) {
  invariant(sameKeys(node,technical?['id','label','detail','state','slice']:['id','label','detail'])&&id(node.id)&&
   label(node.label)&&label(node.detail)&&!ids.has(node.id),'invalid node');
  if (technical)invariant(states.has(node.state)&&(node.slice===null||typeof node.slice==='string'&&/^slice-[0-9]{2,}$/u.test(node.slice)),'invalid impact or slice');
  ids.add(node.id);
 }
 const edgeKeys=new Set();
 for (const edge of graph.edges) {
  invariant(sameKeys(edge,['from','to','when'])&&ids.has(edge.from)&&ids.has(edge.to)&&
   edge.from!==edge.to&&label(edge.when),'invalid connection');
  const key=JSON.stringify([edge.from,edge.to,edge.when]);
  invariant(!edgeKeys.has(key),'duplicate connection');
  edgeKeys.add(key);
 }
}
function validateFlow(flow,technical=false) {
 const keys=['kind','problem','current','proposed'];
 if (!technical) keys.push('evidenceFiles');
 invariant(sameKeys(flow,keys)&&['new','change'].includes(flow.kind)&&label(flow.problem)&&
  (flow.kind!=='new'||flow.current===null),'invalid flow');
 if (flow.current!==null)validateGraph(flow.current,technical);
 validateGraph(flow.proposed,technical);
 if (!technical) {
  invariant(Array.isArray(flow.evidenceFiles)&&flow.evidenceFiles.length<=8&&flow.evidenceFiles.every(relative)&&
   new Set(flow.evidenceFiles).size===flow.evidenceFiles.length,'invalid bounded source references');
  invariant(flow.current!==null||flow.evidenceFiles.length===0,'current evidence without current flow');
 }
 return flow;
}
export function specRoot(specPath) {
 const full=path.resolve(specPath);
 return path.basename(full)==='feature_spec.md'?path.dirname(full):full;
}
function flowSources(specPath,evidenceFiles,sourceRoot) {
 const root=specRoot(specPath);
 const packets=documentary.flatMap((name,index)=>{
  const bytes=boundedRead(path.join(root,name),512*1024,index>0);
  return bytes===null?[]:[[name,digest(bytes)]];
 });
 invariant(evidenceFiles.length===0||typeof sourceRoot==='string','source root required for code evidence');
 const repository=sourceRoot===undefined?null:path.resolve(sourceRoot);
 const code=evidenceFiles.map(name=>[name,digest(boundedRead(path.join(repository,name),512*1024))]);
 return {spec:digest(JSON.stringify(packets)),code};
}
export function captureMacro(specPath,flow,sourceRoot) {
 validateFlow(flow);
 return {version:1,flow,sources:flowSources(specPath,flow.evidenceFiles,sourceRoot)};
}
export function inspectMacro(specPath,record,sourceRoot) {
 invariant(sameKeys(record,['version','flow','sources'])&&record.version===1,'invalid SPEC map record');
 const checked=captureMacro(specPath,record.flow,sourceRoot);
 return {flow:checked.flow, current:JSON.stringify(checked.sources)===JSON.stringify(record.sources),
  revision:checked.sources.spec};
}
function short(text,max) {
 const chars=Array.from(text);
 return chars.length<=max?text:chars.slice(0,max-1).join('')+'…';
}
function diagram(graph,edges,prefix,technical) {
 // Longest forward path produces columns; backward/cyclic edges use a separate rail.
 const rank=new Map(graph.nodes.map(n=>[n.id,0]));
 const pending=new Set(rank.keys());
 while(pending.size){
  const id=[...pending].find(id=>!edges.some(e=>e.to===id&&pending.has(e.from)))??pending.values().next().value;
  pending.delete(id);
  for(const e of edges)if(e.from===id&&pending.has(e.to))rank.set(e.to,Math.max(rank.get(e.to),rank.get(id)+1));
 }
 const columns=new Map(), points=new Map();
 const usesRail=e=>rank.get(e.to)-rank.get(e.from)!==1;
 const rails=edges.filter(usesRail).length;
 const top=28+rails*26;
 for(const n of graph.nodes){
  const column=rank.get(n.id), row=columns.get(column)??0;
  columns.set(column,row+1);
  points.set(n.id,{x:24+column*322,y:top+row*116});
 }
 const width=248+Math.max(...rank.values())*322;
 const height=top+Math.max(...columns.values())*116-28;
 const arrow=prefix+'-arrow';
 const out=new Map(), incoming=new Map();
 for(const e of edges){
  if(!out.has(e.from))out.set(e.from,[]);
  if(!incoming.has(e.to))incoming.set(e.to,[]);
  out.get(e.from).push(e);incoming.get(e.to).push(e);
 }
 const port=(list,e)=>50*(list.indexOf(e)+1)/(list.length+1)+5;
 let railIndex=0;
 const links=edges.map(e=>{
  const a=points.get(e.from), b=points.get(e.to);
  const ax=a.x+200, ay=a.y+port(out.get(e.from),e);
  const bx=b.x, by=b.y+port(incoming.get(e.to),e);
  const back=usesRail(e), rail=back?23+railIndex++*26:0;
  const elbow=ax+42+36*(out.get(e.from).indexOf(e)+1)/(out.get(e.from).length+1);
  const d=back?`M ${ax} ${ay} H ${ax+14} V ${rail} H ${bx-13} V ${by} H ${bx}`:
   `M ${ax} ${ay} H ${elbow} V ${by} H ${bx}`;
  const tx=back?(ax+bx)/2:bx-62, ty=back?rail-5:by-5;
  return `<g class="flow-wire${e.changed?' flow-wire-change':''}" data-from="${e.from}" data-to="${e.to}"><title>${escape(e.when)}</title><path d="${d}" marker-end="url(#${arrow})"/><text x="${tx}" y="${ty}" text-anchor="middle">${escape(short(e.when,24))}</text></g>`;
 }).join('');
 const cards=graph.nodes.map(n=>{
  const {x,y}=points.get(n.id);
  return `<a class="flow-node" href="#${prefix}-${n.id}" data-node="${n.id}" aria-label="${escape(n.label)}: ver detalhes" transform="translate(${x} ${y})"><title>${escape(n.label)}</title><rect rx="10" width="200" height="60"/><text x="12" y="${technical?25:35}">${escape(short(n.label,25))}</text>${technical?`<text class="flow-state" x="12" y="45">${states.get(n.state)}</text>`:''}</a>`;
 }).join('');
 const highlights=graph.nodes.map(n=>`#${prefix}:has(#${prefix}-${n.id}:target) [data-node="${n.id}"] rect{stroke:#1454a4;stroke-width:3}#${prefix}:has(#${prefix}-${n.id}:target) :is([data-from="${n.id}"],[data-to="${n.id}"]) path{stroke:#1454a4;stroke-width:3}`).join('');
 return `<style>${highlights}</style><fieldset class="flow-controls"><legend>Zoom do diagrama</legend><input type="radio" name="${prefix}-zoom" id="${prefix}-fit" checked><label for="${prefix}-fit">Padrão</label><input type="radio" name="${prefix}-zoom" id="${prefix}-detail"><label for="${prefix}-detail">Detalhe</label><input type="radio" name="${prefix}-zoom" id="${prefix}-large"><label for="${prefix}-large">Ampliado</label></fieldset>
 <div class="flow-window" role="region" aria-label="Área rolável do diagrama" tabindex="0"><svg class="flow-drawing" viewBox="0 0 ${width} ${height}" style="--flow-base:${width}px;--flow-large:${Math.round(width*1.4)}px" aria-label="Etapas conectadas por setas"><defs><marker id="${arrow}" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0 0 L7 3.5 L0 7 Z" fill="#526b87"/></marker></defs>${links}${cards}</svg></div>`;
}
function graphView(graph,prior,subsequent,slices,prefix) {
 const other=new Set((prior??subsequent)?.edges.map(e=>JSON.stringify([e.from,e.to,e.when]))??[]);
 const names=new Map(graph.nodes.map(n=>[n.id,n.label]));
 const technical=Object.hasOwn(graph.nodes[0],'state');
 const connections=graph.edges.map(e=>({...e,changed:Boolean(prior||subsequent)&&!other.has(JSON.stringify([e.from,e.to,e.when]))}));
 const nodes=graph.nodes.map(n=>{
  const proof=technical&&n.slice!==null&&slices?.has(n.slice)?` <a href="#${n.slice}-proof">Prova planejada da ${n.slice}</a>`:'';
  return `<li><details><summary>${escape(n.label)}${technical?` <small>${states.get(n.state)}</small>`:''}</summary><p id="${prefix}-${n.id}" tabindex="-1">${escape(n.detail)}${proof}</p></details></li>`;
 }).join('');
 const edges=connections.map(({from,to,when,changed})=>
  `<li><strong>${escape(names.get(from))}</strong> → <strong>${escape(names.get(to))}</strong><br>${escape(when)}${changed?` <span class="flow-change">${prior?'Nova ou alterada':'Deixa de existir nessa forma'}</span>`:''}</li>`).join('');
 return `<div class="flow-map" id="${prefix}">${diagram(graph,connections,prefix,technical)}<h4>Detalhes por etapa</h4><ul class="flow-nodes">${nodes}</ul>${edges?`<details><summary>Conexões e decisões em texto</summary><ol class="flow-edges">${edges}</ol></details>`:''}</div>`;
}
function flowView(flow,slices) {
 const key=slices?'technical':'business';
 return `<p><strong>Problema:</strong> ${escape(flow.problem)}</p><div class="flow-comparison">${flow.kind==='new'?'':flow.current?
  `<div><h3>Atual (AS-IS)</h3>${graphView(flow.current,null,flow.proposed,slices,key+'-current')}</div>`:
  '<div><h3>Atual (AS-IS)</h3><p>Fluxo atual não documentado.</p></div>'}
  <div><h3>Proposto (TO-BE)</h3>${graphView(flow.proposed,flow.current,null,slices,key+'-proposed')}</div></div>`;
}
export function presentationPaths(roots) {
 const directory=path.join(roots.temporaryRoot,'review-visuals',roots.specKey);
 return {directory,record:path.join(directory,'spec-flow.json'),html:path.join(directory,'spec-flow.html')};
}
export function macroView(result) {
 if (!result.current)return '<p>Mapa anterior da SPEC: as fontes mudaram ou não puderam ser verificadas. Atualize o mapa antes de tratá-lo como atual.</p>';
 const evidence=result.flow.evidenceFiles.length?`<details><summary>Referências usadas no fluxo atual</summary><ul>${result.flow.evidenceFiles.map(f=>`<li><code>${escape(f)}</code></li>`).join('')}</ul></details>`:'';
 return `${flowView(result.flow)}${evidence}<p><small>Retrato offline das fontes na geração. Revisão da SPEC: <code>${result.revision}</code>.</small></p>`;
}
export function technicalView(flow,slices) {
 validateFlow(flow,true);
 for(const n of [...(flow.current?.nodes??[]),...flow.proposed.nodes])invariant(n.slice===null||slices.has(n.slice),'unknown technical slice');
 return flowView(flow,slices);
}
export const flowCss = `.flows{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(17rem,100%),1fr));gap:1rem}
.flow-comparison{display:grid;gap:1rem}.flow-comparison>div{min-width:0}.flow-map h4{margin:.8rem 0 .3rem}
.flow-controls{border:0;margin:.4rem 0;padding:0;font-size:.86rem;color:#263f5b}.flow-controls input{margin-left:.55rem;accent-color:#1454a4}.flow-controls label{white-space:nowrap}
.flow-window{overflow:auto;max-width:100%;max-height:65vh;border:1px solid #aebed0;border-radius:.75rem;background:#f5f8fc}
.flow-window:focus-visible,.flow-controls :focus-visible{outline:2px solid #1454a4;outline-offset:2px}
.flow-drawing{display:block;width:max(100%,min(var(--flow-base),650px));height:auto}
.flow-map:has(input[id$="-detail"]:checked) .flow-drawing{width:max(100%,var(--flow-base))}
.flow-map:has(input[id$="-large"]:checked) .flow-drawing{width:max(140%,var(--flow-large))}
.flow-wire path{fill:none;stroke:#526b87;stroke-width:1.8}.flow-wire-change path{stroke:#1454a4;stroke-dasharray:5 2}
.flow-wire text{fill:#243c58;font-size:12px;font-weight:700;paint-order:stroke;stroke:#f5f8fc;stroke-width:4px;stroke-linejoin:round}
.flow-node rect{fill:#fff;stroke:#6684a6;stroke-width:1.6}.flow-node text{fill:#183654;font-size:14px;font-weight:700}.flow-node .flow-state{fill:#405c79;font-size:12px}
.flow-node:is(:hover,:focus-visible) rect{fill:#e4efff;stroke:#1454a4;stroke-width:3}.flow-node:focus-visible{outline:none}
.flow-nodes :target{border-left:3px solid #1454a4;padding-left:.55rem}
.flow-nodes,.flow-edges{list-style:none;padding:0}.flow-edges li{background:#eef6ff;border-left:3px solid #527698;padding:.55rem;margin:.45rem 0}
.flow-change{font-weight:700;color:#104d8e}details summary{cursor:pointer}small{color:#415774}code{overflow-wrap:anywhere}`;
export function specHtml(result) {
 return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
 <title>Sentinel · Fluxo da SPEC</title><style>*{box-sizing:border-box}body{margin:0;background:#f3f6fa;color:#19283a;font:1rem/1.55 system-ui,sans-serif}
 main{margin:auto;max-width:64rem;padding:clamp(1rem,4vw,3rem)}section{padding:clamp(.8rem,3vw,1.5rem);border:1px solid #bacadd;border-radius:1rem;background:white}
 details{padding:.35rem;overflow-wrap:anywhere}summary:focus-visible{outline:2px solid #104d8e}${flowCss}</style></head><body>
 <main><section><h1>Fluxo da demanda · SPEC</h1><p>Entenda o comportamento e as decisões. Esta visualização não é um plano, nem aprovação.</p>
 ${macroView(result)}</section></main></body></html>\n`;
}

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
function graphView(graph,prior,subsequent,slices) {
 const connections=graph.edges.map(e=>[e.from,e.to,e.when]);
 const other=new Set((prior??subsequent)?.edges.map(e=>JSON.stringify([e.from,e.to,e.when]))??[]);
 const names=new Map(graph.nodes.map(n=>[n.id,n.label]));
 const technical=Object.hasOwn(graph.nodes[0],'state');
 const nodes=graph.nodes.map(n=>{
  const proof=technical&&n.slice!==null&&slices?.has(n.slice)?` <a href="#${n.slice}-proof">Prova planejada da ${n.slice}</a>`:'';
  return `<li><details><summary>${escape(n.label)}${technical?` <small>${states.get(n.state)}</small>`:''}</summary><p>${escape(n.detail)}${proof}</p></details></li>`;
 }).join('');
 const edges=connections.map(([from,to,when])=>{
  const changed=(prior||subsequent)&&!other.has(JSON.stringify([from,to,when]));
  return `<li><strong>${escape(names.get(from))}</strong> → <strong>${escape(names.get(to))}</strong><br>${escape(when)}${changed?` <span class="flow-change">${prior?'Nova ou alterada':'Deixa de existir nessa forma'}</span>`:''}</li>`;
 }).join('');
 return `<ul class="flow-nodes">${nodes}</ul>${edges?`<h4>Conexões e decisões</h4><ol class="flow-edges">${edges}</ol>`:''}`;
}
function flowView(flow,slices) {
 return `<p><strong>Problema:</strong> ${escape(flow.problem)}</p><div class="flows">${flow.kind==='new'?'':flow.current?
  `<div><h3>Atual (AS-IS)</h3>${graphView(flow.current,null,flow.proposed,slices)}</div>`:
  '<div><h3>Atual (AS-IS)</h3><p>Fluxo atual não documentado.</p></div>'}
  <div><h3>Proposto (TO-BE)</h3>${graphView(flow.proposed,flow.current,null,slices)}</div></div>`;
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

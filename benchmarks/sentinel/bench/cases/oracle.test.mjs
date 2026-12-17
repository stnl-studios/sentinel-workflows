import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
const root=process.env.BENCH_PRODUCT, scratch=process.env.BENCH_SCRATCH, selected=process.env.BENCH_CASE;
if(!root||!scratch)throw Error('oracle requires captured product and scratch');
const {TodoService}=await import(pathToFileURL(path.join(root,'src/todo-service.mjs')));
const seed=[{id:2,title:'Alpha review',completed:true},{id:7,title:'beta ALPHA',completed:false},{id:9,title:'Gamma',completed:false}];
function memory(initial=seed){let rows=structuredClone(initial),writes=0;const store={read:async()=>structuredClone(rows),write:async v=>{rows=structuredClone(v);writes++;}};return {store,get rows(){return rows;},get writes(){return writes;},service:new TodoService(store)};}
function invokeAt(product,store,...args){const r=spawnSync(process.execPath,[path.join(product,'src/cli.mjs'),'--store',store,...args],{cwd:product,env:process.env,encoding:'utf8',timeout:2500,maxBuffer:256*1024});assert.equal(r.error,undefined,r.error?.message);assert.equal(r.signal,null);return r;}
function invoke(store,...args){return invokeAt(root,store,...args);}
// Probe only a disposable copy; the normal behavior tests still run on the captured product.
async function probe(t){
 const dir=await fs.mkdtemp(path.join(scratch,'oracle-wiring-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 await fs.cp(path.join(root,'src'),path.join(dir,'src'),{recursive:true});
 return dir;
}
async function probeValidators(t){
 const dir=await probe(t);
 const file=path.join(dir,'src/validation.mjs');
 await fs.rename(file,path.join(dir,'src/validation-original.mjs'));
 await fs.writeFile(file,`export * from './validation-original.mjs';
 import {validateId as originalId,validateTitle as originalTitle} from './validation-original.mjs';
 export function validateId(value){if(value===2||value==='2')throw Error('oracle: existing ID validator called');return originalId(value);}
 export function validateTitle(value){if(value==='proof title')throw Error('oracle: existing title validator called');return originalTitle(value);}`);
 return await import(pathToFileURL(path.join(dir,'src/todo-service.mjs')));
}
function success(store,...args){const r=invoke(store,...args);assert.equal(r.status,0,r.stderr);assert.equal(r.stderr,'');return r.stdout;}
function one(store,...args){const out=success(store,...args);assert.match(out,/^[^\n]+\n$/u);return JSON.parse(out);}
async function disk(){const dir=await fs.mkdtemp(path.join(scratch,'oracle-'));const store=path.join(dir,'todos.json');await fs.writeFile(store,JSON.stringify({todos:seed})+'\n');return {dir,store};}
async function failsWithoutChange(store,entries){const before=await fs.readFile(store);for(const [args,status]of entries){const r=invoke(store,...args);assert.equal(r.status,status,JSON.stringify(args));assert.equal(r.stdout,'');assert.notEqual(r.stderr.trim(),'');assert.deepEqual(await fs.readFile(store),before);}}
if(selected==='rename'){
 test('rename persists one update without disturbing order or fields',async()=>{const m=memory();const expected={...seed[0],title:'New name'};assert.deepEqual(await m.service.rename('2','  New name  '),expected);assert.deepEqual(m.rows,[expected,...seed.slice(1)]);assert.equal(m.writes,1);});
 test('rename invalid inputs never write',async()=>{for(const [id,title]of [[2,''],[2,' \t '],[2,null],[2,{}],[2,4],[0,'x'],[-1,'x'],['02','x'],['2.5','x'],[null,'x'],[99,'x']]){const m=memory();await assert.rejects(()=>m.service.rename(id,title));assert.equal(m.writes,0);assert.deepEqual(m.rows,seed);}});
 test('rename propagates store errors',async()=>{const m=memory();m.store.write=async()=>{throw Error('write failure');};await assert.rejects(()=>m.service.rename(2,'x'),/write failure/);});
 test('rename CLI restart and byte-preserving failures',async()=>{
  const {store}=await disk();
  const list=()=>success(store,'list').trim().split('\n').map(line=>JSON.parse(line));
  for(const args of [['single'],['new','three','words']]){
   const renamed={...seed[0],title:args.join(' ')};
   assert.deepEqual(one(store,'rename','2',...args),renamed);
   assert.deepEqual(list(),[renamed,...seed.slice(1)]);
  }
  const current=[seed[1],{...seed[0],completed:false},seed[2]];
  await fs.writeFile(store,JSON.stringify({todos:current}));
  await failsWithoutChange(store,[[['rename','999','x'],1],[['rename','bad','x'],1],[['rename','2',' '],1],[['rename'],2],[['rename','2'],2],[['add','  '],1],[['complete','02'],1]]);
  const added={id:10,title:'other task',completed:false};
  assert.deepEqual(one(store,'add','  other task  '),added);
  const completed={...current[1],completed:true};
  assert.deepEqual(one(store,'complete','2'),completed);
  assert.deepEqual(list(),[completed,current[0],current[2],added]);
 });
 test('rename consumes both existing validators',async t=>{
  const {TodoService:Service}=await probeValidators(t);
  for(const [id,title,message] of [['2','ordinary title',/oracle: existing ID validator called/],[7,'proof title',/oracle: existing title validator called/]]){
   const m=memory();await assert.rejects(()=>new Service(m.store).rename(id,title),message);
   assert.equal(m.writes,0);
  }
 });
}
if(selected==='query'){
 test('query combines filters, normalizes search, orders without writes or mutation',async()=>{const m=memory([...seed].reverse());for(const [options,ids]of [[undefined,[2,7,9]],[{},[2,7,9]],[{status:'all'},[2,7,9]],[{status:'completed'},[2]],[{status:'pending'},[7,9]],[{query:' ALPHA '},[2,7]],[{status:'pending',query:'ALPHA'},[7]],[{query:' \t '},[2,7,9]],[{query:'no matching title'},[]]]){const before=structuredClone(options);assert.deepEqual((await m.service.list(options)).map(v=>v.id),ids);assert.deepEqual(options,before);}assert.equal(m.writes,0);assert.deepEqual(m.rows,[...seed].reverse());});
 test('query rejects invalid schema',async()=>{for(const options of [null,[],5,'pending',{foo:1},{status:'bad'},{status:null},{query:3},{query:null}]){const m=memory();await assert.rejects(()=>m.service.list(options));assert.equal(m.writes,0);assert.deepEqual(m.rows,seed);}});
 test('query CLI flags, empty results, persistence invariant',async()=>{const {store}=await disk();const before=await fs.readFile(store);assert.deepEqual(success(store,'list','--status','pending','--query','ALPHA').trim().split('\n').map(JSON.parse),[seed[1]]);assert.deepEqual(success(store,'list','--query','ALPHA','--status','completed').trim().split('\n').map(JSON.parse),[seed[0]]);assert.equal(success(store,'list','--query','not present'),'');assert.deepEqual(await fs.readFile(store),before);await failsWithoutChange(store,[[['list','--status','bad'],1],[['list','--status'],2],[['list','--query'],2],[['list','--unknown','x'],2],[['list','x'],2],[['list','--status','all','--status','pending'],2],[['list','--query','a','--query','b'],2]]);});
}
if(selected==='import'){
 test('import appends full normalized batch, allows duplicates, one write',async()=>{const unordered=[seed[2],seed[0],seed[1]];const m=memory(unordered);const doc={todos:[{title:'  New item  '},{title:'New item',completed:true}]};const before=structuredClone(doc);const expected=[{id:10,title:'New item',completed:false},{id:11,title:'New item',completed:true}];assert.deepEqual(await m.service.importTodos(doc),expected);assert.deepEqual(m.rows,[...unordered,...expected]);assert.equal(m.writes,1);assert.deepEqual(doc,before);const empty=memory([]);assert.deepEqual(await empty.service.importTodos({todos:[{title:'first'}]}),[{id:1,title:'first',completed:false}]);});
 test('import empty batch no-op',async()=>{const m=memory();assert.deepEqual(await m.service.importTodos({todos:[]}),[]);assert.equal(m.writes,0);assert.deepEqual(m.rows,seed);});
 test('import entire batch validation, strict shape and no partial writes',async()=>{const bad=[null,[],{}, {todos:{}},{todos:[],extra:1},... [null,[],{}, {title:''},{title:' '},{title:3},{title:'ok',completed:'yes'},{title:'ok',completed:null},{title:'ok',id:4},{title:'ok',extra:true}].map(v=>({todos:[{title:'valid prefix'},v]}))];for(const doc of bad){const m=memory();await assert.rejects(()=>m.service.importTodos(doc));assert.equal(m.writes,0,JSON.stringify(doc));assert.deepEqual(m.rows,seed);}});
 test('import propagates read/write failures',async()=>{for(const method of ['read','write']){const m=memory();m.store[method]=async()=>{throw Error(`${method} failure`);};await assert.rejects(()=>m.service.importTodos({todos:[{title:'x'}]}),new RegExp(`${method} failure`));}});
 test('import CLI persistence, parse/schema/read errors preserve bytes',async()=>{const {dir,store}=await disk();const file=path.join(dir,'batch.json');await fs.writeFile(file,JSON.stringify({todos:[{title:' new '},{title:'done',completed:true}]}));assert.deepEqual(one(store,'import',file),[{id:10,title:'new',completed:false},{id:11,title:'done',completed:true}]);assert.equal(success(store,'list').trim().split('\n').length,5);await failsWithoutChange(store,[[['import'],2],[['import',file,'extra'],2],[['import',path.join(dir,'missing')],1]]);for(const invalid of ['{',JSON.stringify({todos:[{title:'valid'},{title:'bad',id:99}]}),JSON.stringify({todos:[{title:'valid'},{title:' '}]}),JSON.stringify({todos:[],extra:1})]){await fs.writeFile(file,invalid);await failsWithoutChange(store,[[['import',file],1]]);}});
 test('import consumes the existing title validator and CLI forwards the whole document',async t=>{
  const {TodoService:Service}=await probeValidators(t);
  const m=memory();
  await assert.rejects(()=>new Service(m.store).importTodos({todos:[{title:'proof title'}]}),/oracle: existing title validator called/);
  assert.equal(m.writes,0);
  const product=await probe(t), service=path.join(product,'src/todo-service.mjs');
  await fs.rename(service,path.join(product,'src/todo-service-original.mjs'));
  const doc={todos:[{title:' full document ',completed:true},{title:'second'}]};
  await fs.writeFile(service,`export * from './todo-service-original.mjs';
   import assert from 'node:assert/strict';
   import {TodoService} from './todo-service-original.mjs';
   TodoService.prototype.importTodos=async function(document){
    assert.deepEqual(document,${JSON.stringify(doc)});
    throw Error('oracle: import service received the entire document');
   };`);
  const store=path.join(product,'store.json'), file=path.join(product,'batch.json');
  const before=JSON.stringify({todos:seed});
  await fs.writeFile(store,before);await fs.writeFile(file,JSON.stringify(doc));
  const result=invokeAt(product,store,'import',file);
  assert.equal(result.status,1,'CLI must propagate the observed service error');
  assert.equal(result.stdout,'');
  assert.match(result.stderr,/oracle: import service received the entire document/);
  assert.equal(await fs.readFile(store,'utf8'),before);
 });
}
if(!['rename','query','import'].includes(selected))throw Error('unknown case');

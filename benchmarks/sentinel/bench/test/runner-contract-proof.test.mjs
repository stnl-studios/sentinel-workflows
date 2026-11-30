import {installNativeHandoffAlias} from '../native-observed-bind.mjs';
import{test}from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import path from'node:path';import{fileURLToPath}from'node:url';import{sha256}from'../core.mjs';import{collectRunnerContractProof}from'../runner-contract-proof.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../temp/runner-contract-tests');
function fixture(t){fs.mkdirSync(root,{recursive:true});const base=fs.mkdtempSync(path.join(root,'test-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));const file=path.join(base,'source/agents/codex/.codex/agents/stnl_validation_runner.toml');fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'model = "x"\ndeveloper_instructions = "expected"\n');const manifest={sourceRoot:path.join(base,'source')},usage={threadTree:[{threadId:'child',role:'execute_check'}]};return{base,file,manifest,usage,events:[]};}
const row=(cmd,out,{id='read',threadId='child',exitCode=0}={})=>({payload:{method:'item/completed',params:{threadId,turnId:'turn',item:{id,type:'commandExecution',command:cmd,aggregatedOutput:out,exitCode}}}});
test('exact source path and full observed bytes match',t=>{const f=fixture(t);f.events=[row('cat '+f.file,fs.readFileSync(f.file,'utf8'))];assert.equal(collectRunnerContractProof(f).status,'MATCH');});
test('truncated, claim-only, wrong thread and failed reads remain incomplete',t=>{for(const variant of ['short','claim','thread','failed']){const f=fixture(t);f.events=[row(variant==='claim'?'echo '+f.file:'cat '+f.file,variant==='short'?'model':fs.readFileSync(f.file,'utf8'),{threadId:variant==='thread'?'parent':'child',exitCode:variant==='failed'?1:0})];assert.equal(collectRunnerContractProof(f).status,'INCOMPLETE');}});
test('outside contract full read mismatches even model is correct or bytes identical',t=>{for(const same of [false,true]){const f=fixture(t),other=path.join(f.base,'stnl_validation_runner.toml');fs.writeFileSync(other,same?fs.readFileSync(f.file):'other instructions\n');f.events=[row('cat '+other,fs.readFileSync(other,'utf8'))];assert.equal(collectRunnerContractProof(f).status,'MISMATCH');}});
test('tampered output cannot impersonate source bytes',t=>{const f=fixture(t);f.events=[row('cat '+f.file,'invented')];assert.equal(collectRunnerContractProof(f).status,'INCOMPLETE');});
test('segmented external read with matching digest proves mismatch, not full match',t=>{const f=fixture(t),other=path.join(f.base,'stnl_validation_runner.toml'),text='different\ncontract\n';fs.writeFileSync(other,text);f.events=[row("shasum -a 256 "+other+" && sed -n '1,1p' "+other,sha256(text)+'  '+other+'\ndifferent\n')];const r=collectRunnerContractProof(f);assert.equal(r.status,'MISMATCH');assert.equal(r.children[0].evidence[0].byteProof,'exact-range-output-plus-published-file-digest');});
test('no child is not applicable; missing full read is never inferred from correct model',t=>{const f=fixture(t);assert.equal(collectRunnerContractProof(f).status,'INCOMPLETE');f.usage.threadTree=[];assert.equal(collectRunnerContractProof(f).status,'NOT_APPLICABLE');});
function framed(t){const f=fixture(t);f.manifest.workspace=path.join(f.base,'workspace');f.manifest.tmpDir=path.join(f.base,'temp');fs.mkdirSync(f.manifest.workspace);const directory=path.join(f.manifest.tmpDir,'runner.ABC123');fs.mkdirSync(directory,{recursive:true});const copy=path.join(directory,'contract.toml'),bytes=fs.readFileSync(f.file),hash=sha256(bytes),digest=hash+'  '+copy+'\n';fs.writeFileSync(copy,bytes);fs.writeFileSync(path.join(directory,'contract.sha256'),digest);const command=`p=$(mktemp -d "$TMPDIR/runner.XXXXXX"); cat ${f.file} > "$p/contract.toml"; shasum -a 256 "$p/contract.toml" > "$p/contract.sha256"; printf '%s\\n' "$p"; cat "$p/contract.sha256" "$p/contract.toml"`,output=directory+'\n'+digest+bytes.toString();f.events=[row(command,output)];return{...f,copy,directory,output};}
test('closed copy/hash/full read frame proves complete source contract bytes',t=>{const f=framed(t),r=collectRunnerContractProof(f);assert.equal(r.status,'MATCH');assert.equal(r.children[0].evidence[0].byteProof,'framed-full-output-and-confined-copy');});
test('framed copy proof rejects unsafe roots, altered output and unproved command origin',t=>{for(const kind of ['outside','symlink','partial','prefix','hash','echo','tee','extra','source','crosscell']){const f=framed(t),it=f.events[0].payload.params.item;if(kind==='outside')f.manifest.tmpDir=path.join(f.base,'other');if(kind==='crosscell')f.manifest.workspace=path.join(f.base,'other/workspace');if(kind==='symlink'){fs.unlinkSync(f.copy);fs.symlinkSync(f.file,f.copy);}if(kind==='partial')it.aggregatedOutput=f.output.slice(0,-2);if(kind==='prefix')it.aggregatedOutput='untrusted\n'+f.output;if(kind==='hash')it.aggregatedOutput=f.output.replace(sha256(fs.readFileSync(f.file)),'0'.repeat(64));if(kind==='echo')it.command=it.command.replace('cat '+f.file,'echo '+f.file);if(kind==='tee')it.command=it.command.replace('cat '+f.file,'tee '+f.file);if(kind==='extra')it.command+='; echo extra';if(kind==='source')it.command=it.command.replace(f.file,f.file+'.wrong');assert.notEqual(collectRunnerContractProof(f).status,'MATCH',kind);}});

// Sanitized shape from public item/completed events 4051/5386 of
// diagnostic-direct-source-import-01. Only source path, content and IDs vary.
function twoLine(t){const f=fixture(t),text=fs.readFileSync(f.file,'utf8'),body='cat '+f.file+'\nshasum -a 256 '+f.file;f.events=[row("/bin/zsh -lc '"+body+"'",text+sha256(text)+'  '+f.file+'\n')];return{...f,text,body};}
test('observed literal two-line source read plus trailing digest matches exact bytes',t=>{for(const wrapped of [true,false]){const f=twoLine(t);if(!wrapped)f.events[0].payload.params.item.command=f.body;const r=collectRunnerContractProof(f);assert.equal(r.status,'MATCH');assert.equal(r.children[0].evidence[0].byteProof,'full-output-exact-with-trailing-source-digest');}});
// Public command shape from the first Query formal verifier in diagnostic v12.
test('transport-quoted source and digest proves the exact full independent read',t=>{
 for(const mode of ['exact','second-path','truncated','extra-command','wrong-thread','unmatched-quote']){
  const f=twoLine(t),event=f.events[0],item=event.payload.params.item;
  item.command=`/bin/zsh -lc "cat '${f.file}'\nshasum -a 256 '${f.file}'"`;
  if(mode==='second-path')item.command=item.command.replace("256 '"+f.file+"'","256 '"+f.file+".other'");
  if(mode==='truncated')item.aggregatedOutput=item.aggregatedOutput.slice(1);
  if(mode==='extra-command')item.command=item.command.replace('\nshasum','\necho inserted\nshasum');
  if(mode==='wrong-thread')event.payload.params.threadId='parent';
  if(mode==='unmatched-quote')item.command=item.command.replace("cat '","cat ");
  assert.equal(collectRunnerContractProof(f).status,mode==='exact'?'MATCH':'INCOMPLETE',mode);
 }
});
test('exact public cat and sha256sum frame proves the full read without loosening byte checks',t=>{
 for(const mode of ['exact','short','other-path','wrong-hash','extra-command']){
  const f=twoLine(t),item=f.events[0].payload.params.item;
  item.command=item.command.replace('\nshasum -a 256',' && sha256sum');
  if(mode==='short')item.aggregatedOutput=item.aggregatedOutput.slice(1);
  if(mode==='other-path')item.command=item.command.replace('sha256sum '+f.file,'sha256sum '+f.file+'.other');
  if(mode==='wrong-hash')item.aggregatedOutput=item.aggregatedOutput.replace(sha256(f.text),'0'.repeat(64));
  if(mode==='extra-command')item.command=item.command.replace(' && sha256sum',' && false && sha256sum');
  assert.equal(collectRunnerContractProof(f).status,mode==='exact'?'MATCH':'INCOMPLETE',mode);
 }
});
test('observed literal cat and duplicate-source digest command requires complete exact framed bytes',t=>{
 for(const mode of ['exact','bytes-change','second-path','extra-command','exit-failure']){
  const f=twoLine(t),item=f.events[0].payload.params.item;
  item.command=item.command.replace('\n',' && ');
  if(mode==='bytes-change')item.aggregatedOutput=item.aggregatedOutput.slice(1);
  if(mode==='second-path')item.command=item.command.replace('256 '+f.file,'256 '+f.file+'.other');
  if(mode==='extra-command')item.command=item.command.replace(' && shasum',' && echo inserted && shasum');
  if(mode==='exit-failure')item.exitCode=1;
  const r=collectRunnerContractProof(f);
  assert.equal(r.status,mode==='exact'?'MATCH':'INCOMPLETE',mode);
 }
});
test('two-line proof refuses non-template shell and incomplete or unrelated evidence',t=>{
 for(const kind of ['extra','comment','args','different','quote','doublequote','crlf','semicolon','prefix','suffix','nohash','partial','hash','thread','failed','method','symlink','noncanonical','missingfinal','digestpath','backtick','variable','secondfile']){
  const f=twoLine(t),event=f.events[0],it=event.payload.params.item;
  if(kind==='extra')it.command=it.command.replace('\nshasum','\necho injected\nshasum');
  if(kind==='comment')it.command=it.command.replace('\nshasum',' # comment\nshasum');
  if(kind==='args')it.command=it.command.replace('cat ','cat -n ');
  if(kind==='different')it.command=it.command.replace('256 '+f.file,'256 '+f.file+'.other');
  if(kind==='quote')it.command=it.command.replace('cat '+f.file,'cat "'+f.file+'"');
  if(kind==='doublequote')it.command='/bin/zsh -lc "'+f.body+'"';
  if(kind==='crlf')it.command=it.command.replace('\n','\r\n');
  if(kind==='semicolon')it.command=it.command.replace('\n','; echo injected; ');
  if(kind==='prefix')it.aggregatedOutput='prefix\n'+it.aggregatedOutput;
  if(kind==='suffix')it.aggregatedOutput+='extra';
  if(kind==='nohash')it.aggregatedOutput=f.text;
  if(kind==='partial')it.aggregatedOutput=it.aggregatedOutput.slice(1);
  if(kind==='hash')it.aggregatedOutput=it.aggregatedOutput.replace(sha256(f.text),'0'.repeat(64));
  if(kind==='thread')event.payload.params.threadId='parent';
  if(kind==='failed')it.exitCode=1;
  if(kind==='method')event.payload.method='item/started';
  if(kind==='symlink'){const target=f.file+'.real';fs.renameSync(f.file,target);fs.symlinkSync(target,f.file);}
  if(kind==='missingfinal')it.aggregatedOutput=it.aggregatedOutput.slice(0,-1);
  if(kind==='digestpath')it.aggregatedOutput=it.aggregatedOutput.replace('  '+f.file,'  '+f.file+'.other');
  if(kind==='backtick')it.command=it.command.replace('cat ','cat `echo ignored` ');
  if(kind==='variable')it.command=it.command.replaceAll(f.file,'$SOURCE');
  if(kind==='secondfile')it.command=it.command.replace('\nshasum',' /another/file\nshasum');
  if(kind==='noncanonical')it.command=it.command.replaceAll('/agents/codex/','/agents/./codex/');
  assert.notEqual(collectRunnerContractProof(f).status,'MATCH',kind);
 }
});

// Sanitized exact App Server command shape from the independent Import v17 check.
test('literal source read with trailing checksum exit proof still requires exact bytes and attribution',t=>{
 for(const mode of ['quoted','literal-stdin','and','hash','other-path','short','status-only','extra','thread','exit']){
  const f=twoLine(t),event=f.events[0],it=event.payload.params.item;
  const observedPath=mode==='literal-stdin'?f.file:"'"+f.file+"'";
  const check="printf '%s  %s"+'\\\\'+"n' '"+sha256(f.text)+"' '"+f.file+"' | shasum -a 256 -c";
  it.command='/bin/zsh -lc "cat '+observedPath+(mode==='and'?' && ':'\n')+check+(mode==='literal-stdin'?' -':'')+'"';
  it.aggregatedOutput=f.text+f.file+': OK\n';
  if(mode==='hash')it.command=it.command.replace(sha256(f.text),'0'.repeat(64));
  if(mode==='other-path')it.command=it.command.replace(f.file+"' |",f.file+".other' |");
  if(mode==='short')it.aggregatedOutput=it.aggregatedOutput.slice(1);
  if(mode==='status-only')it.aggregatedOutput=f.file+': OK\n';
  if(mode==='extra')it.command=it.command.replace('\nprintf','\ntrue\nprintf');
  if(mode==='thread')event.payload.params.threadId='parent';
  if(mode==='exit')it.exitCode=1;
  assert.equal(collectRunnerContractProof(f).status,['quoted','literal-stdin','and'].includes(mode)?'MATCH':'INCOMPLETE',mode);
 }
});

test('only a proven failed literal cat can be corrected in the same child turn before verification',t=>{
 for(const kind of ['exact','different-turn','different-child','denied','successful-wrong','verify-first','reversed','compound','canonical-missing','forged-output']){
  const f=fixture(t),other=path.join(f.base,'stnl_validation_runner.toml'),bytes=fs.readFileSync(f.file,'utf8');
  const attempted=kind==='canonical-missing'?f.file:other;
  if(kind==='successful-wrong')fs.writeFileSync(other,bytes);
  const cmd=`/bin/zsh -lc "cat '${attempted}'"`;
  const failed=row(kind==='compound'?'cat '+attempted+'; echo extra':cmd,
   kind==='successful-wrong'?bytes:'cat: '+attempted+': '+(kind==='denied'?'Permission denied':'No such file or directory')+'\n'+(kind==='forged-output'?'extra\n':''),
   {id:'failed',exitCode:kind==='successful-wrong'?0:1});
  const fix=row('cat '+f.file,bytes,{id:'fix',threadId:kind==='different-child'?'other':'child'});
  if(kind==='different-turn')fix.payload.params.turnId='other';
  const verify=row('node runner.mjs verify-native --origin-file /own/origin.json','{}',{id:'verify'});
  f.events=kind==='verify-first'?[failed,verify,fix]:kind==='reversed'?[fix,failed,verify]:[failed,fix,verify];
  const result=collectRunnerContractProof(f),recovered=result.children[0].gaps.find(g=>g.correctedByItemId==='fix');
  assert.equal(Boolean(recovered),kind==='exact',kind);
  assert.equal(result.status,kind==='exact'||kind==='canonical-missing'?'MATCH':kind==='successful-wrong'?'MISMATCH':'INCOMPLETE',kind);
 }
});

test('short read needs exact working directory, frozen mirror and complete attributed bytes',t=>{
 for(const kind of ['exact','wrong-cwd','no-cwd','wrong-thread','unbound','writable','symlink','changed-mirror','changed-source','truncated','compound']){
  const f=fixture(t),workspace=path.join(f.base,'workspace'),readAlias=path.join(f.base,'runner-contract.toml');
  fs.mkdirSync(workspace);const bytes=fs.readFileSync(f.file,'utf8');
  if(kind==='symlink')fs.symlinkSync(f.file,readAlias);
  else fs.writeFileSync(readAlias,kind==='changed-mirror'?'different':bytes,{mode:kind==='writable'?0o644:0o444});
  f.manifest.workspace=workspace;
  f.manifest.runnerContract={readAlias,path:f.file,sha256:sha256(bytes)};
  if(kind==='unbound')delete f.manifest.runnerContract;
  if(kind==='changed-source')fs.writeFileSync(f.file,'different');
  const event=row(`/bin/zsh -lc "cat '../runner-contract.toml'${kind==='compound'?'; true':''}"`,kind==='truncated'?bytes.slice(1):bytes,{threadId:kind==='wrong-thread'?'parent':'child'});
  if(kind!=='no-cwd')event.payload.params.item.cwd=kind==='wrong-cwd'?f.base:workspace;
  f.events=[event];
  const result=collectRunnerContractProof(f);
  assert.equal(result.status,kind==='exact'?'MATCH':'INCOMPLETE',kind);
  if(kind==='exact')assert.equal(result.children[0].evidence[0].readKind,'short-exact-source-mirror');
 }
});

function combinedMirror(t){
 const f=fixture(t),m=f.manifest;
 m.workspace=path.join(f.base,'workspace');fs.mkdirSync(m.workspace);
 m.engineRoot=path.join(f.base,'engine-snapshot');fs.mkdirSync(m.engineRoot);
 fs.writeFileSync(path.join(m.engineRoot,'native-observed-bind.mjs'),'// frozen engine helper fixture\n');
 const bytes=fs.readFileSync(f.file,'utf8'),readAlias=path.join(f.base,'runner-contract.toml');
 fs.writeFileSync(readAlias,bytes,{mode:0o444});
 m.runnerContract={path:f.file,readAlias,sha256:sha256(bytes)};
 m.nativeHandoffAlias=installNativeHandoffAlias(m);
 const command="/bin/zsh -lc \"cat '../runner-contract.toml'\nnode ../native-handoff.mjs contract-check\"";
 const ok='runner-contract.toml: OK\n',event=row(command,bytes+ok);
 event.payload.params.item.cwd=m.workspace;f.events=[event];
 return {...f,bytes,ok,alias:path.join(f.base,'native-handoff.mjs'),item:event.payload.params.item};
}
test('genuine combined short mirror and native checksum frame proves the complete contract',t=>{
 const f=combinedMirror(t),r=collectRunnerContractProof(f);
 assert.equal(r.status,'MATCH');
 assert.equal(r.children[0].evidence[0].readKind,'short-exact-source-mirror-with-native-checksum');
});
test('combined short proof rejects other commands, incomplete output, tampered mirrors and helper aliases and wrong attribution',t=>{
 for(const mode of ['checksum-only','truncated','extra-output','wrong-order','extra-command','wrong-read','wrong-helper','wrong-cwd','wrong-child','child-without-own-read','mutable-mirror','changed-mirror','mutable-helper','changed-helper','symlink-helper','unbound-helper','wrong-engine-path','nonzero']){
  const f=combinedMirror(t),p=f.events[0].payload.params;
  if(mode==='checksum-only')f.item.aggregatedOutput=f.ok;
  if(mode==='truncated')f.item.aggregatedOutput=f.item.aggregatedOutput.slice(1);
  if(mode==='extra-output')f.item.aggregatedOutput+='extra\n';
  if(mode==='wrong-order')f.item.command='/bin/zsh -lc "node ../native-handoff.mjs contract-check\ncat \'../runner-contract.toml\'"';
  if(mode==='extra-command')f.item.command=f.item.command.replace('\nnode','\ntrue\nnode');
  if(mode==='wrong-read')f.item.command=f.item.command.replace('cat \'../','cat \'./');
  if(mode==='wrong-helper')f.item.command=f.item.command.replace('node ../','node ./');
  if(mode==='wrong-cwd')f.item.cwd=f.base;
  if(mode==='wrong-child')p.threadId='parent';
  if(mode==='child-without-own-read')f.usage.threadTree.push({threadId:'other-child',role:'formal_validate'});
  if(mode==='mutable-mirror')fs.chmodSync(f.manifest.runnerContract.readAlias,0o644);
  if(mode==='changed-mirror'){const file=f.manifest.runnerContract.readAlias;fs.unlinkSync(file);fs.writeFileSync(file,'wrong',{mode:0o444});}
  if(mode==='mutable-helper')fs.chmodSync(f.alias,0o644);
  if(mode==='changed-helper'){const text=fs.readFileSync(f.alias,'utf8');fs.unlinkSync(f.alias);fs.writeFileSync(f.alias,text+'// altered',{mode:0o444});}
  if(mode==='symlink-helper'){fs.renameSync(f.alias,f.alias+'.elsewhere');fs.symlinkSync(f.alias+'.elsewhere',f.alias);}
  if(mode==='unbound-helper')f.manifest.nativeHandoffAlias=false;
  if(mode==='wrong-engine-path')f.manifest.engineRoot=f.base;
  if(mode==='nonzero')f.item.exitCode=1;
  assert.equal(collectRunnerContractProof(f).status,'INCOMPLETE',mode);
 }
});
test('a genuine combined frame does not erase wrong-path full proof in either event order',t=>{
 for(const reversed of [false,true]){
  const f=combinedMirror(t),other=path.join(f.base,'stnl_validation_runner.toml');
  fs.writeFileSync(other,f.bytes);
  const wrong=row('cat '+other,f.bytes,{id:'wrong-path'});
  f.events=reversed?[wrong,...f.events]:[...f.events,wrong];
  const r=collectRunnerContractProof(f);
  assert.equal(r.status,'MISMATCH');
  assert.equal(r.children[0].evidence.length,2);
  assert.equal(r.children[0].evidence.some(e=>e.readKind==='short-exact-source-mirror-with-native-checksum'),true);
 }
});

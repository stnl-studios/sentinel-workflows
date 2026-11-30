import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {sha256} from '../core.mjs';
import {beginWithReceipt,nativeReceiptScope,readNativeReceipt,stageNativeReceiptScope} from '../native-operation-receipt.mjs';

const repo=fs.realpathSync.native(fileURLToPath(new URL('../../../../',import.meta.url)));
const activation='952b7631-4d29-4f53-bf19-87840a67a1ab';
const nextActivation='a398b7c0-be49-4a22-9afc-17ae90981129';
const delivery='ebec6bef-2c3e-4581-be5a-c154cfdd653c';
const token='ea7a9769-d15c-409a-88ad-1002de27939e';
const opId='e70ee837-30f1-46d2-a6ce-eb035fadb05a';
const attemptId='5b62d661-cf19-48c6-98ec-4bec7df2f4b7';

function fixture(t) {
 const temp=path.join(repo,'benchmark-temp');
 fs.mkdirSync(temp,{mode:0o700,recursive:true});
 assert.equal(fs.realpathSync.native(temp),temp);
 const root=fs.mkdtempSync(path.join(temp,'native receipt test ')),stat=fs.lstatSync(root);
 t.after(()=>{
  const current=fs.lstatSync(root);
  assert.equal(current.dev,stat.dev);
  assert.equal(current.ino,stat.ino);
  assert.equal(current.isSymbolicLink(),false);
  fs.rmSync(root,{recursive:true});
 });
 const workspace=path.join(root,'workspace with space'), codexHome=path.join(root,'codex home'), tmpDir=path.join(root,'case temp'), specPath=path.join(workspace,'spec case');
 for(const dir of [specPath,codexHome,tmpDir])fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const manifest={workspace,codexHome,tmpDir};
 const authority=(operation='EXECUTE_SLICE',a=activation,d=delivery)=>({specPath,current:{exitCode:0,output:{activationId:a,normalHandoff:{operation,slice:'slice-01',deliveryId:d}}}});
 const scope=(...args)=>nativeReceiptScope(manifest,authority(...args));
 return {manifest,authority,scope};
}
function envelope(scope) {
 return {handle:{format:'stnl-current-operation-handle-v1',specPath:scope.spec,
  operationId:opId,ownershipToken:token,filesystemContext:null},
  owner:{operationAttemptId:attemptId,ownershipToken:token,operation:scope.operation,
   slice:scope.slice,deliveryId:scope.deliveryId,originActivationId:scope.activationId},
  activationA0:scope.activationId,activationA1:scope.activationId===nextActivation?activation:nextActivation,phase:'working',nextAction:'reserve-dispatch'};
}
const exact=value=>Buffer.from('  '+JSON.stringify(value,null,3)+'\r\n\n');
const writer=raw=>(_exec,_args,opts)=>{fs.writeFileSync(opts.stdio[1],raw);return {status:0};};

test('native receipt preserves exact stdout, parses handle once, uses literal paths with spaces',t=>{
 const {scope}=fixture(t), input=scope(), value=envelope(input), raw=exact(value);
 const fake=(file,args,opts)=>{
  assert.equal(file,process.execPath);
  assert.deepEqual(args,[input.runtime,'begin','--spec-path',input.spec,'--slice',input.slice,
   '--expected-activation-id',input.activationId,'--operation',input.operation]);
  assert.equal(opts.cwd,input.workspace);
  return writer(raw)(file,args,opts);
 };
 const receipt=beginWithReceipt(input,fake);
 assert.deepEqual(fs.readFileSync(input.raw),raw);
 assert.deepEqual(JSON.parse(fs.readFileSync(input.handleFile,'utf8')),value.handle);
 assert.equal(receipt.rawSha256,sha256(raw));
 assert.deepEqual(readNativeReceipt(input),receipt);
 assert.equal(fs.statSync(input.raw).mode&0o077,0);
 assert.equal(fs.statSync(input.handleFile).mode&0o077,0);
});

test('actual CLI launch with a synthetic local runtime leaves stdout unmodified even with spaces',t=>{
 const {manifest,scope}=fixture(t), input=scope(), raw=exact(envelope(input));
 fs.mkdirSync(path.dirname(input.runtime),{recursive:true});
 fs.writeFileSync(input.runtime,`process.stdout.write(Buffer.from(${JSON.stringify(raw.toString('base64'))},'base64'));\n`);
 const script=fileURLToPath(new URL('../native-operation-receipt.mjs',import.meta.url));
 const result=spawnSync(process.execPath,[script,manifest.workspace,manifest.codexHome,manifest.tmpDir,input.spec,
  input.operation,input.slice,input.activationId,input.deliveryId,String(Date.now()+12000)],{cwd:manifest.workspace,
  env:{...process.env,TMPDIR:manifest.tmpDir,CODEX_HOME:manifest.codexHome},encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.deepEqual(JSON.parse(result.stdout),readNativeReceipt(input));
 assert.deepEqual(fs.readFileSync(input.raw),raw);
});

test('host-bound begin and normalize preserve exact authoritative arguments without model transcription',t=>{
 for(const mode of ['begin','normalize']){
  const {manifest,scope}=fixture(t),input=scope(),raw=exact(envelope(input));
  const argv=[mode,'--spec-path',input.spec,'--slice',input.slice,'--expected-activation-id',input.activationId,
   ...(mode==='begin'?['--operation',input.operation]:[])];
  fs.mkdirSync(path.dirname(input.runtime),{recursive:true});
  fs.writeFileSync(input.runtime,`if(JSON.stringify(process.argv.slice(2))!==${JSON.stringify(JSON.stringify(argv))})process.exit(1); process.stdout.write(Buffer.from(${JSON.stringify(raw.toString('base64'))},'base64'));\n`);
  const selected={...input,successor:mode==='normalize'},m={...manifest,deadline:Date.now()+20000};
  const file=stageNativeReceiptScope(m,selected);
  assert.equal(stageNativeReceiptScope(m,selected),file);
  const script=fileURLToPath(new URL('../native-operation-receipt.mjs',import.meta.url));
  const run=f=>spawnSync(process.execPath,[script,'--scope',f],{cwd:manifest.workspace,
   env:{...process.env,TMPDIR:manifest.tmpDir,CODEX_HOME:manifest.codexHome},encoding:'utf8'});
  const bytes=fs.readFileSync(file);
  fs.writeFileSync(file,bytes.toString().replace(activation,nextActivation));
  assert.match(run(file).stderr,/NATIVE_BEGIN_SCOPE_DIGEST_MISMATCH/);
  assert.equal(fs.existsSync(input.raw),false);
  fs.writeFileSync(file,bytes);
  const result=run(file);
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),readNativeReceipt(input));
  assert.deepEqual(fs.readFileSync(input.raw),raw);
  assert.match(run(file).stderr,/NATIVE_RECEIPT_EXISTS/);
 }
});

test('malformed, truncated and failed begin never execute a second begin',t=>{
 const {scope}=fixture(t);
 const options=[
  {operation:'EXECUTE_SLICE',bytes:Buffer.from('{not-json'),status:0},
  {operation:'APPLY_FINDINGS',bytes:Buffer.from('{"handle":'),status:0,activation:nextActivation},
  {operation:'VALIDATE_SLICE',bytes:Buffer.alloc(0),status:1,delivery:nextActivation},
 ];
 for(const c of options) {
  const input=scope(c.operation,c.activation,c.delivery);let calls=0;
  const fail=(file,argv,opts)=>{calls++;writer(c.bytes)(file,argv,opts);return{status:c.status};};
  assert.throws(()=>beginWithReceipt(input,fail));
  assert.throws(()=>beginWithReceipt(input,fail),/EEXIST|NATIVE_RECEIPT_EXISTS/);
  assert.equal(calls,1);
  assert.deepEqual(fs.readFileSync(input.raw),c.bytes);
  assert.equal(fs.existsSync(input.handleFile),false);
 }
});

test('receipt rejects wrong activation, delivery, operation and swapped handle',t=>{
 const {scope}=fixture(t), first=scope(), second=scope('VALIDATE_SLICE',nextActivation);
 const firstValue=envelope(first), secondValue=envelope(second);
 secondValue.handle.operationId='a3031219-7dce-4c10-abe5-84414848d05b';
 beginWithReceipt(first,writer(exact(firstValue)));
 beginWithReceipt(second,writer(exact(secondValue)));
 assert.notEqual(first.raw,second.raw);
 assert.match(second.runtime,/stnl-slice-quality-manager/u);
 assert.throws(()=>readNativeReceipt({...first,activationId:nextActivation}),/NATIVE_RECEIPT_SCOPE_MISMATCH/);
 assert.throws(()=>readNativeReceipt({...first,deliveryId:nextActivation}),/NATIVE_RECEIPT_SCOPE_MISMATCH/);
 assert.throws(()=>readNativeReceipt({...first,operation:'APPLY_FINDINGS'}),/NATIVE_RECEIPT_SCOPE_MISMATCH/);
 assert.throws(()=>readNativeReceipt({...first,handleFile:second.handleFile}),/NATIVE_RECEIPT_HANDLE_CHANGED/);
 assert.throws(()=>beginWithReceipt(first,()=>assert.fail('existing receipt must not repeat begin')),/NATIVE_RECEIPT_EXISTS/);
});

test('each receipt file refuses symlink and hardlink substitutions',t=>{
 const {scope}=fixture(t), input=scope();
 beginWithReceipt(input,writer(exact(envelope(input))));
 for(const file of [input.raw,input.handleFile]) {
  const twin=file+'.copy';
  fs.renameSync(file,twin);
  fs.symlinkSync(twin,file);
  assert.throws(()=>readNativeReceipt(input),/symlink|ELOOP/i);
  fs.unlinkSync(file);
  fs.linkSync(twin,file);
  assert.throws(()=>readNativeReceipt(input),/NATIVE_RECEIPT_FILE_INVALID/);
  fs.unlinkSync(file);
  fs.renameSync(twin,file);
 }
 assert.doesNotThrow(()=>readNativeReceipt(input));
});

test('expired or invalid begin deadline does not open files or invoke the runtime',t=>{
 const {scope}=fixture(t), input=scope();
 for(const deadline of [Date.now()-1,NaN,Infinity]) {
  assert.throws(()=>beginWithReceipt({...input,deadline},()=>assert.fail('deadline must refuse before spawn')),/NATIVE_BEGIN_DEADLINE/);
  assert.equal(fs.existsSync(input.raw),false);
  assert.equal(fs.existsSync(input.handleFile),false);
 }
 const deadline=Date.now()+12000, raw=exact(envelope(input));
 beginWithReceipt({...input,deadline},(file,argv,opts)=>{
  assert.ok(opts.timeout>0&&opts.timeout<=12000);
  return writer(raw)(file,argv,opts);
 });
});

test('scope admits only normalized authoritative operation identities and contained paths',t=>{
 const {authority,manifest}=fixture(t);
 for(const invalid of [authority('CLOSE'),authority('EXECUTE_SLICE','invalid'),authority('EXECUTE_SLICE',activation,'invalid')])
  assert.equal(nativeReceiptScope(manifest,invalid),null);
 const foreign={...authority(),specPath:manifest.tmpDir};
 assert.throws(()=>nativeReceiptScope(manifest,foreign),/path escapes owned root/);
 const harmless=authority();
 harmless.current.output.normalHandoff.slice='../slice-01';
 assert.equal(nativeReceiptScope(manifest,harmless),null);
});

test('canonical feature_spec file is accepted, but fake aliases and unchanged activation are not',t=>{
 const {scope}=fixture(t), input=scope(), value=envelope(input), second=scope('APPLY_FINDINGS',nextActivation), third=scope('VALIDATE_SLICE',activation,nextActivation);
 const authorityFile=path.join(input.spec,'feature_spec.md');
 fs.writeFileSync(authorityFile,'# Fixture\n');
 value.handle.specPath=authorityFile;
 assert.doesNotThrow(()=>beginWithReceipt(input,writer(exact(value))));
 const foreign=envelope(second);
 foreign.handle.specPath=path.join(input.spec,'another_spec.md');
 fs.writeFileSync(foreign.handle.specPath,'# Not the authority\n');
 assert.throws(()=>beginWithReceipt(second,writer(exact(foreign))),/NATIVE_RECEIPT_SCOPE_MISMATCH/);
 const stale=envelope(third);
 stale.activationA1=stale.activationA0;
 assert.throws(()=>beginWithReceipt(third,writer(exact(stale))),/NATIVE_RECEIPT_SCOPE_MISMATCH/);
});

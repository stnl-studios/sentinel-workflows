import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {confined,sha256,writeOnce} from './core.mjs';

const routes={
 EXECUTE_SLICE:'stnl-slice-executor',
 APPLY_FINDINGS:'stnl-slice-executor',
 VALIDATE_SLICE:'stnl-slice-quality-manager',
};
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
export function nativeReceiptScope(manifest,authority){
 const current=authority?.current?.output,h=current?.normalHandoff;
 if(authority?.current?.exitCode!==0||!Object.hasOwn(routes,h?.operation??'')||
    !id.test(current?.activationId??'')||!id.test(h?.deliveryId??'')||!/^slice-[0-9]{2,}$/u.test(h?.slice??''))return null;
 const spec=confined(manifest.workspace,authority.specPath);
 if(spec!==authority.specPath)throw Error('NATIVE_RECEIPT_SPEC_MISMATCH');
 const {operation,slice,deliveryId}=h,{activationId}=current;
 const stem='bench-native-'+activationId+'-'+deliveryId;
 return {operation,slice,deliveryId,activationId,spec,workspace:manifest.workspace,
  runtime:confined(manifest.codexHome,'skills/'+routes[operation]+'/runtime/execution-current-operation.mjs'),
  root:manifest.tmpDir,raw:confined(manifest.tmpDir,stem+'.raw'),handleFile:confined(manifest.tmpDir,stem+'.handle.json')};
}
function bytes(root,file){
 file=confined(root,file);
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
 try{
  const s=fs.fstatSync(fd),named=fs.lstatSync(file);
  if(!s.isFile()||s.nlink!==1||s.uid!==process.getuid()||s.mode&0o077||s.size<1||s.size>65536||s.dev!==named.dev||s.ino!==named.ino)throw Error('NATIVE_RECEIPT_FILE_INVALID');
  const b=Buffer.alloc(s.size+1);let n=0;
  while(n<b.length){const v=fs.readSync(fd,b,n,b.length-n,null);if(!v)break;n+=v;}
  const after=fs.fstatSync(fd),live=fs.lstatSync(file);
  if(n!==s.size||after.mtimeMs!==s.mtimeMs||after.ctimeMs!==s.ctimeMs||live.dev!==s.dev||live.ino!==s.ino||live.nlink!==1)throw Error('NATIVE_RECEIPT_FILE_CHANGED');
  return b.subarray(0,n);
 }finally{fs.closeSync(fd);}
}
function parse(scope,raw){
 const {owner,handle,activationA0,activationA1,phase,nextAction}=JSON.parse(raw);
 // Official begin may canonicalize a lifecycle directory to its authority file.
 const spec=handle?.specPath;
 let sameSpec=spec===scope.spec;
 if(!sameSpec&&spec===path.join(scope.spec,'feature_spec.md')){
  const exact=confined(scope.workspace,spec);
  sameSpec=exact===spec&&fs.lstatSync(exact).isFile();
 }
 if(!sameSpec||!id.test(activationA1??'')||activationA1===activationA0||activationA0!==scope.activationId||phase!=='working'||nextAction!=='reserve-dispatch'||
    owner?.operation!==scope.operation||owner?.slice!==scope.slice||owner?.deliveryId!==scope.deliveryId||
    owner?.originActivationId!==scope.activationId||handle?.format!=='stnl-current-operation-handle-v1'||
    !id.test(handle.operationId??'')||!id.test(handle.ownershipToken??'')||
    !id.test(owner.operationAttemptId??'')||handle.ownershipToken!==owner.ownershipToken)
  throw Error('NATIVE_RECEIPT_SCOPE_MISMATCH');
 const {operationRef,...reservationOwner}=owner;
 return {handle,owner:reservationOwner,operationRef};
}
export function readNativeReceiptBinding(scope){
 const raw=bytes(scope.root,scope.raw),{handle,owner,operationRef}=parse(scope,raw),stored=bytes(scope.root,scope.handleFile);
 if(!stored.equals(Buffer.from(JSON.stringify(handle,null,2)+'\n')))throw Error('NATIVE_RECEIPT_HANDLE_CHANGED');
 return {rawSha256:sha256(raw),handleFile:scope.handleFile,handle,owner,operationRef};
}
export function readNativeReceipt(scope){
 const {rawSha256,handleFile}=readNativeReceiptBinding(scope);
 return {rawSha256,handleFile};
}
const boundName=raw=>'bench-native-scope-'+sha256(raw)+'.json';
export function stageNativeReceiptScope(manifest,scope){
 const entry={workspace:manifest.workspace,codexHome:manifest.codexHome,tmpDir:manifest.tmpDir,
  spec:scope.spec,operation:scope.operation,slice:scope.slice,activationId:scope.activationId,
  deliveryId:scope.deliveryId,deadline:manifest.deadline,mode:scope.successor?'normalize':'begin'};
 const raw=Buffer.from(JSON.stringify(entry,null,2)+'\n');
 const file=confined(manifest.tmpDir,boundName(raw));
 try{writeOnce(file,entry);}
 catch(error){if(error.code!=='EEXIST'||!bytes(manifest.tmpDir,file).equals(raw))throw error;}
 return file;
}
function receiptCliScope(argv){
 let args=argv;
 if(argv.length===2&&argv[0]==='--scope'){
  const root=fs.realpathSync(process.env.TMPDIR),file=argv[1],raw=bytes(root,file);
  if(file!==path.join(root,boundName(raw)))throw Error('NATIVE_BEGIN_SCOPE_DIGEST_MISMATCH');
  const d=JSON.parse(raw);
  args=[d.workspace,d.codexHome,d.tmpDir,d.spec,d.operation,d.slice,d.activationId,d.deliveryId,String(d.deadline),d.mode];
 }
 const [workspace,codexHome,tmpDir,spec,operation,slice,activationId,deliveryId,deadline,mode='begin']=args;
 if(![9,10].includes(args.length)||!['begin','normalize'].includes(mode)||!/^\d{13}$/u.test(deadline??'')||fs.realpathSync(process.cwd())!==workspace||fs.realpathSync(tmpDir)!==tmpDir||
   fs.realpathSync(process.env.TMPDIR)!==tmpDir||fs.realpathSync(process.env.CODEX_HOME)!==codexHome)
  throw Error('NATIVE_BEGIN_ENVIRONMENT_MISMATCH');
 const scope=nativeReceiptScope({workspace,codexHome,tmpDir},{specPath:spec,current:{exitCode:0,output:{activationId,normalHandoff:{operation,slice,deliveryId}}}});
 if(!scope)throw Error('NATIVE_BEGIN_SCOPE_INVALID');
 return {...scope,successor:mode==='normalize',deadline:Number(deadline)};
}
export function readNativeSuccessor(scope,authority,index){
 const expected=authority.current.output.deliveries?.find(row=>row.deliveryId===scope.deliveryId);
 if(!index?.successor)return null;
 const next=index.successor;
 if(index.format!=='stnl-evidence-inspection-v1'||index.selection!=='index'||
    index.activationId!==scope.activationId||index.deliveryId!==scope.deliveryId||index.slice!==scope.slice||
    !/^sha256:[a-f0-9]{64}$/u.test(index.evidenceSha256??'')||index.evidenceSha256!==expected?.evidenceSha256||
    next.operation!==scope.operation||!id.test(next.operationAttemptId??'')||!id.test(next.episodeId??'')||
    index.records?.filter(r=>r.kind==='rejection'&&r.operationAttemptId===next.operationAttemptId&&r.origin?.operation===scope.operation).length!==1)
  throw Error('NATIVE_SUCCESSOR_BINDING_MISMATCH');
 return next;
}
// Consume a settled predecessor, not its entire episode. Its current identity
// is authenticated by inspect-evidence and rechecked immediately before dispatch.
export function assertFreshNativeSuccessor(retry,history=[]){
 const fields=['episodeId','operationAttemptId','deliveryId','operation','slice'];
 if(fields.some(key=>typeof retry?.[key]!=='string'||!retry[key]))throw Error('NATIVE_SUCCESSOR_IDENTITY_MISSING');
 if(history.some(row=>row.action==='NORMALIZE_REJECTED_OWNER'&&
    (row.event==='successor-reserved'||row.event==='dispatched')&&
    fields.every(key=>retry[key]===row[key])))
  throw Object.assign(Error('NATIVE_SUCCESSOR_ALREADY_ATTEMPTED'),{operation:retry.operation});
}
export function beginWithReceipt(scope,spawn=spawnSync){
 const remaining=scope.deadline==null?60000:scope.deadline-Date.now();
 if(!Number.isFinite(remaining)||remaining<=0)throw Error('NATIVE_BEGIN_DEADLINE');
 // Refuse duplicate begin even if a prior call did not return a verifiable handle.
 if(fs.existsSync(scope.handleFile))throw Error('NATIVE_RECEIPT_EXISTS');
 const fd=fs.openSync(scope.raw,'wx',0o600);
 try{
  const args=[scope.runtime,scope.successor?'normalize':'begin','--spec-path',scope.spec,'--slice',scope.slice,
   '--expected-activation-id',scope.activationId,...(scope.successor?[]:['--operation',scope.operation])];
  const r=spawn(process.execPath,args,
   {cwd:scope.workspace,stdio:['ignore',fd,'inherit'],timeout:Math.min(60000,remaining)});
  fs.fsyncSync(fd);
  if(r.error||r.status!==0)throw Error('NATIVE_BEGIN_REFUSED');
 }finally{fs.closeSync(fd);}
 const raw=bytes(scope.root,scope.raw),{handle}=parse(scope,raw);
 writeOnce(scope.handleFile,handle);
 return readNativeReceipt(scope);
}

if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 try{
  process.stdout.write(JSON.stringify(beginWithReceipt(receiptCliScope(process.argv.slice(2))))+'\n');
 }catch(error){process.stderr.write(error.message+'\n');process.exitCode=1;}
}

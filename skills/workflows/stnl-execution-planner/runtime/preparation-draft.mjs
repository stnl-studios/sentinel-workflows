#!/usr/bin/env node
// Editable documentary source and exact-byte approval. Neither is execution authority.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {assertPreparationCandidate,preparePlanCandidate} from './prepare-plan-candidate.mjs';
import {inspectCurrentExecution,inspectCurrentDocumentaryAuthority} from './execution-current-reader.mjs';
import {canonicalPreparationInventory} from './execution-preparation-current.mjs';
import {serializePlanPathClaims} from './serialize-plan-paths.mjs';
import {resolveCurrentExecutionContext} from './execution-workspace.mjs';
import {portablePlanApprovalBytes,verifyPortablePlanApproval,verifyPortablePlanSource} from './portable-plan-approval.mjs';
import {seedStageHash,verifyDraftStageLink,initialDraftBinding,specDraftClaimPath,initialMetadata,captureExecutionTree,readOwnedFile,readBoundedOwnedFile,listBoundedDirectory,writeNew,parseStrictJson,withExecutionPublicationLock,assertNoPendingExecutionPublication,syncLockParent,preparationRegistryPath,validatePreparationRegistry,persistAllocation} from './execution-publication.mjs';
const artifact=name=>/^(?:plan|tasks)\.md$|^(?:plans|tasks)\/slice-[0-9]{2,}\.md$/u.test(name);
const hash=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
const fail=(message)=>{throw Object.assign(new Error(message),{code:'STALE_APPROVAL'});};
const identity=stat=>({dev:String(stat.dev),ino:String(stat.ino)});
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const draftPath=owned=>path.join(path.dirname(owned.workspace.authorityPath),path.parse(owned.workspace.authorityPath).name+'-planning',path.basename(owned.root));
const legacyDraftPath=owned=>path.join(path.dirname(owned.workspace.authorityPath),path.parse(owned.workspace.authorityPath).name+'-planning-draft-'+path.basename(owned.root));
const json=value=>Buffer.from(JSON.stringify(value)+'\n');
const specLayout='spec-root-v1',executionLayout='execution-root-v1';
const canonicalLayout=layout=>[specLayout,executionLayout].includes(layout);
const specDraftRoot=owned=>path.dirname(owned.workspace.authorityPath);
const reservedDraftEntries=['plan.md','tasks.md','plans','tasks'];
const lstatMaybe=file=>fs.lstat(file).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
function specClaimPath(owned){
 return specDraftClaimPath(owned.root,owned.workspace.authorityPath);
}
async function specClaim(owned,{create=false,limits}={}){
 const root=specDraftRoot(owned),file=specClaimPath(owned),parent=path.dirname(file);
 if(root===owned.marker.filesystemContext.productRoot)fail('Give this SPEC its own directory before creating Plan and Tasks');
 const physical=await directoryIdentity(parent);
 const expected={format:'stnl-spec-draft-directory-v1',specPath:owned.marker.specPath,draftIdentity:await directoryIdentity(root)};
 const bytes=json(expected),prefix=path.basename(file)+'.claim-stage-'+path.basename(owned.root)+'-';
 const cleanStage=async target=>{
  const item=await lstatMaybe(target);
  if(!item)return;
  if(!item.isFile()||!equal(physical,await directoryIdentity(parent)))fail('Unsafe SPEC directory claim stage');
  const published=await lstatMaybe(file);
  if(item.nlink===2&&published?.nlink===2&&equal(identity(item),identity(published))){
   await verifyDraftStageLink(target,file,bytes);
  }else{
   const observed=await readOwnedFile(target);
   if(!observed.bytes.equals(bytes.subarray(0,observed.bytes.length)))fail('Unknown SPEC directory claim stage');
  }
  if(!equal(physical,await directoryIdentity(parent))||!equal(identity(item),identity(await fs.lstat(target))))
   fail('SPEC directory claim stage changed');
  await fs.unlink(target);
 };
 if(create){
  for(const name of await fs.readdir(parent))if(name.startsWith(prefix)&&/^[a-f0-9-]{36}$/u.test(name.slice(prefix.length)))await cleanStage(path.join(parent,name));
  if(!await lstatMaybe(file)){
   const stage=path.join(parent,prefix+randomUUID());
   try{
    await writeNew(stage,bytes);
    if(!equal(physical,await directoryIdentity(parent)))fail('SPEC directory claim parent changed');
    try{await fs.link(stage,file);}catch(error){if(error.code!=='EEXIST')throw error;}
   }finally{await cleanStage(stage);}
   await syncLockParent(parent);
  }
 }
 if(!equal(parseStrictJson((await readPreviewFile(file,limits)).bytes.toString('utf8')),expected))fail('Plan and Tasks directory is already bound to another SPEC or was replaced');
 return expected.draftIdentity;
}
async function canonicalArtifacts(root,limits){
 const owner=await directoryIdentity(root),files=new Map();
 const names=limits?(await listBoundedDirectory(root,limits.maxEntries)).map(entry=>entry.name):await fs.readdir(root);
 if(names.some(name=>reservedDraftEntries.includes(name.toLowerCase())&&!reservedDraftEntries.includes(name)))fail('Case-conflicting reserved draft entry');
 for(const name of ['plan.md','tasks.md']){
  const file=path.join(root,name);
  if(await lstatMaybe(file))files.set(name,(await readPreviewFile(file,limits)).bytes);
 }
 for(const name of ['plans','tasks']){
  const directory=path.join(root,name);
  if(!await lstatMaybe(directory))continue;
  const tree=await captureExecutionTree(directory,limits);
  if(!tree)fail('Detailed draft directory changed');
  for(const item of tree.files){
   const entry=name+'/'+item.path;
   if(item.type!=='file'||!artifact(entry))fail('Foreign content inside a reserved draft directory');
   files.set(entry,(await readPreviewFile(path.join(root,entry),limits)).bytes);
  }
 }
 if(!equal(owner,await directoryIdentity(root)))fail('Draft root changed');
 return files;
}
const editableArtifacts=(binding,limits)=>binding.layout===specLayout?canonicalArtifacts(binding.draftRoot,limits):artifactsAt(binding.draftRoot,{limits,execution:binding.layout===executionLayout});
async function matchesPublishedSet(owned,entries){
 if(owned.marker.operation!=='REPLAN'||owned.marker.expectedActivationId===null)return false;
 // The registered replacement allocator already validates the current
 // predecessor (including explicit completed-revalidation cases). Read only
 // files bound to that physical source, not the ordinary stale-work reader.
 const source=new Map(owned.marker.source.files.filter(x=>x.type==='file').map(x=>[x.path,x.sha256]));
 const readSource=async name=>{
  const file=await readOwnedFile(path.join(owned.marker.executionRoot,name));
  if(source.get(name)!==hash(file.bytes))fail('Registered preparation predecessor changed');
  return file.bytes;
 };
 const activation=parseStrictJson((await readSource('activation.json')).toString('utf8'));
 const snapshot=await readSource('approved-preparation.json');
 if(activation.activationId!==owned.marker.expectedActivationId||activation.approvedSnapshotSha256!==hash(snapshot))return false;
 const installed=parseStrictJson(snapshot.toString('utf8'));
 if(!Array.isArray(installed.reviewedArtifacts))return false;
 const reviewed=new Map(installed.reviewedArtifacts.map(entry=>[entry.path,entry.sha256]));
 const files=new Map(entries.map(entry=>[entry.path,entry.sha256]));
 const required=new Map([...source].filter(([name])=>artifact(name)));
 for(const [name,sha] of reviewed)if(artifact(name))required.set(name,sha);
 return files.size===entries.length&&files.size===required.size&&reviewed.has('plan.md')&&reviewed.has('tasks.md')&&
  [...required].every(([name,sha])=>files.get(name)===sha);
}
async function hasRetiredLegacyDraft(owned,root,name){
 const allocationPattern=/^stnl-preparation-[A-Za-z0-9]+$/u;
 const specName=path.parse(owned.marker.specPath).name,wrapper=specName+'-planning';
 const controls=path.dirname(owned.root)+'-drafts';
 let locations=[];
 if(name===wrapper){
  const container=path.join(root,name);await directoryIdentity(container);
  locations=(await fs.readdir(container)).filter(x=>allocationPattern.test(x))
   .map(x=>({draft:path.join(container,x),controls:path.join(controls,x+'.draft'),allocation:x}));
 }else if(name.startsWith(specName+'-planning-draft-')){
  const allocation=name.slice((specName+'-planning-draft-').length);
  if(allocationPattern.test(allocation))locations=[{draft:path.join(root,name),controls:path.join(root,name),allocation}];
 }
 if(!locations.length)return false;
 for(const location of locations){
  const prior=path.join(path.dirname(owned.root),location.allocation);
  if(await lstatMaybe(prior)||await lstatMaybe(prior+'.owner.json'))return false;
  if(!await lstatMaybe(location.controls+'.owner.json')||!await lstatMaybe(location.controls+'.capture.json')||!await lstatMaybe(location.controls+'.approval.json'))return false;
  const binding=await read(location.controls+'.owner.json'),captureBytes=(await readOwnedFile(location.controls+'.capture.json')).bytes;
  const captured=parseStrictJson(captureBytes.toString('utf8')),approval=await read(location.controls+'.approval.json');
  if(binding.layout!==undefined||binding.format!=='stnl-editable-draft-v1'||binding.initializing||
     binding.specPath!==owned.marker.specPath||binding.draftRoot!==location.draft||
     binding.candidateExecutionRoot!==prior||!equal(binding.draftIdentity,await directoryIdentity(location.draft))||
     captured.format!=='stnl-draft-capture-v1'||captured.draftRoot!==binding.draftRoot||
     captured.specPath!==binding.specPath||captured.candidateExecutionRoot!==prior||
     !equal(captured.draftIdentity,binding.draftIdentity)||
     !equal(captured.artifacts,manifest(await artifactsAt(location.draft)))||
     approval.format!=='stnl-user-draft-approval-v1'||approval.captureSha256!==hash(captureBytes))return false;
 }
 return true;
}
async function hasApprovedCanonicalPredecessor(owned,controls,root){
 await assertNoPendingExecutionPublication(owned.workspace);
 const registry=validatePreparationRegistry(await read(await preparationRegistryPath(owned.workspace)),owned.workspace);
 const present=sourceManifest(await canonicalArtifacts(root));
 if(!present.length)return false;
 const names=await fs.readdir(controls), consumed=[];
 for(const name of names.filter(name=>/^stnl-preparation-[A-Za-z0-9]+\.draft\.owner\.json$/u.test(name))){
  const binding=await read(path.join(controls,name));
  if(binding.layout===specLayout&&binding.format==='stnl-editable-draft-v1'&&binding.specPath===owned.marker.specPath&&
    binding.draftRoot===root&&binding.rollbackPredecessor)consumed.push(binding.rollbackPredecessor);
 }
 for(const name of names){
  const match=/^(stnl-preparation-[A-Za-z0-9]+)\.draft\.owner\.json$/u.exec(name);
  if(!match)continue;
  const candidate=path.join(path.dirname(owned.root),match[1]);
  if(candidate===owned.root||registry.allocations.some(item=>item.candidate===candidate)||await lstatMaybe(candidate)||await lstatMaybe(candidate+'.owner.json'))continue;
  const base=path.join(controls,match[1]+'.draft');
  if(!await lstatMaybe(base+'.capture.json')||!await lstatMaybe(base+'.approval.json'))continue;
  const binding=await read(base+'.owner.json');
  if(binding.format!=='stnl-editable-draft-v1'||binding.initializing||binding.layout!==specLayout||
    binding.specPath!==owned.marker.specPath||binding.candidateExecutionRoot!==candidate||
    binding.draftRoot!==root||!equal(binding.draftIdentity,await directoryIdentity(root)))continue;
  const bytes=(await readOwnedFile(base+'.capture.json')).bytes;
  const prior=parseStrictJson(bytes.toString('utf8')),approval=await read(base+'.approval.json');
  if(prior.format==='stnl-draft-capture-v1'&&prior.layout===specLayout&&prior.specPath===binding.specPath&&
    prior.candidateExecutionRoot===candidate&&prior.draftRoot===root&&
    equal(prior.draftIdentity,binding.draftIdentity)&&equal(prior.sourceArtifacts,present)&&Array.isArray(prior.artifacts)&&
    equal(approval,{format:'stnl-user-draft-approval-v1',captureSha256:hash(bytes)})){
   if(await matchesPublishedSet(owned,prior.artifacts))return {published:true};
   // Physical absence alone does not establish rollback. Require a receipt
   // from the actual retired publisher, the same source and the same basis.
   const receiptPath=base+'.rollback.json';
   const link={candidate,captureSha256:hash(bytes)};
   if(consumed.some(entry=>equal(entry,link))||!await lstatMaybe(receiptPath))continue;
   const receipt={format:'stnl-canonical-draft-rollback-v1',candidate,specPath:owned.marker.specPath,
     operation:owned.marker.operation,activation:owned.marker.expectedActivationId,
     sourceSha256:hash(Buffer.from(JSON.stringify(owned.marker.source))),
     revalidationBasisSha256:owned.marker.revalidationBasisSha256??null,captureSha256:hash(bytes)};
   if(!equal(await read(receiptPath),receipt)||!equal(await captureExecutionTree(owned.marker.executionRoot),owned.marker.source))continue;
   if(owned.marker.operation==='PLAN'&&(await inspectCurrentExecution(owned.marker.specPath)).requirementsAuthority!==prior.requirementsAuthority)continue;
   return {rollback:prior,link};
  }
 }
 return false;
}
async function restoreInitialDraftIds(owned,retiredCapture){
 if(!retiredCapture||owned.marker.operation!=='PLAN')return;
 // Only identity metadata from the exact retired review is portable inside
 // this workspace. The new allocation has no capture, approval or execution.
 const ids={...owned.marker.deliveryIds}, artifacts=new Map(retiredCapture.artifacts.map(a=>[a.path,a]));
 for(const [name,entry] of artifacts)if(/^plans\/slice-[0-9]{2,}\.md$/u.test(name)){
  const leaf=path.basename(name),task=artifacts.get('tasks/'+leaf),idPattern=/^- Delivery ID: ([a-f0-9-]{36})$/mu;
  const id=entry.utf8.match(idPattern)?.[1];
  if(!id||!task||task.utf8.match(idPattern)?.[1]!==id||
    hash(Buffer.from(entry.utf8))!==entry.sha256||hash(Buffer.from(task.utf8))!==task.sha256||
    (ids[leaf]&&ids[leaf]!==id))fail('Retired Initial delivery identity differs');
  ids[leaf]=id;
 }
 if(!equal(ids,owned.marker.deliveryIds))await persistAllocation(owned.root+'.owner.json',{...owned.marker,deliveryIds:ids});
 await syncLockParent(path.dirname(owned.root));
}
export async function preparationDraftPaths(options){
 const {workspace}=await resolveCurrentExecutionContext(options.specPath,{filesystemContext:options.filesystemContext??null,limits:options.limits});
 const candidateRoot=await fs.realpath(options.candidateExecutionRoot);
 const legacy=path.join(path.dirname(workspace.authorityPath),path.parse(workspace.authorityPath).name+'-planning-draft-'+path.basename(candidateRoot));
 // Read existing approvals in place. New controls live with their technical allocation.
 const legacyExists=await fs.lstat(legacy+'.owner.json').then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
 const base=legacyExists?legacy:path.join(path.dirname(candidateRoot)+'-drafts',path.basename(candidateRoot)+'.draft');
 return {binding:base+'.owner.json',capture:base+'.capture.json',approval:base+'.approval.json'};
}
const linkPath=async options=>(await preparationDraftPaths(options)).binding;
const capturePath=async options=>(await preparationDraftPaths(options)).capture;
const approvalPath=async options=>(await preparationDraftPaths(options)).approval;
async function read(file){return parseStrictJson((await readOwnedFile(file)).bytes.toString('utf8'));}
const readPreviewFile=(file,limits)=>limits?readBoundedOwnedFile(file,limits.maxBytes):readOwnedFile(file);
async function artifactsAt(root,{technical=false,limits,execution=false}={}) {
 const tree=await captureExecutionTree(root,limits);if(!tree)fail('Draft is absent');
 const files=new Map();
 for(const entry of tree.files){
  if(entry.type==='directory'){if(!['plans','tasks',...(technical?['evidence']:[])].includes(entry.path))fail('Foreign draft directory');continue;}
  if(execution&&initialMetadata(entry))continue;
  if(!artifact(entry.path)){if(technical)continue;fail('Foreign draft artifact');}
  files.set(entry.path,(await readPreviewFile(path.join(root,entry.path),limits)).bytes);
 }
 return files;
}
const sourceManifest=files=>manifest(files).map(({path,sha256})=>({path,sha256}));
const manifest=files=>[...files].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([name,bytes])=>({path:name,sha256:hash(bytes),utf8:bytes.toString('utf8')}));
async function directoryIdentity(directory){
 let cursor=path.parse(directory).root;
 for(const segment of directory.slice(cursor.length).split(path.sep).filter(Boolean)){
  cursor=path.join(cursor,segment);const stat=await fs.lstat(cursor);
  if(!stat.isDirectory()||stat.isSymbolicLink())fail('Unsafe draft directory');
 }
 return identity(await fs.lstat(directory));
}
function writeScratch(owned,paths){
 return {directory:path.dirname(paths.binding),prefix:path.basename(owned.root)+'.draft-write-'};
}
async function clearWriteScratch({directory,prefix},knownBytes,{allowPending=false}={}){
 const owner=await directoryIdentity(directory);
 for(const name of await fs.readdir(directory)){
  if(!name.startsWith(prefix))continue;
  const match=/^([a-f0-9]{64})-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.exec(name.slice(prefix.length));
  if(!match)continue;
  const target=path.join(directory,name),entry=await readOwnedFile(target);
  if(!knownBytes.some(full=>hash(full).slice(7)===match[1]&&entry.bytes.equals(full.subarray(0,entry.bytes.length)))){
   if(allowPending)continue;fail('Unknown draft scratch content; preserve it for inspection');
  }
  if(!equal(owner,await directoryIdentity(directory))||!equal(entry.identity,identity(await fs.lstat(target))))
   fail('Draft scratch changed; preserve it for inspection');
  await fs.unlink(target);
 }
}
async function removeInitStage(scratch,root,source,name){
 const prefix=scratch.prefix.replace('.draft-write-','.init-write-');
 const stageHash=seedStageHash(name,prefix);
 if(!stageHash)return;
 const parent=await directoryIdentity(scratch.directory),file=path.join(scratch.directory,name),item=await lstatMaybe(file);
 if(!item)return;
 const candidates=[...source].filter(([,bytes])=>hash(bytes).slice(7)===stageHash);
 if(!item.isFile()||!candidates.length)fail('Unrecognized draft initialization staging file');
 if(item.nlink===2){
  const targets=await Promise.all(candidates.map(async ([relative])=>{
   const pathName=path.join(root,relative);if(!await lstatMaybe(pathName))return null;
   await directoryIdentity(path.dirname(pathName));return fs.lstat(pathName);
  }));
  const index=targets.findIndex(target=>target?.isFile()&&target.nlink===2&&equal(identity(target),identity(item)));
  if(index<0)fail('Draft initialization stage has a foreign hardlink');
  const [relative,bytes]=candidates[index];
  await verifyDraftStageLink(file,path.join(root,relative),bytes);
 }else{
  const owned=await readOwnedFile(file);
  if(!candidates.some(([,bytes])=>owned.bytes.equals(bytes.subarray(0,owned.bytes.length))))fail('Unknown draft initialization staging bytes');
 }
 if(!equal(parent,await directoryIdentity(scratch.directory))||!equal(identity(item),identity(await fs.lstat(file))))
  fail('Draft initialization staging changed');
 await fs.unlink(file);
}
async function seedMissingDraftFile(binding,scratch,source,name,bytes){
 const stageName=scratch.prefix.replace('.draft-write-','.init-write-')+hash(bytes).slice(7)+'-'+randomUUID();
 const stage=path.join(scratch.directory,stageName),target=path.join(binding.draftRoot,name);
 const parent=path.dirname(target),parentIdentity=await directoryIdentity(parent),stageParent=await directoryIdentity(scratch.directory);
 try{
  await writeNew(stage,bytes,0o644);
  if(!equal(stageParent,await directoryIdentity(scratch.directory))||!equal(parentIdentity,await directoryIdentity(parent))||
    !equal(binding.draftIdentity,await directoryIdentity(binding.draftRoot)))fail('Draft initialization destination changed');
  await fs.link(stage,target);
 }finally{await removeInitStage(scratch,binding.draftRoot,source,stageName);}
}
async function hasCanonicalHistory(owned,controls){
 if(!await lstatMaybe(controls))return false;
 await directoryIdentity(controls);
 for(const name of await fs.readdir(controls)){
  if(!/^stnl-preparation-[A-Za-z0-9]+\.draft\.owner\.json$/u.test(name))continue;
  const owner=await read(path.join(controls,name));
  if(owner.layout===specLayout&&owner.specPath===owned.marker.specPath)return true;
 }
 return false;
}
async function copy(files,root,scratch,{editableSource=null}={}){
 const owner=await directoryIdentity(root),staging=await directoryIdentity(scratch.directory);
 for(const [name,bytes] of files){
  const target=path.join(root,name),directory=path.dirname(target);
  if(directory!==root){try{await fs.mkdir(directory);}catch(error){if(error.code!=='EEXIST')throw error;}}
  const parent=await directoryIdentity(directory);
  if(!equal(owner,await directoryIdentity(root)))fail('Draft root changed');
  const previous=await lstatMaybe(target),observed=previous?await readOwnedFile(target):null;
  const expected=editableSource?.get(name);
  if(editableSource&&(observed?!expected?.equals(observed.bytes):expected!==undefined))fail('Editable draft changed during capture writeback');
  const temporary=path.join(scratch.directory,scratch.prefix+hash(bytes).slice(7)+'-'+randomUUID());
  const staged=await writeNew(temporary,bytes,0o644);
  try{
   if(!equal(owner,await directoryIdentity(root))||!equal(parent,await directoryIdentity(directory))||
      !equal(staging,await directoryIdentity(scratch.directory)))fail('Draft destination changed');
   const current=await lstatMaybe(target);
   if(previous?!current||!equal(identity(previous),identity(current)):current!==null)fail('Draft target changed');
   if(editableSource&&current&&!(await readOwnedFile(target)).bytes.equals(expected))fail('Editable draft changed during capture writeback');
   // Rename never follows or writes through a destination symlink/hardlink.
   await fs.rename(temporary,target);
   if(!equal(parent,await directoryIdentity(directory))||!(await readOwnedFile(target)).bytes.equals(bytes))fail('Draft copy changed');
  }finally{
   const left=await lstatMaybe(temporary);
   if(left&&equal(staging,await directoryIdentity(scratch.directory))&&equal(staged.identity,identity(left)))await fs.unlink(temporary);
  }
 }
}
async function draftBinding(owned,{allowInitializing=false,limits}={}){
 const link=await linkPath({specPath:owned.marker.specPath,candidateExecutionRoot:owned.root,limits});
 const binding=parseStrictJson((await readPreviewFile(link,limits)).bytes.toString('utf8'));
 const keys=['format','draftRoot','draftIdentity','candidateExecutionRoot','specPath',...(binding.initializing===true?['initializing']:[]),...(canonicalLayout(binding.layout)?['layout',...(binding.rollbackPredecessor?['rollbackPredecessor']:[]),...(binding.resumeDecisionSha256?['resumeDecisionSha256']:[])]:[])];
 if(binding.resumeDecisionSha256!==undefined&&(!/^sha256:[a-f0-9]{64}$/u.test(binding.resumeDecisionSha256)||binding.rollbackPredecessor||binding.initializing||owned.marker.operation!=='PLAN'))fail('Invalid canonical recovery binding');
 if(binding.initializing===true&&!allowInitializing)fail('Draft initialization is incomplete; retry create before editing or capture');
 if(!equal(Object.keys(binding).sort(),keys.sort())||binding.format!=='stnl-editable-draft-v1'
  ||binding.draftRoot!==(binding.layout===executionLayout?owned.workspace.executionRoot:binding.layout===specLayout?specDraftRoot(owned):((await linkPath({specPath:owned.marker.specPath,candidateExecutionRoot:owned.root,limits})).endsWith('.draft.owner.json')?draftPath(owned):legacyDraftPath(owned)))||binding.candidateExecutionRoot!==owned.root||binding.specPath!==owned.marker.specPath
  ||!equal(binding.draftIdentity,await directoryIdentity(binding.draftRoot)))fail('Draft allocation or physical identity differs');
 if(canonicalLayout(binding.layout))await specClaim(owned,{limits});
 return binding;
}
// Cross-checkout recovery deliberately starts without execution authority. It
// identifies the canonical authored bytes, not an old PASS or a user decision.
async function inspectCanonicalDraftRecoveryInternal({specPath,filesystemContext=null},checkLocalOwner){
 const {workspace,context}=await resolveCurrentExecutionContext(specPath,{filesystemContext});
 const root=path.dirname(workspace.authorityPath),relative=path.relative(context.productRoot,workspace.authorityPath);
 if(root===context.productRoot||path.isAbsolute(relative)||relative==='..'||relative.startsWith('..'+path.sep))
  fail('Recovery requires a dedicated SPEC directory inside the project');
 const knownSpecNames=/^(?:feature_spec|spec|requirements)(?:[-_][0-9]+)?\.md$/iu;
 const names=await fs.readdir(root);
 if(names.some(name=>knownSpecNames.test(name)&&name!==path.basename(workspace.authorityPath)))
  fail('Multiple SPEC documents share the recovery directory');
 const current=await inspectCurrentExecution(workspace.authorityPath);
 if(current.state!=='NO_EXECUTION'||await lstatMaybe(workspace.executionRoot)&&!(checkLocalOwner&&current.executionDraft))
  fail('Existing execution requires the current continuation path');
 if(checkLocalOwner){
  const registryPath=await preparationRegistryPath(workspace);
  if(await lstatMaybe(registryPath)){
   const registry=validatePreparationRegistry(await read(registryPath),workspace);
   if(registry.allocations.length>1)fail('Multiple local preparations exist; use their existing continuation');
   const local=registry.allocations[0];
   if(local){
    const owned=await assertPreparationCandidate(local.candidate,workspace.authorityPath,{filesystemContext});
    const options={specPath:workspace.authorityPath,candidateExecutionRoot:owned.root,filesystemContext};
    const paths=await preparationDraftPaths(options);
    if(await lstatMaybe(paths.binding)){
     const binding=await draftBinding(owned,{allowInitializing:true});
     if(!binding.resumeDecisionSha256){
      const status=await lstatMaybe(paths.approval)?'REVIEW_EXISTING_LOCAL_DRAFT':
        await lstatMaybe(paths.capture)?'APPROVE_EXISTING_LOCAL_CAPTURE':'CONTINUE_EXISTING_LOCAL_DRAFT';
      return {status,candidateExecutionRoot:owned.root,executionAuthority:false};
     }
    }
   }
  }
 }
 if(current.executionDraft)fail('Registered execution draft must resume its own local binding');
 const files=await canonicalArtifacts(root);
 const expected=files.has('plan.md')?canonicalPreparationInventory(files.get('plan.md')):['plan.md','tasks.md'];
 const missing=expected.filter(name=>!files.has(name));
 if(missing.length)throw Object.assign(new Error('Missing canonical inputs: '+missing.join(', ')),
  {code:'CANONICAL_INPUT_MISSING',missing});
 if(files.size!==expected.length)fail('Canonical Plan/Task inventory does not match the serial plan');
 const documentaryIds={};
 for(const name of expected.filter(name=>name.startsWith('plans/'))){
  const leaf=name.slice(6),values=[name,'tasks/'+leaf].flatMap(file=>[...files.get(file).toString('utf8').matchAll(/^- Delivery ID: ([^\r\n]+)$/gmu)].map(match=>match[1]));
  const ids=[...new Set(values.filter(value=>value!=='runtime'))];
  if(values.length>2||ids.length>1||ids.some(id=>!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(id))
    ||ids.some(id=>Object.values(documentaryIds).includes(id)))fail('Canonical delivery identities disagree or are duplicated');
  if(ids.length)documentaryIds[leaf]=ids[0];
 }
 const authoredArtifacts=sourceManifest(files),requirementsAuthority=current.requirementsAuthority;
 const final=await inspectCurrentExecution(workspace.authorityPath);
 if(final.state!=='NO_EXECUTION'||final.requirementsAuthority!==requirementsAuthority
   ||!equal(authoredArtifacts,sourceManifest(await canonicalArtifacts(root))))
  fail('Canonical inputs changed during inspection');
 const basis={format:'stnl-canonical-draft-recovery-v1',specPath:relative.split(path.sep).join('/'),
  requirementsAuthority,authoredArtifacts};
 return {status:'CANONICAL_DRAFT_RECOVERY',...basis,documentaryIds,decisionSha256:hash(json(basis)),
  historicalApproval:'unverified',formalStatus:'not-established',executionAuthority:false};
}
export const inspectCanonicalDraftRecovery=options=>inspectCanonicalDraftRecoveryInternal(options,true);
function portabilityScope(repositoryId,source){
 return {repositoryId,specPath:source.specPath,requirementsAuthority:source.requirementsAuthority,
  authoredArtifacts:source.authoredArtifacts};
}
// Export only a reviewable statement. No key generation, signing, or upload.
export async function exportPortableDraftApproval(options){
 const owned=await assertPreparationCandidate(options.candidateExecutionRoot,options.specPath,options);
 return withExecutionPublicationLock(owned.workspace,async()=>{
  const capture=await assertPreparationDraftApproval(options,{required:true});
  const {bytes}=await readOwnedFile(capture.snapshotPath);
  if(hash(bytes)!==capture.captureSha256)fail('Approved capture changed during export');
  const captured=parseStrictJson(bytes.toString('utf8'));
  if(captured.layout!==specLayout||owned.marker.operation!=='PLAN')fail('Only the canonical Initial capture can be exported');
  const inspected=await inspectCanonicalDraftRecoveryInternal(options,false);
  if(!equal(captured.sourceArtifacts,inspected.authoredArtifacts)||captured.requirementsAuthority!==inspected.requirementsAuthority)
   fail('Canonical inputs changed since the original approved capture');
  const artifacts=new Map(captured.artifacts.map(item=>[item.path,item]));
  const ids={};
  for(const entry of captured.artifacts)if(entry.path.startsWith('plans/')){
   const leaf=entry.path.slice(6),task=artifacts.get('tasks/'+leaf),idPattern=/^- Delivery ID: ([a-f0-9-]{36})$/mu;
   const id=entry.utf8.match(idPattern)?.[1];
   if(!id||task?.utf8.match(idPattern)?.[1]!==id||owned.marker.deliveryIds[leaf]!==id)
    fail('Reviewed delivery identity differs from the original allocation');
   ids[leaf]=id;
  }
  const statement={format:'stnl-portable-plan-approval-v1',decision:'approved',captureSha256:capture.captureSha256,
   deliveryIds:ids,...portabilityScope(options.repositoryId,inspected),
   reviewedArtifacts:captured.artifacts.map(({path,sha256})=>({path,sha256}))};
  return {statement,signingBytesBase64:portablePlanApprovalBytes(statement).toString('base64'),executionAuthority:false};
 });
}
async function finishCanonicalRecovery(options,inspected,capture,alreadyCaptured){
 const paths=await preparationDraftPaths(options);
 await finishLinkedDraftBinding(paths.approval);
 if(await lstatMaybe(paths.approval)) {
  await assertPreparationDraftApproval(options,{required:true});
  return {...capture,status:'AWAITING_INDEPENDENT_REVIEW',executionAuthority:false,reused:true};
 }
 const proof=options.portableApproval;
 const expectedBinding={...portabilityScope(proof?.repositoryId,inspected),
  reviewedArtifacts:capture.artifacts.map(({path,sha256})=>({path,sha256}))};
 let portable=verifyPortablePlanApproval({...proof,expectedBinding});
 if(portable.status==='verified'){
  const ids=proof.envelope.statement.deliveryIds;
  const validIds=capture.artifacts.filter(item=>item.path.startsWith('plans/')).every(item=>
   item.utf8.match(/^- Delivery ID: (.+)$/mu)?.[1]===ids[item.path.slice(6)]);
  if(!validIds)portable={status:'unverified',reason:'binding-mismatch'};
 }
 if(portable.status==='verified'){
  const result=await approvePreparationDraftLocked({...options,approvedCaptureSha256:capture.captureSha256});
  return {...result,historicalApproval:'verified',originalCaptureSha256:portable.captureSha256};
 }
 return {...capture,status:'AWAITING_USER_APPROVAL',executionAuthority:false,
  historicalApproval:'unverified',approvalReason:portable.reason,...(alreadyCaptured?{reused:true}:{})};
}
export async function captureCanonicalDraftRecovery(options){
 if(typeof options.expectedResumeDecisionSha256!=='string')fail('Explicit recovery inspection digest is required');
 const owned=await assertPreparationCandidate(options.candidateExecutionRoot,options.specPath,options);
 if(owned.marker.operation!=='PLAN'||owned.marker.expectedActivationId!==null)
  fail('Recovery requires an absent-target preparation, not a REPLAN');
 return withExecutionPublicationLock(owned.workspace,async()=>{
  const inspected=await inspectCanonicalDraftRecoveryInternal(options,false);
  if(inspected.decisionSha256!==options.expectedResumeDecisionSha256)fail('Canonical recovery inputs changed since inspection');
  const paths=await preparationDraftPaths(options),root=specDraftRoot(owned);
  if(path.dirname(paths.binding)!==path.dirname(owned.root)+'-drafts')fail('Legacy draft must use its existing continuation');
  await assertNoPendingExecutionPublication(owned.workspace);
  const resumeRecord=owned.root+'.resume.json',resumeBasis={format:'stnl-canonical-recovery-owner-v1',
   specPath:owned.marker.specPath,decisionSha256:inspected.decisionSha256,allocationId:owned.marker.allocationId,
   candidate:owned.root,candidateIdentity:owned.marker.candidateIdentity};
  await finishLinkedDraftBinding(resumeRecord);
  const registered=await lstatMaybe(resumeRecord);
  const resumeBytes=json(resumeBasis);
  if(registered&&!(await readOwnedFile(resumeRecord)).bytes.equals(resumeBytes))
   fail('Recovery allocation does not match the inspected inputs');
  const retireResumeRecord=async()=>{
   const current=await readOwnedFile(resumeRecord);
   if(!current.bytes.equals(resumeBytes)||!equal(current.identity,identity(await fs.lstat(resumeRecord))))
    fail('Recovery allocation changed before cleanup');
   await fs.unlink(resumeRecord);
   await syncLockParent(path.dirname(resumeRecord));
  };
  if(await lstatMaybe(paths.binding)){
   await finishLinkedDraftBinding(paths.binding);
   const prior=await draftBinding(owned);
   if(prior.layout!==specLayout||prior.draftRoot!==root||prior.resumeDecisionSha256!==inspected.decisionSha256)
    fail('Existing draft is not the canonical recovery source');
   if(registered)await retireResumeRecord();
   await finishLinkedDraftBinding(paths.capture);
   if(await lstatMaybe(paths.capture)){
    const capture=await assertDraftCapture(options);
    return finishCanonicalRecovery(options,inspected,capture,true);
   }
  }else{
   const controls=path.dirname(paths.binding);
   if(!registered&&(await lstatMaybe(specClaimPath(owned))||await lstatMaybe(controls)))
    fail('Existing local draft claim or history must be recovered, not replaced');
   if((await artifactsAt(owned.root,{technical:true})).size!==0)
    fail('Recovery cannot take over another authored preparation');
   if(!registered)await publishDraftBinding(resumeRecord,resumeBytes);
   const draftIdentity=await specClaim(owned,{create:true});
   try{await fs.mkdir(controls,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
   await directoryIdentity(controls);
   await publishDraftBinding(paths.binding,json({format:'stnl-editable-draft-v1',layout:specLayout,
    draftRoot:root,draftIdentity,candidateExecutionRoot:owned.root,specPath:owned.marker.specPath,
    resumeDecisionSha256:inspected.decisionSha256}));
   await retireResumeRecord();
  }
  const rechecked=await inspectCanonicalDraftRecoveryInternal(options,false);
  if(rechecked.decisionSha256!==inspected.decisionSha256)fail('Canonical recovery inputs changed before capture');
  const proof=options.portableApproval;
  const source=verifyPortablePlanSource({...proof,expectedBinding:portabilityScope(proof?.repositoryId,inspected)});
  // Documentary UUIDs preserve slice names, not authority. Signed UUIDs can
  // fill placeholders; compare the exact normalized bytes before approval.
  const known=owned.marker.deliveryIds,documentary=inspected.documentaryIds;
  const unique=ids=>new Set(Object.values(ids)).size===Object.keys(ids).length;
  for(const [name,id] of Object.entries(documentary))
   if(known[name]!==undefined&&known[name]!==id)fail('Previously allocated delivery identity differs from the canonical pair');
  const localIds={...known,...documentary};
  if(!unique(localIds))fail('Local delivery identity conflicts with the canonical pair');
  const signed=source.status==='candidate'?source.deliveryIds:{};
  const combined={...localIds,...signed};
  const ids=Object.entries(localIds).every(([name,id])=>combined[name]===id)&&unique(combined)?combined:localIds;
  if(Object.keys(ids).length>Object.keys(known).length)
   await persistAllocation(owned.root+'.owner.json',{...owned.marker,deliveryIds:ids});
  await capturePreparationDraftLocked(options,{expectedSourceArtifacts:inspected.authoredArtifacts,
   expectedRequirementsAuthority:inspected.requirementsAuthority});
  return finishCanonicalRecovery(options,inspected,await assertDraftCapture(options),false);
 });
}
export async function createPreparationDraft(options){
 const owned=await assertPreparationCandidate(options.candidateExecutionRoot,options.specPath,options);
 return withExecutionPublicationLock(owned.workspace,()=>createPreparationDraftLocked(options));
}
async function finishLinkedDraftBinding(file){
 const stage=file+'.pending',published=await lstatMaybe(file);
 if(!published)return;
 const item=await lstatMaybe(stage);
 if(!item)return;
 const parent=path.dirname(file),held=await directoryIdentity(parent);
 if(!published.isFile()||!item.isFile()||published.nlink!==2||item.nlink!==2||!equal(identity(published),identity(item))||
  !equal(held,await directoryIdentity(parent))||!equal(identity(item),identity(await fs.lstat(stage))))fail('Draft binding stage conflicts with the published binding');
 await fs.unlink(stage);await syncLockParent(parent);
}
async function publishDraftBinding(file,bytes,mode=0o600,initial=null){
 const parent=path.dirname(file),held=await directoryIdentity(parent),stage=file+'.pending';
 if(await lstatMaybe(stage)){
  const previous=await readOwnedFile(stage);
  if(!previous.bytes.equals(bytes.subarray(0,previous.bytes.length))||!equal(held,await directoryIdentity(parent))||
    !equal(previous.identity,identity(await fs.lstat(stage))))fail('Draft binding staging bytes differ');
  await fs.unlink(stage);
 }
 const staged=await writeNew(stage,bytes,mode);
 if(!equal(held,await directoryIdentity(parent))||!equal(staged.identity,identity(await fs.lstat(stage))))fail('Draft binding staging identity changed');
 await fs.link(stage,file);
 // A two-link binding is unreadable as authority. Only release the stage
 // after proving that the exact destination stayed empty through the link.
 if(initial&&!equal(initial.tree,await captureExecutionTree(initial.root)))fail('Initial directory changed during binding');
 await verifyDraftStageLink(stage,file,bytes);
 await finishLinkedDraftBinding(file);
 if(!(await readOwnedFile(file)).bytes.equals(bytes))fail('Draft binding readback differs');
}
async function createPreparationDraftLocked(options){
 const owned=await assertPreparationCandidate(options.candidateExecutionRoot,options.specPath,options);
 const file=await linkPath(options);
 await finishLinkedDraftBinding(file);
 const existing=await fs.lstat(file).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
 let binding;
 if(existing){
  binding=await draftBinding(owned,{allowInitializing:true});
  if(!binding.initializing){
   if(binding.layout===specLayout)await syncLockParent(path.dirname(file));
   return {status:'EDITABLE_DRAFT',...binding,reused:true,executionAuthority:false};
  }
 }else{
  const draftRoot=specDraftRoot(owned),controls=path.dirname(file);
  const knownSpecNames=/^(?:feature_spec|spec|requirements)(?:[-_][0-9]+)?\.md$/iu;
  const names=await fs.readdir(draftRoot);
  if(names.some(name=>knownSpecNames.test(name)&&name!==path.basename(owned.marker.specPath)))
   fail('Multiple SPEC documents share this directory; choose a dedicated SPEC directory');
  const occupied=names.some(name=>reservedDraftEntries.includes(name.toLowerCase()));
  const specName=path.parse(owned.marker.specPath).name,legacyPrefix=specName+'-planning-draft-';
  if(!occupied)for(const name of names.filter(name=>name===specName+'-planning'||(name.startsWith(legacyPrefix)&&/^stnl-preparation-[A-Za-z0-9]+$/u.test(name.slice(legacyPrefix.length)))))
   if(owned.marker.operation!=='REPLAN'||!await hasRetiredLegacyDraft(owned,draftRoot,name))
    fail('A previous planning directory is present; preserve it and resume its registered draft');
  if(!occupied&&await hasCanonicalHistory(owned,controls))fail('Registered canonical draft is absent; preserve its history and recover it explicitly');
  if(occupied&&!await lstatMaybe(specClaimPath(owned)))fail('Reserved Plan or Tasks paths already exist without a registered draft; preserve the files');
  const draftIdentity=await specClaim(owned,{create:!occupied});
  let rollbackPredecessor=null;
  if(occupied){
   const predecessor=await lstatMaybe(controls)?await hasApprovedCanonicalPredecessor(owned,controls,draftRoot):null;
   if(!predecessor)fail('Reserved Plan or Tasks paths already exist without a reusable registered draft; preserve the files');
   await restoreInitialDraftIds(owned,predecessor.rollback);
   rollbackPredecessor=predecessor.link??null;
  }
  try{await fs.mkdir(controls,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
  await directoryIdentity(controls);
  if(!occupied&&owned.marker.operation==='PLAN'&&owned.workspace.kind==='lifecycle'){
   const target=owned.workspace.executionRoot;
   let initial=owned.marker.initialRoot??owned.retryRoot;
   if(!initial){
    // Exclusive mkdir never replaces a directory created by another writer.
    await fs.mkdir(target,{mode:0o700});
    initial={identity:await directoryIdentity(target),files:[]};
    await syncLockParent(path.dirname(target));
   }
   if(!equal(initial,await captureExecutionTree(target)))fail('Initial directory changed before binding');
   binding=initialDraftBinding(owned.workspace,owned.root,initial);
   await publishDraftBinding(file,json(binding),0o600,{root:target,tree:initial});
   if(!equal(initial,await captureExecutionTree(target)))fail('Initial directory changed after binding');
  }else{
  binding={format:'stnl-editable-draft-v1',layout:specLayout,draftRoot,draftIdentity,
   candidateExecutionRoot:owned.root,specPath:owned.marker.specPath,...(rollbackPredecessor?{rollbackPredecessor}:{}),...(!occupied?{initializing:true}:{})};
  await publishDraftBinding(file,json(binding));
  // A new REPLAN can edit its verified predecessor in place. No capture or
  // approval is copied; the new allocation must capture and be approved again.
  if(occupied)return {status:'EDITABLE_DRAFT',...binding,executionAuthority:false};
  }
 }
 // Until every source document exists byte-exactly, capture must not interpret
 // a partial draft as intentional slice removal. Retry fills only missing files.
 const source=await artifactsAt(owned.root,{technical:true});
 const scratch=writeScratch(owned,await preparationDraftPaths(options));
 if(canonicalLayout(binding.layout))for(const name of await fs.readdir(scratch.directory))await removeInitStage(scratch,binding.draftRoot,source,name);
 const partial=await editableArtifacts(binding);
 for(const [name,bytes] of partial)if(!source.has(name)||!source.get(name).equals(bytes))fail('Incomplete draft contains changed content; preserve and recover it before create');
 for(const [name,bytes] of source)if(!partial.has(name)){
  const target=path.join(binding.draftRoot,name),parent=path.dirname(target);
  if(parent!==binding.draftRoot)try{await fs.mkdir(parent);}catch(error){if(error.code!=='EEXIST')throw error;}
  await directoryIdentity(parent);
  if(canonicalLayout(binding.layout))await seedMissingDraftFile(binding,scratch,source,name,bytes);
  else await writeNew(target,bytes,0o644);
 }
 if(!equal(binding.draftIdentity,await directoryIdentity(binding.draftRoot))
   ||!equal(manifest(source),manifest(await editableArtifacts(binding))))fail('Draft initialization changed');
 const pending=await readOwnedFile(file),complete={...binding};delete complete.initializing;
 if(!pending.bytes.equals(json(binding)))fail('Draft binding changed during initialization');
 const temporary=file+'.initializing-'+randomUUID();await writeNew(temporary,json(complete));
 const current=await readOwnedFile(file);
 if(!current.bytes.equals(pending.bytes)||!equal(current.identity,pending.identity))fail('Draft binding changed during initialization');
 await fs.rename(temporary,file);await syncLockParent(path.dirname(file));
 return {status:'EDITABLE_DRAFT',...complete,...(existing?{reused:true}:{}),executionAuthority:false};
}
export async function capturePreparationDraft(options){
 const owned=await assertPreparationCandidate(options.candidateExecutionRoot,options.specPath,options);
 return withExecutionPublicationLock(owned.workspace,()=>capturePreparationDraftLocked(options));
}
async function assertUncapturedInitialDraft(owned,options){
 await assertNoPendingExecutionPublication(owned.workspace);
 const paths=await preparationDraftPaths(options);
 for(const file of [paths.capture,paths.approval]){
  const present=await fs.lstat(file).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
  if(present)fail('Initial draft already captured or approved; preserve its existing authority');
 }
 for(const name of ['approved-preparation.json','continuity.json']){
  const present=await fs.lstat(path.join(owned.root,name)).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
  if(present)throw Object.assign(new Error('Initial installation has started; preserve its original controls'),{code:'PREPARATION_INSTALL_PENDING'});
 }
 if((await inspectCurrentExecution(owned.marker.specPath)).state!=='NO_EXECUTION')
  throw Object.assign(new Error('Initial preparation target is occupied'),{code:'REPLAN_REQUIRED'});
}
async function capturePreparationDraftLocked(options,{expectedSourceArtifacts=null,expectedRequirementsAuthority=null}={}){
 const owned=await assertPreparationCandidate(options.candidateExecutionRoot,options.specPath,options),binding=await draftBinding(owned);
 if(binding.candidateExecutionRoot!==owned.root||binding.specPath!==owned.marker.specPath)fail('Draft allocation differs');
 // Captures are write-once. A stale capture cannot silently inherit approval.
 const captureFile=await capturePath(options);
 if(binding.resumeDecisionSha256)await finishLinkedDraftBinding(captureFile);
 try{await fs.lstat(captureFile);fail('Draft already captured; use revise for changes or resume its review/publication');}catch(error){if(error.code!=='ENOENT')throw error;}
 if(owned.marker.operation==='PLAN')await assertUncapturedInitialDraft(owned,options);
 const scratch=writeScratch(owned,await preparationDraftPaths(options));
 const source=await editableArtifacts(binding);
 if(expectedSourceArtifacts!==null&&!equal(sourceManifest(source),expectedSourceArtifacts))fail('Canonical recovery inputs changed before capture');
 // The editable set is authoritative for this unapproved capture, including removals.
 // Only disposable plan/task copies may be pruned; evidence and foreign paths are untouched.
 const previous=await artifactsAt(owned.root,{technical:true});
 await clearWriteScratch(scratch,[...source.values(),...previous.values()],{allowPending:owned.marker.operation==='REPLAN'});
 for(const name of previous.keys())if(!source.has(name)){await readOwnedFile(path.join(owned.root,name));await fs.unlink(path.join(owned.root,name));}
 await copy(source,owned.root,scratch);
 await preparePlanCandidate({...options,candidateExecutionRoot:owned.root});
 let prepared;
 try{prepared=await serializePlanPathClaims({...options,candidateExecutionRoot:owned.root});}
 catch(error){
  if(owned.marker.operation!=='PLAN'||error.code!=='EVIDENCE_STALE'||!['EXISTING_INPUT_ABSENT','EXISTING_INPUT_NOT_FILE'].includes(error.reasonCode))throw error;
  // Recheck this narrow, still-unapproved authoring boundary. Never relabel live/replan drift.
  await assertUncapturedInitialDraft(await assertPreparationCandidate(owned.root,options.specPath,options),options);
  error.inputReasonCode=error.reasonCode;error.reasonCode='DRAFT_EXISTING_INPUT_UNAVAILABLE';error.code='INVALID_CURRENT_IMAGE';throw error;
 }
 if(prepared.proposal){
  await clearWriteScratch(scratch,[...source.values(),...previous.values(),...prepared.proposal.files.values()]);
  await copy(prepared.proposal.files,owned.root,scratch);
 }
 const final=await artifactsAt(owned.root,{technical:true});
 if(expectedRequirementsAuthority!==null&&prepared.authority.requirementsAuthority!==expectedRequirementsAuthority)
  fail('Canonical recovery requirements changed before capture');
 if(JSON.stringify(manifest(source))!==JSON.stringify(manifest(await editableArtifacts(binding))))fail('Draft changed during capture');
 // A new directory-based draft is never rewritten during capture. The
 // snapshot binds both the unchanged authored source and normalized review
 // bytes. Legacy captures retain the original readback contract.
 const authored=canonicalLayout(binding.layout)?sourceManifest(source):null;
 if(authored===null){
  await copy(final,binding.draftRoot,scratch,{editableSource:source});
  if(!equal(manifest(final),manifest(await editableArtifacts(binding))))fail('Editable draft changed during capture writeback');
 }else if(!equal(authored,sourceManifest(await editableArtifacts(binding))))fail('Editable draft changed during capture');
 const snapshot={...binding,format:'stnl-draft-capture-v1',requirementsAuthority:prepared.authority.requirementsAuthority,
  artifacts:manifest(final),...(authored===null?{}:{sourceArtifacts:authored})};
 const bytes=json(snapshot);
 if(binding.resumeDecisionSha256)await publishDraftBinding(captureFile,bytes,0o444);
 else await writeNew(captureFile,bytes,0o444);
 return {status:'AWAITING_USER_APPROVAL',draftRoot:binding.draftRoot,candidateExecutionRoot:owned.root,captureSha256:hash(bytes),snapshotPath:captureFile,executionAuthority:false};
}
// Explicit revision invalidates approval; prior captures remain byte-exact in technical history.
// It reuses the same editable workspace, never a published preparation or an active publication.
export async function revisePreparationDraft(options){
 const initial=await assertPreparationCandidate(options.candidateExecutionRoot,options.specPath,options);
 return withExecutionPublicationLock(initial.workspace,async()=>{
  await assertNoPendingExecutionPublication(initial.workspace);
  const owned=await assertPreparationCandidate(options.candidateExecutionRoot,options.specPath,options);
  const binding=await draftBinding(owned),paths=await preparationDraftPaths(options);
  if(owned.marker.operation==='PLAN')for(const name of ['approved-preparation.json','continuity.json']){
   const present=await fs.lstat(path.join(owned.root,name)).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
   if(present)throw Object.assign(new Error('Initial installation has started; resume the original installation/publication before revising, preserving its approval'),{code:'PREPARATION_INSTALL_PENDING'});
  }
  let captured;try{captured=await readOwnedFile(paths.capture);}catch(error){if(error.code!=='ENOENT')throw error;}
  let approved;try{approved=await readOwnedFile(paths.approval);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(options.expectedRevision!==undefined){
   const expected=options.expectedRevision;
   if(!expected||!captured||hash(captured.bytes)!==expected.captureSha256||
     (approved?hash(approved.bytes):null)!==expected.approvalSha256)
    throw Object.assign(Error('Draft controls differ from the expected revision'),{code:'DRAFT_REVISION_CHANGED'});
  }
  if(!captured){if(approved)fail('Approval without capture must be recovered, not revised');return {status:'EDITABLE_DRAFT',draftRoot:binding.draftRoot,executionAuthority:false};}
  const snapshot=parseStrictJson(captured.bytes.toString('utf8'));
  if(snapshot.format!=='stnl-draft-capture-v1'||snapshot.draftRoot!==binding.draftRoot
    ||snapshot.specPath!==binding.specPath||snapshot.layout!==binding.layout||snapshot.candidateExecutionRoot!==owned.root
    ||!equal(snapshot.draftIdentity,binding.draftIdentity)||!Array.isArray(snapshot.artifacts))fail('Capture allocation differs');
  if(approved){const approval=parseStrictJson(approved.bytes.toString('utf8'));
   if(approval.format!=='stnl-user-draft-approval-v1'||approval.captureSha256!==hash(captured.bytes))fail('Approval differs from archived capture');}
  if(binding.layout===executionLayout){
   // The only current approval is removed first; interruption cannot lend it
   // to the next revision. This layout retains no older authoring snapshots.
   for(const [file,item] of [[paths.approval,approved],[paths.capture,captured]])if(item){
    const current=await readOwnedFile(file);
    if(!current.bytes.equals(item.bytes)||!equal(current.identity,item.identity))fail('Draft control changed during revision');
    await fs.unlink(file);await syncLockParent(path.dirname(file));
   }
   return {status:'EDITABLE_DRAFT',draftRoot:binding.draftRoot,approvalRequired:true,executionAuthority:false};
  }
  const history=paths.capture+'.history';
  try{await fs.mkdir(history,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
  await directoryIdentity(history);
  const archive=path.join(history,hash(captured.bytes).slice(7));
  try{await fs.mkdir(archive,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
  const archiveIdentity=await directoryIdentity(archive);
  for(const [name,item] of [['capture.json',captured],['approval.json',approved]])if(item){
   const destination=path.join(archive,name);
   try{await writeNew(destination,item.bytes,0o444);}catch(error){if(error.code!=='EEXIST')throw error;}
   if(!(await readOwnedFile(destination)).bytes.equals(item.bytes))fail('Revision history differs');
  }
  if(!equal(archiveIdentity,await directoryIdentity(archive)))fail('Revision history identity changed');
  await syncLockParent(archive);await syncLockParent(history);await syncLockParent(path.dirname(history));
  // Approval is removed first: interruption can never lend it to a new capture.
  for(const [file,item] of [[paths.approval,approved],[paths.capture,captured]])if(item){
   const current=await readOwnedFile(file);
   if(!current.bytes.equals(item.bytes)||!equal(current.identity,item.identity))fail('Draft control changed during revision');
   await fs.unlink(file);await syncLockParent(path.dirname(file));
  }
  return {status:'EDITABLE_DRAFT',draftRoot:binding.draftRoot,archivedCapture:archive,approvalRequired:true,executionAuthority:false};
 });
}
export async function approvePreparationDraft(options){
 const owned=await assertPreparationCandidate(options.candidateExecutionRoot,options.specPath,options);
 return withExecutionPublicationLock(owned.workspace,()=>approvePreparationDraftLocked(options));
}
async function approvePreparationDraftLocked(options){
 if(typeof options.approvedCaptureSha256!=='string')fail('Explicit approval of the exact capture digest is required');
 const captured=await assertDraftCapture(options);
 if(options.approvedCaptureSha256!==captured.captureSha256)fail('User approved a different capture');
 const file=await approvalPath(options),bytes=json({format:'stnl-user-draft-approval-v1',captureSha256:captured.captureSha256});
 if(captured.executionDraftRoot&&!equal(captured,await assertDraftCapture(options)))fail('Initial capture changed before approval');
 if(captured.resumeDecisionSha256){
  await finishLinkedDraftBinding(file);
  if(await lstatMaybe(file)){
   if(!(await readOwnedFile(file)).bytes.equals(bytes))fail('Existing recovery approval differs');
  }else await publishDraftBinding(file,bytes,0o444);
 }else await writeNew(file,bytes,0o444);
 return {status:'AWAITING_INDEPENDENT_REVIEW',...captured,executionAuthority:false};
}
async function assertDraftCapture(options,limits){
 const owned=await assertPreparationCandidate(options.candidateExecutionRoot,options.specPath,{...options,limits});
 const binding=await draftBinding(owned,{limits}),bytes=(await readPreviewFile(await capturePath({...options,limits}),limits)).bytes,snapshot=parseStrictJson(bytes.toString('utf8'));
 if(!equal(Object.keys(snapshot).sort(),['format','draftRoot','draftIdentity','candidateExecutionRoot','specPath','requirementsAuthority','artifacts',...(canonicalLayout(binding.layout)?['layout','sourceArtifacts',...(binding.rollbackPredecessor?['rollbackPredecessor']:[]),...(binding.resumeDecisionSha256?['resumeDecisionSha256']:[])]:[])].sort())||snapshot.resumeDecisionSha256!==binding.resumeDecisionSha256||!equal(snapshot.rollbackPredecessor,binding.rollbackPredecessor)||snapshot.format!=='stnl-draft-capture-v1'||snapshot.layout!==binding.layout||!equal(snapshot.draftIdentity,binding.draftIdentity)||snapshot.candidateExecutionRoot!==owned.root||snapshot.draftRoot!==binding.draftRoot||snapshot.specPath!==owned.marker.specPath)fail('Capture allocation differs');
 // The directory and the authored bytes survive a documentary RESUME.
 // Their identity alone cannot confer credit under a different authority.
 if(binding.layout===executionLayout&&owned.marker.operation==='PLAN'&&owned.workspace.kind==='lifecycle'){
  const current=await inspectCurrentDocumentaryAuthority(owned.marker.specPath,limits,options.filesystemContext);
  if(current.documentStatus!=='ready'||current.requirementsAuthority!==snapshot.requirementsAuthority)
   fail('Initial capture no longer matches the current ready requirements authority; revise the registered draft');
 }
 const expected=JSON.stringify(snapshot.artifacts);
 const authored=await editableArtifacts(binding,limits);
 const sourceMatches=canonicalLayout(binding.layout)?equal(snapshot.sourceArtifacts,sourceManifest(authored)):expected===JSON.stringify(manifest(authored));
 if(!sourceMatches||expected!==JSON.stringify(manifest(await artifactsAt(owned.root,{technical:true,limits}))))fail('Draft or technical snapshot changed after capture');
 return {candidateExecutionRoot:owned.root,captureSha256:hash(bytes),...(binding.layout===executionLayout?{executionDraftRoot:binding.draftRoot}:{}),snapshotPath:await capturePath({...options,limits}),artifacts:snapshot.artifacts,
  ...(binding.resumeDecisionSha256?{resumeDecisionSha256:binding.resumeDecisionSha256}:{})};
}
// Visual handoff reads the existing capture without recording approval.
export async function inspectPreparationDraftForPreview(options){
 const limits={maxBytes:512*1024,maxEntries:128};
 const captured=await assertDraftCapture(options,limits);
 if(captured.captureSha256!==options.captureSha256)fail('Preview capture differs from the requested capture');
 const {bytes}=await readBoundedOwnedFile(captured.snapshotPath,limits.maxBytes);
 const {requirementsAuthority,documentStatus}=await inspectCurrentDocumentaryAuthority(options.specPath,limits,options.filesystemContext);
 const snapshot=parseStrictJson(bytes.toString('utf8'));
 if(hash(bytes)!==captured.captureSha256||snapshot.requirementsAuthority!==requirementsAuthority||documentStatus==='closed')
  fail('Capture or requirements changed before preview');
 const rechecked=await assertDraftCapture(options,limits);
 if(!equal(rechecked,captured))fail('Draft changed before preview');
 return captured;
}
export async function assertPreparationDraftApproval(options,{required=false}={}){
 try{await fs.lstat(await linkPath(options));}catch(error){if(error.code==='ENOENT'&&!required)return null;throw Object.assign(new Error('Editable draft approval is required'),{code:'STALE_APPROVAL'});}
 const captured=await assertDraftCapture(options);let approval;
 try{approval=await read(await approvalPath(options));}catch{fail('Explicit user approval is absent');}
 if(!equal(Object.keys(approval).sort(),['format','captureSha256'].sort())||approval.format!=='stnl-user-draft-approval-v1'||approval.captureSha256!==captured.captureSha256)fail('User approval is stale');
 if(captured.executionDraftRoot&&!equal(captured,await assertDraftCapture(options)))fail('Initial capture changed during approval inspection');
 return captured;
}
// Resolve the owned paths before the staged candidate can move. The publisher
// proves staged bytes and predecessor ownership separately; this guard keeps
// the user's editable source and exact approval live up to activation intent.
export async function bindReplacementDraftApproval(options,expectedCaptureSha256){
 const owned=await assertPreparationCandidate(options.candidateExecutionRoot,options.specPath,options);
 if(owned.marker.operation!=='REPLAN')fail('Expected replacement preparation');
 const captured=await assertPreparationDraftApproval(options,{required:true});
 if(captured.captureSha256!==expectedCaptureSha256)fail('Reviewed draft capture changed');
 const controls=await preparationDraftPaths(options),binding=await draftBinding(owned);
 const recheck=async()=>{
  if(!equal(await read(controls.binding),binding)||
    !equal(binding.draftIdentity,await directoryIdentity(binding.draftRoot)))fail('Replacement draft binding changed');
  if(binding.layout===specLayout)await specClaim(owned);
  const bytes=(await readOwnedFile(controls.capture)).bytes;
  if(hash(bytes)!==expectedCaptureSha256)fail('Reviewed draft capture changed before replacement activation');
  const snapshot=parseStrictJson(bytes.toString('utf8'));
  const approval=await read(controls.approval);
  if(snapshot.draftRoot!==binding.draftRoot||!equal(snapshot.draftIdentity,binding.draftIdentity)
    ||snapshot.layout!==binding.layout||snapshot.candidateExecutionRoot!==owned.root||snapshot.specPath!==owned.marker.specPath)
    fail('Replacement approved capture binding changed');
  if(!equal(Object.keys(approval).sort(),['format','captureSha256'].sort())||
    approval.format!=='stnl-user-draft-approval-v1'||approval.captureSha256!==expectedCaptureSha256)fail('User approval changed');
  const authored=await editableArtifacts(binding);
  const sourceMatches=canonicalLayout(binding.layout)?equal(snapshot.sourceArtifacts,sourceManifest(authored)):
    equal(snapshot.artifacts,manifest(authored));
  if(!sourceMatches)fail('Editable draft changed before replacement activation');
 };
 await recheck();
 return recheck;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [operation,...args]=process.argv.slice(2),options={};
 for(let i=0;i<args.length;i+=2){const key={'--spec-path':'specPath','--candidate-execution-root':'candidateExecutionRoot','--approved-capture-sha256':'approvedCaptureSha256','--expected-resume-decision-sha256':'expectedResumeDecisionSha256','--repository-id':'repositoryId','--portable-proof-file':'portableProofFile','--trusted-key-file':'trustedKeyFile','--trusted-key-sha256':'trustedKeySha256'}[args[i]];if(!key||!args[i+1]||Object.hasOwn(options,key))throw new Error('Invalid or duplicate draft arguments');options[key]=args[i+1];}
 if(options.portableProofFile||options.trustedKeyFile||options.trustedKeySha256){
  if(operation!=='capture-resume'||!options.portableProofFile||!options.trustedKeyFile||!options.trustedKeySha256||!options.repositoryId)
   throw new Error('Portable proof requires explicit proof, repository identity, trusted key and pinned fingerprint');
  const {context}=await resolveCurrentExecutionContext(options.specPath);
  const trustedPath=path.resolve(options.trustedKeyFile),relative=path.relative(context.productRoot,await fs.realpath(trustedPath));
  if(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep))
   fail('Portable approval trust must not come from the recovered checkout');
  const proof=(await readOwnedFile(path.resolve(options.portableProofFile))).bytes;
  let envelope;
  try{envelope=parseStrictJson(proof.toString('utf8'));}catch{envelope={};}
  options.portableApproval={repositoryId:options.repositoryId,envelope,
   trustedPublicKey:(await readOwnedFile(trustedPath)).bytes.toString('utf8'),trustedKeySha256:options.trustedKeySha256};
 }
 const actions={create:createPreparationDraft,capture:capturePreparationDraft,revise:revisePreparationDraft,'inspect-resume':inspectCanonicalDraftRecovery,'capture-resume':captureCanonicalDraftRecovery,'export-approval':exportPortableDraftApproval,approve:approvePreparationDraft,review:options=>assertPreparationDraftApproval(options,{required:true})};
 if(!actions[operation])throw new Error('Expected create, capture, revise, inspect-resume, capture-resume, export-approval, approve or review');
 process.stdout.write(JSON.stringify(await actions[operation](options))+'\n');
}

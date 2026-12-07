// Local read-only host preflight. The workflow supplies an authenticated
// changed-file witness; a host supplies an explicit base, never a guessed ref.
// This verifies the projected patch; it does not invoke or certify a reviewer.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

const run=promisify(execFile);
const maxFile=2*1024*1024;
const maxTotal=16*1024*1024;
const gitOid=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const evidence=/^sha256:[a-f0-9]{64}$/u;
const sha=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
const bad=message=>Object.assign(new Error(message),{code:'REVIEW_TARGET_UNPROVEN'});
const ownPath=name=>typeof name==='string'&&name.length<=512
  &&name.split('/').every(part=>part&&part!=='.'&&part!=='..'&&part.toLowerCase()!=='.git')
  &&!/[\x00-\x1f\x7f\\]/u.test(name);
const sameFile=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.nlink===b.nlink
  &&a.ctimeMs===b.ctimeMs&&a.mtimeMs===b.mtimeMs&&a.mode===b.mode&&a.size===b.size;
const equalEntry=(a,b)=>Boolean(a&&b&&a.path===b.path&&a.kind===b.kind
  &&(a.kind==='absent'||a.sha256===b.sha256&&a.mode===b.mode));
const knownEntry=(value,name)=>value?.path===name&&(value.kind==='absent'
  ||value.kind==='file'&&evidence.test(value.sha256)&&Number.isInteger(value.mode)&&value.mode>=0&&value.mode<=0o777);
async function git(root,args,{input,localFetch=false}={}) {
  const task=run('/usr/bin/git',['--no-optional-locks','--literal-pathspecs',
    '-c','protocol.allow=never','-c','core.hooksPath=/dev/null','-c','core.autocrlf=false',
    ...(localFetch?['-c','protocol.file.allow=always']:[]),'-C',root,...args],
    {encoding:'buffer',maxBuffer:maxFile+4096,timeout:localFetch?15000:3000,
      env:{PATH:'/usr/bin:/bin',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
      GIT_NO_REPLACE_OBJECTS:'1',GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0',
      GIT_AUTHOR_NAME:'Sentinel Review',GIT_COMMITTER_NAME:'Sentinel Review',
      GIT_AUTHOR_EMAIL:'sentinel@example.invalid',GIT_COMMITTER_EMAIL:'sentinel@example.invalid',
      GIT_AUTHOR_DATE:'2000-01-01T00:00:00Z',GIT_COMMITTER_DATE:'2000-01-01T00:00:00Z'}});
  task.child.stdin.on('error',()=>{});
  task.child.stdin.end(input);
  return (await task).stdout;
}
async function asCommitFile(root,base,name) {
  const raw=await git(root,['ls-tree','-z',base,'--',name]);
  if(!raw.length)return {path:name,kind:'absent'};
  const parts=/^(100644|100755) blob ([\da-f]{40}|[\da-f]{64})\t([^\0]+)\0$/u.exec(raw.toString('utf8'));
  if(!parts||parts[3]!==name)throw bad('unsupported base tree entry');
  const bytes=await git(root,['cat-file','blob',parts[2]]);
  if(bytes.length>maxFile)throw bad('base file exceeds review limit');
  return {path:name,kind:'file',sha256:sha(bytes),executable:parts[1]==='100755',size:bytes.length};
}
async function asCurrentFile(root,name,includeBytes=false) {
  const segments=name.split('/');
  let target=root;
  for(const [index,segment] of segments.entries()){
    target=path.join(target,segment);
    try {
      const observed=await fs.lstat(target);
      if(index===segments.length-1){
        if(!observed.isFile()||observed.nlink!==1||observed.size>maxFile||await fs.realpath(target)!==target)
          throw bad('unsupported working-tree file');
        const handle=await fs.open(target,constants.O_RDONLY|constants.O_NOFOLLOW);
        try {
          if(!sameFile(observed,await handle.stat()))throw bad('working-tree file changed before reading');
          const buf=Buffer.alloc(observed.size+1);
          const {bytesRead}=await handle.read(buf,0,buf.length,0);
          if(bytesRead!==observed.size||!sameFile(observed,await handle.stat())
            ||!sameFile(observed,await fs.lstat(target))||await fs.realpath(target)!==target)
            throw bad('working-tree file changed while reading');
          const bytes=buf.subarray(0,bytesRead);
          return {path:name,kind:'file',sha256:sha(bytes),mode:observed.mode&0o777,size:bytesRead,...(includeBytes?{bytes}:{})};
        } finally { await handle.close(); }
      }
      if(!observed.isDirectory()||observed.isSymbolicLink())throw bad('unproven working-tree directory');
    } catch(error) { if(error.code==='ENOENT')return {path:name,kind:'absent'};throw error; }
  }
}
export async function verifyBoundReviewFiles({repository,base,head,changes}) {
  if(typeof repository!=='string'||!path.isAbsolute(repository)||repository!==path.resolve(repository)
    ||!gitOid.test(base)||!gitOid.test(head)||!Array.isArray(changes)||changes.length>128)
    throw bad('unproven repository, base, HEAD, or scope');
  const revision=async()=>String(await git(repository,['rev-parse','--verify','HEAD^{commit}'])).trim();
  if(await fs.realpath(repository)!==repository
    ||String(await git(repository,['rev-parse','--show-toplevel'])).trimEnd()!==repository
    ||await revision()!==head)throw bad('repository or HEAD differs from admitted work');
  try{await git(repository,['merge-base','--is-ancestor',base,head]);}
  catch{throw bad('supplied base is not an ancestor of tested HEAD');}
  const seen=new Set(),verified=[];
  let total=0;
  for(const entry of changes){
    const {path:name,before,after}=entry??{};
    if(!ownPath(name)||seen.has(name)||!knownEntry(before,name)||!knownEntry(after,name)||equalEntry(before,after))
      throw bad('unsupported or duplicate admitted file delta');
    const original=await asCommitFile(repository,base,name);
    const actual=await asCurrentFile(repository,name);
    if(original.kind!==before.kind||original.kind==='file'
      &&(original.sha256!==before.sha256||original.executable!==Boolean(before.mode&0o111))
      ||!equalEntry(actual,after))throw bad('base or working-tree bytes differ from admitted file delta');
    total+=(original.size??0)+(actual.size??0);
    if(total>maxTotal)throw bad('scope exceeds review size limit');
    seen.add(name);
    const bounded=value=>({path:value.path,kind:value.kind,...(value.kind==='file'?{sha256:value.sha256,mode:value.mode}:{})});
    verified.push({path:name,before:bounded(before),after:bounded(after)});
  }
  if(await revision()!==head)throw bad('HEAD changed while identifying review target');
  verified.sort((a,b)=>a.path<b.path?-1:1);
  const descriptor={format:'stnl-bound-review-files-v1',repository,base,head,files:verified};
  return {...descriptor,diffSha256:verified.length?sha(JSON.stringify(descriptor)):null};
}

async function readReviewInstructions(root,tip,names) {
  const instructions=[], dirs=new Set(['']);
  for(const name of names){
    for(let dir=path.posix.dirname(name);dir!=='.';dir=path.posix.dirname(dir))dirs.add(dir+'/');
  }
  for(const dir of [...dirs].sort()){
    for(const file of ['AGENTS.override.md','AGENTS.md']){
      const name=dir+file,committed=await asCommitFile(root,tip,name),actual=await asCurrentFile(root,name);
      if(committed.kind!==actual.kind||committed.kind==='file'&&committed.sha256!==actual.sha256)
        throw bad('scratch instruction bytes differ from the review commit');
      if(committed.kind==='file')instructions.push({path:name,sha256:committed.sha256});
    }
  }
  return instructions;
}

async function observedReviewPaths(root,base,tip) {
  return (await git(root,['diff-tree','--no-renames','--no-commit-id','--name-only','-r','-z',base,tip]))
    .toString('utf8').split('\0').filter(Boolean).sort();
}

// At dispatch and again at settlement, reject a changed scratch checkout,
// parent, review tree, admitted paths, or effective local instruction bytes.
export async function recheckMaterializedReviewTarget(target) {
  try{
    const {format,root,base,tip,tree,diffSha256,paths,instructions,instructionsSha256}=target??{};
    if(format!=='stnl-materialized-review-target-v1'||typeof root!=='string'||!path.isAbsolute(root)
      ||await fs.realpath(root)!==root||!gitOid.test(base)||!gitOid.test(tip)||!gitOid.test(tree)
      ||!evidence.test(diffSha256)||!Array.isArray(paths)||!paths.length||!paths.every(ownPath)
      ||!Array.isArray(instructions)||!evidence.test(instructionsSha256))
      throw bad('unproven review snapshot descriptor');
    const requested=async spec=>(await git(root,['rev-parse','--verify',spec])).toString().trim();
    if((await git(root,['rev-parse','--show-toplevel'])).toString().trimEnd()!==root
      ||await requested('HEAD^{commit}')!==tip||await requested('HEAD^{tree}')!==tree
      ||(await git(root,['show','-s','--format=%P',tip])).toString().trim()!==base
      ||(await git(root,['status','--porcelain=v1','-z','--untracked-files=all'])).length
      ||JSON.stringify(await observedReviewPaths(root,base,tip))!==JSON.stringify(paths))
      throw bad('review snapshot moved or is no longer clean');
    const current=JSON.stringify(await readReviewInstructions(root,tip,paths));
    if(current!==JSON.stringify(instructions)||sha(current)!==instructionsSha256)
      throw bad('review instructions differ from the bound snapshot');
    return true;
  }catch(error){
    if(error.code==='REVIEW_TARGET_UNPROVEN')throw error;
    throw bad('could not verify the bound review snapshot');
  }
}

// Produce a bounded review packet without giving a model a shell or access
// to the source tree. Reject opaque binary patches instead of reviewing a summary.
export async function readBoundReviewPacket(target) {
  await recheckMaterializedReviewTarget(target);
  const patchBytes=await git(target.root,['diff','--no-color','--no-ext-diff','--no-textconv',
    '--no-renames','--full-index','--src-prefix=a/','--dst-prefix=b/',target.base,target.tip,'--']);
  const utf8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
  const patch=utf8.decode(patchBytes);
  if(!patch.length||patchBytes.length>512*1024||/^Binary files .+ differ$/mu.test(patch))
    throw bad('changed files require a supported bounded text review');
  const instructions=[];
  let total=patchBytes.length;
  for(const {path:name,sha256} of target.instructions){
    const bytes=(await asCurrentFile(target.root,name,true)).bytes;
    if(!bytes||sha(bytes)!==sha256||(total+=bytes.length)>512*1024)throw bad('review instructions changed or exceed budget');
    instructions.push({path:name,sha256,text:utf8.decode(bytes)});
  }
  await recheckMaterializedReviewTarget(target);
  return {patch,instructions};
}

// Build an isolated review commit from the authenticated base plus only the
// admitted leaves. No source checkout, index, config, or branch is changed.
export async function materializeBoundReviewTarget({scratchRoot,...request}) {
  const verified=await verifyBoundReviewFiles(request);
  if(!verified.diffSha256||typeof scratchRoot!=='string'||!path.isAbsolute(scratchRoot)
    ||await fs.realpath(scratchRoot)!==scratchRoot||!(await fs.stat(scratchRoot)).isDirectory()
    ||scratchRoot===verified.repository||scratchRoot.startsWith(verified.repository+path.sep))
    throw bad('review snapshot requires a separate owned scratch directory and a nonempty delta');

  const baseList=(await git(verified.repository,['ls-tree','-r','-l','-z',verified.base])).toString('utf8').split('\0').filter(Boolean);
  let baseBytes=0;
  for(const row of baseList){
    const parsed=/^(100644|100755) blob [a-f0-9]+ +([0-9]+)\t(.+)$/u.exec(row);
    if(!parsed||!ownPath(parsed[3]))throw bad('unsupported object in review base');
    baseBytes+=Number(parsed[2]);
  }
  if(baseList.length>4000||baseBytes>128*1024*1024)throw bad('review base exceeds scratch limits');

  const root=await fs.realpath(await fs.mkdtemp(path.join(scratchRoot,'stnl-bound-review-')));
  try{
    const snap=(args,options)=>git(root,args,options);
    const format=verified.base.length===64?'sha256':'sha1';
    await snap(['init','--quiet','--object-format='+format,'--template=']);
    await snap(['fetch','--no-tags','--no-recurse-submodules','--depth=1','--',pathToFileURL(verified.repository).href,verified.base],{localFetch:true});
    if((await snap(['rev-parse','--verify','FETCH_HEAD^{commit}'])).toString().trim()!==verified.base)
      throw bad('scratch import did not deliver the authenticated base');
    await snap(['read-tree',verified.base]);
    for(const {path:name,after} of verified.files){
      if(after.kind==='absent'){
        await snap(['update-index','--force-remove','--',name]);continue;
      }
      const current=await asCurrentFile(verified.repository,name,true);
      if(!equalEntry(current,after))throw bad('admitted output changed before scratch capture');
      const oid=(await snap(['hash-object','-w','--stdin'],{input:current.bytes})).toString().trim();
      if(!gitOid.test(oid))throw bad('scratch did not store the admitted blob');
      await snap(['update-index','--add','--cacheinfo',after.mode&0o111?'100755':'100644',oid,name]);
    }
    const tree=(await snap(['write-tree'])).toString().trim();
    const tip=(await snap(['commit-tree',tree,'-p',verified.base,'-m','Bound Sentinel review target'])).toString().trim();
    const changed=await observedReviewPaths(root,verified.base,tip);
    if(JSON.stringify(changed)!==JSON.stringify(verified.files.map(row=>row.path)))
      throw bad('scratch Git diff includes unadmitted paths or omits admitted paths');

    await snap(['checkout','--force','--quiet','--detach',tip]);
    for(const {path:name,after} of verified.files){
      const actual=await asCurrentFile(root,name);
      if(after.kind!==actual.kind||after.kind==='file'&&(after.sha256!==actual.sha256
        ||Boolean(after.mode&0o111)!==Boolean(actual.mode&0o111)))throw bad('scratch checkout differs from admitted content');
    }
    if((await snap(['status','--porcelain=v1','-z','--untracked-files=all'])).length)
      throw bad('scratch checkout is not clean');
    const instructions=await readReviewInstructions(root,tip,changed);
    if((await verifyBoundReviewFiles(request)).diffSha256!==verified.diffSha256)
      throw bad('source work changed during scratch materialization');
    return {format:'stnl-materialized-review-target-v1',root,base:verified.base,tip,tree,
      diffSha256:verified.diffSha256,paths:changed,instructions,
      instructionsSha256:sha(JSON.stringify(instructions))};
  }catch(error){
    await fs.rm(root,{recursive:true,force:true});
    if(error.code==='REVIEW_TARGET_UNPROVEN')throw error;
    throw bad('could not materialize the bounded review target');
  }
}

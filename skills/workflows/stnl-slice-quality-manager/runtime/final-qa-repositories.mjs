// Bounded read-only discovery of the explicitly approved companion. The QA
// recipe remains the only executable authority; this module never launches it.
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {hasUntrustedGitAuthorityOverride,readOwnedFile} from './execution-publication.mjs';

const sha=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
const oid=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const maximum=2*1024*1024;
function assert(condition,message){
  if(!condition)throw Object.assign(new Error(message),{code:'EVIDENCE_STALE'});
}
async function entry(git,root,commit,name){
  const raw=await git(root,['ls-tree','-l','-z',commit,'--',name]);
  if(!raw.length)return {path:name,kind:'absent'};
  const found=/^(100644|100755) blob ([a-f0-9]+) +([0-9]+)\t([^\0]+)\0$/u.exec(raw.toString('utf8'));
  assert(found&&found[4]===name&&oid.test(found[2])&&Number(found[3])<=maximum,'Unsupported companion file in approved scope');
  const bytes=await git(root,['cat-file','blob',found[2]]);
  assert(bytes.length===Number(found[3]),'Companion commit blob changed or is unavailable');
  return {path:name,kind:'file',sha256:sha(bytes),mode:found[1]==='100755'?0o755:0o644};
}
async function verifyWorkingFile(root,expected){
  const parts=expected.path.split('/');
  let last=root;
  for(const [index,part] of parts.entries()){
    last=path.join(last,part);
    const stat=await fs.lstat(last).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
    if(!stat){assert(expected.kind==='absent','Companion input is absent at the tested revision');return expected;}
    assert(!stat.isSymbolicLink()&&await fs.realpath(last)===last,'Companion input cannot follow a filesystem alias');
    if(index!==parts.length-1){assert(stat.isDirectory(),'Companion input parent is not a directory');continue;}
    assert(expected.kind==='file'&&stat.isFile()&&stat.nlink===1&&stat.size<=maximum,'Companion file is outside the tested commit');
    const {bytes}=await readOwnedFile(last);
    const mode=stat.mode&0o777;
    assert(bytes.length===stat.size&&sha(bytes)===expected.sha256
      &&Boolean(mode&0o111)===Boolean(expected.mode&0o111),'Companion input differs from tested HEAD');
    return {...expected,mode};
  }
}
async function physicalSibling(primary,directory) {
  const repository=path.join(path.dirname(primary),directory);
  assert(repository!==primary&&await fs.realpath(repository)===repository
    &&await fs.realpath(primary)===primary,'Final QA companion must be a distinct physical sibling');
  const parent=await fs.stat(primary), sibling=await fs.stat(repository);
  assert(sibling.isDirectory()&&(parent.dev!==sibling.dev||parent.ino!==sibling.ino),
    'Final QA companion aliases the primary repository');
  const dotGit=path.join(repository,'.git'), identity=await fs.lstat(dotGit);
  assert(identity.isDirectory()&&!identity.isSymbolicLink()&&await fs.realpath(dotGit)===dotGit,
    'Final QA companion requires its own Git checkout');
  return {repository,dotGit,identity};
}
export async function captureFinalQaCompanions(primary, entries, approvedWork, git) {
  if(!entries.length)return []; // Keep old one-repo receipts byte-compatible.
  assert(!hasUntrustedGitAuthorityOverride(process.env),'Untrusted Git authority override');
  const work=[];
  for(const {directory,base,paths} of entries){
    const {repository,dotGit,identity}=await physicalSibling(primary,directory);
    const resolve=async()=>String(await git(repository,['rev-parse','--show-toplevel','--absolute-git-dir','HEAD^{commit}'])).trimEnd().split('\n');
    const [root,gitDir,revision]=await resolve();
    assert(root===repository&&gitDir===dotGit&&oid.test(revision),'Final QA companion identity is unproven');
    // A repository-local ref or untracked directory never extends approved scope.
    await git(repository,['merge-base','--is-ancestor',base,revision]);
    const names=(await git(repository,['diff-tree','--no-commit-id','--no-renames','--ignore-submodules=none','--name-only','-r','-z',base,revision]))
      .toString('utf8').split('\0').filter(Boolean);
    assert(names.every(name=>paths.includes(name)),'Companion diff includes a path outside approved Final QA scope');
    const inputs=[],changes=[];
    for(const name of paths){
      const head=await entry(git,repository,revision,name);
      const current=await verifyWorkingFile(repository,head);
      inputs.push(current);
      if(names.includes(name))changes.push({path:name,before:await entry(git,repository,base,name),after:current});
    }
    for(const file of inputs)assert(JSON.stringify(await verifyWorkingFile(repository,file))===JSON.stringify(file),'Companion input changed during capture');
    const again=await fs.lstat(dotGit);
    assert(again.dev===identity.dev&&again.ino===identity.ino&&again.isDirectory()
      &&JSON.stringify(await resolve())===JSON.stringify([root,gitDir,revision]),'Companion repository changed during capture');
    work.push({repository,revision,approvedWork,reviewBase:base,inputs,changes,checkout:[identity.dev,identity.ino]});
  }
  return work;
}

// The offline reader never launches Git. Exact before/after data is admitted
// from a verified completed QA receipt and checked again by review preflight.
const shape=(item,names)=>item&&typeof item==='object'&&!Array.isArray(item)
  &&Object.keys(item).sort().join(',')===names;
const safeEntry=(item,name)=>item?.path===name&&(
  item.kind==='absent'&&shape(item,'kind,path')||
  item.kind==='file'&&shape(item,'kind,mode,path,sha256')
    &&/^sha256:[a-f0-9]{64}$/u.test(item.sha256)&&Number.isInteger(item.mode)&&item.mode>=0&&item.mode<=0o777);
export async function observeFinalQaCompanions(primary, entries, approvedWork, testedWork, readRevision) {
  if(testedWork.length!==entries.length)return false;
  try{
    for(const [index,{directory,base,paths}] of entries.entries()){
      const {repository,identity}=await physicalSibling(primary,directory);
      const row=testedWork[index];
      if(!shape(row,'approvedWork,changes,checkout,inputs,repository,reviewBase,revision')
        ||row.repository!==repository||row.reviewBase!==base||row.approvedWork!==approvedWork
        ||JSON.stringify(row.checkout)!==JSON.stringify([identity.dev,identity.ino])||!oid.test(row.revision)
        ||await readRevision(repository)!==row.revision||!Array.isArray(row.inputs)||row.inputs.length!==paths.length
        ||!Array.isArray(row.changes)||row.changes.length>paths.length)return false;
      const checked=new Map();
      for(const [i,name] of paths.entries()){
        const file=row.inputs[i];
        if(!safeEntry(file,name)||JSON.stringify(await verifyWorkingFile(repository,file))!==JSON.stringify(file))return false;
        checked.set(name,file);
      }
      const changes=new Set();
      for(const change of row.changes){
        if(!shape(change,'after,before,path')||!checked.has(change.path)||changes.has(change.path)
          ||!safeEntry(change.before,change.path)||JSON.stringify(change.after)!==JSON.stringify(checked.get(change.path)))return false;
        changes.add(change.path);
      }
      const latest=await physicalSibling(primary,directory);
      if(latest.identity.dev!==identity.dev||latest.identity.ino!==identity.ino||await readRevision(repository)!==row.revision)return false;
    }
    return true;
  }catch{return false;}
}

// Deliberately bounded first release: a direct Node .mjs check gets only
// exact regular input leaves, no directory wildcards, child-process or write grants.
// Node permissions guard cooperative reviewed code, not an adversarial program.
export async function restrictFinalQaVerification({verification,primary,entries,companions,nodeExecutable}) {
  const request=verification.checks[0];
  const clean=name=>typeof name==='string'&&path.isAbsolute(name)&&!/[*,\x00-\x1f\x7f]/u.test(name);
  const files=new Set();
  const add=async(root,entry)=>{
    if(entry.kind!=='file')return;
    const physical=path.resolve(root,entry.path),relative=path.relative(root,physical);
    assert(relative&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)
      &&!relative.split(path.sep).includes('.git')&&clean(physical)&&await fs.realpath(physical)===physical,
    'Final QA input must be a physical file within its approved repository');
    const stat=await fs.lstat(physical);
    assert(stat.isFile()&&stat.nlink===1,'Final QA input is not a regular single-link file');
    files.add(physical);
  };
  assert(request?.executable==='node'&&request.args?.[0]?.endsWith('.mjs')
    &&!request.args[0].startsWith('-')&&path.isAbsolute(request.cwd)
    &&process.allowedNodeEnvironmentFlags.has('--permission')&&clean(nodeExecutable),
  'Companion QA requires a direct Node .mjs recipe and supported permissions');
  for(const entry of entries)await add(primary,entry);
  for(const work of companions)for(const entry of work.inputs)await add(work.repository,entry);
  const entrypoint=path.resolve(request.cwd,request.args[0]);
  assert(files.size<=128&&files.has(entrypoint)&&entrypoint.startsWith(primary+path.sep),
    'Companion QA recipe entrypoint is not in the approved primary input set');
  return {...verification,checks:[{...request,executable:nodeExecutable,
    args:['--permission',...[...files].sort().map(file=>'--allow-fs-read='+file),entrypoint,...request.args.slice(1)]}]};
}

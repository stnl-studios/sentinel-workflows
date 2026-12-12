import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {constants, createReadStream, promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';

const exec=promisify(execFile);
const format='sentinel-test-progress-v5';
export const structuralFile='scripts/validate.sh --structure-only';
const digest=value=>createHash('sha256').update(value).digest('hex');
const controls=new Set(['SENTINEL_TEST_PROGRESS_REPORT','SENTINEL_TEST_RESUME_FROM','SENTINEL_TEST_REPORT','SENTINEL_TEST_PAUSE_AFTER_SECONDS','HOSTNAME','SHLVL','_']);

async function git(root,args) {
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('GIT_')));
  return (await exec('git',['-C',root,...args],{cwd:root,env,maxBuffer:16*1024*1024})).stdout;
}

async function fileDigest(file) {
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file))hash.update(chunk);
  return hash.digest('hex');
}

async function toolIdentity(root,name) {
  for(const directory of (process.env.PATH??'').split(path.delimiter)){
    const file=path.resolve(root,directory,name);
    try {await fs.access(file,constants.X_OK);if(!(await fs.stat(file)).isFile())continue;}
    catch(error){if(['ENOENT','ENOTDIR','EACCES'].includes(error.code))continue;throw error;}
    const real=await fs.realpath(file);
    const {stdout}=await exec(real,['--version'],{cwd:root});
    return [real,await fileDigest(real),stdout.trim()];
  }
  throw new Error('Cannot fingerprint required test tool: '+name);
}

export async function progressIdentity(root,listed,boot) {
  const head=(await git(root,['rev-parse','HEAD'])).trim();
  const gitRoot=(await git(root,['rev-parse','--show-toplevel'])).trim();
  if(await fs.realpath(gitRoot)!==root)throw new Error('The test checkout must be the verified Git root');
  const trackedAndUnignored=(await git(root,['ls-files','--cached','--others','--exclude-standard','-z'])).split('\0').filter(Boolean);
  // Catalogued test entry points are evidence inputs even when Git ignores them.
  const files=[...new Set([...trackedAndUnignored,...listed,'scripts/validate.sh'])].sort();
  const inputs=createHash('sha256');
  for(const file of files){
    const name=path.join(root,file);
    const stat=await fs.lstat(name).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
    if(stat&&!stat.isFile())throw new Error('Checkpoint inputs must be regular files: '+file);
    inputs.update(JSON.stringify([file,stat?.mode??null,stat?digest(await fs.readFile(name)):null])+'\n');
  }
  // This dependency tree is optional. Hash installed files when present, not just the lockfile.
  async function dependencies(directory,dependencyRoot) {
    const entries=await fs.readdir(directory,{withFileTypes:true}).catch(error=>{if(error.code==='ENOENT')return [];throw error;});
    for(const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))){
      const name=path.join(directory,entry.name);
      if(entry.isDirectory())await dependencies(name,dependencyRoot);
      else if(entry.isFile())inputs.update(JSON.stringify([path.relative(root,name),(await fs.stat(name)).mode,await fileDigest(name)])+'\n');
      else if(entry.isSymbolicLink()){
        const target=await fs.realpath(name);
        if(!target.startsWith(dependencyRoot+path.sep)||!(await fs.stat(target)).isFile())
          throw new Error('Checkpoint dependency link must target a local file: '+path.relative(root,name));
        inputs.update(JSON.stringify([path.relative(root,name),target,(await fs.stat(target)).mode,await fileDigest(target)])+'\n');
      } else throw new Error('Unsupported checkpoint dependency: '+path.relative(root,name));
    }
  }
  for(const relative of ['node_modules','agents/codex/node_modules']){
    const directory=path.join(root,relative);
    inputs.update(JSON.stringify([relative,(await fs.stat(directory).catch(error=>{
      if(error.code==='ENOENT')return null;
      throw error;
    }))?.mode??null])+'\n');
    await dependencies(directory,directory);
  }
  const env=Object.entries(process.env).filter(([key])=>!controls.has(key)).sort(([a],[b])=>a.localeCompare(b));
  const fingerprint=data=>digest(JSON.stringify(data));
  const nativeTools=await Promise.all(['bash','git'].map(name=>toolIdentity(root,name)));
  // A sealed pause is safe across a changing container hostname when the
  // machine identity and every other compatibility input still match.
  return {
    source:fingerprint([head,root,listed,inputs.digest('hex')]),
    runtime:fingerprint([os.release(),process.platform,process.arch,process.execPath,process.versions,nativeTools]),
    machine:boot?.machine??fingerprint(os.hostname()),
    environment:fingerprint(env)
  };
}

export async function linuxBootIdentity() {
  if(process.platform!=='linux')return null;
  try {
    const machine=(await fs.readFile('/etc/machine-id','utf8')).trim();
    const boot=(await fs.readFile('/proc/sys/kernel/random/boot_id','utf8')).trim();
    if(!/^[a-f0-9]{32}$/u.test(machine)||!/[1-9a-f]/u.test(machine)||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(boot)||!/[1-9a-f]/u.test(boot))return null;
    return {machine:digest(machine),session:digest(boot),host:digest(os.hostname())};
  } catch { return null; }
}

export function progressHeader(identity,boot,journal,previous,inherited,structural){return {format,identity,boot,journal,previous,inherited,structural};}
export function receiptChain(previous,row){return digest(JSON.stringify([previous,row]));}
export function journalSeed(header){return digest(JSON.stringify(header));}

function rebootVerified(before,after) {
  const sha=value=>typeof value==='string'&&/^[0-9a-f]{64}$/u.test(value);
  return sha(before?.machine)&&sha(before?.host)&&sha(before?.session)&&sha(after?.session)&&
    before.machine===after?.machine&&before.host===after?.host&&before.session!==after.session;
}

export function pauseSeal(rows){return {checkpoint:'paused-at-file-boundary',digest:digest(rows.map(row=>JSON.stringify(row)+'\n').join(''))};}

export async function jobLogDigest(file) {
  const log=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const stat=await log.stat();
    if(!stat.isFile()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid()))
      throw new Error('Expected a private, owned test log');
    const hash=createHash('sha256');
    for await(const chunk of log.createReadStream({autoClose:false}))hash.update(chunk);
    return hash.digest('hex');
  } finally {await log.close();}
}

export function delegationRow(item,rows) {
  const passed=[item.target,item.coveredBy].every(file=>rows.some(result=>result.file===file&&result.status==='passed'));
  return {file:item.file,status:passed?'passed-delegation':'failed-delegation',exitCode:passed?0:1,durationSeconds:0,
    target:item.target,coveredBy:item.coveredBy,reason:item.reason};
}

async function syncDirectory(directory) {
  const handle=await fs.open(directory,'r');
  try {await handle.sync();} finally {await handle.close();}
}

export async function claimResume(previous,header) {
  const temporary=previous+'.claim-'+randomUUID();
  const handle=await fs.open(temporary,'wx',0o600);
  try {
    try {await handle.writeFile(journalSeed(header)+'\n');await handle.sync();}
    finally {await handle.close();}
    // Publish the already durable claim atomically, without replacing any owner.
    await fs.link(temporary,previous+'.resumed');
    await syncDirectory(path.dirname(previous));
  } finally {await fs.unlink(temporary);}
}

export async function syncJournalDirectory(journal) {await syncDirectory(path.dirname(journal));}

export async function readResumeProgress(file,identity,listed,excluded,delegations,boot) {
  const stat=await fs.lstat(file);
  if(!stat.isFile()||(stat.mode&0o077)!==0||(process.getuid&&stat.uid!==process.getuid())||stat.size>16*1024*1024)
    throw new Error('Expected a private regular progress file of at most 16 MiB');
  const content=await fs.readFile(file,'utf8');
  if(!content.endsWith('\n'))throw new Error('Progress file is truncated');
  const records=content.slice(0,-1).split('\n').map(line=>JSON.parse(line));
  const header=records.shift();
  if(header?.format!==format)throw new Error('Progress journal format is incompatible');
  if(header.journal!==file)throw new Error('Progress journal is not at its original canonical location');
  const mismatches=Object.keys(identity).filter(key=>identity[key]!==header.identity?.[key]);
  if(mismatches.length)throw new Error('Progress identity does not match this checkout and environment: '+mismatches.join(', '));
  const seal=records.at(-1)?.checkpoint?records.pop():null;
  if(!seal&&!rebootVerified(header.boot,boot))
    throw new Error('No verified pause or Linux reboot; start a fresh run');
  let chain=journalSeed(header);
  const rows=records.map(record=>{
    if(!record||typeof record!=='object'||Array.isArray(record))throw new Error('Invalid progress row');
    const {receipt,...row}=record;
    chain=receiptChain(chain,row);
    if(receipt!==chain)throw new Error('Progress receipt integrity check failed');
    return row;
  });
  const expected=pauseSeal(rows);
  if(seal&&(seal.checkpoint!==expected.checkpoint||seal.digest!==expected.digest))
    throw new Error('No verified pause at a test boundary; start a fresh run');
  const count=excluded.length+listed.length;
  const completed=rows.slice(0,count);
  const derived=rows.slice(completed.length);
  if(header.previous!==null){
    if(typeof header.previous!=='string'||!path.isAbsolute(header.previous)||!Number.isSafeInteger(header.inherited)||
       header.inherited<excluded.length||header.inherited>completed.length)
      throw new Error('Incomplete inherited progress prefix');
    const claim=await fs.readFile(header.previous+'.resumed','utf8').catch(()=>null);
    if(claim!==journalSeed(header)+'\n')throw new Error('Inherited progress was not claimed by this successor');
  } else if(header.inherited!==0||header.structural!==null)throw new Error('Invalid original progress header');
  const same=(left,right)=>Object.keys(left).length===Object.keys(right).length&&Object.keys(right).every(key=>left[key]===right[key]);
  const final=derived.at(-1)?.file===structuralFile?derived.pop():null;
  if(derived.length>delegations.length||derived.some((row,index)=>!same(row,delegationRow(delegations[index],completed)))||
     (final&&derived.length!==delegations.length))
    throw new Error('Invalid delegation tail in progress journal');
  const validResult=(row,file)=>row?.file===file&&Number.isInteger(row.exitCode)&&row.exitCode>=0&&
    row.status===(row.exitCode===0?'passed':'failed')&&Number.isFinite(row.durationSeconds)&&row.durationSeconds>=0&&
    typeof row.log==='string'&&path.isAbsolute(row.log)&&/^[a-f0-9]{64}$/u.test(row.logSha256??'');
  const valid=completed.length>=excluded.length&&
    completed.every((row,index)=>{
      if(index<excluded.length){
        const item=excluded[index];
        return row?.file===item.file&&row.status==='excluded-fixture'&&row.durationSeconds===0&&row.reason===item.reason;
      }
      return validResult(row,listed[index-excluded.length]);
    });
  if(!valid)throw new Error('Progress rows do not match the audited catalog prefix');
  const inheritedFinal=header.structural;
  if(inheritedFinal!==null&&(header.inherited!==count||!validResult(inheritedFinal,structuralFile)||
     (final&&!same(final,inheritedFinal))))
    throw new Error('Invalid inherited structural result');
  if(final&&!validResult(final,structuralFile))throw new Error('Invalid structural result');
  const structural=final??inheritedFinal;
  for(const row of [...completed.slice(excluded.length),...(structural?[structural]:[])]) {
    if(await jobLogDigest(row.log)!==row.logSha256)throw new Error('Test log does not match receipt: '+row.file);
  }
  return {rows:completed,structural,reason:seal?'planned-pause':'verified-linux-reboot'};
}

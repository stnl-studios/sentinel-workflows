// Producer-owned observation of the reviewed direct-exec recipe. No shell parser.
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readOwnedFile, parseStrictJson, persistAllocation, syncLockParent } from './execution-publication.mjs';

const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const fail = message => { throw new Error(`runner verification: ${message}`); };
const canonical=value=>JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a<b?-1:a>b?1:0)):item);
const hash = value => `sha256:${createHash('sha256').update(value).digest('hex')}`;
const quote = value => /^[A-Za-z0-9_./:=+-]+$/u.test(value) ? value : "'" + value.replaceAll("'", "'\\''") + "'";
export const verificationCommand = check => [check.executable, ...check.args].map(quote).join(' ');

// Same-operation replay binding only. This does not authorize cross-phase reuse
// or claim that arbitrary commands are deterministic/hermetic.
async function executionContext(verification, env, outputFile, invocationBinding) {
  const executables=[];
  for(const check of verification.checks) {
    const candidates=check.executable.includes('/')?[path.resolve(check.cwd,check.executable)]
      :(env.PATH??'/usr/bin:/bin').split(path.delimiter).map(dir=>path.resolve(check.cwd,dir||'.',check.executable));
    let selected=null;
    for(const candidate of candidates) {
      try {await fs.access(candidate,constants.X_OK);const metadata=await fs.stat(candidate);if(metadata.isFile()){selected=await fs.realpath(candidate);break;}}
      catch(error) {if(!['ENOENT','ENOTDIR','EACCES'].includes(error.code))throw error;}
    }
    if(!selected)fail('executable cannot be fingerprinted before verification');
    const before=await fs.stat(selected),bytes=await fs.readFile(selected),after=await fs.stat(selected);
    if(before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||bytes.length!==after.size)
      fail('executable changed while fingerprinting');
    executables.push({path:selected,sha256:hash(bytes),mode:after.mode&0o777});
  }
  return {format:'stnl-same-operation-context-v1',platform:process.platform,architecture:process.arch,
    invocation:{outputFile:path.resolve(outputFile),binding:structuredClone(invocationBinding)},
    invocationSha256:hash(canonical({outputFile:path.resolve(outputFile),binding:invocationBinding})),
    environmentSha256:hash(JSON.stringify(Object.fromEntries(Object.entries(env).sort(([a],[b])=>a<b?-1:a>b?1:0)))),executables};
}

export function assertRunnerVerification(observation, verification) {
  if (!observation || !['stnl-runner-verification-v1','stnl-runner-execution-v2'].includes(observation.format) || observation.status !== 'completed'
    || !equal(observation.verification, verification) || !Array.isArray(observation.checks)
    || observation.checks.length !== verification.checks.length) fail('receipt recipe binding differs or did not conclude');
  for (const [index, check] of observation.checks.entries()) {
    if (!equal(check.request, verification.checks[index]) || check.command !== verificationCommand(check.request)
      || !Number.isSafeInteger(check.exit) || check.stdoutSha256 !== hash(check.stdout)
      || check.stderrSha256 !== hash(check.stderr)
      || (!check.budget && Object.hasOwn(check.request,'timeoutMs'))
      || (check.budget && (check.budget.effectiveMs===null || !equal(check.budget,commandBudget(check.request,check.budget.hostCapMs===null?undefined:String(check.budget.hostCapMs)))))) fail('receipt observed command differs from recipe');
  }
  return observation.checks.map(({command,exit}) => ({command,exit}));
}

// Report an immutable result produced earlier, not permission to execute or replay.
// The recorded producer context describes the test that ran; the reader's
// environment is not an input to that historical test.
export function assertCompletedRunnerReceipt(observation, { verification, outputFile, invocationBinding, workState }) {
  assertRunnerVerification(observation, verification);
  const context = observation.executionContext;
  const invocation = { outputFile: path.resolve(outputFile), binding: invocationBinding };
  const isSha256 = value => typeof value === 'string' && /^sha256:[0-9a-f]{64}$/u.test(value);
  if (observation.format !== 'stnl-runner-execution-v2'
      || context?.format !== 'stnl-same-operation-context-v1'
      || typeof context.platform !== 'string' || !context.platform
      || typeof context.architecture !== 'string' || !context.architecture
      || canonical(context.invocation) !== canonical(invocation)
      || context.invocationSha256 !== hash(canonical(invocation))
      || !isSha256(context.environmentSha256)
      || !Array.isArray(context.executables) || context.executables.length !== verification.checks.length
      || context.executables.some(executable => typeof executable?.path !== 'string' || !path.isAbsolute(executable.path)
        || !isSha256(executable.sha256) || !Number.isInteger(executable.mode)
        || executable.mode < 0 || executable.mode > 0o777)
      || observation.workStateSha256 !== hash(JSON.stringify(workState))) {
    fail('completed receipt context or tested work differs');
  }
}

const maxTimeoutMs=2_147_483_647;
const outputLimit=4*1024*1024; // Per stream, as with the previous execFile runner.
const validTimeout=value=>Number.isSafeInteger(value)&&value>=1&&value<=maxTimeoutMs;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

function commandBudget(request, reportedHostCap) {
  if (Object.hasOwn(request,'timeoutMs') && !validTimeout(request.timeoutMs))
    fail('invalid approved timeoutMs');
  if (reportedHostCap!==undefined && (!/^[0-9]+$/u.test(reportedHostCap) || !(Number(reportedHostCap)===0||validTimeout(Number(reportedHostCap)))))
    fail('invalid STNL_VERIFICATION_HOST_CAP_MS; supply the reported host cap in milliseconds or leave it unset');
  const approvedMs=request.timeoutMs??null;
  const hostCapMs=reportedHostCap===undefined?null:Number(reportedHostCap);
  const requiredMs=approvedMs??120000;
  return {approvedMs,requiredMs,hostCapMs,hostCap:hostCapMs===null?'unknown':'reported',
    effectiveMs:hostCapMs!==null&&hostCapMs<requiredMs?null:requiredMs};
}

// A POSIX detached child leads a new process group, independent of the host and
// other attempts. Never walk or signal arbitrary host PIDs. A descendant that
// deliberately leaves this group cannot be authenticated or cleaned here.
async function runCheck(request,env,flight,signal,save) {
  if (signal.aborted) return {...flight,outcome:'cancelled',runnerSignal:signal.reason,cleanup:'not-started'};
  const isolated=process.platform!=='win32';
  const child=spawn(request.executable,request.args,{cwd:request.cwd,env,shell:false,detached:isolated,
    windowsHide:true,stdio:['ignore','pipe','pipe']});
  let status=null, spawnError=null, stopping=null, started=performance.now(),closed=false,groupGone=false,outputTruncated=false;
  let pendingSave=Promise.resolve(),journalError=null,journalTimer=null;
  const capture={stdout:[],stderr:[]},size={stdout:0,stderr:0};
  const output=()=>Object.fromEntries(Object.entries(capture).map(([key,parts])=>[key,Buffer.concat(parts).toString('utf8')]));
  let done;
  const wait=new Promise(resolve=>{done=resolve;});
  const pid=child.pid??null;
  const journal=()=> {
    journalTimer=null;
    pendingSave=pendingSave.then(()=>save({...flight,pid,...output(),outputTruncated})).catch(error=>{
      journalError=error;stop('evidence-write-failed');
    });
  };
  const signalOwned=sig=>{
    if(!pid||groupGone)return 'absent';
    if(!isolated && status!==null) return 'unconfirmed';
    try { process.kill(isolated?-pid:pid,sig);return 'present'; }
    catch(error) { if(error.code==='ESRCH'){groupGone=true;return 'absent';}return 'unconfirmed'; }
  };
  const stop=(outcome,runnerSignal=null)=>{
    if(stopping)return;
    stopping={outcome,runnerSignal};
    signalOwned('SIGTERM');
    done();
  };
  const onCancel=()=>stop('cancelled',signal.reason);
  for(const stream of ['stdout','stderr']) child[stream].on('data',bytes=>{
    const limit=outputLimit-size[stream];
    if(bytes.length>limit)outputTruncated=true;
    if(limit>0){const chunk=bytes.subarray(0,limit);size[stream]+=chunk.length;capture[stream].push(chunk);}
    if(journalTimer===null)journalTimer=setTimeout(journal,25);
    if(outputTruncated)stop('output-limit');
  });
  child.once('error',error=>{spawnError=error.code??'UNKNOWN';done();});
  child.once('exit',(exit,childSignal)=>{
    status={exit,signal:childSignal};
    if(isolated)signalOwned(0); // Once absent, never target this group number again.
    if(childSignal)stop('signal');
  });
  child.once('close',()=>{closed=true;done();});
  signal.addEventListener('abort',onCancel,{once:true});
  const elapsed=()=>Math.ceil(performance.now()-started);
  const timer=setTimeout(()=>stop('timeout'),Math.max(0,flight.budget.effectiveMs-elapsed()));
  journal();
  let cleanup='not-requested';
  try {
    await wait;
    if(stopping) {
      // Give the process group bounded time to exit on TERM, then use KILL only
      // while that same isolated group still exists. Sending a signal is not proof.
      let presence=signalOwned(0);
      for(let n=0;n<10&&presence==='present';n++){await pause(25);presence=signalOwned(0);}
      if(presence==='present')signalOwned('SIGKILL');
      for(let n=0;n<20&&(presence==='present'||!closed);n++){
        await pause(25);presence=signalOwned(0);
      }
      cleanup=isolated&&presence==='absent'&&closed?'owned-group-exited':'unconfirmed';
      // A process outside the attempt's group could still hold inherited pipes.
      if(!closed){child.stdout.destroy();child.stderr.destroy();child.unref();}
    }
  } finally {
    clearTimeout(timer);
    clearTimeout(journalTimer);
    signal.removeEventListener('abort',onCancel);
    await pendingSave;
  }
  if(journalError)throw journalError;
  return {...flight,pid,...output(),outputTruncated,elapsedMs:elapsed(),cleanup,
    outcome:stopping?.outcome??(spawnError?'spawn-error':status?.exit===0?'passed':'failed'),
    signal:status?.signal??null,runnerSignal:stopping?.runnerSignal??null,spawnError,
    exit:status?.exit??null};
}

// A pending/uncertain saved observation is never rerun. Completed observations
// are reusable only for the exact recipe, inside the same runner-origin directory.
export async function executeRunnerVerification({ verification, outputFile, observeState = null, startGuard = action => action(), captureChangedState = null, invocationBinding = null, restrictedEnvironment = false }) {
  const env = restrictedEnvironment
    ? {PATH:'/usr/bin:/bin',LANG:'C.UTF-8',...(process.env.STNL_VERIFICATION_HOST_CAP_MS===undefined?{}:
        {STNL_VERIFICATION_HOST_CAP_MS:process.env.STNL_VERIFICATION_HOST_CAP_MS})}
    : {...process.env};
  delete env.NODE_TEST_CONTEXT;
  // Host tool-call identity changes between verify and draft-validation calls.
  // It is transport metadata, not a recipe input: exclude it from BOTH the
  // child environment and its fingerprint; all functional inputs remain bound.
  delete env.CODEX_TOOL_CALL_ID;
  const existing = await fs.lstat(outputFile).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (existing) {
    const observation = parseStrictJson((await readOwnedFile(outputFile)).bytes.toString('utf8'));
    if(observation.status==='started')
      fail(`receipt has no terminal outcome (producer may be active or lost); cleanup unconfirmed, never replay. Receipt: ${outputFile}`);
    if(['interrupted','blocked'].includes(observation.status))
      fail(`receipt records ${observation.interruption?.outcome??observation.status}; never replay. Receipt: ${outputFile}`);
    assertRunnerVerification(observation, verification);
    // Existing v1 retains its original same-operation behavior, without a
    // retroactive fingerprint or a claim of context-bound replay.
    if(observation.format==='stnl-runner-execution-v2'&&!equal(observation.executionContext,await executionContext(verification,env,outputFile,invocationBinding)))
      fail('completed recipe context is stale; preserve it without another execution');
    if (observeState && observation.workStateSha256 !== hash(JSON.stringify(await observeState()))) fail('completed recipe observation is stale; never replay it');
    return observation;
  }
  const budgets=verification.checks.map(check=>commandBudget(check,env.STNL_VERIFICATION_HOST_CAP_MS));
  const contextBefore=await executionContext(verification,env,outputFile,invocationBinding);
  const observation=await startGuard(async()=>{
    const workStateBefore=captureChangedState?await captureChangedState():null;
    const workStateSha256 = observeState ? hash(JSON.stringify(await observeState())) : null;
    const started = { format:'stnl-runner-execution-v2', status:'started', verification, workStateSha256, executionContext:contextBefore, checks:[],
      ...(captureChangedState?{workStateBefore}:{}) };
    const handle = await fs.open(outputFile, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(started)+'\n'); await handle.sync(); } finally { await handle.close(); }
    await syncLockParent(path.dirname(outputFile));
    return started;
  });
  const workStateSha256=observation.workStateSha256;
  const cancel=new AbortController();
  const onInterrupt = () => cancel.abort('SIGINT');
  const onTerminate = () => cancel.abort('SIGTERM');
  const persist=async()=>{await persistAllocation(outputFile,observation);await syncLockParent(path.dirname(outputFile));};
  process.on('SIGINT',onInterrupt);process.on('SIGTERM',onTerminate);
  try {
    for (const [index,request] of verification.checks.entries()) {
      const budget=budgets[index];
      const flight={request,command:verificationCommand(request),budget,stdout:'',stderr:'',cleanup:'unconfirmed'};
      if(budget.effectiveMs===null) {
        observation.status='blocked';
        observation.interruption={...flight,outcome:'host-cap',cleanup:'not-started'};
        await persist();
        fail(`${request.id} not launched: reported host cap ${budget.hostCapMs} ms cannot honor ${budget.requiredMs} ms; run on a host with a sufficient cap or obtain approval for a different budget. Receipt: ${outputFile}`);
      }
      observation.inFlight=flight;
      await persist(); // Host loss cannot imply an exit or erase prior checks.
      const result=await runCheck(request,env,flight,cancel.signal,async checkpoint=>{
        observation.inFlight=checkpoint;await persist();
      });
      delete observation.inFlight;
      const observed={...result,stdoutSha256:hash(result.stdout),stderrSha256:hash(result.stderr)};
      if(!['passed','failed'].includes(result.outcome)||!Number.isSafeInteger(result.exit)){
        observation.status='interrupted';
        observation.interruption=observed;
        await persist();
        fail(`${request.id} ${result.outcome} (approved: ${budget.approvedMs??'not specified'} ms, effective: ${budget.effectiveMs} ms, signal: ${result.signal??result.runnerSignal??'none observed'}, cleanup: ${result.cleanup}); receipt preserved at ${outputFile}`);
      }
      const {command,exit,stdout,stderr,stdoutSha256,stderrSha256}=observed;
      observation.checks.push({request,command,exit,stdout,stderr,stdoutSha256,stderrSha256,budget});
      await persist();
    }
  } finally {
    process.removeListener('SIGINT',onInterrupt);process.removeListener('SIGTERM',onTerminate);
  }
  if(cancel.signal.aborted){
    observation.status='interrupted';
    observation.interruption={outcome:'cancelled',runnerSignal:cancel.signal.reason,cleanup:'not-requested'};
    await persist();
    fail(`cancelled after checks; receipt preserved at ${outputFile}`);
  }
  if(!equal(await executionContext(verification,env,outputFile,invocationBinding),contextBefore)) {
    observation.status='context-changed';await persistAllocation(outputFile,observation);
    fail('executable context changed during verification; preserve observation without replay');
  }
  const workStateAfter=observeState?await observeState():null;
  if (observeState && workStateSha256 !== hash(JSON.stringify(workStateAfter))) {
    observation.status = 'inputs-changed';
    if(captureChangedState)observation.workStateAfter=await captureChangedState();
    await persistAllocation(outputFile, observation);
    fail('product/verification inputs changed while the recipe ran; preserve pending observation');
  }
  observation.status = 'completed';
  if(captureChangedState)delete observation.workStateBefore;
  await persistAllocation(outputFile, observation);
  assertRunnerVerification(observation, verification); return observation;
}

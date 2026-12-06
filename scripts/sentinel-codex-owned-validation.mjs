// Explicit alternate launch; the stock Codex command never selects it.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {appServerRpc} from '../agents/codex/runtime/app-server-transport.mjs';
import {runOwnedFormalValidation,resumeOwnedFormalValidation} from '../agents/codex/runtime/optional-formal-validation.mjs';

const refusal=(code,message)=>Object.assign(Error(message),{code});
const usage=`Usage:
  node scripts/sentinel-codex-owned-validation.mjs run --codex EXE --home PRIVATE_CODEX_HOME --handle HANDLE --spec SPEC --slice SLICE --activation ID
  node scripts/sentinel-codex-owned-validation.mjs resume --codex EXE --home PRIVATE_CODEX_HOME --handle HANDLE`;
function args(argv){
  const [operation,...pairs]=argv;
  const names=operation==='run'?['codex','home','handle','spec','slice','activation']
    :operation==='resume'?['codex','home','handle']:null;
  if(!names||pairs.length!==2*names.length)throw Error(usage);
  const o=Object.create(null);
  for(let i=0;i<pairs.length;i+=2){
    const name=pairs[i].slice(2),value=pairs[i+1];
    if(pairs[i]!==`--${name}`||!names.includes(name)||Object.hasOwn(o,name)||!value||value.startsWith('--'))throw Error(usage);
    o[name]=value;
  }
  if(!['codex','home','handle',...(operation==='run'?['spec']:[])].every(n=>path.isAbsolute(o[n])))
    throw Error('Executable, isolated home, handle and spec paths must be absolute.');
  return {operation,...o};
}
async function selectedHome(input){
  const home=await fs.realpath(input),dir=await fs.stat(home);
  const stock=[path.join(os.homedir(),'.codex'),process.env.CODEX_HOME].filter(Boolean);
  for(const candidate of stock){
    const original=await fs.realpath(candidate).catch(()=>path.resolve(candidate));
    if(home===original||home.startsWith(original+path.sep))throw refusal('PRIVATE_CODEX_HOME_REQUIRED','Use a separate Codex home, not the regular installation.');
  }
  if(!dir.isDirectory()||(dir.mode&0o777)!==0o700||process.getuid?.()!==dir.uid)
    throw refusal('PRIVATE_CODEX_HOME_PERMISSIONS','The selected Codex home must be a private, user-owned directory.');
  return home;
}
async function controlledFile(file,{read=false}={}){
  if(await fs.realpath(path.dirname(file))!==path.dirname(file))throw refusal('PHYSICAL_HANDLE_DIRECTORY_REQUIRED','Use a physical handle directory.');
  if(!read)return;
  const s=await fs.lstat(file);
  if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o077)!==0||s.size>8192)throw refusal('PRIVATE_SENTINEL_HANDLE_REQUIRED','Use the original private Sentinel handle.');
  return JSON.parse(await fs.readFile(file,'utf8'));
}
async function withAppServer({executable,home,cwd},run){
  const child=spawn(executable,['-c','analytics.enabled=false','-c','features.multi_agent_v2=true',
    '-c','web_search="disabled"','app-server','--listen','stdio://'],{
    shell:false,cwd,env:{PATH:process.env.PATH,HOME:home,CODEX_HOME:home,XDG_RUNTIME_DIR:home,RUST_LOG:'warn'},
    stdio:['pipe','pipe','pipe'],
  });
  const rpc=appServerRpc({input:child.stdout,output:child.stdin,diagnostics:child.stderr,timeoutMs:12000});
  child.once('error',()=>rpc.close());
  child.once('exit',()=>rpc.close());
  try{
    await rpc.request('initialize',{clientInfo:{name:'sentinel_owned_validation',version:'0.1.0'},
      capabilities:{experimentalApi:true}});
    rpc.notify('initialized');
    return await run(rpc);
  }finally{rpc.close();child.stdin.end();child.kill();}
}
async function main(){
  const o=args(process.argv.slice(2)),home=await selectedHome(o.home);
  if(o.operation==='resume'){
    const handle=await controlledFile(o.handle,{read:true});
    const cwd=path.dirname(handle.specPath);
    return withAppServer({executable:o.codex,home,cwd},rpc=>resumeOwnedFormalValidation(rpc,{handle}));
  }
  await controlledFile(o.handle);
  // Open before reserving so an invalid or occupied path cannot strand an owner.
  const fd=await fs.open(o.handle,'wx',0o600);
  let attemptedHandleWrite=false;
  try{
    return await withAppServer({executable:o.codex,home,cwd:path.dirname(o.spec)},rpc=>
      runOwnedFormalValidation(rpc,{specPath:o.spec,slice:o.slice,expectedActivationId:o.activation,
        onReserved:async handle=>{attemptedHandleWrite=true;await fd.writeFile(JSON.stringify(handle));await fd.sync();},
      }));
  }finally{
    const stat=await fd.stat();
    await fd.close();
    if(!attemptedHandleWrite){
      const current=await fs.lstat(o.handle).catch(()=>null);
      if(current?.dev===stat.dev&&current.ino===stat.ino&&current.size===0)await fs.unlink(o.handle);
    }
  }
}
try{console.log(JSON.stringify(await main()));}
catch(error){
  // Do not print native message content or provider diagnostics.
  console.error(error.message===usage?usage:JSON.stringify({state:'stopped',
    reason:/^[A-Z_]+$/u.test(error.code??'')?error.code:'OWNED_VALIDATION_STOPPED',nextAction:'stop-and-diagnose',mayReplay:false}));
  process.exitCode=1;
}

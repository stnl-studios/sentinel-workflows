// Each child process owns one attempt. The host sees only an explicit review
// packet, in an empty working directory, and no implicit project or MCP config.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  readCodexStructuredReview, readClaudeStructuredReview, reviewOutputSchema, structuredReviewPrompt,
  certifyStructuredReview,
} from './structured-review.mjs';

const exec=promisify(execFile);
const fail=message=>Object.assign(new Error(message),{code:'STRUCTURED_REVIEW_HOST_UNAVAILABLE'});
const features=['shell_tool','view_image','multi_agent','multi_agent_v2','goals','memories'];

export function structuredReviewArgs(host,schemaFile){
  switch(host){
    case 'codex':return ['exec','--ephemeral','--ignore-user-config','--ignore-rules','--skip-git-repo-check',
      '--sandbox','read-only','--json','--output-schema',schemaFile,
      '-c','approval_policy="never"','-c','web_search="disabled"','-c','mcp_servers={}',
      '-c','project_doc_max_bytes=0',
      '-c','memories.use_memories=false','-c','memories.generate_memories=false',
      ...features.flatMap(name=>['--disable',name]),'-'];
    case 'claude-code':return ['-p','--output-format','json','--json-schema',JSON.stringify(reviewOutputSchema),
      '--tools','','--strict-mcp-config','--mcp-config','{"mcpServers":{}}',
      '--setting-sources','','--no-session-persistence'];
    default:throw fail('unsupported structured review host');
  }
}

export async function describeStructuredReviewHost({host,executable,home}){
  if(!['codex','claude-code'].includes(host)||!path.isAbsolute(executable)||!path.isAbsolute(home)
    ||home===process.env.HOME||home===process.env.CODEX_HOME||home===process.env.CLAUDE_CONFIG_DIR)
    throw fail('select an isolated review home and an explicit host executable');
  const hostPath=await fs.realpath(executable),homePath=await fs.realpath(home);
  if(homePath!==home||!(await fs.lstat(home)).isDirectory()||!((await fs.stat(hostPath)).mode&0o111)
    ||!(await fs.stat(hostPath)).isFile())throw fail('host executable or isolated review home is unavailable');
  const userHome=process.env.HOME;
  if(userHome){
    const ordinary=await fs.realpath(userHome).catch(()=>userHome);
    if([ordinary,path.join(ordinary,'.codex'),path.join(ordinary,'.claude')].includes(homePath))
      throw fail('global home or host installation cannot be used for structured review');
  }
  return {host,executable:hostPath,home:homePath};
}

const isolatedEnv=home=>({
  PATH:'/usr/local/bin:/usr/bin:/bin:/opt/homebrew/bin',HOME:home,CODEX_HOME:home,
  CLAUDE_CONFIG_DIR:home,LANG:'C.UTF-8',NO_COLOR:'1',CI:'1',
});

export async function checkStructuredReviewLogin({host,executable,home}){
  const config=await describeStructuredReviewHost({host,executable,home});
  // A logged-out or unreachable host must not strand a reserved review.
  // The subprocess owns credential access; no status payload is persisted.
  try{
    await exec(config.executable,[host==='codex'?'login':'auth','status'],{
      cwd:config.home,env:isolatedEnv(config.home),timeout:10_000,maxBuffer:16*1024,
    });
    return true;
  }catch{return false;}
}

export async function runStructuredReviewHost({host,executable,home,packet,targetSha256,paths}){
  const config=await describeStructuredReviewHost({host,executable,home});
  const prompt=structuredReviewPrompt({targetSha256,...packet});
  const cfg=await fs.realpath(await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'stnl-review-invocation-')));
  try{
    const cwd=path.join(cfg,'empty');
    await fs.mkdir(cwd,{mode:0o700});
    const schemaFile=path.join(cfg,'review.schema.json');
    await fs.writeFile(schemaFile,JSON.stringify(reviewOutputSchema),{mode:0o600,flag:'wx'});
    const args=structuredReviewArgs(host,schemaFile);
    // No arbitrary inherited provider/MCP settings or secret environment.
    // The isolated host may retain its own authorized login.
    const child=exec(config.executable,args,{cwd,encoding:'utf8',maxBuffer:1024*1024,timeout:180_000,
      env:isolatedEnv(config.home)});
    child.child.stdin.on('error',()=>{});
    child.child.stdin.end(prompt);
    let output;
    try{output=await child;}
    catch(error){
      if(host==='codex'&&typeof error?.stdout==='string'
        &&error.stdout.split('\n').some(line=>{
          try {
            const event=JSON.parse(line);
            return event.type==='turn.failed'&&event.error?.message==='workspace routing discovery failed';
          } catch { return false; }
        })) {
        const code='NATIVE_REVIEW_HOST_ROUTING_FAILED';
        throw Object.assign(new Error(code),{code});
      }
      return null;
    }
    const response=(host==='codex'?readCodexStructuredReview:readClaudeStructuredReview)({
      stdout:output.stdout,exitCode:0,
    });
    return response?certifyStructuredReview({...response,targetSha256,paths}):null;
  }finally{await fs.rm(cfg,{recursive:true,force:true});}
}

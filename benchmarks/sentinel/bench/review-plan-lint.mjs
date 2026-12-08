import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {confined,sha256} from './core.mjs';

// The installed Initial parser checks the reviewer's existing decision
// against the still-approved bytes. This invokes no publisher or writer.
export async function lintInitialReview({workspace,tmpDir,codexHome,specPath,candidateExecutionRoot,reviewFile}){
 const root=path.dirname(workspace);
 if(workspace!==fs.realpathSync(workspace)||tmpDir!==confined(root,'temp')||codexHome!==confined(root,'home/.codex')||
    fs.realpathSync(tmpDir)!==tmpDir||fs.realpathSync(codexHome)!==codexHome)throw Error('REVIEW_LINT_CASE_ROOT');
 if(specPath!==confined(workspace,specPath)||specPath===workspace||
    candidateExecutionRoot!==confined(workspace,candidateExecutionRoot)||
    !candidateExecutionRoot.startsWith(path.join(workspace,'tmp/sentinel')+path.sep))throw Error('REVIEW_LINT_PREPARATION_SCOPE');
 if(reviewFile!==confined(tmpDir,reviewFile)||!(/^stnl-review\.[A-Za-z0-9]{8}$/u.test(path.basename(path.dirname(reviewFile))))||
    path.dirname(path.dirname(reviewFile))!==tmpDir)throw Error('REVIEW_LINT_FILE_SCOPE');
 const fd=fs.openSync(reviewFile,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
 let reviewBytes;
 try{const st=fs.fstatSync(fd);if(!st.isFile()||st.nlink!==1||st.size>1024*1024)throw Error('REVIEW_LINT_FILE_TYPE');reviewBytes=fs.readFileSync(fd);}
 finally{fs.closeSync(fd);}
 const runtime=n=>import(pathToFileURL(confined(codexHome,path.join('skills','stnl-plan-reviewer','runtime',n))).href);
 const {resolveCurrentExecutionContext,computeRequirementsAuthority}=await runtime('execution-workspace.mjs');
 const {assertPreparationDraftApproval}=await runtime('preparation-draft.mjs');
 const {approveInitialPreparation}=await runtime('execution-preparation-current.mjs');
 const {parseStrictJson}=await runtime('execution-publication.mjs');
 const {context}=await resolveCurrentExecutionContext(specPath);
 const requirementsAuthority='sha256:'+await computeRequirementsAuthority(specPath);
 const capture=await assertPreparationDraftApproval({specPath,candidateExecutionRoot},{required:true});
 const artifacts=new Map(capture.artifacts.map(({path,utf8,sha256:expected})=>{
  const bytes=Buffer.from(utf8,'utf8');if('sha256:'+sha256(bytes)!==expected)throw Error('REVIEW_LINT_ARTIFACT_HASH');
  return [path,bytes];
 }));
 approveInitialPreparation({context,requirementsAuthority,artifacts,review:parseStrictJson(reviewBytes.toString('utf8'))});
 return {status:'FORMAT_VALID',reviewSha256:'sha256:'+sha256(reviewBytes),captureSha256:capture.captureSha256,publication:'not-requested'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{
  if(process.argv.length!==5)throw Error('Usage: review-plan-lint.mjs SPEC_PATH CANDIDATE_EXECUTION_ROOT REVIEW_FILE');
  const [specPath,candidateExecutionRoot,reviewFile]=process.argv.slice(2);
  const result=await lintInitialReview({workspace:fs.realpathSync(process.cwd()),tmpDir:fs.realpathSync(process.env.TMPDIR),
   codexHome:fs.realpathSync(process.env.CODEX_HOME),specPath,candidateExecutionRoot,reviewFile});
  process.stdout.write(JSON.stringify(result)+'\n');
 }catch(e){process.stderr.write((e.code?e.code+': ':'')+e.message+'\n');process.exitCode=1;}
}

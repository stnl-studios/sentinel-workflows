// A transported statement can attest to a plan decision, never to execution or PASS.
import {createHash,createPublicKey,verify} from 'node:crypto';

const format='stnl-portable-plan-approval-v1';
const digest=/^sha256:[a-f0-9]{64}$/u;
const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const specPath=value=>typeof value==='string'&&value.length<=4096
  &&value.split('/').every(segment=>segment!=='.'&&segment!=='..'&&/^[^\\/:\u0000-\u001f\u007f]+$/u.test(segment));
const artifactPath=/^(?:(?:plan|tasks)\.md|(?:plans|tasks)\/slice-(?:0[1-9]|[1-9][0-9]+)\.md)$/u;
const sha=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
const sourceFields=['repositoryId','specPath','requirementsAuthority','authoredArtifacts'];
const bindingFields=[...sourceFields,'reviewedArtifacts'];
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
function deliveryIds(statement) {
 const ids=statement.deliveryIds;
 const required=statement.reviewedArtifacts.filter(item=>item.path.startsWith('plans/')).map(item=>item.path.slice(6));
 if(!exact(ids,required)||required.some(name=>typeof ids[name]!=='string'||!uuid.test(ids[name]))
   ||new Set(Object.values(ids)).size!==required.length)throw new TypeError('Invalid delivery binding');
 return required.map(name=>[name,ids[name]]);
}
function manifest(items) {
  if(!Array.isArray(items)||items.length<2||items.length>4096)throw new TypeError('Invalid artifact inventory');
  let previous='';
  const paths=new Set();
  for(const item of items) {
    if(!exact(item,['path','sha256'])||typeof item.path!=='string'||!artifactPath.test(item.path)
      ||item.path<=previous||typeof item.sha256!=='string'||!digest.test(item.sha256))throw new TypeError('Invalid artifact binding');
    previous=item.path;
    paths.add(item.path);
  }
  if(!paths.has('plan.md')||!paths.has('tasks.md'))throw new TypeError('Missing global Plan or Tasks');
  for(const name of paths) {
    if(name.startsWith('plans/')&&!paths.has('tasks/'+name.slice(6))
      ||name.startsWith('tasks/')&&!paths.has('plans/'+name.slice(6)))throw new TypeError('Missing detailed Plan/Task counterpart');
  }
  return items.map(({path,sha256})=>[path,sha256]);
}
function sourceOf(binding) {
  if(typeof binding.repositoryId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,255}$/u.test(binding.repositoryId)
    ||!specPath(binding.specPath)||typeof binding.requirementsAuthority!=='string'||!digest.test(binding.requirementsAuthority))
    throw new TypeError('Invalid plan approval target');
  return [binding.repositoryId,binding.specPath,binding.requirementsAuthority,manifest(binding.authoredArtifacts)];
}
export function portablePlanApprovalBytes(statement) {
  if(!exact(statement,['format','decision','captureSha256','deliveryIds',...bindingFields])||statement.format!==format
    ||statement.decision!=='approved'||typeof statement.captureSha256!=='string'||!digest.test(statement.captureSha256))
    throw new TypeError('Invalid approval statement');
  return Buffer.from(JSON.stringify([statement.format,statement.decision,statement.captureSha256,...sourceOf(statement),manifest(statement.reviewedArtifacts),deliveryIds(statement)]),'utf8');
}
function checkPortablePlanApproval({envelope,expectedBinding,trustedPublicKey,trustedKeySha256},sourceOnly) {
  if(envelope===null||envelope===undefined)return {status:'unverified',reason:'no-proof'};
  try {
    if(!exact(envelope,['statement','signature'])||!exact(expectedBinding,sourceOnly?sourceFields:bindingFields)
      ||typeof trustedPublicKey!=='string'||trustedPublicKey.length>1024
      ||typeof trustedKeySha256!=='string'||!digest.test(trustedKeySha256)
      ||typeof envelope.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/u.test(envelope.signature))
      return {status:'unverified',reason:'invalid-proof'};
    const key=createPublicKey(trustedPublicKey);
    if(key.asymmetricKeyType!=='ed25519'||sha(key.export({type:'spki',format:'der'}))!==trustedKeySha256)
      return {status:'unverified',reason:'untrusted-key'};
    const bytes=portablePlanApprovalBytes(envelope.statement);
    const signature=Buffer.from(envelope.signature,'base64url');
    if(signature.length!==64||signature.toString('base64url')!==envelope.signature||!verify(null,bytes,key,signature))
      return {status:'unverified',reason:'invalid-signature'};
    if(JSON.stringify(sourceOf(envelope.statement))!==JSON.stringify(sourceOf(expectedBinding))
      ||!sourceOnly&&JSON.stringify(manifest(envelope.statement.reviewedArtifacts))!==JSON.stringify(manifest(expectedBinding.reviewedArtifacts)))
      return {status:'unverified',reason:'binding-mismatch'};
    return sourceOnly?{status:'candidate',deliveryIds:Object.fromEntries(deliveryIds(envelope.statement))}
      :{status:'verified',captureSha256:envelope.statement.captureSha256};
  } catch {
    return {status:'unverified',reason:'invalid-proof'};
  }
}

export function verifyPortablePlanApproval(options){return checkPortablePlanApproval(options,false);}
export function verifyPortablePlanSource(options){return checkPortablePlanApproval(options,true);}

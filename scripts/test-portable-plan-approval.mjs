import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import * as executor from '../skills/workflows/stnl-slice-executor/runtime/portable-plan-approval.mjs';
import * as reviewer from '../skills/workflows/stnl-plan-reviewer/runtime/portable-plan-approval.mjs';

const digest=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
const manifest=(plan,tasks)=>[{path:'plan.md',sha256:digest(plan)},{path:'tasks.md',sha256:digest(tasks)}];
function fixture() {
  const pair=generateKeyPairSync('ed25519');
  const trustedPublicKey=pair.publicKey.export({format:'pem',type:'spki'});
  const trustedKeySha256=digest(pair.publicKey.export({format:'der',type:'spki'}));
  const expectedBinding={
    repositoryId:'test/synthetic',
    specPath:'docs/specs/import/requirements.md',
    requirementsAuthority:digest('requirements'),
    authoredArtifacts:manifest('author plan','author tasks'),
    reviewedArtifacts:manifest('review plan','review tasks'),
  };
  const statement={format:'stnl-portable-plan-approval-v1',decision:'approved',deliveryIds:{},captureSha256:digest('exact original capture'),...expectedBinding};
  const envelope={statement,signature:sign(null,executor.portablePlanApprovalBytes(statement),pair.privateKey).toString('base64url')};
  return {envelope,expectedBinding,trustedPublicKey,trustedKeySha256};
}

for(const [name,api] of Object.entries({executor,reviewer})) {
  test(name+': exact approval establishes only the author decision',()=>{
    const f=fixture();
    assert.deepEqual(api.verifyPortablePlanApproval(f),{status:'verified',captureSha256:f.envelope.statement.captureSha256});
    assert.deepEqual(api.verifyPortablePlanApproval({...f,envelope:null}),{status:'unverified',reason:'no-proof'});
  });
  test(name+': identical authored docs do not rescue a wrong repository, SPEC, requirements or reviewed set',()=>{
    const f=fixture();
    for(const change of [
      {repositoryId:'different/synthetic'},{specPath:'other/import/requirements.md'},
      {requirementsAuthority:digest('changed requirements')},
      {authoredArtifacts:manifest('edited','author tasks')},
      {reviewedArtifacts:manifest('changed normalization','review tasks')},
    ])assert.deepEqual(api.verifyPortablePlanApproval({...f,expectedBinding:{...f.expectedBinding,...change}}),{status:'unverified',reason:'binding-mismatch'});
  });
  test(name+': copied, modified and malformed proofs fail closed',()=>{
    const f=fixture(),other=fixture();
    assert.equal(api.verifyPortablePlanApproval({...f,trustedPublicKey:other.trustedPublicKey}).reason,'untrusted-key');
    assert.equal(api.verifyPortablePlanApproval({...f,envelope:other.envelope}).reason,'invalid-signature');
    const mutate=change=>api.verifyPortablePlanApproval({...f,envelope:{...f.envelope,statement:{...f.envelope.statement,...change}}});
    assert.equal(mutate({captureSha256:digest('different capture')}).reason,'invalid-signature');
    assert.equal(mutate({decision:'pending'}).reason,'invalid-proof');
    assert.equal(mutate({executionStatus:'PASS'}).reason,'invalid-proof');
    assert.equal(mutate({specPath:'../requirements.md'}).reason,'invalid-proof');
    assert.equal(mutate({authoredArtifacts:[...f.expectedBinding.authoredArtifacts].reverse()}).reason,'invalid-proof');
  });
}

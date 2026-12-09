import assert from 'node:assert/strict';
import {test} from 'node:test';
import {campaignReviewEvidence, REVIEW_STAGES} from '../review-evidence.mjs';

const digest = c => 'sha256:' + c.repeat(64);
const correction = {threadId:'parent', turnId:'apply', stage:'APPLY_FINDINGS', kind:'findings-application',
  slice:'slice-01', deliveryId:'D', durationMs:20, observedUsage:{value:10, completeness:'partial'}};
const formal = {threadId:'parent', turnId:'validate', stage:'VALIDATE_SLICE', kind:'formal-pass-observed',
  slice:'slice-01', deliveryId:'D', formalEvidence:{slice:'slice-01', deliveryId:'D', evidenceSha256:digest('a')}};
test('campaign PASS alone establishes no review or findings count', () => {
  const {stages,work} = campaignReviewEvidence({status:'PASS', closed:true, oracle:'PASS'});
  assert.deepEqual(Object.keys(stages), REVIEW_STAGES);
  assert.ok(Object.values(stages).every(row => row.status === 'unobserved' && row.findingCount === null));
  assert.deepEqual(work, []);
});
test('recorded independent revision and formal proof remain distinct from the final stages', () => {
  const rev = {receipt:'plan-review-correction-3.json',captureSha256:digest('b'), threadId:'parent', turnId:'review', reason:'not published'};
  const wait = {...formal, turnId:'wait', kind:'same-attempt-wait', durationMs:8};
  const {stages,work} = campaignReviewEvidence({planRevisions:[rev,rev],
    correctionTimeline:{rows:[correction,correction,wait,formal]}});
  assert.equal(stages.planReview.observations.length,1);
  assert.equal(stages.planReview.observations[0].reason,undefined);
  assert.equal(stages.planReview.findingCount,null);
  assert.equal(stages.sliceValidation.observations.length,1);
  assert.equal(stages.finalRunbook.status,'unobserved');
  assert.equal(stages.finalDiffReview.status,'unobserved');
  assert.deepEqual(work.map(row=>[row.category,row.durationMs,row.observedTokens,row.tokenCompleteness]),[
    ['correction-turn',20,10,'partial'], ['process-turn',8,null,'unknown'], ['validation-turn',null,null,'unknown'],
  ]);
});
test('conflicting or wrong-scope evidence is not credited', () => {
  const plan={receipt:'plan-review-correction-3.json',threadId:'parent',turnId:'review',captureSha256:digest('a')};
  const {stages,work} = campaignReviewEvidence({
    planRevisions:[plan,{...plan,captureSha256:digest('c')},plan],
    correctionTimeline:{rows:[formal,{...formal,deliveryId:'other'},formal,
      {...formal,turnId:'wrong-slice',slice:'slice-02'}]},
  });
  assert.equal(stages.planReview.status,'unobserved');
  assert.equal(stages.sliceValidation.status,'unobserved');
  assert.ok(work.every(x=>x.turnId!=='validate'));
});

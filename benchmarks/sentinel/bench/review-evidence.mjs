// Diagnostic only. A campaign result or product oracle cannot imply any of these observations.
const hash = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/u.test(value);
const nonempty = value => typeof value === 'string' && value.length > 0;
const formalHash = value => typeof value === 'string' && /^(?:sha256:)?[a-f0-9]{64}$/u.test(value)
  ? 'sha256:' + value.replace(/^sha256:/u, '') : null;
const count = value => Number.isSafeInteger(value) && value >= 0;

export const REVIEW_STAGES = Object.freeze(['planReview', 'sliceValidation', 'finalRunbook', 'finalDiffReview']);
const missing = () => ({ status: 'unobserved', observations: [], findingCount: null });

function distinctBy(rows, identity) {
  const unique = new Map();
  for (const row of rows) {
    const key = JSON.stringify(identity(row));
    const record = JSON.stringify(row);
    const previous = unique.get(key);
    if (previous === undefined) unique.set(key, { record, row });
    else if (previous?.record !== record) unique.set(key, null);
  }
  return [...unique.values()].flatMap(entry => entry === null ? [] : [entry.row]);
}

const turn = row => [row.threadId, row.turnId];
const usageFor = row => ({
  durationMs: count(row.durationMs) ? row.durationMs : null,
  observedTokens: count(row.observedUsage?.value) ? row.observedUsage.value : null,
  tokenCompleteness: !count(row.observedUsage?.value) ? 'unknown'
    : row.observedUsage.completeness === 'complete' ? 'complete' : 'partial',
});

/** Project already checked campaign evidence, not generic turn completions or old PASS strings. */
export function campaignReviewEvidence({ planRevisions = [], correctionTimeline } = {}) {
  const stages = Object.fromEntries(REVIEW_STAGES.map(key => [key, missing()]));
  const rows = (correctionTimeline?.rows ?? []).filter(row => nonempty(row?.threadId) && nonempty(row.turnId));
  const byTurn = distinctBy(rows, turn);
  const revise = distinctBy(planRevisions.filter(row => hash(row?.captureSha256)
    && nonempty(row.threadId) && nonempty(row.turnId)
    && typeof row.receipt === 'string' && /^plan-review-correction-[0-9]+[.]json$/u.test(row.receipt))
    .map(({ receipt, captureSha256, threadId, turnId }) => ({ receipt, captureSha256, threadId, turnId })), turn);
  if (revise.length) stages.planReview = {
    status: 'observed', findingCount: null,
    observations: revise.map(row => ({ ...row, outcome: 'revision-requested', source: 'independent-plan-correction' })),
  };
  const formal = [];
  const seenProofs = new Set();
  for (const row of byTurn) {
    const proof = row.formalEvidence;
    const digest = formalHash(proof?.evidenceSha256);
    if (row.stage !== 'VALIDATE_SLICE' || row.kind !== 'formal-pass-observed' || digest === null
      || !nonempty(row.slice) || proof.slice !== row.slice
      || !nonempty(row.deliveryId) || proof.deliveryId !== row.deliveryId) continue;
    const key = JSON.stringify([row.slice,row.deliveryId,digest]);
    if (seenProofs.has(key)) continue;
    seenProofs.add(key);
    formal.push({slice:row.slice, deliveryId:row.deliveryId, evidenceSha256:digest,
      threadId:row.threadId, turnId:row.turnId});
  }
  const formalTurns = new Set(formal.map(row => JSON.stringify(turn(row))));
  if (formal.length) stages.sliceValidation = {
    status: 'observed', findingCount: null,
    observations: formal.map(row => ({ ...row, outcome: 'pass', source: 'new-formal-proof' })),
  };

  // Per-turn observations, deliberately not additive. A correction turn can itself
  // include coordination; this is not isolated edit time and is not a savings metric.
  const work = byTurn.flatMap(row => {
    const category = row.stage === 'APPLY_FINDINGS' && row.kind === 'findings-application'
      ? 'correction-turn' : ['same-attempt-wait', 'wait-observed', 'settlement-dispatched'].includes(row.kind)
        ? 'process-turn' : formalTurns.has(JSON.stringify(turn(row))) ? 'validation-turn' : null;
    return category ? [{ category, threadId: row.threadId, turnId: row.turnId,
      slice: row.slice ?? null, deliveryId: row.deliveryId ?? null, ...usageFor(row) }] : [];
  });
  return { schemaVersion: 1, stages, work };
}

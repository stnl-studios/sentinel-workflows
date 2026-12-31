# File Purpose Header

```yaml
purpose: Safe SPEC modes.
status: not_applicable
read_when: Mode selection/use.
do_not_read_when: Canonical shape or one relation rule only.
contains: Gates, changes, limits, publishing, results.
owner: stnl-spec-lifecycle-manager
update_policy: Semantic changes only.
```

# Modes

Use SKILL.md's exact MODE/inputs and conflict rules.

## Publish

1. Resolve authority. Snapshot live state and protected paths.
2. Build complete disjoint INIT/RESUME candidates. Never edit live. No CLOSE candidate. Publisher allocates one owned stage and renders internally.
3. Run `node "<SKILL_ROOT>/runtime/prepare-init-candidate.mjs" <TARGET> <CANDIDATE>` before INIT validation, never after rejection. Owner-only serialization rejects malformed headers.
4. Check structure and transition against unchanged source.
5. Only `node "<SKILL_ROOT>/runtime/publish-spec-lifecycle.mjs"`. Before writes prove temp-root exclusion per ../README.md (fixed Git query or explicit non-Git API/CLI roots). Lock common then lifecycle. Only bound dead-owner recovery per ../README.md. Recheck backup digest before promotion. Restore exactly on conflict. Failures keep/restore valid state. No global rename atomicity.
6. Revalidate publication and external snapshot. Report failures and stop.

Candidates lack authority. Runtime checks structure, relations, preservation, rendering/publication. Model judges semantic adequacy. Never invent.

## INIT

Block existing targets at start or publication even without feature_spec.md. Build valid minimum from given evidence. No empty categories or irrelevant questions. Load GLOBAL readiness only for justified ready, else valid draft/blocked.

`node "<SKILL_ROOT>/runtime/publish-spec-lifecycle.mjs" INIT <TARGET> <CANDIDATE>`

## RESUME

Require valid active source and strict ephemeral JSON manifest permitting sections, IDs and status changes. No removal, wildcards, blanket grants, unknown fields, external paths or later expansion. Keep omitted bytes, H1, IDs/types/titles, unaffected links/paths. Retire in place. Allocate above max suffix. Failure consumes manifest.

`node "<SKILL_ROOT>/runtime/create-resume-manifest.mjs" <TARGET>` then `node "<SKILL_ROOT>/runtime/publish-spec-lifecycle.mjs" RESUME <TARGET> <CANDIDATE> --manifest <MANIFEST>`.

With an inactive registered Initial PLAN, keep both workspaces ready and change only authorized sections of `feature_spec.md`. Preserve shared files, modes, metadata and execution. Use the same manifest and publisher. The document transaction requires strict sync and same-volume atomic file replacement. The original directory binding survives. Preserve uncertain controls for dead-owner recovery as described in ../README.md. A stale capture blocks further RESUME. Save historical proof separately before authorized revise, then update and recapture the same draft for fresh approval and independent review.

Skip manifest only for status-only draft-to-ready after GLOBAL/READY via `node "<SKILL_ROOT>/runtime/publish-spec-lifecycle.mjs" RESUME <TARGET> <CANDIDATE> --readiness-attestation auto`. Require absent materialRoot/readiness-attestation.json unless publisher-retained for the same compatible retry. Publisher derives it from target identity/candidate snapshot. Never handwrite it or run create-readiness-attestation.mjs on candidates.

## READINESS

No workspace changes or lifecycle authoring. First `node "<SKILL_ROOT>/runtime/validate-spec-lifecycle.mjs" workspace <SPEC_PATH>`. Failure stops. On PASS read readiness-gates.md, snapshot before/after scoped review, return SKILL.md's JSON.

Only ready with semantic GLOBAL/READY permits `node "<SKILL_ROOT>/runtime/create-readiness-attestation.mjs" <SPEC_PATH> <EXTERNAL_ATTESTATION> --scope GLOBAL --verdict READY` for explicitly legitimate external consumers. Drafts use publisher promotion.

## CLOSE

Per close-policy.md reuse past coverage, resume pending work, delegate only the smallest normalHandoff, reinspect before publishing. No candidate or substitute attestation.

## Output

Active ready returns `node "<SKILL_ROOT>/runtime/validate-spec-lifecycle.mjs" handoff <SPEC_PATH>` verbatim. Send empty execution to OPERATION=PLAN. Inspect nonempty via its runtime. Explicit MODE=CLOSE only.

Report status, changes, decisions, findings, validations/transitions/violations. No repeated content or reasoning.

# File Purpose Header

```yaml
purpose: Lossless CLOSE.
status: not_applicable
read_when: CLOSE after readiness.
do_not_read_when: Other modes.
contains: Admission, publish, recovery.
owner: stnl-spec-lifecycle-manager
update_policy: CLOSE changes.
```

# CLOSE Policy

CLOSE publishes SPEC_CLOSED, not PASS. Substantive RESUME requires REPLAN. Retire only absent or owned, authenticated COMPLETE execution.

## Evidence

Reuse authenticated historical PASS including last-slice/Runbook proof; retain executed/validated/approved milestones. Labels are not proof. No extra test/attestation for covered criteria. Validate current changes and impacts; file changes alone do not reopen approvals.

For missing/contradicted proof in a current SPEC, resume saved pending handles first; never repeat uncertain effects. Otherwise automatically delegate the smallest `normalHandoff`: EXECUTE_SLICE/APPLY_FINDINGS to `stnl-slice-executor`, VALIDATE_SLICE to `stnl-slice-quality-manager`. Stay within approved Plan/Tasks, checks and budgets. Use controller, independent runner and formal publication; no invented authority, predecessor reopening, REPLAN or RECONCILE.

Reinspect each step. Close only authenticated COMPLETE with all criteria proved and ownership settled. Corruption, uncertainty, blockers or no legal handoff stop CLOSE. Never retry an exhausted operation. No budget resets or legacy reconstruction. Absent execution permits documentary close, never implementation PASS.

## Publication

Active ready only. Run `node "<SKILL_ROOT>/runtime/publish-spec-lifecycle.mjs" CLOSE <TARGET>` without candidate; runtime derives disposition and renders its stage. Preview grants no authority. Common lease first. Before promotion recheck source identity/digest, execution authority/activation/manifest, output. Pending/uncertain/foreign producers block discard. Keep source/backup and recovery authority until settlement. Remove bound roles then empty namespace/lease. No partial-integration discard or model rebuild.

## Consolidation

Copy Objective, Context, Scope→Final Scope, Out of Scope, Business Rules, Relevant Contracts→Important Contracts unchanged. Derived requirements become canonical R bytes; optional categories need records. Preserve IDs/types/titles/status, metadata order, narrative/relations, tombstones/reasons, final Q, Unicode/gaps. No invented evidence, summaries, timestamps, or nondeterminism. Reject record drift, duplicate authority, open questions, malformed output, or changed externals; repeated renders must match.

Remove shared/ only in the validated candidate; execution/ only after retirement checks. Copy other externals without following links; omit OS packaging metadata (no authority). Failure preserves source; recovery owns cleanup. Never manually remove shared/, backups or foreign replacements.

Darwin symlink hardlinks: fixed `/bin/ln -P -h --`, no shell, 2 s/4 KiB; other links use Node. Preserve literal targets, including dangling/absolute. Require sealed stage/filesystem and absent destination; check identity, parents, payload, inode/links before/after. Failure blocks retries/alternates; keep foreign material. Syscall-time mutation remains possible.

## History

Archive the final execution snapshot and committed same-SPEC native sources byte-for-byte before retirement. Bound hash/identity guards recovery. Foreign/uncertain sources block. Archives grant no live PASS.

Report historicalArchive; preserve unbound archives. Recover only from the bound archive.

## Results

Report publication, cleanup complete|pending, transaction, authority, digest, disposition. Failed parent fsync after final unlink: FINAL_SETTLEMENT_DURABILITY_UNCONFIRMED/cleanup pending; never recreate locks/names. Recovery controls allow cleanup only; never republish.

After retirement: SPEC_CLOSED/no execution handoff; lifecycle NOT_APPLICABLE. Unproved roadmap dependencies stay UNKNOWN. Runbook cannot reconstruct approval.

For required final Runbook QA, get `AWAITING_HUMAN_CLOSE` from structured review of exact QA; resume report-only. Pass same ephemeral inputs as `--review-manifest` and `--review-qa-report`, plus `--review-base` and `--review-options` if used. Publisher rechecks before writes. HTML marks, narrative or another diff do not count. Missing inputs/unresolved review block. Documentary CLOSE unchanged; no auto-CLOSE.

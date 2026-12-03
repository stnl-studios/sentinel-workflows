# File Purpose Header

```yaml
purpose: Coordinate approved work through current handoffs and pause before CLOSE.
status: not_applicable
read_when: The user authorizes an end-to-end workflow or resumes it with continue.
do_not_read_when: Only one bounded operation was requested.
contains: Authorization, continuation, terminal proof, runbook and interruption boundaries.
owner: stnl-slice-quality-manager
update_policy: Keep workflow consumers aligned without bypassing runtime admission.
```

# Approved workflow continuation

Continuation is coordination by the principal, not a new runtime operation or a runner permission. Keep each producer's admission, independent review, publication, readback and cleanup intact. The principal consumes the resulting legal handoff instead of asking the user to operate every transition.

## Authorization and stops

After the user approves the complete final Plan and Tasks and authorizes execution, the principal continues within that approved scope: independent REVIEW_PLAN, EXECUTE_SLICE, VALIDATE_SLICE and admitted APPLY_FINDINGS, then the next eligible slice. A request limited to planning, review, validation or one slice remains limited; approval of document content alone does not expand a narrower request. Respect a later pause or cancellation immediately.

Stop before CLOSE and request the user's explicit closing decision. Also stop for a material requirement/strategy change, a needed permission, an unresolved product decision, a real external blocker, an uncertain effect or exhausted runtime recovery. Do not turn these into automatic REPLAN, RECONCILE, scope expansion, budget reset, merge, deployment or deletion. A routine handoff inside approved execution is not itself a new user decision.

## Follow the existing state

1. Inspect the current execution before selecting work. If a saved operation handle is pending, resume that handle and settle its exact publication/cleanup before beginning another operation. Never infer that an interrupted call did not execute.
2. On a legal EXECUTE_SLICE or APPLY_FINDINGS handoff, invoke the executor with the exact current target. On VALIDATE_SLICE, invoke the quality manager and an independent runner. One principal can coordinate every approved slice in the slice chat, but start each admitted execution, independent validation, or correction stage with a fresh worker and only its approved scope and relevant evidence, not the principal’s transcript. This is not permission to replace an existing owner or child on a same-operation recovery path; recover or settle that handle under its own rules first. Checks during implementation are not formal acceptance.
3. After publication/readback/own cleanup, inspect again. Follow only the returned eligible handoff. NEEDS_FIX uses admitted APPLY_FINDINGS and a fresh independent validation, preserving the original retry limits. BLOCKED is not permission to loop.
4. Plan criterion coverage from the outset. Each slice records execution, independent VALIDATE/PASS and evidence for its approved criteria and impacts. The final slice may cover remaining whole-delivery criteria; a separate validation slice or terminal dispatch is not mandatory.
5. Reuse authenticated historical coverage. If the reader reports COMPLETE, do not manufacture another validation or Q20. For missing or contradicted criteria, follow its legal validation handoff; an absent owner requires the applicable review decision, not a guessed target or synthesized PASS.
6. After the final eligible slice's formal PASS is published, read back, and cleaned up, inspect again. Only a fresh `COMPLETE` certifies whole-delivery coverage for the approved Plan/Tasks. If that plan explicitly includes final Runbook QA, stop the slice chat after saving the verified state and point the user to a fresh chat with `continue` and the SPEC reference. In that fresh Runbook chat, read durable approved state and start the authorized final checks with no further user command. If the new chat finds incomplete slices or an unsettled handle, do not start final QA. `COMPLETE` does not create a `normalHandoff`: this is a coordinator step, not a new slice operation. Do not start from local green checks, a partial PASS, a stale inspection, a pending handle, or a blocked delivery. A separately requested runbook remains usable for generation without execution controls.
   - Generate the SPEC Runbook using the existing generator. Treat its scenario IDs as traceability, not authority. Match each case to the approved criterion, exact checks, inputs and affected repositories. Use the installed quality manager’s `node runtime/execution-current-operation.mjs final-qa --spec-path SPEC_PATH` from the fresh Runbook chat, never as a new user command. It reads approved Plan selectors and current completion evidence itself. Use an existing authorized runner only where its admission covers the actual check. Never convert generated plan prose, HTML steps, helpers, examples, or browser statuses into executable authority.
   - Before dispatch, check for an existing handle or evidence for this exact acceptance case, approved scope and tested work in all affected repositories. Resume a pending handle and read back its result before scheduling anything else. Reuse recorded current evidence for this same final-QA check; never replay an uncertain invocation or transplant a different operation's result. A changed or unverified revision is not a cache hit and does not grant new execution authority.
   - Regenerate the Runbook with the evidence-backed results from its manifest contract. Use the same case IDs and inspect the read-only final-QA report; browser-local marks never affect acceptance.
   - Link actual observations and verdict to the Runbook case, exercised criterion, and tested revision and repositories. A green command alone is not PASS if its observed behavior does not prove all expected results. Missing manual QA, unavailable or unauthorized checks, stale proof and absent results remain visibly pending with a reason. Generation does not count as execution. If a required result is unresolved or fails, present the result without proceeding as verified to review or CLOSE; use only an already-admitted correction handoff, if one exists.
7. After criterion-covered COMPLETE and the planned QA, present results, evidence, limitations and the closing question. Do not run CLOSE until the user explicitly agrees. That decision permits its minimal proof-completion orchestration through existing normalHandoff operations within approved Plan/Tasks and budgets, not new scope or legacy reconstruction. Resume a pending handle before repeating work; uncertainty, blockers or missing authority still stop the workflow.

## Continue after interruption

A user's “continue” resumes the same approved work, not a fresh plan. Read the approved Plan/Tasks, current inspection and saved operation handles; recover the existing operation before choosing the next handoff. Do not rerun a recipe merely to recover its already captured result. If durable documents remain but operational controls are missing, use the documented documentary-resumption route and independent current review. Unknown historical approval, consumption or evidence stays unknown: do not fabricate it, silently reset limits or bypass that route's requirement for a new explicit decision. Ask only for the specific missing decision that blocks safe continuation.

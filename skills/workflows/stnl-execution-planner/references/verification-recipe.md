# File Purpose Header

```yaml
purpose: Define the normative verification recipe and its producer-owned observation.
status: not_applicable
read_when: Prepare, review, execute or validate a delivery using its explicit verification recipe.
do_not_read_when: No preparation or verification contract is being interpreted.
contains: Typed inputs, dependency review, native and managed observations, provenance and durable allocation.
owner: stnl-execution-planner
update_policy: Preserve equivalent recipe semantics across distributed consumers.
```

# Reviewed verification recipe

Each detailed Plan and Task must contain the same `## Verification Recipe` between Expected Tests and the next section. Its single carrier is `- Recipe: <JSON object>`. This carrier is normative: review, projection, snapshot and activation bind it. Expected Tests and obligation proof prose describe intent; filenames, quotes, basenames and filesystem homonyms in prose never select mechanical inputs.

```json
{"format":"stnl-verification-recipe-v1","base":"workspace","cwd":".","checks":[{"id":"verification-01","executable":{"literal":"node"},"args":[{"literal":"--test"},{"file":{"kind":"input","path":"../../external.test.mjs"}}],"inputs":[]}],"dependencyReview":"The test imports src/implementation.mjs inside the approved product area; configuration and other indirect inputs have been reviewed and declared."}
```

The object has exactly format, base, cwd, checks and dependencyReview. Base is the physically resolved trusted command workspace. Cwd is a normalized relative directory inside that base (`.` is allowed). Checks are a nonempty bounded ordered list (at most 32), with distinct `verification-NN` IDs and required id, executable, args and inputs. Add optional `"timeoutMs":3600000` to a check for an explicitly reviewed one-hour command budget. The same value must appear in the detailed Plan and Task. Use whole milliseconds from 1 to 2147483647. Omission keeps the existing 120000 ms runner limit; it is not approval for a different limit. Executable and each argument are either `{literal: string}` or `{file: {kind: product|input, path: string}}`. Each additional dependency in inputs is a typed `{kind, path}` reference. No independent free argv or optional duplicate input catalogue exists.

Canonical reference paths use the logical Plan/Task artifact-relative basis. The existing path serializer validates/projects the authored claims without rewriting files. Author canonical artifact-relative paths before review; it also accepts repository-relative target selections where the existing resolver admits them; for a leading dot, use the complete artifact-relative path (for example `../../.external.test.mjs`). A product reference must fall inside an Authorized Area. An input reference must match a regular, existing file in Existing Inputs, in both Plan and Task. Existing Inputs grants read/capture coverage and never write scope. Expected Files is a forecast and cannot authorize a product reference. The runtime constructs actual file arguments relative to the selected cwd, preserving an unformatted basename such as `external.test.mjs`.

Documentary authority belongs in `Requirements source`, independently of operational dependencies. The canonical authority file and execution controls are not admissible in Existing Inputs, Expected Files, Authorized Areas or recipe references; directory areas must not contain them. This is a claim-role restriction, not a restriction on the `Requirements source` binding or all files under the SPEC directory. A consulted document is not automatically an input to observe. Preserve legitimate explicitly declared read-only observation inputs, including those not passed directly as command arguments. Preparation rejects incompatible claims rather than filtering them from the later product observation.

Authors and reviewers must explicitly account for imports, scripts, configuration and indirect dependencies in the approved areas/Existing Inputs and dependencyReview. The runtime verifies declared references; it does not discover every read of an arbitrary program, infer file types from literals, parse shell prose, or certify dependencies deliberately mislabeled as literal arguments. Interpreter code and dependency expansion require explicit semantic review. The serializer parses and resolves the Plan and Task recipes independently. Equivalent typed target spellings can converge, but command, base, input or dependency-review differences and malformed/unknown Task fields block preparation before snapshot; never overwrite a discrepant Task recipe with the Plan. Missing recipes, unequal Plan/Task recipes, invalid references, control overlap and unlinked inputs block preparation.

### SQL behavior (only when the change requires it)

- Separate verification from provisioning. Use only a sanctioned target. If the endpoint, verifier access or relevant fixture settings are unconfirmed, name the missing prerequisite and leave that proof pending; do not assume Docker or replace required SQL evidence with a mock or an easier environment. An explicitly authorized disposable Docker fixture is fine when it reproduces the relevant behavior.
- For an authorized, already-provisioned SQL Server, use one approved check for the short, read-only readiness probe and the assertion on the same authenticated connection. Bind the explicit TCP endpoint, database and identity, and supply secrets only through the authorized verifier channel. Stop on prerequisite failure; do not inspect Docker, provision, reroute or retry in a different context. An earlier separate check cannot gate the assertion and may be omitted by Final QA. See the [external SQL check](external-sql-check.md).
- Preserve the settings that affect the claim. For example, when a join between a temporary and a permanent table may compare different collations, prove the behavior with those differing collations; a smoke test where both are the same does not settle it.
- State a plausible incomplete fix and an assertion that would reject it. For SQL Server trimming, a join on `' SK-100 '` may still match after left-only trimming because ordinary string equality can ignore trailing spaces. To prove that both ends were trimmed, assert the exact normalized value independently of padded equality (for example, compare exact bytes of the same VARCHAR type), as well as any required match or non-match. A matched row or zero exit alone is not that proof.

### Execution and observation

The current native controller executes the reviewed executable/args directly without a shell. reserve-dispatch returns the exact verificationHelper and origin; the bound independent runner calls that helper with verify-native --origin-file ORIGIN_FILE once. Capture consumes the saved observation without replay and requires the same commands/exits. Discovery does not count as verification. Additional coverage requires an independently reviewed recipe revision; managed execution is unavailable in this cut.

The operation-local `*.verification.json` records the recipe digest, resolved requests, numeric exits, bounded stdout/stderr and hashes. The receipt binds this exact producer observation. The producer compares the passive product/input image before and after execution, and rejects changes during the check. A completed observation is reused only for its exact recipe and unchanged work image; started/uncertain observations are retained and never replayed. The Tested state source is the official Task from the independently resolved workspace bound to its owned copy, in both standalone and lifecycle layouts. A missing copy marker or wrong owner cannot fall back to the candidate Task as source. Existing owner, freshness, response, Tested state, publication and CAS guards still apply. A nonzero observed recipe command cannot grant PASS/TESTS_PASS.

The producer reports the approved and enforced budgets separately, with host cap either reported or unknown. A host adapter that knows its effective remaining per-command cap can pass it in `STNL_VERIFICATION_HOST_CAP_MS`; when it is lower than the required budget the command does not start. Select a host with enough time or obtain approval for a different recipe budget. An unreported host cap is not unlimited, and an external wrapper can still kill the producer.

Completed checks are persisted individually. While a check is in flight, a bounded log checkpoint preserves available output without asserting an exit or final result. Timeout enforced by the producer, child signal, and producer SIGINT/SIGTERM cancellation are separate from numeric exits. After abrupt producer or host loss, a started receipt is unresolved: it does not prove death, signal delivery, or cleanup. Inspect it without re-executing. Timeout and interruption terminate only the owned POSIX group; if its exit cannot be verified, or the platform cannot confirm tree cleanup, cleanup remains unconfirmed. Descendants that explicitly leave that group are outside its guarantee. A blocked or interrupted receipt is not formal proof and does not authorize continuing or relaunching the recipe.

No old receipt is backfilled. A preparation without this carrier is incompatible as current/fresh authority. Strict retained-history readers can read its original reviewed contract explicitly in historical mode; a missing or changed recipe cannot be equivalent to the current proof or confer current PASS. Changing a recipe requires normal preparation review, and input drift requires revalidation while preserving the historical PASS and delivery identity.

# Durable preparation allocation

The official preparation producer creates its own destination under the common execution initialization lock and registers its creation before returning it. The per-execution `.stnl-execution-<execution key>.preparations.json` lives in the stable lock ancestor, outside candidate editing. Its path is derived from the independently resolved official execution, never from a marker's chosen registry path. The closed record contains format, executionRoot and allocations; each immutable association binds allocationId, executionRoot, specPath, candidate, dev/ino identity, operation, initial source/CAS and preparationRevision.

Guard and resolver share that association check, safe regular/single-link reads, physical identity and rechecks. Source/CAS determines freshness separately. Genuine stale candidates remain operational allocations and cannot become official SPECs, including candidates created before the first PLAN. Missing/corrupt/unsafe registry blocks candidate use; unproven neighboring hints cannot exclude a legitimate SPEC. Copied markers with updated physical witnesses still lack the trusted creation association. Creation/registration failures retain their bytes and return no usable candidate. Cleanup does not erase the association.

This is a local cooperative producer boundary. It protects marker fabrication/copying without tampering with the trusted registry. It does not defend against a host process rewriting both the registry and all associated filesystem state. There is no global registry, activation before review, event log, adoption API or scanner.


## Final QA after slice completion

When requested in scope, add explicit rows to **Global Risks and Integration** before approval. The entire reviewed Plan binds the rows. Do not generate these rows from the Runbook after approval.

```text
- Final QA: {"scenario":"TR-001","criterion":"AC-001","slice":"slice-01","check":"verification-01"}
- Final QA: {"scenario":"TR-002","criterion":"AC-002","manual":true}
```

Each executable row selects an exact check in an already reviewed recipe and an acceptance criterion owned by that slice. Scenario IDs link results, not authority. Keep stable scenario mapping when generating the Runbook. No shell command, arbitrary path, skipped-as-passed status, or new operation is inferred. Manual rows remain pending. This entry covers the authenticated product repository; any other repository lacking admitted evidence remains visibly pending. Bound receipt files in the existing excluded execution namespace are durable observations, not scratch for cleanup while acceptance is open. A missing completion for a started receipt does not authorize replay. A zero exit is an observation, not a substitute for checking expected outcomes. Before approval, state the observable output or invariant each required criterion needs (e.g., 7 projected and 3 actual in a report, not 10 actual). The reviewer should be able to name a wrong result the check would reject or expose for an explicit QA judgment. If the recipe cannot expose it, revise the proof or retain a pending manual case.

For a single repository, a newly approved plan can instead opt in to the
data-only byte equality check when the criterion actually requires two
artifacts to be identical:

```text
- Final QA: {"scenario":"TR-003","criterion":"AC-003","slice":"slice-02","builtin":"bytes-equal-v1","files":["dist/first.json","dist/second.json"]}
```

Use two distinct exact repository-relative regular files covered by that
delivery's observed manifest. No command, repair paths, or companion may
be combined with this row. Each file is limited to 1 MiB for this check.
A completed equal observation can be reported as reused only across one
authenticated repair outside those two files, with the exact approval,
source receipt and both file hashes and modes still proved. No new check
is dispatched for the reused case, but Sentinel still verifies current
evidence. The Runbook binds acceptance to the current derived digest,
retains the original, and marks the result as reused. If evidence is
ambiguous, leave the row unresolved; ordinary recipe checks retain their
existing recheck behavior. Human CLOSE is unchanged.

For the two-repository pilot, the approved plan may also declare one
physical sibling checkout. Name its exact pre-change Git commit and the
files affected by the diff or read by the integration check:

```text
- Final QA companion: {"directory":"producer","base":"0123456789012345678901234567890123456789","paths":["contract.json"]}
```

The primary stays the normal execution root. The companion must be a
separate full Git checkout under the same parent, with committed changes
and current tracked inputs matching its tested HEAD. The case's existing
reviewed recipe must be a direct Node `.mjs` check and consume the named companion
input. A supported Node permission runtime grants only exact tested file
reads for that slice and declared companion, without directory wildcards,
writes or child-process execution. This is an input guard for reviewed
checks, not a sandbox for malicious code. Unsupported runtimes/recipes
remain pending. The row does not synthesize a new product command or
authorize implementation in the companion.
Do not admit another neighbor implicitly. Both repositories are bound to
QA evidence; an unavailable identity, changed revision, or changed declared
file blocks reuse. This pilot does not combine companion QA with late repair.

A reviewed automated row may include an optional, explicit list of files
eligible for late repair, for example `"repairFiles":["src/pay.mjs"]`.
Use up to eight exact existing product paths relative to the repository
root, inside that slice’s approved area. Do not list retained inputs or
verification commands and entry files. Without this declaration, the
row behaves as before and grants no late-repair scope.

Repair preflight compares the requested paths with that declaration and
returns the current preimage only for a verified failed check. This is a
read-only result, not a diagnosis, an instruction to edit, a new receipt or
authority to publish. In particular, a timeout or interrupted receipt is not
a final defect and does not enable another test launch.

Staging a candidate freezes the proposed bytes, diagnosis, source receipt
and file preimages under the existing execution publication lock.
The review operation uses the exact candidate digest, not the editable
proposal, and repeats the scope and current-work checks. Staging and
review readback never edit product files or rerun Final QA. A staged
packet is not a review decision and does not authorize publication.

The repair publisher admits only a single atomically replaceable file.
Only use the approved candidate digest and independent review of the exact
failure, activation and proposed bytes. A staged proposal is not permission to
change the product. Do not reuse the same failed observation to publish again.
The next action is ordinary validation of the affected slice; applying the
file does not generate PASS, a fresh Runbook result, or CLOSE. If publication
is interrupted or scope must expand, stop and report the current condition.

After an authenticated late repair and targeted formal revalidation, an already-settled passing final QA case bound to the exact pre-repair work may need a fresh observation if its independence cannot be proven. Run that already-approved check at most once for the repair lineage; keep the original receipt as history. Do not refresh a pending, nonmatching, or independently failed receipt, or treat the fresh check as a new formal slice verdict. Manual QA remains explicit.

# File Purpose Header

```yaml
purpose: Define the strict deterministic manifest accepted by the test runbook renderer.
status: not_applicable
read_when: GENERATE_RUNBOOK has resolved scope and must author or diagnose its ephemeral manifest.
do_not_read_when: Only locating the SPEC, execution root, or output path.
contains: Manifest fields, enums, traceability rules, missing-information representation, and helper boundaries.
owner: stnl-spec-test-runbook
update_policy: Change with the runtime validator, renderer, fixtures, evals, and launcher contract.
```

# Runbook Manifest v1

Write one UTF-8 JSON object with only these top-level keys:

```json
{
  "contract_version": 1,
  "title": "Feature test runbook",
  "summary": "What is validated and why.",
  "scope": {"kind": "CUSTOM", "selection": {"anchors": ["REQ-001"], "paths": ["requirements.md"]}},
  "configuration": {
    "audience": ["mixed"],
    "test_types": ["smoke", "functional", "integration", "acceptance", "negative", "regression"],
    "environment": null,
    "depth": "detailed",
    "data_preparation": ["existing_data"],
    "evidence": ["screenshot", "video", "request_response", "logs", "generated_ids", "database_result", "visual_result", "status_http", "events", "message_to_user"],
    "presentation": true,
    "helpers": false,
    "locale": "en-US"
  },
  "sources": [
    {"path": "requirements.md", "role": "requirements", "ids": ["REQ-001"]}
  ],
  "setup": [],
  "data_preparation": [],
  "scenarios": [
    {
      "id": "TR-001",
      "title": "Verify observable behavior",
      "objective": "Confirm the representative requirement through one observable result.",
      "domain": "Representative feature",
      "types": ["functional"],
      "criticality": "high",
      "initial_status": "not_run",
      "origins": [{"kind": "requirement", "ref": "REQ-001"}],
      "preconditions": ["The representative requirements are available."],
      "steps": [{"action": "Exercise the documented behavior.", "expected": "The REQ-001 observable result occurs.", "evidence": ["request_response"]}],
      "evidence": ["request_response"],
      "approval_criteria": ["The observed result matches REQ-001."]
    }
  ],
  "coverage": [],
  "risks": [],
  "known_issues": [],
  "gaps": [],
  "cleanup": [],
  "helper_artifacts": []
}
```

`setup`, `data_preparation`, `coverage`, `risks`, `known_issues`, `gaps`, `cleanup`, and `helper_artifacts` may be omitted when they add no evidence; the validator normalizes them to empty arrays. `sources` and at least one operational `scenario` are required.

`scope.kind` and `scope.selection` must exactly match the explicit operation input after normalization. `configuration` is not an agent-authored interpretation: copy the complete normalized object returned by `inspect-workspace.mjs` exactly, including explicit defaults and `environment: null`. The generator rejects missing, extra, or changed values relative to the normalized `RUNBOOK_OPTIONS`; JSON object key order is irrelevant. Do not reconstruct defaults in the manifest or renderer.

The only configuration keys are `audience`, `test_types`, `environment`, `depth`, `data_preparation`, `evidence`, `presentation`, `helpers`, and `locale`. `depth` is `concise`, `detailed`, or `guided`; `locale` is exactly `en-US` or `pt-BR`, defaults to `en-US`, and is never inferred from the host or source language. Audience and test-type arrays contain concise stable labels; prefer `functional_qa`, `technical_qa`, `developer`, `product_owner`, `analyst`, `business_user`, `stakeholder`, or `mixed`, and the requested test types. Preparation and evidence values use only the enums documented by the runtime input contract.

`locale` controls all human-facing static UI and author-written prose. Preserve IDs, paths, filenames, endpoints, parameters, payloads, field names, code, commands, HTTP headers and status values, event names, and other technical contract values exactly as sourced. For example, Portuguese prose may say `Resultado esperado: HTTP 409 Conflict`; it must not translate the canonical HTTP status.

## Sources

Each source is `{"path":"relative/path","role":"requirements","ids":["AC-001"]}`. Paths are real files relative to the `source_root` returned by inspection (normally the repository root), POSIX-form, non-secret paths. The runtime rejects missing files and requires every declared ID to occur in its source content. Sort by path. Never include an absolute host path, `.env`/`.env.*`, credentials, cookies, token stores, private keys, or content copied from them.

## Setup, cleanup, risks, issues, and gaps

Use objects with `title` and `detail`. A gap may additionally use `kind`, with values such as `missing_information`, `undetermined_precondition`, `decision_required`, or `not_executable`. Cleanup must describe scope and safety; do not include destructive automation unless explicitly authorized, bounded, and native to the project.

Data preparation items use:

```json
{
  "title": "Create an eligible account",
  "method": "fixture",
  "status": "reused",
  "instructions": "Use the existing eligible-account fixture.",
  "source": "test/fixtures/accounts.json"
}
```

`method` is `existing_data`, `fixture`, `factory`, `seed`, `manual`, `api`, `sql`, `helper_script`, or `not_determined`. `status` is `reused`, `required`, `not_needed`, or `blocked`.

## Scenarios

Assign `TR-001`, `TR-002`, and so on in deterministic plan/selection and source order. A scenario supports:

```json
{
  "id": "TR-001",
  "title": "Accept an eligible invitation",
  "objective": "Verify the happy path and durable participation.",
  "domain": "Invitations",
  "types": ["smoke", "functional", "acceptance"],
  "criticality": "critical",
  "initial_status": "not_run",
  "origins": [
    {"kind": "acceptance_criterion", "ref": "AC-001", "label": "Eligible invitation is accepted"},
    {"kind": "slice", "ref": "slice-01"}
  ],
  "preconditions": ["Staging is reachable."],
  "environment": "staging",
  "inputs": [{"name": "invitation_id", "value": "fixture-generated ID"}],
  "preparation": ["Load the existing invitation fixture."],
  "steps": [
    {"action": "Open the invitation URL.", "expected": "The invitation page is shown.", "evidence": ["screenshot"]}
  ],
  "evidence": ["request_response", "generated_ids"],
  "cleanup": ["Remove only records created by this scenario."],
  "regressions": ["Expired invitations remain rejected."],
  "risks": ["Clock skew can affect the boundary."],
  "notes": [],
  "known_issues": [],
  "approval_criteria": ["Every step matches its expected result."]
}
```

`criticality` is `critical`, `high`, `medium`, or `low`; `initial_status` is `not_run`, `passed`, `failed`, `blocked`, or `skipped`. An input marked `"sensitive":true` must omit `value`; the HTML instructs the executor to provide it securely at runtime. Every source-derived string is untrusted text, including Markdown and HTML-like text.

When execution is impossible, use `initial_status: "blocked"`, explain the missing precondition or decision, and retain the traceable origin. Never fabricate a working path merely to satisfy the schema.

For `CUSTOM`, a user-provided anchor that is not persisted in a source must appear as an exact `{"kind":"user_context","ref":"..."}` origin. This labels its lower authority explicitly; other origin kinds must be backed by a declared source ID or path.

## Coverage

Each item uses `source_id`, `title`, `status`, `scenario_ids`, and `rationale`. Status is `covered`, `partial`, `no_scenario`, `not_manually_testable`, `out_of_scope`, or `blocked`. Scenario IDs must exist in the same manifest. `covered` requires at least one scenario; `no_scenario`, `not_manually_testable`, and `out_of_scope` require none. Do not calculate a percentage from an incomplete or inferred denominator.

## Helper artifacts

Each helper is `{"path":"seed.mjs","purpose":"Create isolated runbook records","cleanup":"cleanup.mjs"}`. Paths are relative to the runbook root. Listing a helper does not create it; create it only after explicit request, objective necessity, project-native design, and independent safety validation. The HTML remains the principal artifact.

## Independent requirements scope

For `SPEC`, the inspected mandatory sources are the requirements document and canonical shared authority only. Existing execution directories do not add sources or block generation. Use an explicit execution-backed scope when plans/tasks are part of the requested inspection. Additional sources may describe environment, fixtures and actions, but expected results and acceptance criteria must remain traceable to requirements. Do not replace expected behavior with what the implementation happens to return.

Preserved completed slice files are valid supporting sources only after execution inspection authenticates them. If completed files were retired, do not reconstruct them or fabricate task references; use `SPEC` for whole-product acceptance.

### Final QA results versus local tracking

For the approved post-PASS Runbook only, the coordinator can add a scenario-level `final_result` to the existing ephemeral manifest. Use the same scenario ID and an origin matching its approved criterion. Keep `initial_status` and browser marks local; they never enter the evidence-backed acceptance summary.

Read current results without starting or repeating checks through the installed quality manager's `runtime/execution-current-operation.mjs final-qa --spec-path SPEC_PATH --report-only`. Save that current readback alongside the ephemeral manifest, and pass it as the fourth argument after the normalized options JSON. Regenerate with a fresh readback after an interruption or work change. It reports evidence at the displayed revisions, not CLOSE authority. The approved companion pilot binds the same explicit repository set in every case; an extra repo or stale/missing declared input cannot be supplied by the manifest or HTML. For a successful automatic observation, verify the expected behavior against the real receipt, then supply `{ "outcome": "passed", "reason": "what the assertions proved", "receipt_sha256": "<receiptSha256 from the report>" }`. If the exact current observation instead contradicts the approved result, use `"outcome": "failed"` with its receipt digest and expected versus observed behavior in the reason. The Runbook reports the failure without treating the process exit as a business verdict; the reason is display text, not evidence or repair authority. Exit zero alone remains unresolved. A failed automatic check appears as failed. Missing, changed or interrupted observations remain unresolved.

When readback reports `status: "reused"` for an approved built-in byte
equality check, bind `receipt_sha256` to its current `receiptSha256`, not
the historical `sourceReceiptSha256`. The Runbook verifies that derivation
and marks the result as reused; it does not call it a fresh execution.
Browser import remains a local status transfer, not review or acceptance.

A manual result may reference independently obtained tester evidence already declared in `sources`, via `final_result.source`. Do not create an attestation for a check that did not run. The bounded JSON file must carry `scenario`, `criterion`, `outcome`, `testedWork` from the current report, `tester`, and a substantive `observed` result. Only reference explicit tester evidence received for this work; a browser note, a checkbox or a generated guess is not evidence. The generator only checks traceability and projects the result; it does not authorize the tester, change execution state or approve CLOSE.

An explicit skip uses `outcome: "skipped"` and a reason. A skipped required case remains unresolved; a skipped supplemental case stays visible and does not prevent acceptance only when explicitly marked `"optional": true` and not in the approved case set. A required failed result takes precedence over unresolved cases. No approved results never means PASS.

### Portable results JSON

The offline HTML exposes **Import results JSON** in the scenario section. A Runbook rendered with current final QA rows also offers **Download results JSON**. The download is derived from the projected QA outcomes, never from edited browser statuses or notes. An unexecuted manual case is exported as `not_run`. Exported data contains no evidence text, notes, file paths, or repository information.

The UTF-8 file is versioned as `stnl-runbook-results-v1`, contains the exact full HTML content fingerprint (the generated output's `fingerprint` field), and must contain one `{ "id": "TR-001", "status": "passed" }` row per original scenario in the `results` array. Include only the top-level fields `format`, `fingerprint`, and `results`. Status values are `passed`, `failed`, `blocked`, `skipped`, and `not_run`. Use ordinary unescaped ASCII literals for these identifiers and status tokens; JSON whitespace and row order are immaterial. The file size limit is 512 KiB.

Import checks the entire file before updating any cards, rejects another fingerprint or incompatible/missing/duplicate/invalid rows, and leaves notes and evidence notes in place. It is local tracking only: it never modifies execution results, official acceptance, repository evidence, or CLOSE status. Local persistence still requires opt-in under the current Runbook fingerprint.

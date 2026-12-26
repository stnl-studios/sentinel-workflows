# Runner result contract

Edit only `tools/runner-contract/runner-result-contract.mjs`. The seven files in
`destinations.json` are committed installation artifacts. Each skill imports its
own local copy. Only maintainers need this directory.

From a private, quiescent checkout with Node 22.20 or 24.24, run

```sh
node scripts/runner-contract.mjs generate
git diff -- tools/runner-contract skills/workflows
node scripts/runner-contract.mjs check
node --test scripts/test-runner-result-distribution.mjs
```

Before packaging or accepting a PR, run the last two commands on the proposed
tree without generating first. A nonzero exit blocks acceptance. Check compares
raw bytes and validates the complete sorted manifest against the workflow
registry, resource exclusions and disk inventory. It never repairs drift.
Generation preflights all paths and writes only missing or stale artifacts in
existing runtime directories. It is not a multi-file transaction. After an
interruption, review the diff, rerun generation and verify. Do not run with
concurrent writers.

## Inventory and ownership at 21bc7778

- All seven workflows have identical copies within each of the following
  groups: runner result contract, current reader, current execution, evidence
  state, execution evidence and proof, preparation, publication and workspace.
  Lifecycle uses `runtime/lib`. Roadmap also has a local reader re-export under
  `runtime/lib/lifecycle`. Only the runner result contract is generated.
- Executor and Quality Manager share identical operation and verification
  modules. The operation owner authenticates the request, agent and receipt.
  The contract checks verdict consistency, semantic rejection, triage and
  recovery limits. It cannot establish that a check ran or authorize a retry.
  Independent review and role-specific judgment remain separate.
- Codex TOML and Claude Markdown agents retain their native instructions.
  Domain skills do not participate. Development stubs and SDK transports stay
  outside the installed packages. Neither client needs the other or a shared
  runtime service.
- The pilot changes manually maintained copies from seven to one (2,723 to
  389 lines). Distributed size stays 7 × 20,835 = 145,845 bytes per client.
  The additional authoring file increases logical checkout size by 20,835 bytes.
  The initial Git blob for all eight paths is `d8c804773e694a17c6cfdceb065ed684947fe9d2`.

## Changes and exceptions

For an intentional contract change, review semantic expectations independently,
inspect every generated diff and update the pinned SHA-256 in the test only
after byte review. Never derive expected verdicts or hashes during generation.
The disposable mutation test demonstrates why parity alone is insufficient.

For a legitimate split, document the owner, reason, affected consumers and
compatibility tests in the review. Explicitly revise the registry-based mapping,
inventory rule, sorted manifest and independent test destinations together.
Give a divergent module its own reviewed source and coverage. Until then, any
omission, extra destination or local edit must fail verification. Keep the
existing reader parity and installation tests in force.

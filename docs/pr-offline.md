# Pull request validation

The proposed single check is **PR head / distribution and offline validation**
in `Sentinel PR`. No repository settings are changed. Keep independent Code
Review and explicit integration approval. The gate does not qualify a merge.

## What runs

1. [Pull request events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request)
   opened, reopened and synchronize run on Ubuntu 24.04 with read-only contents.
   Checkout uses the event head SHA and full history without persisted credentials.
   The event SHA usually identifies a synthetic merge. Compare head, base, actual
   Git HEAD and tree with the reviewed candidate. A changed base needs reassessment.
   A conflict, missing trigger, policy restriction or pending fork approval supplies
   no evidence. Never switch to privileged execution of pull request code.
2. Setup pins Node 24.24.0 with npm 11.21.3 and disables automatic package caching.
   See [Linux builds](https://github.com/actions/node-versions/blob/main/versions-manifest.json)
   and [bundled npm](https://github.com/nodejs/node/blob/v24.24.0/deps/npm/package.json).
   Review exact upstream action commits and their inputs on every pin update.
   `node scripts/runner-contract.mjs check` runs before dependency setup.
   An error skips both remaining validation steps. The outcomes step runs even
   on failure and rejects anything except three successful stages.
3. The clean environment uses private sibling home, temporary and proof directories
   under RUNNER_TEMP, umask 022, and both npm lockfiles with scripts disabled.
   The V13 scratch directory is created in the cold checkout. The unchanged
   [qualification preflight](offline-qualification.md) checks Git objects, source,
   case, filesystem, SDK and dependency versions before and after the suite.
   A host that cannot meet these requirements fails setup. Never relax them.
4. Run the full `node scripts/run-tests.mjs` entry point once with a fresh journal.
   This is the command behind `npm test`. The catalog includes core files, the
   offline benchmark dispatch and the independent #148 behavioral oracle. The
   runner derives both shell delegations and executes structural validation last.
   The reporter validates receipt order and hash chain, private log digests, exit
   codes, pinned Node summaries and both named oracle checks. It reports oracle
   and benchmark counts separately. Linux platform-only exclusions and opt-in
   browser cases are listed in the reporter. Any other skip, including a socket
   permission failure, blocks acceptance. Review changes to these cases and the
   Node output format explicitly. No live services, provider credentials, global
   installs or model sessions are required. Hosted networking is not disabled.

The reporter reruns the qualification check against the live checkout and
compares both profiles, except their process IDs and timestamps. It rebuilds
the original journal header using the runner's source, runtime, environment
and Linux boot identity. No inherited rows, structural result or resumed report
are allowed. A file needs a single consistent Node summary and matching case
markers. The proof directory must be private, canonical and flat. Only owned,
single-link regular files may be read or archived. Use a dedicated checkout
and proof root without concurrent writers. These checks do not provide atomic
protection against hostile replacement or authenticate a compromised runner.

## Evidence and failure handling

The 300-minute job gives setup 15 minutes and the suite 270 minutes. A timeout,
cancellation, incomplete archive or missing stage is inconclusive. No automatic
retry, cross-job continuation or concurrency cancellation is configured. Preserve
the first attempt before a reviewed infrastructure retry on a fresh runner.
A product failure requires a correction and a new run. Never join attempts.

Download the attempt-specific artifact within 14 days. It contains the run URL,
event, identities, lock and catalog digests, stage exits and logs. A completed
suite also supplies per-file diagnostics, preflight profiles, journal, report
and verified counts. The archive is limited to 32 MiB of source evidence. A
limit violation fails the job. Abrupt termination can leave no usable archive. Check the Actions conclusion, outcomes, archive digest and terminal
records together. Treat PR artifacts and PR-authored scripts as untrusted input.
Never execute extracted files. Inspect failures by file using the journal's
numbered logs. Code Review must also check the workflow and catalog diff.

For the approved experiment, open one PR with a disposable tip above the
reviewed head changing only one distributed contract. Wait for **terminal
failure** of the distribution step. Save URL, event, attempt, base, head, tested
SHA and tree, stale path, checker exit 1 and both skipped downstream steps.
Setup errors and cancellations do not count. Only then restore the exact reviewed
head on the same dedicated branch with a lease against the recorded negative
tip, subject to publication authorization and repository policy. Stop if the
tip changed or rewriting is disallowed. A revert commit has a different identity
and needs fresh review. Require an actual synchronize event and terminal success.
Compare all identities, count every catalog file and both delegations, and
inspect the oracle, benchmark and structural results before accepting.

Local contract tests and a successful preflight do not establish hosted CI.
This job is uninterrupted and has no detached supervisor or sealed recovery
across hosted jobs. Retain the separate Linux qualification unless equivalent
identity, environment, supervision, coverage and durable exported receipts are
demonstrated. Native Mac validation remains separate. For rollback, remove CI
consumption before retiring the distribution checker. Preserve installed files.

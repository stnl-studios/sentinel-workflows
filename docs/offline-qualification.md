# Reproducible offline qualification

Use two profiles for release evidence. Developer installs and ordinary `npm test`
keep their own requirements. The entry point below calls the same full
`scripts/run-tests.mjs` main function. It has no suite selection.

| Host | Node | npm | Temporary filesystem |
| --- | --- | --- | --- |
| Native macOS arm64 | 22.20.0 | 10.9.3 | Case insensitive, under canonical /private/tmp |
| Clean Linux | 24.24.0 | 11.21.3 | Case sensitive, executable, Linux owned |

## Prepare once per host

Record the reviewed commit and tree independently. Use a fresh standalone clone
with full history, no alternates, secrets or user config. Use a dedicated
unprivileged account or isolated HOME, a trusted absolute PATH with Node, npm,
Git, Python 3 and Bash, and separate **canonical**, owner-only directories for
HOME, TMPDIR and proof. Keep all three and the checkout parent outside any Git
tree. Put proof on durable storage outside temporary cleanup. Keep the checkout
and fixtures on the same filesystem. Never remove a foreign Git marker.

For Linux Docker, record the immutable image digest and inspect the container
mounts and user. Use an unprivileged Linux checkout and temporary root on the
container filesystem. Copy a full Git bundle in and clone inside. Never bind
host paths or mount credentials or the Docker socket. Prepare dependencies
before qualification. Run offline with networking disabled, keep the stopped
container until proof is exported and verified, and remove only owned resources.
A cloud Linux substitute must be labeled separately and cannot certify Docker.

Set Q to a new private durable directory and T to a fresh private temporary
directory. On Darwin allocate T with `mktemp -d /private/tmp/stnl.XXXXXXXX`.
Set BIN to the trusted PATH. In the fresh clone at Q/src, prepare and check
using Bash and independently supplied COMMIT and TREE.

```bash
set -eu
umask 022
mkdir -m 700 "$Q/home" "$Q/proof"
cd "$Q/src"
clean=(env -i PATH="$BIN" HOME="$Q/home" TMPDIR="$T" LANG=C TZ=UTC)
"${clean[@]}" npm ci --ignore-scripts --no-audit --no-fund
"${clean[@]}" npm ci --prefix agents/codex --ignore-scripts --no-audit --no-fund
"${clean[@]}" node scripts/qualify-offline.mjs check "$COMMIT" "$TREE" "$Q/proof" > "$Q/check.json"
```

Use a populated cache with npm's offline option for disconnected preparation.
Keep the check output with the image or host record. Both lockfiles must match
Git. Ajv must compile a schema, the Codex SDK must import locally at 0.163.0,
and the historical profile objects must exist. Reject alternates, hidden index
entries and redirects under `tmp` or `benchmark-temp`. Fixture bytes and modes
must match HEAD. Failures here are setup failures. Repair the isolated
environment before starting. Do not override discovery or relax file checks.

## Run one bounded segment at a time

Launch the following from the same directory with the same clean environment
under a **single** temporary user launchd job on Mac or a detached container
job on Linux. Disable automatic restarts. Keep each job's stdout, stderr,
start time, host, job identifier and exit status in separate private files.
Set N to 1 initially and increment only after checking the previous boundary.
Use a host supervisor deadline of 90 minutes per segment including cleanup.
The 240 second pause request waits for the current file. One file has taken
over 35 minutes. Reserve at least 45 minutes for a boundary before shutdown.

```bash
umask 022
exec "${clean[@]}" node scripts/qualify-offline.mjs run "$COMMIT" "$TREE" "$Q/proof" "$N"
```

Before relying on disconnection survival, use the same job mechanism with a
disposable short child instead of the runner. Log a random nonce, PID and start
time, close the initiating client after the first write, wait for another write
from that process, then reconnect. Verify one start, matching nonce, PID and
start time and successful exit. Identify which client actually disconnected.
Never disconnect a live qualification as a test.

After transport loss, inspect the supervisor, boot, start time, command, PID and
journal. Leave an active job alone. If identity is uncertain, stop and investigate.
Request early pause only by SIGUSR2 to the verified checkpoint runner after
its PID announcement. Follow the [existing protocol](test-suite-performance.md#resuming-after-a-planned-pause-offline-only).

* Exit 130 with a sealed journal and no final report is a pause candidate.
  The next segment invokes the runner's identity, receipt, log and seal checks
  and one-use claim. Preserve the original locations and environment.
* On deadline terminate the owned job group only, record timeout and confirm
  descendants stopped. Missing end or report means incomplete unless a pause
  is verified. PID loss, container restart and Mac reboot confer no authority.
  Only the existing verified Linux reboot rule permits unsealed recovery.
  Preserve rejected attempts and claims. Once termination is proven, use a new
  campaign if recovery is refused. Never edit evidence or combine partial runs.
* Require exit zero, terminal passed report and complete ordered catalog,
  delegation proofs and structural result. Verify all log SHA-256 values,
  archive journals, claims, logs, reports and supervisor records together
  and compare checksums after export. Report wall time and summed segment
  durations separately. A resumed report times only its final segment.

Run the same reviewed tree on both profiles. In a third **directory** under
each isolated environment install both clients with the repository installer
using a disposable HOME. Compare the complete installed skill file sets and
bytes and exercise offline entry points. Never start a model session.
Measure owned temporary space before and after cleanup. Retain the evidence.

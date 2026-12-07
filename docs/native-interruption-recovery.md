# Native validation interruption: evidence and host boundary

A stopped controller does not decide whether its reviewer stopped. The same operation's `resume` routes an exact, bounded native lookup. A diagnostic probe is advisory. An empty list, missing ID, client restart, expired wait, absent output or caller-authored host status cannot retire a producer or establish PASS.

For a running formal validation with an unavailable or reportedly ended reviewer:

| Evidence state | What the controller has established | Safe handling |
| --- | --- | --- |
| `not-observed` | No local runner receipt or observation was found. This is not proof the host never started. | Reconnect the exact provider context, or keep the outcome unknown. |
| `incomplete-or-running` | The local runner admitted the recipe, but has not recorded completion. | Do not start another reviewer or rerun an unknown-effect command. |
| `receipt-without-observation` | The runner receipt says it completed, but the scoped observation is absent. | Preserve it; do not advertise a complete review handoff. |
| `review-pending` | The persisted complete receipt and observation match the same operation, dispatch, agent, inputs, command results and current product view; the native verdict is still absent. | Recover the exact original verdict if emitted. This diagnostic is not a verdict or a replacement authorization. |
| `divergent`, `stale-proof`, `conflicting-proof`, `unverified-proof`, `changing-proof` | Existing local data is stale, inconsistent, changing, or insufficient for current verification. | Preserve the original attempt; use only the established owner-bound route for the corresponding state. |

An original verdict that was emitted and staged is a different case. The existing exact-byte capture recovery can finish its missing writes without replay. Likewise, post-verdict publication recovery is about the publication lease and trees, not reviewer liveness.

## Minimum contract for a future verdict-only handoff

1. A supported adapter attached to the native host must establish how the exact parent thread and turn spawned the child, and bind that child thread/turn and the provider session to the Sentinel operation, dispatch and round. The adapter must expose authenticated terminal state even when the original controller dies, and distinguish inconclusive lookup from a terminal event. If the native API reports an authoritative terminal event without a verdict, the adapter must say whether that event also precludes a later original verdict; ambiguous or conflicting events remain blocked.
2. The adapter must take that proof from the provider, not model prose, an arbitrary imported JSON file or a private session log. The observed App Server event matching in the benchmark is an example of scoping native relationships and exact final text; it is not standalone runtime authority. Test the Codex entry point actually used. Equalize the distributed Claude Code files in the same change, without claiming that a Codex host proof authenticates a Claude task.
3. Recovery must obtain the same serial owner under the publication lease. Recheck exact terminal provider evidence and original verification proof, the full original bound execution context, the currently observed project inputs and HEAD, plus the approved review scope. If the original verdict is available, capture only it.
4. If a verdict-only successor becomes eligible, it needs a separate identity bound to the old receipt and its own review scope. It must not receive permission to execute the old recipe or attest that it personally ran those commands. Its output must be captured and validated under a distinct provenance path, with a single accepted conclusion and no replacement of the original runner, request, receipts or observation.
5. Check the negative cases: live or unknown agent, wrong child/turn, late original verdict, partial commands, altered evidence or product, and race between review capture and recovery. Only the exact supported path may advance the next slice.

This document does not authorize a second reviewer. In the isolated two-slice stock pilot, the fresh host did not see the old reviewer. That result was treated as unknown rather than proof of termination.

### Connection fence is not workflow custody

The Codex App Server adapter can keep the exact original parent and child read-only
on its owned connection. It rejects any pending original mutation before arming,
then refuses later turn starts and resumes for those identities without sending
them to the provider. The original history remains readable. This does not
control a separate client, a new App Server, or another operator with access
to the same persistent threads.

Archiving the parent is cleanup, not custody: descendant archival is
attempted, and an unloaded or unsubscribed thread can also report closed.
A release test needs a second client that tries to resume the exact old
invocation. Until the **Sentinel authority boundary** can exclude it or
reject every later original capture and verification, don't admit a successor or
publish a verdict based on a connection fence.

The development adapter also has an explicit testable Sentinel-side fence. The
operation keeps the original agent identity and the receipt/observation digests
in its existing owner marker; there is no CLI option to submit a terminal
claim. The owned host rechecks interruption while holding the common operation
lease, then the controller rechecks the original proof before updating the
marker. After that, even a fresh Sentinel process refuses the original
verification or capture. Resume reports an interrupted review, not an active
reviewer or PASS. This is only one prerequisite for a replacement adapter:
do not enable this transition in a stock workflow until it has a tested
verdict-only successor or an evidence-preserving exit.

Preparing a verdict-only scope is a separate, idempotent internal step. It
requires the existing fence, checks the original evidence again, and freezes a
single review ID and the immutable request, receipt, and observation digests.
It does not dispatch or capture a replacement. A blocked or interrupted local
verification receipt (for example due to an explicit host-cap rejection or
timeout) is not complete evidence; the controller stops for diagnosis without
waiting for a valid verdict from that receipt.

The owned Codex adapter bounds the whole interruption lookup before permitting a
marker update. An expired read can never change the marker, and it will not start
more provider lookups. The race fixture uses an independent CLI process: capture
is refused while the lease is held and is refused again after the fence has been
persisted. If the original verdict exists or its exact capture has already been
staged, preserve that result and do not fence it.

The separate-source prototype reads a fresh, explicitly non-forked native
review thread through the owned transport. It matches the complete prepared
prompt in the exact turn, requires one stable literal final answer, and refuses
tools, commands, collaboration or incomplete history. The text and its native
thread/turn identity are retained in the existing operation marker, separately
from the unchanged original checks and agent. Validation compares the declared
command exits against the original observation; retaining an answer is not
acceptance. The prototype does not dispatch this review or publish it, and the
read-only prompt may be missing source details. Without enough scope to review,
the replacement must report a concrete blocker rather than infer PASS.

The fallback settlement in the prototype accepts a retained independent
`BLOCKED` answer even when additional review scope cannot be completed. It goes through the normal publication
path and counts both native turns while accounting for only the original
verification. A separate evidence envelope binds the new thread to its exact
review scope and to the original agent's immutable command receipt. The normal
capture CLI never accepts such an envelope from a caller. Restart recovery
finishes only the exact staged bytes under the owned settlement entry point.
Reading the published image preserves `VALIDATION_BLOCKED` and gives no
automatic next-slice handoff. A `PASS` without complete scoped material is refused.

A read-only material preflight reconstructs a bounded source view for the
replacement. It compares only the paths in the approved request: the before
image from the verified Git HEAD and the after image from the exact tested
manifest. It adds the approved requirements and the slice's reviewed plan and
tasks. It refuses changed HEAD/bytes, ambiguous paths and binary or oversized
source rather than substituting a broader diff. This preflight alone grants no
dispatch or verdict. The separate bind step seals the material before readback,
uses it in the exact native prompt, and revalidates it in the portable reader.
An independent `PASS` is eligible only with this sealed scope and the original
zero-exit checks. HEAD and tested bytes must still match at publication. The
prototype tests both outcomes with a synthetic host; this is not a native
Codex or Claude release claim.

Both client installations now contain the closed `settle-retained-review` controller action. It only reads the already authenticated source in the owned marker. The installed quality-manager also contains the bounded Codex readback API; it needs an existing authenticated App Server connection and exact original bind, and does not launch fresh native turns. It does not make the Claude transport equivalent: a Claude task or background-writer notice cannot enter this Codex-only readback. Tests execute the bridge and controller from disposable installed paths with synthetic provider histories, not native logins.

## Installed entry points and opt-in host regression

The ordinary skill instructs the caller to spawn a fresh reviewer, then calls
`bind-native --handle ... --agent-id ...`. That entry point does not establish a
Codex App Server binding. On interruption, its bounded host probe can stop
polling and preserve evidence, but cannot fence the original owner or retain a
replacement verdict. `settle-retained-review` only consumes a source already
retained by an owned host. Do not supply a caller-written terminal claim or
read session files as a substitute. The stock workflow still needs a supported
caller of the owned bridge from the original dispatch onward before claiming
automatic verdict-only recovery. In stock mode a missing or reportedly ended
reviewer now yields `native-diagnosis-required`, not a running progress state.
It is a routing result, not a persisted termination claim or a new permission.

The [Codex hook documentation](https://learn.chatgpt.com/docs/hooks#subagentstop)
allows observing tool activity and a subagent stop decision. It does not
provide an interrupted child's authenticated durable turn history as hook input,
and the interrupt hook is not called for a subagent. A hook is not an
equivalent source of proof. The [App Server protocol](https://learn.chatgpt.com/docs/app-server#protocol)
can provide exact durable turn and item state to its owning client. An
integrated launch would need that client to register the bind before the
first check and maintain immutable operation scope through restart. A remote
TUI can connect to an explicitly owned App Server, but that is an alternate
launch path, not automatically added to ordinary Desktop or CLI sessions.

To exercise the installed bridge against a real Codex V2 App Server with a
scripted loopback model, set an absolute `STNL_CODEX_APP_SERVER_BIN` and run
`node scripts/check-owned-codex-recovery.mjs` from the repository root. It uses a
private temporary Codex home with no authentication and does not start any
user session. It checks both distributed skill trees for byte equality, refuses
a child with inherited history before execution, and checks one actual
verification subprocess, a positively interrupted no-history child, no later
review tool activity, and the original receipt bytes after settlement. It does
not change the default test suite or replace a normal Codex live-model test.

## Optional owned-client mode

Leave regular Codex and Claude usage unchanged. An existing Codex App Server
client can explicitly opt in on its own connection; the adapter reuses the
ordinary Sentinel verification runner and only replaces the missing verdict.
The optional launcher orchestration is outside both installed skill trees:

```js
const mode = createOwnedCodexFormalRecoveryMode(ownedRpc, { enabled: true });
// Immediately after the official no-history spawn, before any verify command:
await mode.bindOriginal(officialHandle, exactProviderBinding);
// After positive interruption of that reviewer and completion of the parent:
const recovery = await mode.resume(officialHandle);
```

The original binding and dispatch intent use the existing Sentinel owner marker.
The replacement receives only the sealed review scope, no workspace environment,
and no authority to repeat checks. If the provider acknowledges the replacement,
the adapter resumes that same reviewer; if acknowledgement is lost, it stops and
does not guess whether to launch another. A settled verdict follows the ordinary
publication checks; it never starts the next slice. The stock launcher does not
activate this mode. An end-user launcher must pass its own App Server connection
and bind the original before checks; do not attach to a global daemon or try to
reconstruct the binding from session files.

The opt-in regression exercises this adapter over a real App Server transport
with a scripted model. Set `STNL_FIXTURE_DROP_REVIEW_ACK=1` in the same command
to exercise the ambiguous dispatch path: exactly one replacement launch, no
second recipe and no publication. It is not live-model or Desktop acceptance.

### Repo-local launch

Run one current, approved `VALIDATE_SLICE` through the explicitly selected
launcher. This is not a new executor, top-level assistant or installation.
Supply the activation ID from the ordinary controller’s approved handoff; a
mismatched or unapproved slice is refused before reviewer dispatch. Use an
already authorized separate, user-owned Codex home (mode 0700). Never copy
authentication files or point this command at the ordinary Codex home.
Use a new handle in an existing physical repository temporary directory.

```sh
node scripts/sentinel-codex-owned-validation.mjs run \
  --codex /absolute/path/to/codex --home /absolute/private-codex-home \
  --spec /absolute/spec/requirements.md --slice slice-01 \
  --activation APPROVED_ACTIVATION_ID --handle /absolute/repo/tmp/review.handle.json

node scripts/sentinel-codex-owned-validation.mjs resume \
  --codex /absolute/path/to/codex --home /absolute/private-codex-home \
  --handle /absolute/repo/tmp/review.handle.json
```

An original completed verdict takes normal capture, with a stable literal
response and original command receipt. Only a positively interrupted exact
bound reviewer with complete current checks can enter the independent path.
Unproven dispatch, missing results, a failed reader, or an unavailable parent
does not trigger a new reviewer. Resume observes or settles the same handle,
never a second recipe. The command does not start the next slice or change
either installed client. Retain the private handle until the attempt is
settled; it is not a shareable artifact.

For the real App Server plus scripted-model launcher regression, use
`STNL_FIXTURE_OWNED_LAUNCH=normal`, `interrupted`, or `no-reviewer`
with the existing opt-in regression command. These cover the launcher
logic and the genuine App Server transport, not an authenticated live-model
or normal Desktop execution.

For the optional launcher, resume can now continue the same validation when
it stopped between writing the official handle and reserving a reviewer, or
after the launcher wrote its own reservation but before it recorded its
provider send intent. The existing owner and files remain intact. A legacy
reservation with no owned marker is not evidence of a never-sent request.
Once the optional launcher records a send intent, a crash or missing provider
acknowledgement remains uncertain and never causes a second original reviewer
or recipe. These are distinct states: preserve the original if it can be
authenticated; otherwise stop with the saved diagnosis.

Before the original reviewer binds, `original-reviewer-not-proven` also
reports the exact boundary in `diagnostic`: unreadable history, mismatched
identity, a parent that never created a reviewer, or a reviewer whose turn
already ended. Keep the original handle; none of these states authorizes
launching another reviewer or calling the verification helper. If Codex
positively reports an unavailable paginated index, the launcher can reread
only that child's history a bounded number of times after checking its
metadata against the fresh parent and exact workspace. A generic RPC error
or a terminal child is not treated as delay. A full active turn is still
required before binding.

An acknowledged replacement may briefly have no readable turns. The launcher
can reread the same replacement, within the existing deadline, for a recognized
initial-history delay or an exact owned thread with no visible turns yet.
It makes at most four observations in that attempt. A generic RPC failure,
foreign or incomplete history, or a terminal turn without an accepted verdict
does not authorize another replacement or command. Keep the handle and the
original receipt for diagnosis.

## Native history and reviewer independence

The distributed [host readback module](../skills/workflows/stnl-slice-quality-manager/runtime/native-interrupted-formal-inputs.mjs) is for a controller that already owns an authenticated Codex App Server connection and an exact provider binding. When dispatching a new Codex formal reviewer, pass `fork_turns: "none"` in the actual spawn call, not just in the prompt. The default can inherit the parent’s history, which does not establish an independent reviewer. On the owned App Server recovery path, start a fresh reviewer with readable durable history and prove and bind its originally spawned turn before its recipe starts. An ephemeral thread that does not expose history cannot supply this proof. It is not a CLI session lookup, cannot launch agents, and does not grant authority to import transcripts or trust caller-written result files. Claude's normal validation flow is unchanged; do not pretend its task identity or background-task notice is Codex readback. Without a proved native host adapter and completed verification, stop and diagnose. If the originating Codex turn is still active, settle that exact turn before requesting a fresh readback. If the reviewer history cannot identify a single original turn, preserve the receipt and report the ambiguous history instead of selecting the most recent turn or retrying the recipe. An original final response is handled by normal capture. A foreground timeout that moves a live writer into the background is not a terminal result.

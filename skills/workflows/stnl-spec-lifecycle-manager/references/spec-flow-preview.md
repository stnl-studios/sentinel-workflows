# File Purpose Header

```yaml
purpose: Present the business flow at a successful user-facing INIT or RESUME handoff.
status: not_applicable
read_when: Presenting a published SPEC after INIT or RESUME.
do_not_read_when: Evaluating READINESS, closing a SPEC, or planning implementation.
contains: Grounded business flow model, temporary output boundary, and presentation rules.
owner: stnl-spec-lifecycle-manager
update_policy: Change when the SPEC preview inputs or handoff changes.
```

# SPEC flow preview

After the normal successful publication and readback, the reviewer sees what the demand changes. Lead with the problem, the actors or business steps, and consequential decisions and exception paths. Do not propose files, layers, architecture, implementation slices, or tests here. Preserve the normal lifecycle output verbatim as a separate payload; the HTML is additional human presentation, never lifecycle authority. A structured caller consuming only the lifecycle payload gets no extra fields.

Use documented requirements, rules and decisions. For a new capability show only the proposal. For a change show evidenced current behavior and the proposed behavior. If current behavior is unknown use `current: null` and show that gap. Leave ungrounded proposed transitions out, and report anything material you could not illustrate rather than guessing. Do not copy raw evidence, secrets, or organization data into the portable output.

Prepare one bounded JSON object in the already authorized, excluded temporary area. For illustration only:

```json
{"kind":"change","problem":"Show who can decide after a review","current":null,"proposed":{"nodes":[{"id":"review","label":"Review","detail":"Check the evidence before deciding."},{"id":"open","label":"Keep request open","detail":"No decision when the evidence is inconclusive."}],"edges":[{"from":"review","to":"open","when":"Evidence inconclusive"}]},"evidenceFiles":[]}
```

For verified current behavior, `evidenceFiles` can name at most eight directly inspected, non-sensitive product-relative files that establish it. Never copy file contents into the map. SPEC documents are bound automatically; a documentary-only current flow can use an empty code reference list. Preserve stable node IDs across the two graphs so reordered or changed connections are visible.

Run `node "<SKILL_ROOT>/runtime/spec-flow-preview.mjs" "$SPEC_PATH" "$INPUT_JSON"`. The read-only renderer returns `record`, `html`, and the exact `output` paths. Before writing, prove Git exclusion of both output files with the trusted workspace rule in the lifecycle README, reject symlinks, and use a private agent-owned destination. Atomically replace only the two designated display outputs with the returned record and HTML; never write to the SPEC, execution, capture or operational inventory or keep old copies. Dispose of your transient input when done. In a workspace without proven output ownership/exclusion, leave the publication untouched and state why the visual could not be presented.

Show the path or local link to the HTML in the normal human handoff without being asked. Use this single display record so PLAN can find it on a new chat without another template or manual selection. Do not generate a second SPEC map at PLAN. A detached HTML is an offline snapshot. No changes to READINESS JSON, approval, CLOSE, or permissions.

The offline HTML shows directed arrows, zoom controls, and selectable steps. Dashed connections differ between the two versions. The text view keeps full condition labels available when the drawing truncates them.

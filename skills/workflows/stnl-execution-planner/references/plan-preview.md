# File Purpose Header

```yaml
purpose: Explain the portable read-only Plan preview at the existing approval handoff.
status: not_applicable
read_when: Preparing or presenting ordinary Plan and Tasks for explicit approval.
do_not_read_when: Reviewing an existing approval or closing a delivered SPEC.
contains: Grounded flow inputs, exact capture binding, and presentation rules.
owner: stnl-execution-planner
update_policy: Change when the preview input, ownership, or handoff changes.
```

# Plan preview

This is a portable, read-only view of the reviewed material, not a new phase, approval channel, or delivery proof. The human approves the exact capture in the same conversation as before; the independent reviewer still reads the complete Plan and Tasks.

## Keep the business and code views distinct

For an active lifecycle SPEC, the renderer looks for its one SPEC flow display record in the workspace's excluded review area and verifies its source fingerprints. It shows that business map as context, not as technical architecture. If the cited sources changed, a previous map is not presented as current. Never re-author the business map independently in the PLAN. A missing SPEC display record does not prevent preparing the technical map.

Before capture, inspect actual callers, component boundaries, storage and integration points relevant to this plan. In the existing **Global Risks and Integration** section, add one grounded `- Technical preview: {...}` line for a meaningful graph. The object has `kind: "change"|"new"`, `problem`, `current` (graph or null), and `proposed` (graph). A graph contains `nodes` and `edges`. Each node has a stable `id`, short concrete `label` (component, file or service), `detail` (what changes and why), `state: "added"|"changed"|"removed"|"preserved"`, and `slice` (an actual slice ID or null when there is no implementation slice). Each edge has `from`, `to`, and `when` (what passes or when the branch applies). Use matching IDs for the same components; put actual implementation and risks in the existing Plan sections, not duplicate Tasks here. The generated view links affected components to the captured proof for their slice. A new feature has no current diagram.

## Compatible simple flow

In the existing **Global Risks and Integration** section of `plan.md`, add one grounded `- Preview flow: {...}` line. No new file or section. Use brief, ordered component labels. The following are examples only:

```text
- Preview flow: {"kind":"change","current":["CSV","Validate and save each row"],"proposed":["CSV","Validate the entire batch","Write only a valid batch"]}
- Preview flow: {"kind":"new","current":null,"proposed":["CSV","Validate the entire batch","Write only a valid batch"]}
```

Use the first shape only if the SPEC and inspected implementation support those facts. For a known change with no reliable current flow, set `current` to null; never infer it from the proposed design. If you cannot ground a component flow, omit the line and report the gap; the preview still shows the connected slice plan. Do not put credentials, raw inputs or other sensitive material into a portable preview. Put the observable outcome in Tasks, concrete risks/exclusions in each slice's Plan, and the assertion and evidence in its acceptance obligations; the preview uses those exact sections.

## Render and present

After `preparation-draft.mjs capture`, call (using the registered values, not guessed paths or IDs):

```sh
node "<SKILL_ROOT>/runtime/plan-preview.mjs" --spec-path "$SPEC" --candidate-execution-root "$CANDIDATE" --capture-sha256 "$CAPTURE_SHA"
```

Save stdout in one private, agent-owned HTML file in the repository’s authorized temporary area for this handoff only. Do not put it beside or in the technical capture, add it to Git, or keep an extra editable copy. Present it as an offline snapshot with the full capture ID alongside the exact normalized Plan and Tasks. Run the read again before re-presenting a current handoff, not before opening a detached historical copy. If the visual description is absent or malformed, the HTML says so and shows the documented slice map instead; it does not block the existing approval. If the command fails freshness, do not present the old capture as current. If the display hits its size budget (exit 3), omit the HTML, tell the user why, and keep exact Plan/Tasks in the existing guarded handoff. Never approve inside the HTML, never call `review` to render before approval, and never infer approval from generation or opening the preview.

Do not present a plan preview as delivered behavior at CLOSE.

The technical diagram draws connections separately from the SPEC context. Select a component to see its impact and, when it belongs to a slice, jump to that slice's planned acceptance proof. The offline page offers zoom and a text alternative.

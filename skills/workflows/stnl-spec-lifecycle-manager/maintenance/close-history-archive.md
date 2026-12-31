# Historical CLOSE archive maintenance

This reference describes the seven distributed copies of `execution-publication.mjs`. Keep their bytes identical. The publisher uses the authenticated image from the same inventory pass that checked operational owners. It still requires current integral COMPLETE when execution exists, plus all applicable QA, ownership and publication checks.

## Which bytes may exceed 8 MiB

A `stnl-close-history-v1` archive preserves original execution bytes, including `activation.json`, and the operational inventory with its registry, paths, modes and physical identities. Only a current, uniquely bound `evidence/<deliveryId>.json` in the execution image may exceed 8,388,608 decoded bytes. Check the original idle activation v2, preparation, complete manifest, continuity, delivery UUID, slice, task, authority, raw digests and the full `stnl-current-evidence-v1` object graph. A filename alone grants no exception. Each ordinary execution file and each material file, including a namesake, retains the 8 MiB limit.

Preserve settled native owners even when a newer current proof has superseded their literal replicas. Require the original same-SPEC allocation and origin associations. Read existing v1 histories both with an execution image and with only bound historical owners. Retained bytes cannot establish execution authority, approval, PASS or COMPLETE.

## Exact shared budget

The entire UTF-8 JSON including its final LF may occupy at most 67,108,864 bytes. Measure the actual envelope with empty payload strings and null for directories, including escaped names, metadata and every role. Add `4 * ceil(decodedBytes / 3)` separately for each file, charging every bundle to the same remaining balance. Check safe nonnegative integer sizes and canonical Base64 before expansion. Refuse excess before building large archive payloads or creating the archive. Require the emitted byte count and the readback to agree with the projection. Keep the 1,024-role inventory and 10,000-file execution limits and the independent control limits.

## Durability and recovery

Use regular single-link sources on the verified device. Recheck each material read against its identity, mode, length and digest. Create the archive exclusively outside the material namespace. Sync the file and parent directory, then verify the complete image before journaling. Any copy, durability or readback failure preserves originals. Leave unbound partial files untouched. Never adopt them during recovery.

The journal and terminal witness bind the transaction, exact archive path, identity, size and digest. On recovery, validate that history again without relying on retired sources. Accept only a missing prefix of the sealed removal order. Reopen and hash the bound archive at every destructive barrier and recheck the original role immediately before removal. Only the same lease with an unchanged witness can reuse a completed image validation. Stop at the first discrepancy and preserve every remaining source. A confirmed publication may still have pending cleanup. Resume only with the original binding. Completed cleanup leaves the inert archive at `historicalArchive`.

The lifecycle CLOSE test uses disposable synthetic products, the real current producers and reader, and a CLI outside the target. Its large case measures one 12-round history and compares every retained source through committed recovery. Smaller cases exercise exact byte boundaries, rehashed corruption, failure injection and cross-reading by all seven copies.

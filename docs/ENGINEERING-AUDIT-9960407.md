# Thread Atlas engineering audit at `9960407`

> **Repair follow-up** — The results below describe the audited revision.
> Tab checkpoints now reserve space for a writer ID and revision using JSON
> whitespace. The reserve survives a failed backup before retry. A recovered
> older draft without a save ID warns when a delayed write could still land.
> All 319 existing checks and 12 quota cases pass unchanged. Two additional
> [recovery checks](../tests/recovery-continuity.test.mjs) cover paused edits
> and unpadded drafts, bringing `npm test` to 333 passing cases.

16 December 2026 · Compared with parent `20d80dc` · [Previous audit](ENGINEERING-AUDIT-d29e83f.md)

**One P2 finding.** An edit can reach the original board after a user discards a recovered draft or saves it as a copy. This requires a nearly full tab, loss of the in-memory backup and a request that reaches the server late. The existing suite stayed green. Four failures in the [new probe](../tests/probes/quota-boundary.mjs) share this cause.

## P2 · Recovery loses the writer ID at the storage limit

[Checkpoint creation](../hooks/use-layout-save.ts#L67) · [Storage fallback](../lib/named-backup.ts#L171) · [Recovery](../lib/layout-recovery.ts#L176) · [Cancellation](../hooks/use-layout-save.ts#L265)

1. Start with a note containing “Initial” at revision 0. Time out a zoom before it reaches the server, edit the note to “Small”, leave and reopen. Both revisions correctly cancel the zoom.
2. Fill the remaining tab storage. Replace the note with 18,000 characters, retry saving and delay delivery until after the client times out. The editor warns that the latest changes are only in memory.
3. Simulate losing the in-memory state despite the warning. Restore storage access and reopen from the exact surviving checkpoint. The editor displays “Small” with an older-backup warning.
4. Choose **Reload saved layout** or **Save a copy**. Both actions clear the source checkpoint. The copy contains “Small” as expected. The source still contains “Initial” at revision 0.
5. Deliver the delayed save. The source advances to revision 1 with the abandoned 18,000-character edit. The test did not demonstrate an overwrite of a newer server revision.

After the zoom is cancelled, the current build omits the inactive writer ID. This avoids repeated cancellation records and shrinks the checkpoint from 407 to 355 characters. The full retry needs 36,556 characters. The compact stale backup needs 392 to keep the new writer ID. If neither fits, the last fallback saves 354 characters with the old text and no writer. Recovery then treats cancellation as unnecessary.

### Comparison

Each row includes discard and copy. The same probe ran against both revisions using the same fixture and dependencies. Counts are passing cases.

| Storage condition | Parent | Current |
| --- | ---: | ---: |
| No room to grow, memory lost | 2/2 | 0/2 |
| 36 characters free, memory lost | 2/2 | 0/2 |
| 37 characters free, memory lost | 2/2 | 2/2 |
| 64 characters free, memory lost | 2/2 | 2/2 |
| Same absolute 407-character limit for the entry, memory lost | 2/2 | 2/2 |
| No room to grow, memory retained through navigation | 2/2 | 2/2 |
| **Total** | **12/12** | **8/12** |

This is a regression in the previously reported late-save behavior **when the remaining space is the same**. With the same absolute limit of 407, the current build has 52 characters to spare and both pass. The 37-character threshold is specific to this fixture. The [existing quota test](../tests/recovery-continuity.test.mjs#L171) allows 10,000 characters, enough for the compact backup.

An isolated Chrome session with actual session storage filled to quota reproduced the loss of the ID at 0 and 36 characters free and its retention at 37 and 64. The automated test simulates memory loss by clearing the in-memory queue and restoring the saved bytes. It injects delayed delivery through the test host. The frequency of that ordering in live BB is unknown.

### Repair and acceptance

Reserve enough space in the original checkpoint to record an unresolved writer and revision without growing the entry. Keep reserved space distinct from an active request so reopening an idle draft cannot create cancellation records. Where the identity is unknown, keep inspection and export available and tell the user that cancellation cannot be confirmed.

Require all 12 new cases and the existing 319 tests to pass. Verify the source stays at revision 0 after delayed delivery and an independent writer can still save. Preserve backward readability and the existing checks for repeated cancellation. Until repaired, export the latest draft before reloading if the memory-only warning appears.

## Verification

- `npm test` passed twice, 319/319 each time. Separate reruns of the included audit, probe, delivery-order and recovery-storage groups passed 62/62, 25/25, 28/28 and 34/34 respectively.
- `npm run typecheck`, `bb plugin types --check` and `npm run build` passed. BB reported the plugin running from this checkout.
- All 13 existing Chrome checks passed, covering two-tab changes, copy, deletion, rename, recovery, export, navigation, zoom, placement, undo, focus and small panels.
- All 27 restore combinations passed across `8d49a03`, `d29e83f` and `9960407` with one, two or three timed-out saves.
- Run `node --import tsx --test tests/probes/quota-boundary.mjs` separately. Cases 1–4 fail on the audited revision. The standard test command and runtime code are unchanged.

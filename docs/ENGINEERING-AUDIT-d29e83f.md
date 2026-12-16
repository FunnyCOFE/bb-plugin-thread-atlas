# Thread Atlas engineering audit at `d29e83f`

> **Repair follow-up** — The findings below describe the audited revision.
> Drafts now retain a writer ID only while a request is unresolved. A failed
> cancellation leaves the scoped draft available for export. Older backups
> stay paused and retain the outstanding writer for cancellation, including
> after a retry changes the writer. Ambiguous storage failures invalidate
> the affected group summary. All 279 existing checks and 34 audit cases
> passed unchanged. `npm test` now runs both sets and six additional
> [recovery checks](../tests/recovery-continuity.test.mjs).

16 December 2026 · Compared with parent `676e378` · [Previous audit](ENGINEERING-AUDIT-d4c2ec0.md)

**Hold the release for the two recovery issues.** The previous copy-loss reproduction now passes in Chrome. All 279 established tests passed twice, including the eight delivery-order failures from the previous audit. In a separate set of 34 cases, 22 improved, seven stayed green, three still failed and two regressed. Five failing cases trace to three causes. Only the first cause was introduced by the repair.

## P2 · Reopening a draft can require a successful write · Regression

[Opening the board](../app.tsx#L91) · [Editor initialization](../hooks/use-layout-save.ts#L40) · [Cancellation records](../server.ts#L255) · [Cases 13–16](../tests/probes/recovery-storage.mjs#L112)

1. Time out a zoom request. Before retrying, change the note to “Mixed draft” and return to the group list.
2. Keep BB reads and tab storage working. Reject server storage writes. Reopen the group.
3. The current build shows the load failure screen. The note remains in the tab checkpoint and the server still has revision 0. The user cannot see or export the note from the editor. The parent showed the note and offered export.
4. With writes working, reopen the same draft four times without editing or retrying. One timeout creates four distinct cancellation records that survive a host restart. The equivalent content-timeout control creates none.

The loader infers an outstanding view from an error status and the absence of a submitted layout. The editor generates a fresh writer when reopened, then saves the same error status. Each subsequent open cancels a writer that never sent a request. A failed cancellation aborts loading before recovery can display the draft.

**Repair and acceptance.** Persist the identity of the unresolved request separately from the editor generation. Retire that identity once. When cancellation fails after a successful scoped read, allow draft inspection and export, keeping unsafe writes and final discard blocked until resolved. Reopening with no new submissions should create at most one cancellation record for the original timeout.

## P2 · An older backup loses the identity needed to cancel a late edit · Pre-existing

[Stale recovery](../lib/layout-recovery.ts#L108) · [Writer selection](../hooks/use-layout-save.ts#L40) · [Discard and copy](../hooks/use-layout-save.ts#L268) · [Cases 1–12](../tests/probes/recovery-storage.mjs#L50)

1. Hold an edit to “Earlier edit” before it reaches BB and return a timeout. The tab stores the submitted layout and writer.
2. Make a larger edit and deny writes above 10,000 characters. Atlas marks the smaller backup stale. Simulate losing the in-memory editor by reopening with exactly the older bytes Atlas wrote.
3. Choose **Reload saved layout** or complete **Save a copy**. Verify that the source checkpoint is cleared and the original is still at revision 0.
4. Deliver the held request. Both revisions change the original from “Initial” to “Earlier edit” at revision 1. The copy case also verified that the destination opened with the expected content.

The stale branch returns before reconstructing pending submissions. The editor allocates a new writer and skips cancellation. The current build protects the ordinary and in-memory cases, as well as all six delayed zoom cases. The older backup is the remaining gap. This requires losing the in-memory state despite the quota warning and a request that can arrive after recovery.

**Repair and acceptance.** Preserve the old writer and its original base revision for cancellation even when the draft must stay in conflict review. A stale public-facing snapshot is unsuitable for automatic replay, but it can identify a pending request. Verify both actions leave the original unchanged after late delivery and allow an independent editor to save.

## P3 · A committed rename can leave the picker showing the old name · Pre-existing

[Storage and summary update](../server.ts#L119) · [Cached list read](../server.ts#L140) · [Cases 29–34](../tests/probes/recovery-storage.mjs#L222)

Warm the group list for “Board”. Let the storage write commit “New”, then reject the storage promise. Both revisions return “New” from the board read and “Board” from the next list read. Restarting the fake host restores agreement. Rejection before commit, losing the client reply after the handler finishes, and the three deletion controls all pass.

**Repair and acceptance.** Invalidate the affected summary on an ambiguous storage failure. The next list read should reload that board through the per-board queue. Verify the list agrees with the board before a restart in all six cases.

## Evidence and limits

| Additional cases | Parent passed | Current passed | Newly failing |
| --- | ---: | ---: | ---: |
| Delayed edit or zoom after ordinary, memory-only or older backup recovery | 0/12 | 10/12 | 0 |
| Repeated access to a draft with or without server writes | 4/4 | 2/4 | 2 |
| Discard or copy under cancellation success, rejection or lost acknowledgement | 0/12 | 12/12 | 0 |
| Rename and deletion when writes or replies fail | 5/6 | 5/6 | 0 |
| **Total** | **9/34** | **29/34** | **2** |

The comparison loaded each revision’s tracked TypeScript modules from Git in memory with the same dependencies, SDK fixture and test body. The parent lacks cancellation, so its late requests arrive in all three cancellation variants. The current checkout independently reproduced failures 5, 6, 15, 16 and 30. The probes use the SDK fake host and controlled storage failures. They establish the plugin’s behavior under those conditions. Live transport ordering, production failure rates and host crash recovery remain unmeasured.

The local code-review-graph CLI index matched `d29e83f` in `D:/Other/bb-plugin-thread-atlas`. I checked the call sites in source. The review also covered the save queue, copy handoff, group operations, history, layout validation, viewport and card interactions. All 13 existing Chrome scripts completed on the local plugin, including concurrent copy edits, quota and export, blocked reads, stale zoom, rename, delete, undo, focus and group placement. All 12 checkpoint reads passed across `8d49a03` and `d29e83f` after one, two or three timeouts.

## Repeatable checks

```sh
bb plugin types --check
npm run typecheck
npm test
node --import tsx --test tests/audit/*.test.mjs
node --import tsx --test tests/probes/*.test.mjs
node --import tsx --test tests/probes/delivery-order.mjs
npm run build
# Additional cases, five failures at d29e83f
node --import tsx --test tests/probes/recovery-storage.mjs
```

The SDK check, typecheck and build passed. The separate 62 acceptance, 25 retry and 28 delivery-order checks passed and are included in the 279. The [34 additional cases](../tests/probes/recovery-storage.mjs) run separately to keep the baseline unchanged. Use the same two sets throughout repair and require both to pass.

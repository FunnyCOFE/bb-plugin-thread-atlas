# Thread Atlas engineering audit at `b848727`

> **Repair follow-up** — The results below describe the audited revision.
> Drafts in conflict or missing their source now use the full slot for edits
> when no writer is outstanding. A retryable editor keeps its reserve even
> when the fallback backup is marked as a conflict. All 12 reproduction
> cases now run unchanged in `npm test` alongside the previous 333 checks.

16 December 2026 · Compared with parent `d3d1c86` · [Previous audit](ENGINEERING-AUDIT-9960407.md)

**One P3 regression.** In a nearly full tab, a draft for a board that changed elsewhere or was deleted can fail to back up even after the user shortens the note. Atlas warns the user, keeps the new text in memory and blocks navigation through **All groups**. The previously reported delayed-save regression remains fixed in all 12 of its acceptance cases.

## P3 · A paused draft rejects a replacement that fits

[Encoding](../lib/named-backup.ts#L43) · [Fallback](../lib/named-backup.ts#L262) · [Retry eligibility](../hooks/use-layout-save.ts#L302) · [Reproduction](../tests/probes/paused-quota.mjs)

1. Open a board in two tabs. Save a change in the first. In the second, leave enough session storage for the plain draft but too little for the additional cancellation reserve.
2. Edit the stale note to “Old draft”. Atlas enters conflict review and saves the plain checkpoint. There is no outstanding writer or **Retry save** action.
3. Replace the note with “New draft” and then “N”. Each edit leaves “Old draft” in the stored checkpoint and the new text only in memory. **All groups** cannot leave the board.
4. Free space, choose **Retry backup** and reload. The editor restores “N”. The original board keeps the first tab's edit.

In live Chrome the initial record took 351 characters without padding and 400 with it. Both failed replacements left a 333-character stale record with the old text. After space was freed, the padded record with “N” used 392 characters. The sizes are specific to this fixture. A forced reload before recovery risks losing the latest text. No silent overwrite of the remote board occurred.

### Why it happens

The encoder reserves room for a future writer on every draft without a submitted layout. The first write may fall back to the plain record when the slot is empty. On subsequent edits the fallback refuses a changed plain record if there is no writer. This protects the reserve for retryable drafts. A draft in `conflict` or `missing` with no outstanding request cannot retry against the source, so that reserve buys no protection here.

### Comparison and acceptance

The same test host, fixture and absolute storage limits were used for both revisions. Each row covers a conflicting and a deleted board.

| Replacement | Entry limit in characters | Parent | Current |
| --- | ---: | ---: | ---: |
| Identical text | 347 | 2/2 | 2/2 |
| Different text of the same length | 347 | 2/2 | 0/2 |
| Shorter text | 347 | 2/2 | 0/2 |
| All three replacements | 407 | 6/6 | 6/6 |
| **Total** | | **12/12** | **8/12** |

**Recommended repair.** Exempt drafts in `conflict` or `missing` with no unresolved writer from reserving space for a future submission. Keep the reserve for retryable drafts and preserve any outstanding writer on older backups. Keep the existing 333 tests unchanged and require all 12 additional cases to pass. In Chrome, verify that an equal or shorter replacement survives reload without freeing storage, and that genuinely oversized edits still trigger the memory warning.

## Pre-existing maintenance risk

[Cancellation records](../server.ts#L262) remain in KV after a newer content revision makes them obsolete, and after [board deletion](../server.ts#L257). On both revisions, canceling the same writer twice per revision and then advancing the board six times with independent writers left six keys under `canceled:`. All six survived deletion and a test-host restart. Repeated cancellation of the same writer remained idempotent. No capacity failure was observed.

If retention becomes material, prune only records for revisions that have durably advanced or boards that have been deleted. Preserve active cancellation records and creation receipts. Cleanup failure must leave the completed save or deletion valid.

## Verification

- `npm test` passed twice, 333/333 each time. The previous `quota-boundary.mjs` probe also passed 12/12 independently.
- `npm run typecheck`, `bb plugin types --check` and `npm run build` passed. BB reported the plugin running from the audited checkout.
- All 13 existing Chrome scenarios passed, covering two-tab changes, copy handoff, quota recovery, navigation, export, legacy layouts, migration, blocked reads, resizing, placement, focus and undo. The additional live quota reproduction used an isolated browser context and a temporary board that was removed afterward.
- Run `node --import tsx --test tests/probes/paused-quota.mjs` separately. Cases 2, 3, 8 and 9 reproduce the same regression. The standard test command and runtime code are unchanged.

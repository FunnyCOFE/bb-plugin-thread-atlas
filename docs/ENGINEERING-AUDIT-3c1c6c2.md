# Thread Atlas engineering audit · 3c1c6c2

16 December 2026 · Follow-up to the [second audit](ENGINEERING-AUDIT-ddc5a74.md)

**Hold the next release until C1 is fixed.** Chrome reproduced silent loss of unsaved text on legacy project links. A 180,000-character edit reverted to the previous six characters after leaving the board and going back in the same tab. The named-board recovery flow passed its equivalent test. No test damaged a saved server record.

This audit covers local `main` at `3c1c6c2fde04f68719aba697a885f77ae3122d7e`. The published tag `v0.1.0` points to `e913a3c` and was outside this review. The priorities reflect demonstrated impact and the conditions needed to trigger each problem. Production frequency is unknown.

| Priority | Finding | Evidence |
| --- | --- | --- |
| P1 | C1. Legacy note edits disappear when tab storage fills | Chrome and fake host |
| P2 | C2. A retry can race an earlier write still committing | Delayed KV write and simulated timeout |
| P2 | C3. A temporary sidebar omission can suppress a valid thread indefinitely | Controlled feed and lookup |
| P2 | C4. A malformed legacy ID can make an entire new snapshot unreadable | Seeded legacy array |
| P3 | C5. Navigation at the storage limit pauses later edits | Exact 256 KiB record |
| P3 | C6. Search can leave a lookup mounted for every failing thread | React hook lifetime counters |

## Retest of the six prior fixes

All 15 [recovery regressions](../tests/recovery.test.mjs) passed as part of the full suite. The original cases remain fixed. Several new cases have similar symptoms but occur under different conditions.

| Prior issue | Result at this revision |
| --- | --- |
| B1 · Late copy | Delayed success, rejection and edits during the copy all preserved the newer draft in the harness. |
| B2 · Tab quota | Chrome kept the named board open, flagged the old backup, exported 180,000 characters, then restored all 180,000 after retry and reload. C1 concerns the separate legacy path. |
| B3 · Lost reply | Retry recognized a completed write with and without subsequent edits. C2 covers an earlier timeout while the server is still writing. |
| B4 · Lookup error | A temporary SDK error recovered after card removal. Confirmed hidden access remained suppressed. C3 involves a successful lookup while the sidebar lacks a matching row. |
| B5 · Stale view | Chrome offered refresh and loaded the winning version. A content edit made during the view request retained the conflict workflow. C5 concerns a different server result. |
| B6 · Rename | Chrome displayed the intervening name and preserved the proposed replacement for review. Concurrent writes also passed the server test. |

## C1 · Legacy project links silently lose edits when storage fills

[Legacy routing](../app.tsx#L88) · [Storage selection](../components/thread-board.tsx#L149) · [Write failure](../components/thread-board.tsx#L206) · [Back action](../components/projects.tsx#L210)

1. In a fresh Chrome context, open a legacy `/plugins/thread-atlas/canvas/<projectId>` link. Create a note containing **Before** and verify it reached session storage.
2. Fill the test tab's storage with synthetic padding until Chrome raises `QuotaExceededError`. Replace the note with 180,000 ASCII characters.
3. The editor displays 180,000 characters. The stored text still contains six. No backup warning, retry or export action appears.
4. Choose **All groups**, free the synthetic padding and navigate back. The editor shows **Before**. The fake host reproduced the same rollback on an internal route switch.

The legacy branch catches write failures without reporting them or preserving the edited snapshot across unmount. The named-board save hook has no queue on this route, so the back action proceeds. Legacy notes have no remote backup.

**Fix first.** Have the legacy writer report persistence status and retain the newest valid layout in memory per project and session. Reuse the warning, export, retry and leave controls. Keep the existing tab-local storage boundary. Avoid silently moving a private legacy note into a named board.

**Acceptance test.** Exercise both quota exhaustion and denied storage with and without an older record. Check that the warning appears while editing, navigation requires an informed choice, export contains the latest text and retry restores the latest version after reload. Cover both the back button and a host route change.

## C2 · A retry read can overtake its own queued write

[Client reconciliation](../hooks/use-layout-save.ts#L102) · [Direct read](../server.ts#L130) · [Queued write](../server.ts#L160) · [Conflict handling](../hooks/use-layout-save.ts#L166)

I held the first KV write after it entered the server queue and simulated a client timeout. The user changed **First** to **Second** and clicked **Retry save**. The retry read revision 0 and sent **Second** against that revision. Releasing the first write committed revision 1. The queued retry then failed with **Group changed elsewhere**. There was one writer. **First** was on the server and **Second** remained recoverable locally.

The retry reads outside the per-board queue. Seeing the old revision at that moment cannot rule out a commit already in progress. The client clears the uncertain submission before learning whether the retry won. This test simulates the transport timing and does not establish how often BB produces it.

**Fix and verify.** Order the reconciliation read behind accepted writes to the same board. Retain the uncertain snapshot until the retry outcome is known. If a stale revision is returned, reconcile against that snapshot once before declaring a conflict. With the delay above, expect **Second** at revision 2. Repeat with no further edit, a different winning record and an unrelated board saving concurrently.

## C3 · A sidebar gap is cached as denied access

[Title decision](../hooks/use-card-thread.ts#L31) · [Visibility cache](../hooks/use-thread-index.ts#L49) · [Retry selection](../components/thread-board.tsx#L474)

Start with an active, visible thread and a matching picker row. Remove just the row from a ready feed while the individual lookup continues to return the same visible thread. Remove the unavailable card, then restore the row with a newer title and timestamp. The picker omits it and no further lookup runs. Reopening the board restores the entry.

The lookup reports `denied` whenever it settles without a displayable title, except for an explicit SDK error. An absent summary for an active thread also takes this branch. Removing the card removes the observer that could clear the flag. Only `error` entries receive a retry observer.

**Fix and verify.** Track incomplete feed information separately from confirmed denial. When the matching project and row return, recheck just that ID before displaying its title. Test removal and off-screen culling during the gap. A genuinely hidden thread must remain absent even when its sidebar row looks current.

## C4 · The legacy reader can accept data that invalidates its next save

[Legacy reader](../components/thread-board.tsx#L89) · [Snapshot writer](../components/thread-board.tsx#L194) · [ID validation](../lib/layout.ts#L13)

This requires malformed legacy data. I seeded a flat array containing one card with a whitespace-bearing ID and finite coordinates. The tolerant reader accepted it. Adding a note switched storage to the full layout format, including the incompatible card. The stored JSON contained the new text. Reopening displayed an empty board because strict validation rejected the snapshot. Creating another note then overwrote the earlier text.

**Fix and verify.** Validate each migrated thread reference against the current schema before including it in a snapshot. Preserve the original value and provide recovery or export when a full snapshot fails validation. Test a mixture of valid and invalid IDs and verify that adding a new note cannot overwrite unexamined data. The test used seeded corruption. I found no evidence that normal BB IDs contain whitespace.

## C5 · A pan can pause editing on a board that already fits

[View persistence](../server.ts#L170) · [View result handling](../hooks/use-layout-save.ts#L157) · [Paused queue](../hooks/use-layout-save.ts#L186)

A valid 262,144-byte board at revision 1 had a view offset of 0. Panning three pixels changed the offset to −3, increasing the serialized size. Atlas displayed a capacity warning and **Save a copy**. Shortening the note to **Short** left the server at revision 1 until **Retry save** committed revision 2.

The server correctly refused an oversized record. The client treats a view-only capacity response as a content failure. A saved board can therefore prompt users to shorten notes or erase drawings solely to persist navigation.

**Fix and verify.** When only the view is pending, keep the new view local, indicate that navigation was unsaved and leave content autosave active. Test exact capacity, an edit during the request and a genuinely oversized content edit. Keep the capacity recovery flow for the last case.

## C6 · Persistent errors defeat off-screen lookup limits

[Search subscriptions](../components/canvas-search.tsx#L87) · [Board retries](../components/thread-board.tsx#L474) · [Retry component](../hooks/use-card-thread.ts#L51)

With 100 off-screen cards, matching feed rows and continued SDK errors, the harness measured the following lifetimes.

| Step | Mounted thread lookup hooks |
| --- | ---: |
| Before search | 0 |
| Search open | 200 |
| Search closed | 100 |
| Board unmounted | 0 |

One note keystroke after closing search invoked the lookup hook 100 times. These are React hook calls. The SDK may share underlying requests, so the counts cannot be interpreted as network calls. There was no leak after board unmount.

**Fix and verify.** Coordinate retry ownership with visible cards and search results. Bound background retries and trigger fresh checks on relevant feed changes or explicit retry. Repeat the 100-card failure case, enforce a small concurrency budget, and confirm restored results and persistent denials still behave correctly.

## Architecture and verification

The first design priority is a shared contract for save outcomes. Both editors need to know whether the newest content is durable, recoverable only in memory or blocked by a conflict. Their storage destinations should remain distinct. The next priority is ordering retry reads with writes. For thread metadata, let one owner per ID decide whether a retry is needed and when to release it.

The [summary cache recheck](../server.ts#L89) improved concurrent cold lists. Three simultaneous lists over 16 boards now performed 16 KV reads in the harness, down from 40 in the previous audit. A pan still rewrites the full KV record. No production latency or disk measurements were taken.

- Passed `bb plugin types --check`, `npm run typecheck`, `npm test` (105 passed, zero skipped) and `npm run build` on Node 22.15.1, BB 0.52.0 and SDK 0.6.255. BB reported the plugin running from the reviewed checkout.
- Seven separate diagnostics used the [BB fake host](../tests/fixtures/canvas.test.mjs). Six reproduced the findings above and one checked concurrent lists. These diagnostics assert observed behavior, including defects, and are separate from the passing regression suite.
- Three Chrome scenarios covered named-board recovery, concurrent changes, deletion, focus, export, retry and legacy quota exhaustion. The two temporary named boards were removed. The legacy test used isolated browser storage and reproduced the same rollback on a second run.
- The read-only code-review-graph CLI at the reviewed revision traced recovery into `useLayoutSave`. Findings were checked against implementation and runtime behavior. The review did not exercise mobile shells, multiple live accounts or production-scale load.

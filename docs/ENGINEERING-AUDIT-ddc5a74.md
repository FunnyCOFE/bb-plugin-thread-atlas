# Thread Atlas engineering audit · ddc5a74

**16 December 2026 · Follow-up to the [0.1.0 audit](ENGINEERING-AUDIT-0.1.0.md)**

**Release recommendation — hold the next marketplace tag until B1 and B2 are fixed.** Both can lose unsaved note text. Neither reproduction changed the last successful server save. The affected revision is local `main` at `ddc5a74`. The published tag `v0.1.0` points to `e913a3c` even though both manifests say 0.1.0. This report evaluates the local revision only.

| Priority | Finding | Confirmed with |
| --- | --- | --- |
| P1 | B1. A late copy response deletes a newer local draft | Deferred RPC with the BB fake host |
| P1 | B2. When tab storage fills, an older draft can silently replace newer text on reload | Chrome, two tabs and an isolated session storage quota test |
| P2 | B3. Retry mistakes a committed save for another writer | Fake host with a dropped acknowledgement |
| P2 | B4. A temporary lookup error can hide a thread for the rest of the board session | Fake host with a refreshed feed |
| P2 | B5. Zooming an outdated board offers a stale copy as recovery | Chrome and fake host |
| P3 | B6. Concurrent renames overwrite each other silently | Two interleaved clients in the fake host |

P1 denotes a demonstrated loss of local edits. P2 denotes interrupted work with a recovery path. P3 covers a smaller, reversible inconsistency. The tests establish possible outcomes. Their production frequency is unknown.

## What changed since the first audit

All 13 [regression tests](../tests/board-regressions.test.mjs) passed. The original seven scenarios have working fixes. The follow-up tests exercise different event orders and failure modes.

| Original finding | Verified result | Remaining exposure |
| --- | --- | --- |
| A1 · Deletion | A stale confirmation was refused. Reopening a deleted board's draft was scoped to its owner. | Copy completion can clear a newer draft, B1. |
| A2 · Capacity | A 270,000-character note exported to JSON. Shortening, retrying and reloading worked. | BB's record limit and the browser's storage quota fail independently, B2. |
| A3 · Navigation | Unchanged reveal and fit skipped writes. A zoom did not invalidate a second editor's save. | Reversing the order still produces a conflict on zoom, B5. |
| A4 · Focus | Deleting the focused note restored controls. Undo restored the text. | No recurrence observed in Chrome or the harness. |
| A5 · Visibility | Hidden titles disappeared from the picker and minimap and returned with a positive lookup. | Removing the card also removes the lookup that clears the negative result, B4. |
| A6 · Picker | On the same 5,000-row fixture, one note keystroke went from 5,050 title reads to 50. | Expanding the picker increases work per keystroke. |
| A7 · Storage | Independent boards progressed during a delayed write. Repeat lists used cached summaries. | Simultaneous cold lists duplicate reads. |

## B1 · A response from a closed board can discard a newer draft

[Copy handler](../components/projects.tsx#L395) · [Queue lifetime](../hooks/use-layout-save.ts#L132) · [Draft removal](../lib/layout-recovery.ts#L30)

1. Create a content conflict. The server holds **Remote**, while the editor holds **First**.
2. Submit **Save a copy**. Let the server create the copy, but delay the response.
3. Go to **All groups**, reopen the original, edit the recovered text to **Second**, then return to the list. Verify the tab checkpoint contains **Second**.
4. Deliver the original response. The old handler clears the checkpoint and requests navigation to the first copy. Reopening the original shows **Remote**. The copy contains **First**. Neither contains **Second**.

The handler compares the submitted layout with `current()` from its own unmounted queue. That comparison still succeeds. The newer queue owns a different layout but uses the same storage key. The earlier handler calls `discard()` by board ID. The [load path](../app.tsx#L54) already guards callbacks after unmount, while the copy path has no equivalent guard.

**Fix first.** Give each mounted editor a lifetime token. After each asynchronous mutation, allow navigation and checkpoint cleanup only for the current editor. Clear a checkpoint only when its saved generation matches the copy request. Keep the existing identity check for edits made in the same mount. Audit the analogous completion paths for group creation and deletion.

**Acceptance test.** Delay a successful copy across two route changes. The newer checkpoint must survive, the old response must not redirect the current page, and the original and the copy must remain independently readable. Repeat with a rejected response and with edits made without leaving the first editor.

## B2 · Tab storage exhaustion can roll back the recovery copy

[Checkpoint write and fallback](../lib/layout-recovery.ts#L18) · [Checkpoint read](../lib/layout-recovery.ts#L39) · [Unmount and page hide](../hooks/use-layout-save.ts#L133)

In a fresh Chrome context, two tabs opened the same test board. A conflict left a nine-character draft in the second tab. A reload restored it correctly. I then filled that tab's session storage with synthetic padding until Chrome raised `QuotaExceededError`, entered **180,000 ASCII characters**, and returned to the group list. The session storage entry still held nine characters. I removed the padding and opened the saved link in a fresh document in the same tab. Atlas displayed the old nine-character draft. The server still held the other tab's saved note.

The attempted edit was below the 256 KiB board limit. When `setItem` throws, Atlas stores the latest draft in a module-level map and leaves the prior stored value untouched. The map survives internal routing only. The UI gives no indication that a full reload will discard the latest edits. The existing conflict warning concerns the server save and offers export.

**Fix first.** Return a persistence outcome from `remember`. Checkpoint paused edits while the page is still active, with a short debounce and a final flush. On failure, identify the draft as memory-only, offer export before leaving, and retry after quota becomes available. Protect older recoverable copies while making their age explicit. A warning first attempted in `pagehide` is too late.

**Acceptance test.** Start with a valid older checkpoint. Fail the next write, change the text again and verify the warning and exported JSON contain the right state. Free space, retry and reload. The newest draft must return. Also exercise denied storage with no earlier draft.

## B3 · A lost acknowledgement makes retry conflict with itself

[Save and retry](../hooks/use-layout-save.ts#L99) · [Reload reconciliation](../lib/layout-recovery.ts#L74) · [Revision comparison](../server.ts#L154)

The fake server committed revision 1 and then the test dropped the response. The editor still believed it was at revision 0. I changed the note again and clicked **Retry save**. Atlas replaced the original submitted snapshot with the new edit, retried revision 0 and displayed **Group changed elsewhere**. There was one writer. The follow-up text remained available for copying, but the conflict persisted across reload.

**Fix.** Preserve the uncertain submission separately from the latest edits. Reuse one reconciliation function for retry and reload. When the server advanced exactly once and its content matches that submission, acknowledge the write and send only the remaining changes. Keep the conflict path for a different winning record.

**Acceptance test.** Drop the reply after a successful commit. Retry with and without a subsequent edit. Expect revisions 2 and 1 respectively. Check that a genuinely different winner remains untouched.

## B4 · A failed lookup can hide a picker row until remount

[Lookup result](../hooks/use-card-thread.ts#L34) · [Availability cache](../hooks/use-thread-index.ts#L46) · [Visible card lifetime](../components/thread-card.tsx#L22)

I added a thread whose lookup returned a transient error, removed the unavailable card, restored the lookup and refreshed the sidebar with an updated visible row. The picker still omitted it. No further lookup ran. Reopening the board restored the row.

Every settled lookup without a title sets the same negative flag. A positive lookup is the only event that clears it. Once the card is removed, there is no subscriber to issue that update. The picker excludes the row needed to recreate the card.

**Fix and verify.** Distinguish temporary lookup failure from confirmed hidden visibility. Permit explicit retry by ID or revalidate affected IDs on feed changes. Keep titles hidden until the refresh confirms visibility. Test card removal, off-screen unmount, restoration and persistent denial without subscribing to the whole sidebar.

## B5 · A stale zoom produces a content-conflict workflow

[View write](../server.ts#L164) · [Queue status](../hooks/use-layout-save.ts#L101) · [Recovery actions](../components/projects.tsx#L339)

Save a new note in A, then zoom once in an untouched, older B. Chrome showed the conflict warning. In the harness, B began empty. Choosing **Save a copy** after panning created an empty group while A's note remained safe in the original. The backend correctly rejected an outdated view. The UI offered recovery for content the user had never edited.

**Fix and verify.** Distinguish a stale view request from a rejected content edit. When only the view is pending, offer a refresh without creating a content draft. If a local edit arrived during the request, preserve that edit and use normal conflict handling. Never advance the local content revision based on a view response alone.

## B6 · Renaming has no stale-write check

[Rename form](../components/projects.tsx#L250) · [Server mutation](../server.ts#L132)

Open the rename form in A. Rename the board in B, then submit A's stale form. Both succeed and the second name replaces the first at content revision 0. This affects the name only.

**Fix and verify.** Send the prior name with the rename request and compare inside the existing per-board queue. Show the intervening name and ask for review before overwriting it. Check that an unrelated layout save can still succeed.

## Performance and architecture

The highest-value refactor is to give one editor explicit ownership of asynchronous effects. Separate the last acknowledged record, the request whose outcome is unknown, the latest local edits and the recovery checkpoint. A small state transition function shared by retry and reload would make B1, B3 and B5 easier to test. Preserve the existing schema, per-board write queues and viewport culling.

| Measurement | Result and next action |
| --- | --- |
| Three individually acknowledged pans, 14,000 drawing points | Each RPC input fell from 197,929 bytes in the original audit to 95 bytes. Each pan still read approximately 198 KB and wrote 197,956 bytes through KV. Profile [the full-record write](../server.ts#L164) before deciding whether to save the view separately. |
| One keystroke, stable 5,000-thread feed | With 50 displayed picker rows, 50 title reads. With 250 displayed, 250 reads. [Filtering and sorting](../components/thread-picker.tsx#L49) are memoized. Consider memoizing rendered rows if browser profiling shows typing delays. |
| Three simultaneous first lists, 16 boards | The harness counted 40 KV reads. The [summary cache](../server.ts#L86) is consulted before entering the queue. Recheck it inside the queue or share the pending read. Target 16 reads with no intervening mutations. |

These measurements count serialized JSON bytes, property reads and fake-host calls. They do not measure transport compression, physical disk writes or production latency.

## Verification

- The CRG MCP index matched `ddc5a748c4fdfaee4474b9debcbb355b158de131` in the Thread Atlas checkout. I checked the relevant application, storage and test paths directly.
- Passed `bb plugin types --check`, `npm run typecheck`, `npm test` (90/90) and `npm run build` on Node 22.15.1, npm 11.4.2, BB 0.52.0 and SDK 0.6.255.
- Eight additional diagnostic probes used the [shared fake host](../tests/fixtures/canvas.test.mjs). Their assertions establish the observed behavior, including the defects. They are separate from the 90 regression tests.
- Two Chrome runs exercised the locally installed plugin using isolated synthetic boards. I verified the original two-tab, focus, export and retry cases and separately tested reverse-order zoom and session storage exhaustion. Both temporary boards were removed. The delayed copy and lost response were simulated in the harness.
- Scope excludes a production load test, live multi-account testing and a new marketplace release.

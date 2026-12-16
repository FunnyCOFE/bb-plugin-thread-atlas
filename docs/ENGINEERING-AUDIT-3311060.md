# Thread Atlas engineering audit · 3311060

16 December 2026 · Follow-up to the [fourth audit](ENGINEERING-AUDIT-d12abd0.md)

**Hold the next marketplace release.** I reproduced two ways for a named board to lose track of a local edit when browser storage access changes. In one, zooming and leaving erased the only local copy. In the other, Atlas sent explicitly discarded text to BB on a later open. Resolve both before release. I would also address replay of deleted groups before shipping the new creation logic.

Reviewed local `main` at `331106013a8c5b995030e405e9d186afac8c6a73`. This report covers the local build. The marketplace release was outside the review. The priorities reflect the consequences of the observed behavior. These tests do not measure how often it occurs.

| Priority | Finding | Evidence |
| --- | --- | --- |
| P1 | E1. View navigation can erase an unread backup | Chrome twice and fake host, simulated storage denial |
| P1 | E2. A discarded draft can later autosave to BB | Fake host, blocked cleanup after a failed save |
| P2 | E3. Replaying a creation can restore a deleted board | Fake host, replay after host restart |
| P2 | E4. Moving the view can break a creation retry | Fake host, lost reply and two retries |
| P2 | E5. A second timeout loses the first submission | Fake host, single editor and two delayed requests |
| P3 | E6. Recovery controls can collapse the canvas | Chrome, full tab storage and narrow panel |

## E1 · View navigation can erase an unread backup

[Read path](../lib/layout-recovery.ts#L75) · [Mount](../hooks/use-layout-save.ts#L218) · [Checkpoint](../hooks/use-layout-save.ts#L61) · [Storage write](../lib/layout-recovery.ts#L29)

1. Open a named board in two tabs. Save **New winner** in A and create a conflicting **Old draft** in B. Reload B and confirm that **Old draft** survives.
2. In B, visit **All groups**. Temporarily make reads, writes and removals throw for this board's session storage key. Return to the board. The editor shows **New winner** with no alert.
3. Restore storage access. Verify that **Old draft** is still stored. Zoom and leave through **All groups** while the view save is pending.
4. The checkpoint now contains **New winner**. Once the view save completes, the checkpoint is gone. Reopening shows **New winner**. No content edit or discard occurred in B.

Chrome reproduced this with immediate navigation and again with two zoom clicks and a 30 ms delay before leaving. The fake host held the view reply to make the timing deterministic. The test simulated denial of the Atlas key on open. The browser navigation and storage writes after access returned were real. The server record remained intact.

A failed read and an absent draft both return `undefined`. The queue starts with no knowledge of the existing backup. Its next checkpoint can overwrite the key. Checking the generation when clearing the new checkpoint cannot recover the older one.

**Fix and verify.** Represent an unavailable read separately from a confirmed empty slot. Preserve the existing key until Atlas has read it and verified ownership. Do not write view-only backups over an unresolved draft. If content has already changed, retain both versions and offer recovery. Repeat the test with view navigation alone, a second edit, an empty slot and a different owner. The original must remain recoverable without exposing its contents across accounts.

## E2 · A discarded draft can later autosave to BB

[Forget](../lib/layout-recovery.ts#L60) · [Discard](../hooks/use-layout-save.ts#L80) · [Reload action](../components/projects.tsx#L507) · [Resume](../hooks/use-layout-save.ts#L218)

1. Start at revision 0 with **Initial**. Edit to **Discarded text**, hold the save and leave the board. The tab now has a checkpoint marked `saving`.
2. Deny tab storage access, then reject the request before it reaches the server. The newer error state survives in memory. The older checkpoint in tab storage still says `saving`.
3. Reopen and choose **Reload saved layout**. Atlas displays **Initial** without an alert. The server is still at revision 0.
4. Restore storage access, leave and reopen. Without another edit, the server advances to revision 1 with **Discarded text**. The tab checkpoint disappears.

The original request never committed. The newly mounted queue performed the write. A separate conflict test brought an older discarded draft back into the editor without automatically saving it.

`forget` removes the fallback and unregisters protection before attempting storage cleanup. It swallows removal errors and reports success. The discard flow clears local state even if cleanup failed. After the fallback is gone, the older checkpoint can become authoritative again.

**Fix and verify.** Track failed cleanup separately from a backup that needs writing. Keep a pending discard scoped to the owner, board and generation until removal is confirmed. Suppress automatic replay of that generation and warn if the browser still holds it. Retrying cleanup must preserve any newer generation. Test both a failed in-flight save and a paused conflict. Restoring access and reopening must leave the saved revision and content unchanged.

## E3 · A creation retry can restore a deleted board

[Operation identity](../server.ts#L60) · [Create](../server.ts#L139) · [Delete](../server.ts#L185)

Create a board with an operation ID and **Original** at revision 0. Save **Edited** at revision 1, delete the group and confirm that a read returns no record. Restart the fake host and replay the initial creation request. The group reappears in the list under the **same ID**, at revision 0 with **Original**. This can happen when an earlier reply was lost and a second tab deleted the group before the retry.

The derived board ID gives concurrent requests a common queue. Once the board is deleted, no record distinguishes a new operation from a replay. The replay starts a fresh revision sequence under an old link.

**Fix and verify.** Retain a durable, owner-scoped creation receipt or deletion marker without retaining deleted layout content. A retry of a deleted operation should report deletion. Check replay before and after restart, stale writes through the old link and a deliberate new creation with the same name and a fresh operation ID.

## E4 · Moving the view can break a creation retry

[Form identity](../components/projects.tsx#L25) · [Replay comparison](../server.ts#L155) · [Error message](../components/name-form.tsx#L46)

Allow **Create group** to commit and drop the reply. From another client, move the new board's view five pixels. The content revision remains 0. Retry twice from the original form with the same name. Both attempts display **Couldn’t save group. Try again.** The list contains one board and the form never navigates.

The server compares the original request against the mutable current layout, including pan and zoom. This check can reject the same operation forever while the view differs. E3 and E4 have a common cause. The group record doubles as the record of a past operation.

**Fix and verify.** Record a fingerprint of the original normalized input together with the operation result. Validate replays against that fingerprint and preserve the current board. Test view changes, edits, renames, different input under the same token and separate intentional creations. A retry must neither duplicate nor reset a board.

## E5 · A second timeout loses the first submission

[Reconciliation](../hooks/use-layout-save.ts#L120) · [Submission replacement](../hooks/use-layout-save.ts#L152) · [Recovery](../lib/layout-recovery.ts#L127)

Hold **First** and return a timeout. Edit to **Second**, choose **Retry save**, let the read see revision 0 and time out the second write too. The checkpoint's submitted value is now **Second**. Deliver **First** at revision 1 and then deliver **Second** against revision 0. The latter is correctly rejected. The next retry shows **Group changed elsewhere** with only one editor. **Second** is still available locally.

The first candidate survives the retry in a local variable until the second request throws. Only the newest candidate reaches the error checkpoint. The previous repair handles one delayed request across a remount. Two unresolved requests against the same base still defeat that check.

**Fix and verify.** Either serialize retries of the unresolved payload before sending newer edits or retain bounded evidence for each possible successor. Preserve the exact revision and content checks. Exercise both arrival orders, a remount between attempts and a genuine competing writer. The single editor should finish with **Second** and no spurious conflict.

## E6 · Recovery controls can collapse the canvas

[Recovery banners](../components/projects.tsx#L413) · [Stacked picker](../components/thread-picker.tsx#L79) · [Viewport](../components/canvas-viewport.tsx#L222) · [Card visibility](../components/card-frame.tsx#L35)

With a conflicting draft and a full tab store, Chrome showed both recovery banners. At an 800 × 500 browser viewport with the BB sidebar open, the plugin panel was 480 pixels wide. The canvas measured about 0.06 pixels high and the note editor was absent. Opening **Save a copy** reduced the height to zero. At 800 × 600 the canvas measured 60 pixels before opening the form and 34 after. Resizing to 1280 × 720 restored the editor and all 180,000 characters. Export remained available.

The stacked picker, wrapped toolbar and recovery actions consume the available height. Off-screen culling then hides the editor the user needs to review or shorten the draft.

**Fix and verify.** Reserve usable space for the canvas and move secondary controls into a collapsible or scrollable area at small panel sizes. Verify review, editing, export and copy at both sizes with the BB sidebar open. Check actual on-screen interaction in addition to DOM presence.

## Retest and scope

- Passed `bb plugin types --check`, `npm run typecheck`, `npm test` (131 passed, zero failed, skipped or cancelled) and `npm run build`. Node 22.15.1, BB 0.52.0 and SDK 0.6.255. BB reported the reviewed checkout running locally.
- All 13 [fourth-audit regression tests](../tests/draft-lifetime.test.mjs) passed. These include the delayed original submission, explicit legacy recovery choices, unchanged creation retries, stale view reversal and the four-observer limit. Six additional fake-host diagnostics separately asserted the failures described above. They are outside the passing regression count.
- Chrome confirmed that named and legacy drafts both retained 180,000 characters after browser Forward, freeing space and reloading the list. With storage still full, Chrome prompted on actual reload. Cancelling and reopening recovered both drafts. Reversing a pan retained **Refresh group**.
- Other Chrome checks passed for export, retry, malformed legacy data, stale deletion, rename conflicts, focus and undo. The browser checks used isolated contexts, synthetic notes and temporary boards. The scripts deleted their temporary named boards.
- No production frequency estimates, live multi-account testing, mobile-shell testing or sustained load tests. Storage denial, timeouts and lost acknowledgements were injected. The short-panel measurements used desktop Chrome.

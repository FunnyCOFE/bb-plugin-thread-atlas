# Thread Atlas engineering audit · d12abd0

16 December 2026 · Follow-up to the [third audit](ENGINEERING-AUDIT-3c1c6c2.md)

**Hold the next marketplace release until D1 is addressed.** Chrome reproduced loss of a 180,000-character local edit twice on a named board. The failure required a paused save, full tab storage, browser history navigation and a reload from a different screen. The most recent server save remained intact. The equivalent legacy scenario also lost the memory-only edit after leaving the editor.

This audit covers local `main` at `d12abd01faa3c746e87560846c2f2bd677eb9781`. The published tag `v0.1.0` points to `e913a3c` and was outside this review. Priorities reflect impact and available recovery paths. The tests do not establish production frequency.

| Priority | Finding | Confirmed with |
| --- | --- | --- |
| P1 | D1. A reload away from the editor can lose memory-only drafts | Chrome, named and legacy boards |
| P2 | D2. Reopening a board drops the evidence needed to recognize a delayed save | Fake host, one writer |
| P2 | D3. A legacy draft can get stuck after storage access returns | Fake host, initial read denied |
| P2 | D4. Retrying a copy after a lost reply creates a duplicate | Fake host, successful write then dropped reply |
| P3 | D5. Returning to the original view hides the stale-board warning | Chrome and fake host |
| P3 | D6. Four slow lookups can block all remaining retries | Fake host, six off-screen cards |

## D1 · Memory-only drafts outlive their warning and reload protection

[Checkpoint handling](../hooks/use-layout-save.ts#L58) · [Editor cleanup](../hooks/use-layout-save.ts#L229) · [Named fallback](../lib/layout-recovery.ts#L30) · [Legacy fallback](../hooks/use-legacy-layout.ts#L84) · [Legacy listener](../hooks/use-legacy-layout.ts#L102)

**Named board reproduction**

1. Open a temporary board in two Chrome tabs. Save a change in A. In B, create a conflicting nine-character draft and verify that it survives reload.
2. In B, visit **All groups** and go back so the list is available through browser Forward. Fill tab storage with synthetic padding until Chrome raises `QuotaExceededError`.
3. Replace the draft with 180,000 ASCII characters. Immediately use Forward to return to the list, before the 200 ms backup timer fires. This bypasses the plugin's back button. The existing content conflict was visible, but a DOM observer saw no memory-only warning before the editor closed.
4. Free the padding while on the list, reload the list, then go back. Chrome displayed no unload dialog. Only the original nine characters returned, correctly labeled as an older backup. The larger edit was gone.

**Legacy reproduction.** The editor visibly warned that the 180,000-character note was in memory. A cancelable unload event was prevented while editing. After browser Forward to the list, the same event was unguarded. An actual reload produced no dialog. Reopening showed the six-character original. Neither test clicked **Leave anyway**.

**Cause.** The in-memory maps survive route changes, but the unload listeners belong to the editor. Its cleanup removes the guard. On named boards cleanup also marks the queue detached before the final backup, so a failed write cannot update the warning. No remaining screen owns recovery or retries when space becomes available. Navigation alone preserves the draft. Reloading destroys the last in-memory copy.

**Fix first.** Track unsaved in-memory drafts at the plugin runtime level, scoped to the current owner and board. Keep a single unload guard while any such draft exists. Retry eligible writes before unload, surface pending drafts on the list and offer recovery or export there. Do not rely solely on browser dialogs. Preserve the existing checks for account ownership and newer edits.

**Acceptance test.** Repeat both cases with space still full and with space restored before reload. Require either a durable current backup or a visible recovery path and a prevented unload where supported. Exercise browser Back and Forward, BB navigation, multiple pending boards, a later successful save and explicit discard. Clearing one draft must leave the others protected.

## D2 · A delayed save conflicts with itself after reopening

[Draft reconciliation](../lib/layout-recovery.ts#L113) · [Queue initialization](../hooks/use-layout-save.ts#L43) · [Mount checkpoint](../hooks/use-layout-save.ts#L224)

A simulated timeout occurred before **First** reached the server. I changed the note to **Second**, switched to the list and checked that the checkpoint contained both versions. I reopened the board while the server still held revision 0. The new checkpoint immediately lost the submitted **First** snapshot. Delivering the original request then committed **First** at revision 1. **Retry save** reported another writer even though this was a single editor. **Second** remained recoverable locally.

The server queue correctly orders requests it has already received. In this case the earlier request arrives after the new editor loads. Recovery checks the submission once, returns only the latest layout and status, and the new queue starts with no submitted snapshot.

**Fix and verify.** Carry the unresolved submission through recovery when the server is still at the original revision. Keep it through the mount checkpoint and use the existing bounded reconciliation on retry. Expect **Second** at revision 2. Repeat with a different winning record and ensure it remains untouched.

## D3 · Restored storage access cannot resolve two legacy versions

[Legacy open](../hooks/use-legacy-layout.ts#L32) · [Write guard](../hooks/use-legacy-layout.ts#L70) · [Recovery controls](../components/projects.tsx#L381)

I stored **Original**, denied the initial read, entered **Second version** and restored access. An unrelated storage write succeeded. Two clicks on **Retry backup** left the original untouched and the edited copy in memory. Leaving and returning brought back the memory copy with the same warning. The separate read retry was gone.

The write guard correctly protects the unseen original. The pending draft takes precedence on every reopen and retains its unread flag. A real conflict and a transient write failure therefore present the same action. Export remains available.

**Fix and verify.** After a successful read finds an existing value, make both versions available for review or export. Offer explicit choices to restore the stored version or replace it with the edited copy. Preserve the original until the user chooses. Verify the empty-storage case still retries directly.

## D4 · Retrying a successful copy can duplicate the board

[Copy request](../components/projects.tsx#L471) · [Server creation](../server.ts#L117) · [Retry prompt](../components/name-form.tsx#L46)

I let **Save a copy** finish on the server and dropped its reply. The form advised trying again. Repeating the unchanged submission produced two boards named **Backup**, with distinct IDs and identical note text. The original board remained intact. The two copies can diverge independently.

**Fix and verify.** Assign an operation ID to each intentional creation and reuse it for uncertain retries. Scope deduplication to the owner, check the submitted data, and return the original result for the same operation. Cover new groups and copies, concurrent retries, changed form contents and two deliberately separate creations with the same name.

## D5 · Reversing a pan clears the refresh action on stale content

[View comparison](../hooks/use-layout-save.ts#L139) · [Stale result](../hooks/use-layout-save.ts#L171) · [Saved status](../hooks/use-layout-save.ts#L194)

Chrome tab A saved **Winner**. In B, a horizontal wheel delta of 3 displayed **Refresh group**. The opposite delta of −3 removed that action while B still showed **Baseline**. The next edit entered conflict. The harness independently reproduced the same transition with zoom in and out and counted one view RPC.

Returning to the initial coordinates skips the write. The queue then marks the board saved without learning anything new about the content revision.

**Fix and verify.** Track known stale content separately from view persistence. Keep refresh available until a fresh record loads or the user enters content recovery. Repeat the two gestures and assert that the no-op still skips the redundant RPC.

## D6 · Slow lookups can monopolize the retry budget

[Candidate selection](../hooks/use-thread-index.ts#L87) · [Loading result](../hooks/use-card-thread.ts#L44) · [Retry control](../hooks/use-thread-index.ts#L139)

After six off-screen lookups failed, I closed search and chose **Retry thread lookups**. I kept the first four in the SDK loading state and configured the final two to succeed. The last two were never requested during the hold, even after a feed refresh. The retry button disappeared. Releasing the first four immediately allowed the last two to return.

The cap works. The scheduler always selects the first four eligible IDs, and a loading lookup emits no result to move the queue forward. The test held them for 300 ms. It does not show how long BB normally takes to settle a lookup.

**Fix and verify.** Give background attempts a bounded lifetime and rotate stalled IDs behind waiting ones, with a cooldown to avoid repeated requests. Keep titles hidden until positively verified. With the first four held beyond the deadline, require the last two to appear while maintaining the four-observer limit.

## Retest and scope

All 13 [third-audit regression tests](../tests/storage-and-lookups.test.mjs) passed. The earlier cases remain fixed. The new findings exercise different timing, navigation and failure conditions.

| Prior issue | Verified behavior |
| --- | --- |
| C1 · Legacy quota | The plugin back button blocked silent navigation. Export, internal draft recovery, backup retry and full reload preserved 180,000 characters in Chrome. |
| C2 · Queued retry | Reads waited for accepted writes. Delayed requests were reconciled within the same editor. |
| C3 · Sidebar gap | A restored row reappeared after a positive lookup. A hidden thread stayed hidden. |
| C4 · Legacy migration | Malformed references were filtered. Chrome exported an invalid snapshot byte for byte without overwriting it. |
| C5 · View capacity | A failed pan left content autosave active, including an edit queued during the request. |
| C6 · Subscription lifetime | The 100-card regression released failed lookups when search closed and bounded subsequent background checks to four. |

- Passed `bb plugin types --check`, `npm run typecheck`, `npm test` (118 passed, none skipped) and `npm run build` on Node 22.15.1, BB 0.52.0 and SDK 0.6.255. BB reported the reviewed checkout running locally.
- Five additional diagnostics used the [BB fake host](../tests/fixtures/canvas.test.mjs). They assert observed problems separately from the passing regression suite. Timeouts, lost replies, denied reads and stalled lookups were simulated.
- Chrome checks used fresh contexts and synthetic content. Temporary named boards were removed. The read-only code-review-graph CLI matched the checkout and traced legacy storage to the canvas. I checked the implementation directly.
- The highest-value architectural change is to separate the lifetime of a draft from the lifetime of the screen editing it. Make the draft owner responsible for storage, outstanding submissions and release of the final recovery copy. Keep the two storage destinations distinct.
- No production load tests, live multi-account testing or mobile-shell checks were performed.

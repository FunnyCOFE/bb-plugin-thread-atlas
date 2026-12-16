# Thread Atlas 0.1.0 engineering audit

**16 December 2026 · Local `5669453` · Public `v0.1.0` at `e913a3c`**

**Recommendation — prioritize data integrity before extending the canvas.** Keep the current React and BB plugin architecture. The most urgent defect is a stale tab deleting a newer saved board. The next is a board that grows beyond BB’s storage limit and loses both normal save and copy as recovery options. Fix those two in the next patch. Neither requires a rewrite.

The two revisions have identical tracked contents. This review covers the application, layout model, persistence, SDK interactions, tests and release process. The observations below use the SDK fake host and jsdom. The measurements count operations and bytes in synthetic fixtures.

| Priority | Finding | User impact | Evidence |
| --- | --- | --- | --- |
| P1 | A1. Stale deletion and stranded edits | A confirmed delete can erase work the user never saw | Two interleaved clients, plus reopen after deletion |
| P1 | A2. Oversized board | Both save and copy fail with generic errors | 270,000-character note |
| P2 | A3. Navigation competes with edits | A reveal can invalidate another tab’s save even if nothing moved | Identical persisted layouts, revision advanced |
| P2 | A4. Focus outlives the card | Board controls disappear until the board is reopened | Note confirmation followed by focus and deletion |
| P2 | A5. Conflicting thread metadata | An unavailable conversation still has a named picker entry and minimap label | Divergent sidebar and individual lookup |
| P2 | A6. Editor work scales with the whole sidebar | Small edits repeat work for thousands of unrelated rows | Instrumented title reads |
| P3 | A7. Storage work crosses board boundaries | A slow write delays other boards and listing reads complete layouts | Delayed KV operation and read counts |

P1 means potential loss of saved or unsaved work. P2 means a reproducible interaction or scaling problem with a workaround. P3 means increasing cost with usage and no demonstrated production incident.

## Architecture worth keeping

- [Routing](../app.tsx#L25) distinguishes named canvases from legacy tab-local project layouts. [GroupCanvas](../components/projects.tsx#L134) supplies persistence to the same board. Keep legacy decoding at this boundary when changing the saved schema.
- The [shared schema](../lib/layout.ts#L50) rejects unknown fields, duplicates, cycles and missing parents. [Group geometry](../lib/group-layout.ts#L12) walks flat records iteratively. [The viewport](../lib/viewport.ts#L11) makes screen and canvas coordinates explicit. These are good boundaries for independent tests.
- [The server](../server.ts#L28) scopes keys to the caller. [The save queue](../hooks/use-layout-save.ts#L46) coalesces updates and [recovery](../lib/layout-recovery.ts#L52) handles an interrupted acknowledgement. Keep the existing stale-write and cross-user tests when changing the RPC contract.
- Thread Atlas stores references and delegates chat rendering and permissions to [BB’s native chat](../components/thread-card.tsx#L123). The [100-card test](../tests/canvas.test.mjs#L1432) verifies eight mounted chats at the starting viewport, zero in overview and cleanup on exit. Preserve this distinction between metadata and chat lifetimes.

## Findings and acceptance tests

### A1 · Protect a board from stale deletion

[RPC definitions](../server.ts#L19) · [Delete and save](../server.ts#L97) · [Confirmation](../components/projects.tsx#L245) · [Reopen](../app.tsx#L54)

1. Open a board at revision 0 in A and leave **Delete group** awaiting confirmation.
2. In B, save a note to revision 1. Confirm deletion in A.
3. The next read returns `null`. The user confirmed the deletion of a board whose newest content they never saw. Linked BB conversations and tasks survive, but the board’s own notes, drawings and layout are gone.

The write queue orders the operations correctly. Only `saveLayout` checks a revision. Deletion accepts just an ID. A related recovery failure occurs if B edits after A deletes. B gets **Save a copy** while mounted. After leaving and reopening, B gets **Group unavailable** even with the draft still in session storage. The group must load before recovery runs.

**Change.** Settle pending local saves before confirming a deletion. Send the revision the user saw and verify it inside the same serialized operation as deletion. Return a distinct conflict or missing result. Require review of newer content before reconfirmation. If a board disappears during editing, keep a copy or export path before navigation. Preserve the current ownership check. An ID alone must never authorize draft recovery.

**Pass when** a stale delete preserves revision 1, an up-to-date confirmed delete succeeds, pending saves cannot resurrect a deleted board, and a user can preserve their edits after a concurrent delete. Exercise the interaction with rename too. Rename currently changes the name without advancing the layout revision.

### A2 · Give notes and drawings a storage budget

[Note input](../components/note-card.tsx#L48) · [Drawing samples](../components/canvas-drawing.tsx#L5) · [Record write](../server.ts#L40) · [Recovery actions](../components/projects.tsx#L286)

BB SDK 0.6.255 documents a 256 KB per-value limit in `PluginStorage.kv`. The complete group occupies one value. Note text and stroke arrays can grow without a byte budget. Paste 270,000 ASCII characters into a note. The harness rejected the save, kept the earlier record, and rejected **Save a copy** with a short new name. The copy contains the same oversized layout. Retry is useful only after shrinking it. The user gets no explanation of what to shrink.

**Change.** Measure UTF-8 bytes for the serialized full record, including name and revision. Give early feedback and a specific capacity result from the server. Keep edits accessible, offer export, and make it clear that the user should shorten a note or remove ink. Preserve the last successful record. Consider simplifying strokes only after setting a fidelity target.

**Pass when** boundary tests cover ASCII, multi-byte text, JSON escaping, drawings and renames. A rejected edit must be recoverable. Shrinking it and retrying should save successfully. Extend the existing [KV rejection test](../tests/canvas.test.mjs#L1837) through the UI.

### A3 · Stop navigation from invalidating unrelated edits

[Reveal](../lib/viewport.ts#L74) · [Placement](../components/thread-board.tsx#L389) · [View effect](../components/canvas-viewport.tsx#L97) · [Snapshot](../components/thread-board.tsx#L216)

With a single topmost visible card at (16, 16) and 100% zoom, choose the checked picker row again. The saved layout remained deeply equal, but its revision advanced from 0 to 1. A second writer using revision 0 got a conflict. Reveal creates a new view object, the effect compares identity and the board persists every named view change.

A real pan also sends the complete board. With 100 strokes of 140 points each, three individually acknowledged pans submitted **197,929 bytes each** as JSON RPC input. These are serialized inputs before transport encoding. The 120 ms coalescing interval reduces request frequency during a continuous gesture. It does not reduce each payload.

**Change.** First preserve the previous view when its three values match. Suppress equivalent saves for reveal, fit and minimap jumps. Then separate navigation from the revision used to protect content. Retain the documented saved view, for example through a debounced view update that cannot replace cards or ink. Define how competing views and restored drafts interact before changing the schema.

**Pass when** revealing the topmost visible card issues zero writes, meaningful panning survives reload, and a view-only change cannot invalidate a content edit or restore older content.

### A4 · Clear focus when the focused item disappears

[Confirmation state](../components/note-card.tsx#L12) · [Card removal](../components/thread-board.tsx#L728) · [Escape handling](../hooks/use-thread-focus.ts#L57)

Fill a note, choose **Remove Note from canvas**, then choose **Focus Note** before confirming **Delete note**. The inline confirmation remains active in focus mode. Deletion removes the card while leaving its ID focused. The picker and toolbar stay hidden, the **Back to board** button went away with the card, and Escape on the canvas did not restore the controls. Leaving and reopening the board resets focus.

**Change.** Enforce the invariant that a focused ID belongs to an existing card. On removal, clear focus and restore keyboard focus to the canvas if the originating button disappeared. Dismiss pending confirmations on mode changes as a separate UX refinement.

**Pass when** deletion from this sequence leaves the toolbar usable, focus on a connected element, and Undo able to restore the filled note.

### A5 · Reconcile sidebar and individual thread state

[Card lookup](../hooks/use-card-thread.ts#L19) · [Sidebar index](../components/thread-board.tsx#L194) · [Minimap labels](../components/thread-board.tsx#L534) · [Current coverage](../tests/canvas.test.mjs#L1664)

Supply a visible sidebar summary and an individual lookup with hidden visibility for the same ID. The card correctly shows **Thread unavailable** and no chat mounts. The picker still offers **Reveal Alpha thread**, and the minimap contains **Center on Alpha thread**. This demonstrates inconsistent stale metadata within one session. The probe did not show access to any additional conversation content.

**Change.** Use a shared display policy for known conflicting results. Prefer an ID or unavailable label after a negative lookup and reconcile on refresh. Distinguish an unresolved off-screen card from a known unavailable one. Avoid introducing a subscription for every sidebar row.

**Pass when** the picker, card, search, minimap tooltip and live announcement agree after loss and restoration of visibility. Retain the off-page archive behavior and existing chat mount bounds.

### A6 · Isolate the picker from unrelated canvas changes

[Board inputs](../components/thread-board.tsx#L183) · [Picker props](../components/thread-board.tsx#L494) · [Filter and sort](../components/thread-picker.tsx#L43) · [Note edit](../components/thread-board.tsx#L744)

With 5,000 stable synthetic sidebar rows, the first character typed into a note triggered **5,050 reads of `displayTitle`**. The board rebuilds maps and arrays, then the picker filters and sorts matches before taking the first 50. SDK 0.6.255 leaves active threads uncapped by default. This is a work count, not a measured input delay.

**Change.** Isolate feed indexing from the board render, memoize query results against the actual feed and search term, and keep row identities stable. Profile before adding virtualization. Preserve complete search and pinned-card resolution if introducing pagination.

**Pass when** a note keystroke on a stable feed does no full-list filtering or sorting, while a changed title, status or archive page still refreshes the right results. Repeat with a real browser and record input latency.

### A7 · Limit storage work to the requested board

[Write queue and listing](../server.ts#L46)

- One promise chain serializes all mutations in the plugin instance. With a KV write held open on board A, a rename on B never reached its KV write until A was released. The queue also spans users.
- Opening the picker runs a prefix list and a concurrent full-record read per key. With 20 boards each holding a 100,000-character ASCII note, the fake host returned 20 records representing **2,004,650 JSON bytes** to produce **1,371 bytes** of group summaries. The full records stayed server-side.

**Change.** Queue by user and board ID, remove settled entries safely and keep the revision comparison inside the queue. Bound list concurrency first. If real usage warrants an index, plan consistent updates and repair for missing summaries before storing separate metadata.

**Pass when** independent groups can progress during a blocked write, competing saves to one revision still produce one winner, and listing has bounded concurrency. Exercise failures and deletes during listing.

## How to evolve the code

[ThreadBoard](../components/thread-board.tsx#L139) is the main maintenance risk. It owns legacy decoding, feed indexing, gesture coordination, history, focus, selection, view persistence and toolbar rendering. The CRG MCP index matched `5669453` and identified this component as a high-connectivity production symbol. The source shows why changes interact. For example, removing a card updates selection and history in one place while the focus hook still points to an old DOM element.

1. **Patch data safety first.** Address A1 and A2 and skip no-op writes from A3. Extend the fake-host tests before changing the contract. Keep the existing record format for this patch if possible.
2. **Make transitions explicit.** Centralize card removal, history restore and focus cleanup in pure board operations. Keep DOM focus effects in the hook. Extract the sidebar index and display rules for A5 and A6. Move legacy decoding into a storage adapter. Keep transient drag previews out of persisted history.
3. **Measure before redesigning storage.** Track save input bytes, write frequency, group-list reads and typing latency under ordinary and large boards. Decide on independent view persistence and summary indexing from those results. Keep a versioned reader for existing boards and unfinished checkpoints.
4. **Bound retained state.** [History](../hooks/use-board-history.ts#L11) caps each board at 100 changes. Its module-level map has no cap on visited boards. Old snapshots can retain deleted note text until eviction or reload. Measure retained memory across repeated board switches, then define a tab-wide retention policy consistent with the documented undo behavior.

## Verification and release discipline

- **Passed** on Node 22.15.1, npm 11.4.2, BB 0.52.0 and SDK 0.6.255 — `bb plugin types --check`, `npm run typecheck`, `npm test` (77/77) and `npm run build`. The working tree matched the public tag before the audit.
- **Additional evidence** came from ten isolated probes using the setup in [the canvas test harness](../tests/canvas.test.mjs#L1). Each asserted the observed behavior, including the defects. They are separate from the 77 regression tests. Use the pass conditions above when adding permanent regression tests.
- **Coverage gaps.** The 2,969-line canvas suite combines fake-host RPC tests, synthetic viewport bounds and interaction tests. Split shared setup from tests by behavior. Add a real-browser smoke test for native focus, pointer capture, layout at low zoom, and recovery across two tabs. No live multi-user session, production latency benchmark or heap profile was run for this review.
- **Release process.** The public snapshot is a separate root commit from the local development history. The configured push mapping publishes the `marketplace` branch to public `main`. Document how to advance the public branch for each release, verify tree equality and run checks against the actual tag. No tracked GitHub Actions workflow currently enforces the documented checks. A release check should include the BB CLI in its environment and keep publication a separate explicit action.

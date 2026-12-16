# Thread Atlas consolidated audit and regression analysis

16 December 2026 · Reviewed plugin code at `3311060` on local `main` · [Previous findings and detailed reproductions](ENGINEERING-AUDIT-3311060.md)

**Repair update, 16 December 2026.** The same 62 acceptance checks now pass and run in `npm test`. The [additional regression tests](../tests/repair-boundaries.test.mjs) cover interrupted operations and recovery. The findings and test counts below describe the original audit at `3311060`.

**Original recommendation — hold the release.** The most serious defects predate the repair series. The current creation retry design also introduced a way to restore a previously deleted board under its old link. Fix the two persistence problems first. Keep the existing behavior that prevents unauthorized access, stale deletion and duplicate concurrent creates.

## Which failures came from fixes?

I replayed the same scenarios against five revisions. The previous report counted six symptoms. Three reproduced on the original release, two changed together in the latest fix, and the short-panel problem uses a layout that predates that fix.

| Previous finding | Earliest evidence | Attribution |
| --- | --- | --- |
| E1 · Navigation destroys an unread draft | `v0.1.0` | Reproduced on all five. The release saved zoom through the full layout path. Later builds split out view writes but retained unsafe backup replacement. |
| E2 · A discarded draft later autosaves | `v0.1.0` | Reproduced on all five. Removing the in-memory draft can succeed while clearing the stored draft fails. |
| E3 · Retrying creation after deletion revives the ID | `3311060` | New behavior. Older versions created another board under a fresh ID. The latest one revives the deleted ID and resets its revision. |
| E4 · A retry after a pan is rejected | `3311060` | Same change as E3. Older versions duplicated the board. The latest one compares the request with the board's current mutable contents. |
| E5 · Repeated timeouts cause a false conflict | `v0.1.0` | Reproduced on all five. Earlier fixes handled one uncertain write. A subsequent timeout still loses evidence of the first. |
| E6 · Recovery controls squeeze out the editor | Two-banner layout from `3c1c6c2` | Chrome confirmed collapse on the current build. The last three revisions rendered the same element structure, classes, roles and labels for this case. Historical pixel dimensions remain unverified. |

E3 and E4 are regressions in specific outcomes of an already broken retry flow. Reverting the fix would restore the duplicate-board defect. The previous audits verified individual examples but did not systematically cross storage permissions, reply ordering, navigation and record changes. That left older defects undiscovered and some repairs only partially tested.

## Repeatable checks

The [recovery suite](../tests/audit/recovery.test.mjs), [geometry suite](../tests/audit/geometry.test.mjs) and [search measurements](../tests/audit/search.test.mjs) are separate from the existing npm test glob. They assert the intended outcomes. The second command currently exits nonzero. No production code, existing tests or test selection rules changed.

```sh
npm test
node --import tsx --test tests/audit/*.test.mjs
```

| Scope | Passed | Failed | Interpretation |
| --- | ---: | ---: | --- |
| Existing regression suite | 131 | 0 | All prior tested paths still work. |
| Unread backup, discard and navigation | 2 | 7 | Five unread-backup cases and two failed-cleanup cases. |
| Create and copy replay | 4 | 16 | Same design across two payloads, five later states and warm or restarted hosts. |
| Repeated timeouts and write ordering | 12 | 6 | Failures occur when an earlier outstanding edit wins. The genuine competing writer remains protected. |
| Pan or zoom during recovery | 3 | 1 | Reopening before a delayed acknowledgement changes the type of write. |
| Rename and capacity | 2 | 1 | A shortened name can leave a stale client-side size estimate. |
| Thread visibility and legacy view continuity | 2 | 2 | Two usability expectations subject to product policy. |
| Generated geometry and search lifetime | 4 | 0 | See scale limitations below. |
| **Additional audit suite** | **29** | **33** | **62 cases. Multiple cases exercise each cause.** |

## Consolidated repair scope

### 1. Named draft lifecycle · P1 · E1 and E2

[Storage read and removal](../lib/layout-recovery.ts#L60) · [Editor mount](../hooks/use-layout-save.ts#L218) · [Discard action](../components/projects.tsx#L507) · [Checks](../tests/audit/recovery.test.mjs#L58)

A failed read looks like an empty slot. If removal still works, opening the board can clear the unseen draft immediately. If all access is blocked and then restored, a pending view change can replace the unseen draft on navigation or page hide. Chrome reproduced the second sequence. In the opposite direction, a failed removal can leave a discarded checkpoint eligible to publish. The fake host advanced from revision 0 to 1 after discard without a new edit.

Give one owner responsibility for the stored checkpoint, in-memory copy and cleanup state. Distinguish unread, absent, present and pending removal. Re-read before replacing an unknown slot. Clear only the intended generation. If deletion cannot be confirmed, suppress that generation's replay, explain the remaining risk and retry cleanup when possible. Keep the legacy project storage destination separate.

### 2. Creation identity · P2 · E3 and E4

[Server create](../server.ts#L139) · [Delete](../server.ts#L185) · [Checks](../tests/audit/recovery.test.mjs#L152)

Concurrent identical submissions and unchanged replays worked. Editing, renaming or panning then retrying failed for both a blank group and a copy. Deleting then retrying recreated both. Restarting the fake host reproduced every outcome.

Store an owner-scoped receipt of the operation, original input fingerprint and result. Keep enough deletion history to reject replays without retaining deleted layout content. Specify behavior if a write is interrupted between recording the operation and saving the board. Verify both crash boundaries, retention, unrelated intentional creations and old links. Comparing only the current name or layout cannot establish the original request.

### 3. Save reconciliation and view identity · P2 · E5 plus an additional failure

[Submission handling](../hooks/use-layout-save.ts#L99) · [View classification](../hooks/use-layout-save.ts#L53) · [Recovery](../lib/layout-recovery.ts#L127) · [Checks](../tests/audit/recovery.test.mjs#L221)

When two or three requests time out, only the last candidate survives. Earlier successful delivery triggers a conflict even for a single writer. This occurred both in place and after reopening. Keep evidence for unresolved operations against the same base or serialize resolution before sending subsequent edits. Preserve the competing-writer checks.

**Additional finding.** Time out an edit, zoom to 125%, reopen at revision 0, deliver the original at revision 1 and retry. The zoom advances the board to revision 2 even though the text is unchanged. The four older revisions raised a false conflict instead. The latest fix recovered the zoom but issued a redundant content write. Rehydrated arrays no longer share object identity. Compare normalized content once during recovery and use the view path for navigation alone. A second editor at revision 1 must still be able to save.

### 4. Name and capacity · P2 · Additional finding

[Client estimate](../hooks/use-layout-save.ts#L142) · [Server write](../server.ts#L197) · [Checks](../tests/audit/recovery.test.mjs#L299)

Open a board with a 120-character name. Shorten it to one character in another tab. Edit the original tab to fit 20 bytes below the actual 256 KiB limit. The stale name causes local rejection, including on retry. In a separate direct comparison the server accepted the same checkpoint and the UI issued zero layout RPCs. Reproduced from `ddc5a74`, which introduced the local capacity check. The original release lacked that check.

Refresh mutable metadata before treating a near-limit estimate as definitive, or defer the final decision to the serialized server write. Retain the real byte limit and conflict checks. Verify both longer and shorter concurrent names.

### 5. Short-panel recovery · P3 · E6

[Recovery controls](../components/projects.tsx#L413) · [Picker](../components/thread-picker.tsx#L79) · [Viewport](../components/canvas-viewport.tsx#L222)

With the BB sidebar open, a conflict and full tab storage, Chrome measured a 480-pixel-wide plugin panel at 800 × 500. The canvas height fell below one pixel and the note editor disappeared. Opening the copy form reduced the height to zero. At 1280 × 720 the editor returned with all 180,000 characters. Reserve room to edit, collapse secondary controls or let the controls scroll. Verify visible interaction, export and copy in Chrome. This browser case is outside the 62 Node checks.

### 6. Thread access returning · P3 · Additional usability gap

[Retry policy](../hooks/use-thread-index.ts#L126) · [Checks](../tests/audit/recovery.test.mjs#L331)

After a confirmed denial, remove the placeholder. Remove the sidebar row, restore access and send a fresh row. No individual lookup runs and no retry action appears. Leaving and reopening the board restores the entry. From `ddc5a74` onward the block outlives the card. The release showed the row directly, which also allowed stale titles.

The current suite intentionally stops automatic retries after denial. I recommend an explicit recheck after the row returns, keeping the title hidden until BB confirms access. If reopening is the intended policy, document it and adjust this acceptance criterion. Never relax the visibility check.

### 7. Legacy view continuity · P3 · Additional usability gap

[Legacy serializer](../hooks/use-legacy-layout.ts#L54) · [Checks](../tests/audit/recovery.test.mjs#L366)

Add a thread and an empty note on a project link, zoom to 125%, remove the note and reopen. All five revisions reset to 100%. Keeping the note preserves 125%. Removing the final non-thread item switches back to an array format without a view. Preserve non-default views in the supported object format while continuing to read flat arrays. If flat compatibility requires resetting the view, document the exception. Thread references and note content were unaffected.

## Scale and scope

- The geometry test used 200 seeded sequences of 80 operations each. All 16,000 intermediate states passed hierarchy validation, finite zoom, fit and automatic placement checks. Rendered behavior still needs browser verification at different viewport sizes.
- Search mounted 50, 250 and 1,000 individual lookup observers for the corresponding off-screen card counts. A query change invoked the same number of hooks and closing released all observers. The four-observer limit applies to background retries. Hook calls do not measure network traffic. Profile [open search](../components/canvas-search.tsx#L217) with real large boards before setting a performance budget.
- Historical tests loaded the tracked TypeScript modules from Git in memory using the current fake host and dependencies. Compared `v0.1.0`, `ddc5a74`, `3c1c6c2`, `d12abd0` and `3311060`. Adapted older RPC signatures and omitted assertions for warning controls that did not yet exist. Historical runs establish code behavior under a common host. They do not reconstruct every historical BB runtime.
- The current build passed `bb plugin types --check`, `npm run typecheck`, `npm test` and `npm run build`. BB reported the local checkout running. Chrome retested quota recovery and reload prompts on both storage paths, stale navigation, export, malformed legacy data, stale deletion, rename conflicts, focus, undo, group placement and the short panel. Temporary named boards were removed.
- Storage denial, timeouts, reordered deliveries and visibility changes used controlled inputs. No production telemetry, sustained load, mobile shell, live multi-account switching or host process crash testing. No finite suite establishes that every possible failure has been found.

## Completion criteria for a repair

Run both commands against the same revision, repeat the Chrome cases and compare failures by cause. Keep the two P1 scenarios and deleted-ID replay as release blockers. For each repaired behavior, retain its acceptance tests in routine verification. Keep the same matrix across iterations so a newly failing case is distinguishable from a previously untested combination.

# Thread Atlas recovery audit at `fff8a43`

16 December 2026 · Compared with parent `b6addf6` · [Previous audit](ENGINEERING-AUDIT-CONSOLIDATED.md)

**Repair note.** The original six-timeout test required two full historical layouts, three distinct outbound edits and two committed revisions. Those expectations captured the stale intermediate write described below. The revised test requires compact evidence for each older attempt, the latest payload on every retry and exactly one committed revision when no earlier delivery succeeded. The original 62 acceptance checks and 25 supplemental probes remain unchanged. Both now run in `npm test`. The results below describe the audited revision.

**Hold the release.** A lost copy reply followed by an edit in another tab can leave the user with no recoverable copy of their local text. The new retry limit can also keep sending superseded edits. The existing suite passes, including all 33 cases that failed before the repair.

## Results against the same tests

| Checks | Before repair | After repair |
| --- | ---: | ---: |
| Existing regression tests | 131/131 | 131/131 |
| Original acceptance checks | 29/62 | 62/62 |
| Additional tests introduced in the repair | — | 10/10 |
| Supplemental probes in this audit | 20/25 | 15/25 |

The first three rows make up the current 203-test `npm test` suite. I ran it twice and ran the 62 acceptance checks independently twice. No skips or cancellations. The first two baseline counts come from the previous audit. The original 193 tests are unchanged in Git.

I ran the [supplemental probes](../tests/probes/retry-outcomes.test.mjs) on both revisions using the same fixture, dependencies and fake BB host. For historical comparison I loaded the TypeScript sources directly from Git into Node. The working checkout reproduced exactly the same ten failures as the in-memory run of `fff8a43`. Several scenarios exercise each cause. The tests do not measure production frequency.

| Probe | Cases | Newly failing | Still failing | Fixed | Passing on both |
| --- | ---: | ---: | ---: | ---: | ---: |
| Copy reply lost, then destination changes | 5 | 1 | 0 | 3 | 1 |
| Timeouts, rename, then smaller edit | 8 | 4 | 0 | 0 | 4 |
| Only one successful write after reconnect | 4 | 2 | 0 | 0 | 2 |
| View reply lost, then zoom reset | 4 | 0 | 1 | 0 | 3 |
| Identical content sent at two zoom levels | 4 | 1 | 1 | 0 | 2 |
| **Total** | **25** | **8** | **2** | **3** | **12** |

## P1 · Copy retry can clear the only remaining draft

[Create replay](../server.ts#L168) · [Client cleanup](../components/projects.tsx#L548) · [Probe](../tests/probes/retry-outcomes.test.mjs#L35)

1. Start a conflict. The saved source contains “Remote” and the unsaved note contains “Local”.
2. Choose **Save a copy**. Let creation succeed and drop the reply.
3. In a second editor, change that same note in the copy to “Changed” and save it.
4. Retry the original copy form with the same input.

The parent rejected the retry and retained “Local”. The repaired version navigates to the changed copy and removes the source checkpoint. The original still says “Remote”, the copy says “Changed”, and the tab has no draft containing “Local”. The same repair correctly handles retries after a pan, rename or deletion.

The receipt proves creation succeeded in the past. The client treats that receipt as confirmation that the copied text is still available. Keep the durable operation ID and deletion protection. On replay, compare the live destination content with the submitted snapshot inside the existing server queue. Return an explicit changed result when they diverge. Preserve the source draft and offer to open the existing copy or save a separate one. A rename or view change alone should still permit recovery.

## P2 · After three timeouts the queue resubmits superseded content

[Request selection](../hooks/use-layout-save.ts#L131) · [Capacity handling](../hooks/use-layout-save.ts#L172) · [Size probe](../tests/probes/retry-outcomes.test.mjs#L99) · [Reconnect probe](../tests/probes/retry-outcomes.test.mjs#L198)

- **Capacity loop.** Time out three distinct edits before they reach BB. Make the third note 261,897 ASCII characters, 20 bytes under the board limit with a one-character name. Rename the saved board to 120 characters, change the note to “Short” and retry. Each of three retries sent 261,897 characters and received `capacity`. BB accepted the exact five-character checkpoint directly at revision 0. The loop also reproduced after a fourth timeout and after reopening. One and two timeouts passed.
- **Stale write on reconnect.** After three failed deliveries, change the note to “Latest” and allow exactly one write through. The parent saved “Latest”. The repaired queue saved “Superseded 3” and tried “Latest” only after the connection failed again. The latest draft remained recoverable locally. This happened with and without reopening. Two timeouts passed.

The queue uses an old payload to establish whether a previous save committed. Rejection restores the same full list of candidates, so retry keeps selecting the rejected payload. The [six-timeout test](../tests/repair-boundaries.test.mjs#L195) checks eventual success and explicitly expects two revisions. It assumes both writes get through.

Separate evidence of past submissions from the next outbound payload. Use operation identities or compact content fingerprints to recognize late successes. Only issue a new content write for the latest edit against the expected revision. Preserve competing-writer checks. If the repair eliminates the intermediate revision, explicitly review the two-revision assertion and document the changed behavior before updating that expectation.

## P3 · A retry can drop the latest zoom

[View shortcut](../hooks/use-layout-save.ts#L133) · [Matching and recovery](../lib/layout-recovery.ts#L39) · [Reset probe](../tests/probes/retry-outcomes.test.mjs#L162) · [Two submissions](../tests/probes/retry-outcomes.test.mjs#L237)

- Both versions lose a reset when BB saves 125% but the reply is lost. Zoom back to 100% and choose **Retry save** without leaving. The editor clears the warning and checkpoint while BB still stores 125%. Reopening before retry works.
- Send the same note first at 100% and then at 125%, lose both replies and let only the first submission commit. Both versions clear the pending save in place with BB still at 100%. Reopening before retry recovered 125% on the parent. The repaired build now loses it on reopen too. When the second submission wins, both versions pass.

The saved view can be stale after a timeout. Matching content alone also cannot identify which of two different views was committed. Track unacknowledged view changes separately, verify the live view before dropping a pending reset and use `saveView` for remaining navigation. Keep the content revision unchanged for a pure view update.

## Verification and limits

```sh
bb plugin types --check
npm run typecheck
npm test
node --import tsx --test tests/audit/*.test.mjs
npm run build
# Supplemental probes exit nonzero on this revision.
node --import tsx --test tests/probes/retry-outcomes.test.mjs
```

SDK types, TypeScript and build passed. BB reported the local checkout running. Eleven Chrome scripts completed, covering blocked reads, quota recovery, reload prompts, stale edits, export, copy, rename, delete, focus, undo, legacy data and group placement. At 800 × 500 the canvas retained 143 pixels of height and editing, exporting and copying a 180,000-character note worked. A separate visibility check showed that with both warnings open, only the top five pixels of the conflict banner were initially visible. Scrolling the controls exposed the actions. Temporary named boards were removed.

The supplemental probes use controlled reply loss and delivery order. I did not simulate a real server process crash, production traffic or live account switching. The original acceptance suite and plugin code are unchanged by this audit. Keep the same baseline and rerun these 25 probes alongside it when evaluating repairs.

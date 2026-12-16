# Thread Atlas audit at `d4c2ec0`

> **Repair follow-up** — The findings below describe the audited revision.
> The repair waits for the destination to load before clearing a copied draft.
> BB records canceled writers per owner, group and revision so delayed requests
> cannot replace a newer view or revive abandoned edits. Requests from older
> clients lack writer IDs and cannot be canceled retroactively.
>
> The version-1 draft now stores optional retry history separately. Open any
> drafts last saved by `d4c2ec0` in the repaired version before rolling back
> to `8d49a03`. Check that the tab can save its backup, or export the layout.
> The new reader preserves newer versions and unknown top-level extensions.
>
> `npm test` now includes the original 28 delivery-order cases alongside the
> unchanged 62 acceptance checks and 25 retry probes. Existing regression
> assertions now check the writer ID, separate history, destination load before
> cleanup and preservation of future drafts. Two canvas tests wait for their
> last queued save before the fake host shuts down.

16 December 2026 · Compared with parent `8d49a03` · [Previous audit](ENGINEERING-AUDIT-fff8a43.md)

**Hold the release.** I reproduced loss of the source draft in Chrome when another tab changed a newly created copy before the source tab processed the successful response. The latest repair protects changes already visible when BB checks a retry. The remaining gap also exists on the parent commit.

## What changed

The established 237 checks passed twice. The original 62 acceptance checks and the previous 25 retry probes also passed independently. SDK types, TypeScript, build and the 12 previous Chrome scripts passed. No existing test or production code changed during this audit.

I ran [28 additional delivery-order cases](../tests/probes/delivery-order.mjs) against both revisions with the same dependencies and fake host. The comparison loaded each revision’s tracked TypeScript modules from Git in memory. Running the probes directly against the working checkout reproduced the same eight failures.

| Scenario | Parent passed | Current passed | Newly failing |
| --- | ---: | ---: | ---: |
| Copy destination changes before the retry or while a response is in transit | 7/12 | 8/12 | 0 |
| Original edit arrives after reload or copy, with no-delivery controls | 2/4 | 2/4 | 0 |
| Timed-out view reaches BB before or after retry | 3/6 | 4/6 | 0 |
| Timed-out content reaches BB before or after retry | 6/6 | 6/6 | 0 |
| **Total** | **18/28** | **20/28** | **0** |

Two cases improved. A copy edited before the retry now keeps the source draft. A zoom reset now works when the first request already reached BB. All eight outstanding failures also reproduced on the parent. A separate cross-version check found a rollback compatibility risk.

## P1 · The source draft can disappear while a copy response is in transit

[Server check](../server.ts#L189) · [Client cleanup](../components/projects.tsx#L548) · [Cases](../tests/probes/delivery-order.mjs#L142)

1. In two tabs, create a conflict. The source board stores “New winner”. The second tab holds “Old draft”.
2. In the second tab, submit **Save a copy**. Pause its JavaScript immediately after clicking **Create group**. The Chrome check used a modal alert in the same JavaScript task.
3. In the first tab, open the new board. Confirm “Old draft”, replace it with “Changed elsewhere”, save and reload to verify the change.
4. Resume the second tab. It opens “Changed elsewhere” and removes the source checkpoint. Reopening the original shows “New winner” with no recovery action.

The pause controlled timing in an isolated browser context. Both writes and the reload used the running local plugin. The temporary boards were deleted afterward. The fake host also reproduced destination deletion and the same two outcomes after a replay had already returned on the server.

The server checks the destination while processing the operation. The editor treats that answer as permission to discard before opening the destination. Keep the source checkpoint until the destination loads and confirms matching content. If the destination changed, disappeared or cannot load, preserve the draft and offer recovery. Include normal creation and replay. Continue to accept a rename or pan alone.

## Delayed requests can outlive the editor’s recovery decision

The following cases simulate a request timing out **before it reaches the handler**, then arriving later. I verified the plugin’s behavior under that ordering. I did not establish how often BB’s live transport permits it. The server queue serializes requests after arrival.

- **P2 · Source edit after discard or copy.** [Discard](../hooks/use-layout-save.ts#L82) clears local state. [The server](../server.ts#L242) still accepts the original request at the unchanged revision. In [both cases](../tests/probes/delivery-order.mjs#L92) the source went from “Initial” at revision 0 to “Unconfirmed” at revision 1 after the recovery action finished. The separate copy correctly retained “Later”. Distinguish clearing local edits from canceling a submitted write. If cancellation is promised, record a server-side cancellation for the outstanding operation before reporting completion. Otherwise warn that the original may still save.
- **P3 · Late zoom replaces a newer view.** [The view write](../server.ts#L252) checks only the content revision. A delayed 125% request replaced both a confirmed 100% reset and a confirmed 156.25% zoom. [The content controls](../tests/probes/delivery-order.mjs#L40) passed because a successful edit advances the revision. Order navigation writes per editor without advancing the content revision. Verify that late requests cannot undo newer navigation and that another tab can still edit.

## Rollback compatibility

I generated real tab checkpoints after one, two and three timed-out edits with each revision and reopened all six under each reader, using the same account, operation ID and board. Ten of twelve combinations retained the draft. Upgrades and same-version reads passed. **Rolling back to `8d49a03` after two or three timeouts erased the newer checkpoint** and displayed the original note. This risk applies when switching versions with pending data.

The [new checkpoint](../lib/named-backup.ts#L13) adds fingerprints to version 1. The previous strict reader rejects that field and removes the slot during mount. Before rollback, resolve or export pending drafts. For future format changes, preserve a compatible recovery record or isolate the new format under a different key. Readers should preserve unknown formats for recovery.

## Repeatable checks

```sh
bb plugin types --check
npm run typecheck
npm test
node --import tsx --test tests/audit/*.test.mjs
node --import tsx --test tests/probes/*.test.mjs
npm run build
# Standalone audit cases, eight failures on d4c2ec0
node --import tsx --test tests/probes/delivery-order.mjs
```

The standalone audit file is outside the established `*.test.mjs` glob. Keep the baseline comparable and run both sets when checking a repair. The browser checks covered small panels, backup quota, blocked reads, migration, reload prompts, editing, export, copy, rename, delete, stale views, focus, undo and group placement. This review did not measure production failure rates or run a live server crash test.

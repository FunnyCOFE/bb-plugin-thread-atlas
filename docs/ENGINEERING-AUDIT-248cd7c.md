# Thread Atlas engineering audit at `248cd7c`

> **Fixed in 0.1.1.** Retrying in the same form now compares the name,
> board contents and view. Restoring an edit reuses the original request.
> A changed layout or a new form still creates a separate copy. All 16
> reproduction cases pass and are included in `npm test`.

16 December 2026 · Compared with parent `b0cedcd` · [Previous audit](ENGINEERING-AUDIT-b848727.md)

**No regression detected in the latest fix.** All four previously failing draft replacements passed. The new copy tests exposed one pre-existing P3 issue. A retry in the same form can leave two groups with the same name and layout after a lost reply. I found no release blocker in the checks below.

## P3 · Restoring an edit before retrying can duplicate a copy

[Request identity](../components/projects.tsx#L38) · [Copy submission](../components/projects.tsx#L582) · [Server receipts](../server.ts#L180) · [Documented behavior](../README.md#L218) · [Reproduction](../tests/probes/copy-identity.mjs)

1. Put a note into conflict. The saved version reads “Remote” and the local version reads “Mine”. Choose **Save a copy** and name it “Backup”.
2. Let the server create the copy, then simulate losing its reply. Keep the form open.
3. Change the note to “Edited” and back to “Mine”, or zoom in once and back out. Submit again.
4. The two submitted names and serialized layouts match exactly. The client sends a different operation ID and navigates to a second copy. If the first copy was deleted between attempts, the retry creates a new group under a different ID instead of showing the deletion notice. The deleted ID stays deleted and the original source still contains “Remote”.

The client [compares layout objects by reference](../components/projects.tsx#L39). Restoring the previous value produces a new object. The server correctly treats the new operation ID as a separate creation. Changing the name and restoring it works because strings compare by value.

### Comparison

Each variant ran with the first copy still present and with it deleted. The test injected a lost reply through the SDK test host after creation completed. The Chrome checks exercised ordinary copy handoff and concurrent edits. They did not inject a lost network reply.

| Action before retry | Parent | Current |
| --- | ---: | ---: |
| No change or name restored | 4/4 | 4/4 |
| Note restored | 0/2 | 0/2 |
| Zoom restored | 0/2 | 0/2 |
| Changed name, text or zoom, or a fresh form | 8/8 | 8/8 |
| **Total** | **12/16** | **12/16** |

**Recommended repair.** Within an open form, reuse the previous request when the normalized name and full layout match. Include view coordinates and zoom so a deliberate view change still starts a separate creation. Keep the current checks that protect edits made while a copy is in flight. Opening a new form must remain a new intent. The server receipt format can stay unchanged.

## Verification

- `npm test` passed twice, 345/345 each time. The 32 included quota and recovery continuity cases also passed separately. The same 12 paused-draft cases improved from 8/12 on the parent to 12/12 on the current revision.
- TypeScript, SDK compatibility and build checks passed using `npm run typecheck`, `bb plugin types --check` and `npm run build`. BB reported Thread Atlas running from this checkout.
- All 13 existing Chrome scenarios and three targeted storage checks passed. Equal-length and shorter edits survived navigation and reload at full quota on conflicted and deleted boards. Oversized edits still triggered the memory warning. Retryable drafts retained the writer ID with no free space.
- Review covered tab storage and recovery, save cancellation, creation and copy handoff, deletion, canvas controls, search and task lookup. The previously documented [retention risk](ENGINEERING-AUDIT-b848727.md#pre-existing-maintenance-risk) remains outside the latest fix.
- Run `node --import tsx --test tests/probes/copy-identity.mjs` separately. Cases 3, 4, 11 and 12 fail on both revisions. The standard test command and runtime code are unchanged.

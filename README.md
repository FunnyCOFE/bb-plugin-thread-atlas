# Thread Atlas

Open `/plugins/thread-atlas/canvas` and choose **New group**. Name a
topic, then add conversations from any of your BB projects. Use the back
arrow to search your groups by name or ID and switch canvases.

**Copy link** gives you a URL ending in `/canvas/<groupId>`. Rename the group
without changing that link. Each group belongs to the BB user who created
it. A link grants no access. **Delete group** removes only that group's
layout. Other groups, conversations and projects stay intact.

Old `/canvas/<projectId>` links open the original project layout in the
browser tab that saved it. These layouts still use session storage and
show only that project's threads. Pan and zoom survive even when you remove
the last note or drawing. If a write fails, Atlas keeps the latest
edits in memory while you switch boards. Choose **Export layout** before
reloading or closing the tab, or free space and choose **Retry backup**.
If the saved layout is unreadable, **Export original** downloads the existing
data without overwriting it.
If access returns after you start editing and Atlas finds a stored layout,
use **Export original** for the stored version and **Export layout** for your
edits. **Restore stored layout** discards your edits. **Replace stored layout**
overwrites the stored version with your edits.

## Add and remove threads

Search **Threads** by title or ID. Results are grouped by project, with
recent threads first. Use **Load more archived threads** to include older
pages in the search. On narrow panels, choose **Show threads** to open
the picker and **Hide threads** to give the canvas more space.

- Click a result or press Enter in search to add the first match. Use the
  arrow keys to reach another result, then press Enter or Space.
- Drag a picker row onto the canvas to place the card at the pointer.
  BB's public SDK does not expose sidebar drops to plugin canvases.
- Choose a checked result again to reveal its card at the original position.
- Select a card's title to open the original BB thread. The **×** removes only the
  card. Unavailable threads leave a removable placeholder with their ID.
- After a temporary lookup failure, choose **Retry thread lookups** in the
  picker to check again. Atlas also rechecks affected entries when they change.
  If BB denies access, the title stays hidden. When the sidebar entry
  disappears and returns, you can retry to check whether access is back.

## Pin BB Tasks

Choose **Pin task** in the bottom bar. Enter a key such as `ABC-12` or
paste a task link from this BB server. Pin the same key again to reveal
its card. Choose **Open in Tasks** to edit the original. The **×** unpins
the card and leaves the task intact.

Atlas saves the key and layout. Visible cards and search results use BB's
shared query cache to read the current title and status from Tasks. If the
task is missing or Tasks is disabled, the key and link remain. Choose
**Retry** when Tasks is available again.

## Keep notes beside chats

Choose **New note** in the bottom bar and type directly in the card.
Enter adds a line. Markdown and HTML appear as plain text. Move, resize,
focus or group a note just like a chat card.

Notes save with the board. Legacy project links keep them in the current
browser tab. Atlas never sends note text to a thread. Choose **×** on a
filled note, then **Delete note** to remove it from this board.

## Draw on the canvas

Choose **Draw** in the bottom bar, then drag anywhere on the canvas, including
over chats and groups. Release to finish each stroke. Choose **Erase** and
click a stroke to remove it. Select the active tool again or press Escape on
the canvas to return to panning and interacting with cards.

Drawings stay above cards and groups, even when you bring a chat forward.
They stay at their canvas positions when you move cards or groups. Drawings
never go to a thread.

## Navigate the canvas

- Choose **Search canvas** (the magnifying glass in the bottom bar) to find
  groups, chats, tasks and notes already here. Type part of a name, title,
  task key or note. Each result shows its group path and chats also show
  the project. Click a result or
  use the arrow keys and Enter to center and outline it. A group includes
  everything nested inside. Escape closes search without moving the view.
- The **Minimap** shows cards, dashed group boundaries and the current view
  in blue. Click a card or a point on the map to center it at the current
  zoom. Tab to the map and use the arrow keys to jump between items, or
  Home and End to reach the first and last. Press Escape to collapse it.
  The **Minimap** button beside **Fit** hides or shows the map.
- Drag the background or scroll with two fingers to pan in any direction.
  Scrolling inside a card moves only that conversation.
- Pinch on a trackpad or hold Ctrl or Command while scrolling over the
  background to zoom around the pointer.
- Use **−** and **+** to zoom around the center. Click the percentage to
  return to 100%. **Fit** brings all cards, groups and drawings into view,
  even when they are far apart. On an empty board it resets the view.

## Arrange cards

- Drag the dotted grip or free space in a header to move a card. Drag the
  lower-right corner to resize it. Press Escape before releasing to cancel.
  Cards have a minimum size of 300 × 360 canvas units.
- Tab to the header grip or corner and use the arrow keys to move or resize
  by 8 units. Hold Shift to step by 40.
- Click or focus a card to bring it forward. If a card is completely
  covered, choose its checked entry in **Threads**.
- Use the **Focus** button beside **×** to expand a card across the board,
  even from overview. Choose **Back to board** or press Escape to return
  to the same pan, zoom, stacking order and keyboard focus. If a BB dialog
  is open, dismiss it first. Drafts stay with BB and other runs continue.
  Focus mode is temporary and leaves the saved layout unchanged.

## Undo and redo layout changes

Use **Undo** and **Redo** in the bottom bar to step through card and group
changes. Click the canvas background to use Ctrl/Cmd+Z for undo and
Ctrl/Cmd+Shift+Z or Ctrl+Y for redo. Chat composers, search fields and
note editors keep their own text shortcuts.

Each canvas remembers up to 100 layout changes while you switch groups
in this tab. A new layout change clears redo on that canvas. Pan, zoom,
drawings and note text stay as you left them. Restored layouts autosave.
Reloading the page starts a fresh history.

## Nest groups on a canvas

- Choose **New group** in the bottom bar to add an empty group. Use **+** in
  a group header to create another group inside it. Use the pencil to rename
  it. These groups share the canvas and its link.
- Check the boxes in card and group headers, then choose **Group selected**.
  The new group wraps the selection inside its closest shared parent.
  Selecting a group includes everything in it.
- Drag a thread from the picker, a card grip or a group name. Release over
  the destination group or on the background to return to the canvas root.
  The bottom bar shows the destination during a move. A group cannot move
  inside its own descendants.
- Dragging a group moves its contents together. Use the arrow keys on its
  name to adjust its position without changing its parent. **Ungroup**
  removes that boundary and moves its direct contents up one level.
  All conversations and card positions stay intact.
- Drag a group's lower-right corner to reserve space. Release to save or
  press Escape to cancel. With the corner focused, arrow keys resize by
  8 units, or 40 with Shift. Groups are at least 336 × 144 canvas units
  and expand to include their contents. Resizing leaves cards and nested
  groups in place. Reserved space remains when items leave. Choose **Fit
  to contents** in the group header to restore automatic sizing.

## Chat in a card

Add two threads to work side by side when the canvas has room. Each card
scrolls independently. Type, attach files, send, or stop a run in the
card for that thread. BB's native chat manages the conversation, drafts,
attachments, and run controls. It inherits the thread's permissions and
shows any approval request in the same card.

Card headers and checked picker rows show **Working** (blue), **Waiting**
(amber), **Idle** (gray) or **Failed** (red). An approval or question takes
precedence over a running turn. Waiting can also mean a pending start, a
host that isn't ready or a queued message.

Chats stay open down to 45% zoom. Below that, cards with at least
300 × 360 pixels on screen keep the chat open down to 30%. Group headers
and chat contents adjust to the available space as you zoom out.

In overview, cards show live status and a wrapping title. Smaller cards
drop the project line first. Hover for full details or click the card body
to center the chat at 100%. Larger cards open at a lower zoom to keep
the composer in view when possible. The picker stays full size even when **Fit**
makes individual cards tiny. Atlas unmounts chats in overview and cards
entirely outside the viewport. Returning to a chat uses BB's current
timeline and draft for that thread.

## Autosave and recovery

Each named canvas has its own versioned record in BB plugin storage. Atlas
saves group names and nesting, note text, drawings, task keys, thread IDs, positions,
sizes, stacking order, pan and zoom. Conversation content and composer
drafts stay with BB.

Pan and zoom send only the view coordinates and zoom level. They do not
advance the content revision, so moving around a board leaves other tabs
free to save edits. The next content save also saves that editor's view.
If another tab has edited the board, panning or zooming offers **Refresh
group** to load the latest version. Local content edits still get the
recovery options below.
If a new pan or zoom pushes the board over the storage limit, the view
stays local. Atlas still tries to save your next content edit.

If you leave a canvas while a save is pending, Atlas keeps a temporary copy
of the unsaved layout in this tab when session storage is available. Reopening
the canvas resumes interrupted saves if the saved revision still matches.
Atlas clears the temporary copy after a successful save.

- If Atlas cannot check a tab for unsaved edits, restore storage access and
  choose **Retry** to open the board. If cleanup fails, keep the tab open
  and choose **Retry cleanup** in the group list. Forcing a reload while
  storage is blocked can bring back an old draft.
- If a save fails, **Retry save** checks which edits reached BB, even after
  reopening the canvas. It sends the latest edit. The tab keeps the most
  recent submission and up to 256 older fingerprints per pending revision.
  Fingerprints live in a separate tab storage entry so older readers can
  still open the draft. If storage fills up, the draft takes priority.
  If a late save falls outside that history, Atlas pauses for conflict review.
- **Reload saved layout** and **Save a copy** wait for BB to cancel any
  unconfirmed writes from this editor. Atlas also cancels a timed-out pan
  or zoom before retrying it. Other editors can still save. Cancellation
  cannot undo an edit that already reached storage. BB keeps a small
  cancellation record for each interrupted batch at the current revision.
  If BB can read a board but cannot confirm cancellation, you can still
  inspect and export your draft. Retry when writes are available again.
  An older backup stays paused for review, even after reopening. Atlas
  reserves space in tab backups for the ID needed to cancel a delayed save.
  If a group changed elsewhere or was deleted and no save is pending,
  Atlas can use that space for your edits.
  If a recovered backup has no save ID, Atlas warns you that a delayed
  save could still change the original group. Export your edits before
  leaving and check the original group again when connected.
- If **Create group** or **Save a copy** loses its reply, retry in the same
  form with the same name and layout. Atlas reuses the creation request.
  A rename or pan leaves the copy usable. If someone edited the copy,
  Atlas keeps your draft. Choose **Open existing copy** to inspect it, or
  cancel and choose **Save a copy** again to make a separate board.
  Atlas keeps the original draft until the destination opens with matching
  content. If the copy changes, disappears or fails to load on the way,
  choose **Return to draft** to recover your edits.
  A deleted board stays deleted. Opening a new form starts a separate creation.
  BB retains a small receipt for each request indefinitely, including a
  fingerprint and deletion status but no copy of the layout or name.
  Atlas cannot reconstruct receipts for boards deleted before this update.
- While autosave is paused, Atlas updates the tab's backup as you edit.
  If storage fills up or is blocked, the latest edits may exist only in
  memory. Choose **Export layout** before leaving, or free space and choose
  **Retry backup**. If you navigate away, the group list also offers
  **Retry backup** and **Reopen draft** for pending boards and project layouts.
  Atlas retries backups before unload. Browsers can suppress warnings, so
  closing or reloading the tab can still lose memory-only edits.
- BB stores up to 256 KiB per board, including its name, notes and drawings.
  If you reach that limit, choose **Export layout** to download a JSON backup
  before shortening notes or erasing strokes. Retry after reducing the size.
  The export includes thread references and note text. It contains no chat
  transcripts. Atlas does not currently import these files.
- If another tab saved a different layout, autosave pauses. **Save a copy**
  keeps your edits in a new named canvas. **Reload saved layout** discards
  your edits and opens the saved version.
- If someone else renamed the board, review the new name before choosing
  **Save name** again. Your proposed name stays in the form.
- Deletion waits for outstanding saves and checks the name and revision.
  If either changed, choose **Review saved group** before confirming again.
  If another tab deleted the group, **Save a copy** keeps your unsaved edits
  under a new name. You can reopen a pending draft from the old link in the
  same tab and BB account while the temporary copy exists.
- If Atlas cannot read a saved layout, choose **Retry** or **All groups**.
  Atlas leaves the original record untouched.

## Development

Use the BB CLI, Node.js and npm. See `package.json` for the BB and SDK versions.

```sh
npm ci
bb plugin types --check
npm run typecheck
npm test
npm run build
```

`npm test` includes the 62 acceptance checks from the
[consolidated audit](docs/ENGINEERING-AUDIT-CONSOLIDATED.md), 25
[retry probes](docs/ENGINEERING-AUDIT-fff8a43.md), 28
[delivery-order cases](docs/ENGINEERING-AUDIT-d4c2ec0.md), 34
[recovery and storage cases](docs/ENGINEERING-AUDIT-d29e83f.md), 12
[quota boundary cases](docs/ENGINEERING-AUDIT-9960407.md), 12
[paused draft cases](docs/ENGINEERING-AUDIT-b848727.md) and 16
[copy retry cases](docs/ENGINEERING-AUDIT-248cd7c.md). Run them independently
with `node --import tsx --test tests/audit/*.test.mjs`,
`node --import tsx --test tests/probes/*.test.mjs`,
`node --import tsx --test tests/probes/delivery-order.mjs`,
`node --import tsx --test tests/probes/recovery-storage.mjs`,
`node --import tsx --test tests/probes/quota-boundary.mjs`,
`node --import tsx --test tests/probes/paused-quota.mjs` and
`node --import tsx --test tests/probes/copy-identity.mjs`.

If `better-sqlite3` cannot compile on your machine, `npm ci --ignore-scripts`
works for the current frontend tests, typecheck and build. Tests that open
a plugin database will need the native module.

The build writes local artifacts to `dist/`. For a live preview, run
`bb plugin install .` once from this folder, then open Thread Atlas in BB.
Use `bb plugin dev` to rebuild and reload during development.

## Source

- `app.tsx` registers the canvas page and resolves group and legacy links.
- `components/projects.tsx` renders the group list and canvas toolbar.
- `components/thread-board.tsx` manages placement and the current card list.
  `hooks/use-board-history.ts` keeps each canvas's undo and redo stacks.
- `components/group-frame.tsx` renders group boundaries and controls.
  `lib/group-layout.ts` handles nesting, movement and group bounds.
  `lib/layout.ts` validates saved layouts for both storage paths.
- `hooks/use-card-controls.ts` handles pointer and keyboard gestures.
  `lib/card-layout.ts` calculates card bounds and placement.
- `components/canvas-viewport.tsx` handles canvas gestures and controls.
  `components/canvas-minimap.tsx` maps card and viewport bounds to the overview.
  `components/canvas-drawing.tsx` samples strokes and renders the drawing layer.
  `lib/viewport.ts` converts between world and screen coordinates.
- `components/canvas-search.tsx` finds placed groups, chats, tasks and notes.
  `hooks/use-card-thread.ts` resolves visible chat titles for cards and search.
  `hooks/use-thread-index.ts` indexes sidebar rows and reconciles them with
  individual thread lookups for the picker and minimap.
- `components/thread-picker.tsx` and `components/thread-card.tsx` render the
  searchable results and individual chats. `components/note-card.tsx`
  edits notes. All cards share `components/card-frame.tsx`.
- `components/task-card.tsx` links to the Tasks detail panel.
  `hooks/use-card-task.ts` uses the optional `getTaskByKey` RPC and
  invalidation tags from built-in Tasks 0.1.2. The method is callable
  but absent from RPC discovery, so Atlas validates responses at runtime.
- `tests/canvas.test.mjs`, `tests/board-regressions.test.mjs`,
  `tests/recovery.test.mjs`, `tests/storage-and-lookups.test.mjs` and
  `tests/draft-lifetime.test.mjs` use the shared
  BB fake host and frontend setup in `tests/fixtures/canvas.test.mjs`.
- `server.ts` validates and stores groups. `hooks/use-layout-save.ts` queues
  edits while a save is in flight. `lib/layout-recovery.ts` checks unfinished
  saves against the current group record. `lib/named-backup.ts` manages
  tab checkpoints, pending writes and cleanup for named groups.
- `hooks/use-legacy-layout.ts` handles tab-local project layouts and their
  in-memory drafts.
- `lib/draft-guard.ts` coordinates pending backups across route changes.
  `components/pending-backups.tsx` shows recovery actions in the group list.
- `components/ui/`, `hooks/` and `lib/` contain the UI sources from the BB starter.
- `PLUGIN_OVERVIEW.md` supplies the description for the plugin detail page.

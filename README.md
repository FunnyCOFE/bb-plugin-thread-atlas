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
show only that project's threads.

## Add and remove threads

Search **Threads** by title or ID. Results are grouped by project, with
recent threads first. Use **Load more archived threads** to include older
pages in the search.

- Click a result or press Enter in search to add the first match. Use the
  arrow keys to reach another result, then press Enter or Space.
- Drag a picker row onto the canvas to place the card at the pointer.
  BB's public SDK does not expose sidebar drops to plugin canvases.
- Choose a checked result again to reveal its card at the original position.
- Select a card's title to open the original BB thread. The **×** removes only the
  card. Unavailable threads leave a removable placeholder with their ID.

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

If you leave a canvas while a save is pending, Atlas keeps a temporary copy
of the unsaved layout in this tab when session storage is available. Reopening
the canvas resumes interrupted saves if the saved revision still matches.
Atlas clears the temporary copy after a successful save.

- If a save fails, **Retry save** sends your latest edits.
- If another tab saved a different layout, autosave pauses. **Save a copy**
  keeps your edits in a new named canvas. **Reload saved layout** discards
  your edits and opens the saved version.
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
- `components/thread-picker.tsx` and `components/thread-card.tsx` render the
  searchable results and individual chats. `components/note-card.tsx`
  edits notes. All cards share `components/card-frame.tsx`.
- `components/task-card.tsx` links to the Tasks detail panel.
  `hooks/use-card-task.ts` uses the optional `getTaskByKey` RPC and
  invalidation tags from built-in Tasks 0.1.2. The method is callable
  but absent from RPC discovery, so Atlas validates responses at runtime.
- `tests/canvas.test.mjs` exercises the page with BB’s frontend test harness.
- `server.ts` validates and stores groups. `hooks/use-layout-save.ts` queues
  edits while a save is in flight. `lib/layout-recovery.ts` checks unfinished
  saves against the current group record.
- `components/ui/`, `hooks/` and `lib/` contain the UI sources from the BB starter.
- `PLUGIN_OVERVIEW.md` supplies the description for the plugin detail page.

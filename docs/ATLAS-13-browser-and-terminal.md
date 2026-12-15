# Can Thread Atlas embed BB's Browser and Terminal?

**Neither native view can be embedded in a canvas card.** On BB 0.52.0
with Plugin SDK 0.6.255 (checked 2026-12-15), the public
`@get-bb/plugin-sdk/app` exports include `ThreadChat` but no Browser,
Terminal or App panel renderer. BB manages multiple live tabs and shells
and controls where their UI appears.

Keep the core canvas unchanged. Use BB's existing right panel. A custom
terminal emulator backed by the session API would be a separate project.
Revisit native cards if BB publishes a component with an explicit target,
per-instance identity and a documented unmount contract.

## Use the board and a tool together

1. Keep the group open at `/plugins/thread-atlas/canvas/<groupId>`. Reveal
   BB's right panel and select an existing tab, or use **New tab** and
   choose **Browser** or **Terminal**. BB provides this panel on plugin
   pages as described in the [BB changelog](https://getbb.app/changelog).
2. In Browser, enter the URL. In Terminal, check the machine and working
   directory before running a command. A group can span projects. Selecting
   a card does not assign that thread's checkout to a page terminal.
   For a thread-specific tool, open the original thread in a split and
   use its panel where splits are available.
3. Switch tools with BB's tab strip. Hide the panel to regain board space.
   Closing a **terminal tab** ends its session. Keep it open for a running
   process. Close a Browser tab when finished with that page.

### What a future board shortcut could do

During render, get `const navigate = useBbNavigate()` and
`const panel = experimental_useAppPanel()`. In event handlers use these
objects to act on the current surface.

- Use `navigate.toThread(threadId, { split: true })` for the thread's own
  panel. BB may replace a pane at the split limit or navigate in place
  where splits are unavailable.
- Read `experimental_usePanelTabs()` in a component or `ctx.panel.getTabs()`
  in an action. Each surface has its own list. Terminal details include
  `terminalId`. Browser details include the URL, which can repeat across tabs.
- Use `panel.selectTab(key)` to reveal an existing tab.
  Refresh the list on a stale key or a declined request. Keys last only while
  open. Never persist them in layouts or equate them with native tab IDs.
  `openTab` and `toggleTab` target the plugin's registered tabs.
- `close()` hides the panel. `closeTab(key)` acts like the tab's close button
  and can return false. Reserve it for explicit user action. Zoom, viewport
  culling, switching groups and removing cards must leave user resources alone.

## Terminal

**Choose a scope.** Use `useSdk().terminals` in the frontend or
`bb.sdk.terminals` on the server. `list({ scope })` finds sessions.
`create({ scope, cols, rows })` returns a session with an `id`. A project ID
alone is insufficient. Choose the intended worktree or machine explicitly.

| Scope | Target |
| --- | --- |
| `{ kind: "environment", environmentId }` | The selected environment, independent of a thread. |
| `{ kind: "thread", threadId }` | The thread's running environment or its sole linked environment. On create, add `environmentId` to choose a running or linked environment. Required when there is no running environment and several are linked. |
| `{ kind: "host_path", hostId, cwd }` | The chosen host and directory. Creation requires a path or `null` for the default. Listing can omit `cwd`. |

**Show and isolate.** Pass the returned ID to
`await navigate.experimental_openTerminal({ terminalId: session.id })`.
BB adds or selects the tab. A plugin page
accepts any live session, a thread only its own, and New thread only its
current scope. Handle `false` for unavailable panels and missing or exited
sessions. Separate shells need distinct IDs. Reusing an ID shares the PTY,
including input and size. Shells in one environment still share files.

**Lifecycle.** `get`, `input`, `output`, `resize` and `rename` target
`terminalId`. `restart` replaces the ID with a fresh shell. Stop reads when
detaching. For an unused session created by the plugin, e.g. after a failed
handoff, `close({ terminalId, mode: "if-clean" })` declines after user input.
Use `"force"` only for an intentional termination.

## Browser

**Open a URL.** `navigate.openUrl(url)` or `UrlLink` follows the
client's browser preference, which may be external. A true return from
`openUrl` means handled. It gives no tab ID or guarantee of an in-app tab.
For a specific existing panel tab use its live key.

**Choose the owner.** For native desktop automation, use
`useSdk().experimental_desktopBrowsers` or `bb.sdk.experimental_desktopBrowsers`.
Call `listInstances({ hostId })` on the chosen **desktop** host, which may
differ from the checkout host. Select a window and use
`{ hostId, instanceId, generation, threadId }` for `listTabs` and `createTab`.
There is no project or environment selector. A thread owns its own tabs.
On plugin pages the `threadId` supplied to
`app.slots.experimental_browserToolbarAction` is an opaque panel owner.
Use it with the supplied `tabId`. Never derive it from a group, card or
panel tab key. The toolbar slot adds controls to BB's Browser.

**Isolation and disposal.** `createTab` accepts a URL and `hidden` or
`reveal` presentation. Address tabs by scope plus `tabId`. Refresh the
window selection after reconnection. Tabs have separate navigation but
share the BB profile and signed-in cookies. `revealTab` respects focus.
`captureTab` returns a snapshot. Neither supplies a live canvas view.
Dispose `subscribe` with its returned `.dispose()`. For exclusive automation
with `acquireControl` and `openConnection`, disconnect and `releaseControl`
when finished. Releasing a lease leaves tabs open. Use the desktop API's
`closeTab` only for owned disposable tabs or an explicit close request.

## Local checks and limits

| Check | Observation |
| --- | --- |
| `bb plugin types --check` and app export inspection | Host and pin matched. Checked public components, `BbNavigate`, `ExperimentalPanelController`, `TerminalsArea`, `ExperimentalDesktopBrowsersArea` and toolbar props in the installed SDK's `bundled-types/bb-plugin-sdk-app.d.ts`. |
| Live `bb terminal` in the task environment | Created two 80×24 shells. Resized A to 97×31 and listed both. B stayed 80×24 and remained running after closing A. Closed B with `--if-clean` as well. Zero active test sessions remained. |
| Live `bb browser` on one connected desktop window | Created two hidden `about:blank` tabs under the task thread. Listed distinct IDs, closed A, verified only B survived among the pair, closed B and verified both were gone. No other tabs were touched. |
| SDK `testing/app` with jsdom | Seeded Browser and Terminal via `renderSlot`. Verified tab selection, panel hide, terminal handoff and URL request logs, including simulated stale-key and expired-terminal declines. |

The CLI checks exercised real resources in one environment and one thread.
The harness used simulated panel responses. It did not verify the desktop
layout visually or exercise a plugin-page browser owner. No duplicate panel
was mounted and no BB internals were changed.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { JSDOM } from "jsdom";
import { createElement, useEffect } from "react";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin, { contract } from "../server.ts";

const { window } = new JSDOM("", { url: "https://bb.example/" });
// jsdom has no DragEvent. Preserve the pointer coordinates on test drops.
window.DragEvent = window.MouseEvent;
// jsdom exposes the dialog element but not its modal lifecycle.
window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
window.HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
// jsdom has no layout. Give the viewport a measurable area before first paint.
const rect = window.HTMLElement.prototype.getBoundingClientRect;
const canvasSize = { width: 2000, height: 1500 };
window.HTMLElement.prototype.getBoundingClientRect = function () {
  return this.getAttribute("aria-label") === "Thread canvas"
    ? { left: 0, top: 0, ...canvasSize }
    : rect.call(this);
};
window.PointerEvent = class extends window.MouseEvent {
  constructor(type, options) {
    super(type, options);
    this.pointerId = options.pointerId ?? 1;
  }
};
Object.assign(globalThis, {
  window,
  document: window.document,
  location: window.location,
});
const { act, cleanup, fireEvent, within, waitFor } =
  await import("@testing-library/react");
const { loadPluginApp, renderSlot } =
  await import("@get-bb/plugin-sdk/testing/app");
const app = await loadPluginApp(() => import("../app.tsx"));
const panel = app.navPanels[0];
let host, rpc;
beforeEach(() => {
  host = createFakePluginHost({ pluginId: "thread-atlas" });
  plugin(host.bb);
  rpc = Object.fromEntries(
    Object.keys(contract).map((method) => [
      method,
      (input) => host.harness.behavior.callRpc(method, input),
    ]),
  );
});
afterEach(async () => {
  cleanup();
  window.sessionStorage.clear();
  await host.harness.lifecycle.dispose();
});

const alpha = { id: "proj_a", name: "Alpha" };
const beta = { id: "proj_b", name: "Beta" };
const projects = [alpha, beta];
const threads = projects.map(({ id, name }) => ({
  id: "thread_" + id,
  projectId: id,
  href: "/thread/" + id,
  displayTitle: name + " thread",
  updatedAt: 123,
}));

function render(subPath, overrides = {}, threadStates = {}) {
  return renderSlot(
    panel,
    { subPath },
    {
      pluginId: "thread-atlas",
      rpc,
      openUrl: () => true,
      threads: {
        ...Object.fromEntries(
          (overrides.threads ?? threads).map((row) => [
            row.id,
            {
              status: "ready",
              thread: {
                ...row,
                visibility: row.isHidden ? "hidden" : "visible",
                archivedAt: row.isArchived ? 123 : null,
              },
            },
          ]),
        ),
        ...threadStates,
      },
      sidebarThreads: { projects, threads, ...overrides },
    },
  );
}

function route(slot, subPath) {
  slot.lifecycle.rerender(createElement(panel.component, { subPath }));
}

async function createGroup(slot, name) {
  fireEvent.click(slot.getByText("New group"));
  return createGroupFromForm(slot, name);
}

async function createGroupFromForm(slot, name) {
  const count = slot.inspection.navigateCalls.length;
  fireEvent.change(slot.getByLabelText("Group name"), {
    target: { value: name },
  });
  fireEvent.click(slot.getByText("Create group"));
  await waitFor(() =>
    assert.equal(slot.inspection.navigateCalls.length, count + 1),
  );
  const { method, path, options } = slot.inspection.navigateCalls.at(-1);
  assert.equal(method, "toPluginPanel");
  assert.equal(path, "canvas");
  route(slot, options.subPath);
  await slot.findByRole("heading", { name });
  return options.subPath;
}

test("create without projects, rename, search and reopen by stable copied link", async () => {
  const slot = render("", { projects: [], threads: [] });
  const id = await createGroup(slot, "Launch");
  fireEvent.click(slot.getByText("Copy link"));
  await slot.findByText("Copied");
  const [{ text }] = slot.inspection.experimental_clipboardWrites;
  assert.equal(text, "https://bb.example/plugins/thread-atlas/canvas/" + id);
  fireEvent.click(slot.getByText("Rename"));
  fireEvent.change(slot.getByLabelText("Group name"), {
    target: { value: "Release" },
  });
  fireEvent.click(slot.getByText("Save name"));
  await slot.findByRole("heading", { name: "Release" });
  fireEvent.click(slot.getByLabelText("All groups"));
  assert.equal(slot.inspection.navigateCalls.at(-1).options.subPath, "");
  route(slot, "");
  const other = await createGroup(slot, "Other");
  assert.notEqual(other, id);
  route(slot, "");
  await slot.findByText("Other");
  fireEvent.change(slot.getByLabelText("Search groups"), {
    target: { value: " rEleA " },
  });
  assert.equal(slot.queryByText("Other"), null);
  fireEvent.click(slot.getByRole("button", { name: "Release" }));
  assert.equal(slot.inspection.navigateCalls.at(-1).options.subPath, id);
  slot.lifecycle.unmount();
  const reopened = render(new URL(text).pathname.split("/").at(-1));
  await reopened.findByRole("heading", { name: "Release" });
  assert.ok(reopened.getByLabelText("Add Beta thread"));
});

test("old project links preserve the tab layout across a project rename", (t) => {
  const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
  const sidebar = sdk.experimental_useSidebarThreads;
  t.mock.method(sdk, "experimental_useSidebarThreads", (options) => {
    const feed = sidebar(options);
    return options.experimental_projectFilter && options.experimental_lifecycles
      ? { ...feed, projects: [] }
      : feed;
  });
  const key = "thread-atlas:cards:proj_a";
  const data = JSON.stringify([{ id: threads[0].id, x: -40, y: 205 }]);
  window.sessionStorage.setItem(key, data);
  const slot = render("proj%5Fa", {
    projects: [beta, { ...alpha, name: beta.name }],
  });
  const card = slot.getByRole("article");
  assert.equal(card.style.left, "-40px");
  assert.equal(card.style.top, "205px");
  assert.ok(within(card).getByText("Beta · proj_a"));
  assert.equal(slot.queryByLabelText("Add Beta thread"), null);
  assert.equal(slot.queryByText("Beta thread"), null);
  assert.equal(window.sessionStorage.getItem(key), data);
});

test("legacy flat cards can be grouped, reopened and ungrouped in the same tab", () => {
  const key = "thread-atlas:cards:proj_a";
  const cards = [{ id: threads[0].id, x: -40, y: 205 }];
  window.sessionStorage.setItem(key, JSON.stringify(cards));
  const slot = render(alpha.id);
  fireEvent.click(slot.getByLabelText("Select Alpha thread for grouping"));
  nameFrame(slot, slot.getByText("Group selected (1)"), "Local");
  slot.lifecycle.unmount();
  const next = render(alpha.id);
  const card = next.getByRole("article");
  assert.equal(card.getAttribute("aria-description"), "Inside Local");
  fireEvent.click(next.getByLabelText("Ungroup Local"));
  assert.deepEqual(JSON.parse(window.sessionStorage.getItem(key)), cards);
  assert.deepEqual(next.inspection.rpcCalls, []);
});

test("manual copy fallback belongs only to the project that requested it", async () => {
  const slot = renderSlot(
    panel,
    { subPath: alpha.id },
    {
      sidebarThreads: { projects, threads },
      experimental_copyToClipboard: async () => false,
    },
  );
  fireEvent.click(slot.getByText("Copy link"));
  const field = await slot.findByLabelText("Canvas link");
  assert.equal(
    field.value,
    "https://bb.example/plugins/test-plugin/canvas/proj_a",
  );
  slot.lifecycle.rerender(createElement(panel.component, { subPath: beta.id }));
  assert.equal(slot.queryByLabelText("Canvas link"), null);
});

for (const path of ["proj_a", "Beta", "proj_b/extra", "%zz"]) {
  test(`unavailable or invalid path ${path} hides cached cards and offers the picker`, () => {
    const slot = render(path, { projects: [beta] });
    assert.ok(
      slot.getByText(
        path.includes("/") || path.includes("%")
          ? "Group unavailable"
          : "Project unavailable",
      ),
    );
    assert.equal(slot.queryByRole("link"), null);
    fireEvent.click(slot.getByRole("button", { name: "All groups" }));
    assert.deepEqual(slot.inspection.navigateCalls, [
      { method: "toPluginPanel", path: "canvas", options: { subPath: "" } },
    ]);
  });
}

test("loading, error, empty list and empty board do not show stale cards", () => {
  for (const [options, message] of [
    [{ status: "loading" }, "Loading projects…"],
    [{ status: "error" }, "Couldn’t load projects"],
    [{ projects: [] }, "Project unavailable"],
    [{ threads: [threads[1]] }, "No visible threads."],
  ]) {
    const slot = render("proj%5Fa", options);
    assert.ok(slot.getByText(message));
    assert.equal(slot.queryByRole("link"), null);
    slot.lifecycle.unmount();
  }
});

test("search reaches older results by title or ID and skips foreign and hidden threads", () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({
    ...threads[0],
    id: "thr_" + i,
    displayTitle: "Result " + i,
    updatedAt: i,
  }));
  const slot = render(alpha.id, {
    threads: [
      ...rows,
      ...threads,
      { ...rows[0], id: "hidden", displayTitle: "Internal", isHidden: true },
    ],
  });
  const search = slot.getByRole("searchbox");
  assert.equal(slot.queryByText("Result 0"), null);
  fireEvent.click(slot.getByText("Show more threads"));
  assert.ok(slot.getByText("Result 0"));
  assert.equal(slot.queryByText("Internal"), null);
  assert.equal(slot.queryByText("Beta thread"), null);
  fireEvent.change(search, { target: { value: "bad match" } });
  assert.ok(slot.getByText("No matching threads."));
  fireEvent.change(search, { target: { value: " THR_0 " } });
  fireEvent.keyDown(search, { key: "Enter", isComposing: true });
  assert.equal(slot.queryByRole("article"), null);
  fireEvent.keyDown(search, { key: "Enter" });
  assert.equal(
    slot.getByRole("article").getAttribute("aria-label"),
    "Result 0",
  );
  fireEvent.change(search, { target: { value: "rEsULt 2" } });
  fireEvent.keyDown(search, { key: "ArrowDown" });
  assert.equal(
    document.activeElement.getAttribute("aria-label"),
    "Add Result 29",
  );
  fireEvent.keyDown(document.activeElement, { key: "ArrowDown" });
  assert.equal(
    document.activeElement.getAttribute("aria-label"),
    "Add Result 28",
  );
  fireEvent.keyDown(document.activeElement, { key: "Escape" });
  assert.equal(document.activeElement, search);
});

test("search across projects and run two independent BB chats through reveal and removal", async () => {
  const slot = render("", {
    threads: [
      ...threads,
      { ...threads[0], id: "hidden", displayTitle: "Internal", isHidden: true },
      {
        ...threads[0],
        id: "foreign",
        projectId: "unknown",
        displayTitle: "Unknown",
      },
    ],
  });
  const id = await createGroup(slot, "Both");
  for (const project of projects) {
    const section = slot.getByRole("region", { name: project.name });
    assert.ok(
      within(section).getByLabelText("Add " + project.name + " thread"),
    );
  }
  assert.equal(slot.queryByText("Internal"), null);
  assert.equal(slot.queryByText("Unknown"), null);
  const search = slot.getByLabelText("Search threads");
  fireEvent.keyDown(search, { key: "ArrowDown" });
  fireEvent.keyDown(document.activeElement, { key: "ArrowDown" });
  assert.equal(document.activeElement, slot.getByLabelText("Add Beta thread"));
  const canvas = slot.getByLabelText("Thread canvas");
  canvas.getBoundingClientRect = () => ({ width: 800, height: 650 });
  const chats = threads.map(({ id, displayTitle, href }, i) => {
    fireEvent.change(search, {
      target: { value: i ? id.toUpperCase() : displayTitle },
    });
    fireEvent.click(slot.getByRole("button", { name: "Add " + displayTitle }));
    const card = slot.getByRole("article", { name: displayTitle });
    assert.ok(within(card).getByText(projects[i].name));
    const chat = within(card).getByTestId("bb-thread-chat");
    assert.equal(chat.dataset.threadId, id);
    assert.equal(chat.dataset.variant, "compact");
    assert.equal(chat.dataset.layout, "contained");
    assert.equal(chat.dataset.permissionPolicy, "inherit");
    assert.equal(chat.closest("a"), null);
    assert.equal(within(card).getByRole("link").getAttribute("href"), href);
    return chat;
  });
  fireEvent.change(search, { target: { value: "" } });
  const [first, other] = slot.getAllByRole("article");
  assert.equal(first.style.top, other.style.top);
  assert.ok(
    parseFloat(first.style.left) + parseFloat(first.style.width) <=
      parseFloat(other.style.left),
  );
  fireEvent.click(slot.getByRole("button", { name: "Reveal Alpha thread" }));
  assert.deepEqual(slot.getAllByTestId("bb-thread-chat"), chats);
  assert.ok(Number(first.style.zIndex) > Number(other.style.zIndex));
  fireEvent.click(slot.getByLabelText("Remove Beta thread from canvas"));
  assert.equal(slot.getByTestId("bb-thread-chat"), chats[0]);
  slot.lifecycle.unmount();
  const restored = render(id);
  assert.equal(
    (await restored.findByTestId("bb-thread-chat")).dataset.threadId,
    threads[0].id,
  );
  assert.ok(restored.getByLabelText("Add Beta thread"));
  assert.deepEqual(host.harness.inspection.sdk.calls, []);
});

test("notes reopen as literal text beside chats and deletion stays on one board", async (t) => {
  const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
  const lookup = t.mock.method(sdk, "experimental_useThread");
  const slot = render("");
  const id = await createGroup(slot, "Ideas");
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  const chat = slot.getByTestId("bb-thread-chat");
  const draft = chat.appendChild(document.createElement("textarea"));
  draft.value = "unsent";
  fireEvent.click(slot.getByText("New note"));
  const editor = slot.getByRole("textbox", { name: "Note text" });
  assert.ok(document.activeElement === editor);
  const note = editor.closest("article");
  const [x, y, width, height] = geometry(note);
  assert.ok(x > width);
  const text = "  **literal**\n\n<b>markup</b> & [link](https://example.com)  \n";
  fireEvent.change(editor, { target: { value: "draft" } });
  fireEvent.keyDown(editor, { key: "Enter" });
  fireEvent.change(editor, { target: { value: text } });
  fireEvent.keyDown(editor, { key: "ArrowRight" });
  assert.deepEqual(geometry(note), [x, y, width, height]);
  fireEvent.click(slot.getByLabelText("Zoom out"));
  dragHandle(slot, "Note", [600, 240], [640, 320]);
  const resize = capture(slot.getByLabelText("Resize Note"));
  fireEvent.pointerDown(resize, { clientX: 900, clientY: 700 });
  fireEvent.pointerUp(resize, { clientX: 980, clientY: 660 });
  const expected = [x + 50, y + 100, width + 100, height - 50];
  assert.deepEqual(geometry(note), expected);
  fireEvent.click(slot.getByLabelText("Reveal Alpha thread"));
  act(() => editor.focus());
  assert.equal(note.style.zIndex, "1");
  assert.ok(draft.isConnected && draft.value === "unsent");
  assert.equal(slot.getByTestId("bb-thread-chat"), chat);
  slot.lifecycle.unmount();
  await waitFor(() => assert.equal(window.sessionStorage.length, 0));
  host = await host.harness.lifecycle.reload(plugin);
  const { layout } = await rpc.getGroup({ id });
  assert.equal(layout.cards[1].kind, "note");
  assert.equal(layout.cards[1].text, text);
  assert.deepEqual(layout.cards[0], { id: threads[0].id, x: 16, y: 16 });
  // Save a copy deliberately reuses the same note ID on a different board.
  const copy = await rpc.createGroup({ name: "Copy", layout });
  const next = render(id);
  const restored = await next.findByLabelText("Note text");
  assert.equal(restored.value, text);
  assert.deepEqual(geometry(restored.closest("article")), expected);
  assert.ok(next.getByText("80%"));
  const { dialog, input } = searchCanvas(next, "Markup");
  assert.ok(dialog.getByText(/<b>markup<\/b>/));
  assert.equal(dialog.queryByRole("link"), null);
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.click(next.getByLabelText("Remove Note from canvas"));
  fireEvent.click(next.getByText("Cancel"));
  assert.equal(restored.value, text);
  fireEvent.click(next.getByLabelText("Remove Note from canvas"));
  fireEvent.click(next.getByText("Delete note"));
  assert.equal(next.queryByLabelText("Note text"), null);
  await waitFor(async () =>
    assert.deepEqual((await rpc.getGroup({ id })).layout.cards, [
      layout.cards[0],
    ]),
  );
  assert.deepEqual((await rpc.getGroup({ id: copy.id })).layout, layout);
  route(next, copy.id);
  assert.equal((await next.findByLabelText("Note text")).value, text);
  assert.deepEqual(
    new Set(lookup.mock.calls.map((call) => call.arguments[0])),
    new Set([threads[0].id]),
  );
  assert.deepEqual(host.harness.inspection.sdk.calls, []);
});

function pinTask(slot, value) {
  fireEvent.click(slot.getByText("Pin task"));
  const field = slot.getByLabelText("Task key or link");
  assert.equal(document.activeElement, field);
  fireEvent.change(field, { target: { value } });
  fireEvent.click(slot.getByText("Pin task"));
}

const task = {
  id: "01M9V2A6N7MPP6BW38DVDPQCFR",
  projectId: "01M9V2719MXS075KADACCC0G45",
  key: "TEST-42",
  title: "Plan the release",
  status: "in_progress",
  description: "Never save this",
};
const taskUrl = "/plugins/tasks/tasks/task/TEST-42";

// BB's query cache schedules five-minute eviction timers in jsdom, even
// after the slot unmounts. Let Node exit when only these timers remain.
function unrefCacheTimers(t) {
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn, delay, ...args) => {
    const timer = schedule(fn, delay, ...args);
    if (delay === 300_000) timer.unref();
    return timer;
  });
}

test("pins reopen by key, refresh from Tasks and unpin without writing to Tasks", async (t) => {
  unrefCacheTimers(t);
  let current = task;
  rpc.getTaskByKey = ({ taskKey }) => {
    assert.equal(taskKey, task.key);
    return { task: current };
  };
  const slot = render("");
  const id = await createGroup(slot, "Tasks");
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  pinTask(slot, " test-42 ");
  const card = (await slot.findByText(task.title)).closest("article");
  assert.ok(within(card).getByText("in progress"));
  fireEvent.keyDown(slot.getByLabelText("Move Task TEST-42"), {
    key: "ArrowRight",
  });
  fireEvent.keyDown(slot.getByLabelText("Resize Task TEST-42"), {
    key: "ArrowDown",
  });
  const [x, y, width, height] = geometry(card);
  assert.equal(height, 368);
  pinTask(slot, location.origin + taskUrl);
  assert.equal(slot.getAllByRole("article").length, 2);
  assert.deepEqual(geometry(card), [x, y, width, height]);
  slot.lifecycle.unmount();
  await waitFor(() => assert.equal(window.sessionStorage.length, 0));
  host = await host.harness.lifecycle.reload(plugin);
  const { layout, revision } = await rpc.getGroup({ id });
  assert.deepEqual(layout.cards[1], {
    id: task.key,
    kind: "task",
    x,
    y,
    size: { width, height },
  });
  current = { ...task, status: "in_review" };
  const next = render(id);
  const restored = (await next.findByText("in review")).closest("article");
  assert.deepEqual(geometry(restored), [x, y, width, height]);
  const link = within(restored).getByRole("link", {
    name: "Open TEST-42 in Tasks",
  });
  assert.equal(link.getAttribute("href"), taskUrl);
  fireEvent.click(link);
  assert.deepEqual(next.inspection.navigateCalls.at(-1), {
    method: "openUrl",
    url: taskUrl,
  });
  current = { ...task, title: "Ship today", status: "done" };
  await next.behavior.experimental_invalidateRpc([`task:${task.id}`], "tasks");
  await next.findByText("done");
  assert.ok(next.getByText(current.title));
  assert.equal((await rpc.getGroup({ id })).revision, revision);
  const { dialog, input } = searchCanvas(next, "ship");
  assert.ok(dialog.getByText("TEST-42 · Ship today"));
  fireEvent.keyDown(input, { key: "Escape" });
  fireEvent.click(next.getByLabelText("Remove Task TEST-42 from canvas"));
  assert.equal(
    next.queryByRole("link", { name: "Open TEST-42 in Tasks" }),
    null,
  );
  await waitFor(async () =>
    assert.deepEqual((await rpc.getGroup({ id })).layout.cards, [
      layout.cards[0],
    ]),
  );
  assert.deepEqual(
    new Set(next.inspection.rpcCalls.map(({ method }) => method)),
    new Set(["getGroup", "getTaskByKey", "saveLayout"]),
  );
  assert.deepEqual(next.inspection.sdkCalls, []);
});

test("two task cards share a row when their actual widths fit", async (t) => {
  unrefCacheTimers(t);
  rpc.getTaskByKey = () => ({ task: null });
  const slot = render(alpha.id);
  const canvas = slot.getByLabelText("Thread canvas");
  canvas.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 704,
    height: 534,
  });
  pinTask(slot, "TEST-1");
  pinTask(slot, "TEST-2");
  assert.deepEqual(slot.getAllByRole("article").map(geometry), [
    [16, 16, 320, 360],
    [352, 16, 320, 360],
  ]);
  slot.lifecycle.unmount();
});

test("missing and disabled Tasks keep a removable link and never mount a chat", async (t) => {
  unrefCacheTimers(t);
  rpc.getTaskByKey = () => ({ task: null });
  const slot = render(alpha.id);
  pinTask(slot, "https://other.example" + taskUrl);
  assert.ok(slot.getByText("Pin task").disabled);
  fireEvent.keyDown(slot.getByLabelText("Task key or link"), { key: "Escape" });
  assert.deepEqual(slot.inspection.rpcCalls, []);
  pinTask(slot, task.key);
  await slot.findByText("Task not found");
  assert.equal(slot.getByRole("link").getAttribute("href"), taskUrl);
  slot.lifecycle.unmount();

  rpc.getTaskByKey = () => {
    throw new Error("plugin_not_running");
  };
  const next = render(alpha.id);
  await next.findByText("Task details unavailable");
  assert.equal(next.getByRole("link").getAttribute("href"), taskUrl);
  assert.equal(next.queryByTestId("bb-thread-chat"), null);
  rpc.getTaskByKey = () => ({ task });
  fireEvent.click(next.getByText("Retry"));
  await next.findByText(task.title);
  rpc.getTaskByKey = () => {
    throw new Error("plugin_not_running");
  };
  await next.behavior.experimental_invalidateRpc(null, "tasks");
  await next.findByText("Task details unavailable");
  assert.equal(next.queryByText(task.title), null);
  rpc.getTaskByKey = () => ({ task: { ...task, title: {} } });
  fireEvent.click(next.getByText("Retry"));
  await next.findByText("Task details unavailable");
  assert.equal(next.queryByText(task.title), null);
  fireEvent.click(next.getByLabelText("Add Alpha thread"));
  fireEvent.click(next.getByLabelText("Remove Task TEST-42 from canvas"));
  assert.equal(next.getAllByRole("article").length, 1);
  assert.ok(next.getByTestId("bb-thread-chat"));
  fireEvent.click(next.getByText("Undo"));
  assert.equal(
    next.getByLabelText("Open TEST-42 in Tasks").getAttribute("href"),
    taskUrl,
  );
  next.lifecycle.unmount();
});

test("legacy project notes survive grouping, ungrouping and a tab reopen", () => {
  const slot = render(alpha.id, { threads: [] });
  fireEvent.click(slot.getByText("New note"));
  fireEvent.change(slot.getByLabelText("Note text"), {
    target: { value: "First\nSecond" },
  });
  fireEvent.click(slot.getByLabelText("Select Note for grouping"));
  nameFrame(slot, slot.getByText("Group selected (1)"), "Plan");
  const before = geometry(slot.getByRole("article"));
  fireEvent.keyDown(slot.getByLabelText("Move group Plan"), {
    key: "ArrowRight",
  });
  before[0] += 8;
  assert.deepEqual(geometry(slot.getByRole("article")), before);
  route(slot, beta.id);
  assert.equal(slot.queryByLabelText("Note text"), null);
  route(slot, alpha.id);
  assert.equal(
    slot.getByRole("article").getAttribute("aria-description"),
    "Inside Plan",
  );
  fireEvent.click(slot.getByLabelText("Ungroup Plan"));
  fireEvent.click(slot.getByLabelText("Zoom out"));
  slot.lifecycle.unmount();
  const next = render(alpha.id);
  assert.equal(next.getByLabelText("Note text").value, "First\nSecond");
  assert.deepEqual(geometry(next.getByRole("article")), before);
  assert.ok(next.getByText("80%"));
  assert.equal(next.queryByTestId("bb-thread-chat"), null);
  assert.deepEqual(next.inspection.rpcCalls, []);
});

test("drop uses world coordinates after pan and zoom, and duplicate additions reveal the original", () => {
  const second = { ...threads[0], id: "other", displayTitle: "Other" };
  const slot = render(alpha.id, { threads: [...threads, second] });
  const canvas = slot.getByLabelText("Thread canvas");
  canvas.getBoundingClientRect = () => ({
    left: 140,
    top: 50,
    width: 800,
    height: 700,
  });
  fireEvent.wheel(canvas, { deltaX: -300, deltaY: 100 });
  fireEvent.click(slot.getByLabelText("Zoom in"));
  const data = new Map();
  const dataTransfer = {
    setData: (key, value) => data.set(key, value),
    getData: (key) => data.get(key),
    get types() {
      return [...data.keys()];
    },
  };
  const drop = (clientX, clientY) =>
    fireEvent.drop(canvas, { dataTransfer, clientX, clientY });
  const row = slot.getByRole("button", { name: "Add Alpha thread" });
  fireEvent.dragStart(row, { dataTransfer });
  assert.equal(fireEvent.dragOver(canvas, { dataTransfer }), false);
  drop(300, 240);
  const card = slot.getByRole("article");
  assert.equal(card.style.left, "-92px");
  assert.equal(card.style.top, "322px");
  assert.equal(document.activeElement, card);
  const world = card.parentElement;
  assert.equal(world.style.transform, "translate(275px, -212.5px) scale(1.25)");
  fireEvent.click(slot.getByRole("button", { name: "Add Other" }));
  assert.notEqual(document.activeElement, card);
  fireEvent.dragStart(row, { dataTransfer });
  drop(170, 80);
  assert.ok(
    document.activeElement ===
      slot.getByRole("article", { name: "Alpha thread" }),
  );
  fireEvent.wheel(canvas, { deltaX: 5000, deltaY: 9000 });
  assert.equal(slot.queryByRole("article"), null);
  fireEvent.click(row);
  assert.equal(world.style.transform, "translate(131px, -386.5px) scale(1.25)");
  const revealed = slot.getByRole("article", { name: "Alpha thread" });
  assert.ok(document.activeElement === revealed);
  assert.equal(slot.getAllByRole("article").length, 2);
  assert.equal(revealed.style.zIndex, "1");
  assert.equal(revealed.style.left, "-92px");
  assert.equal(revealed.style.top, "322px");
  fireEvent.click(slot.getByLabelText("Remove Alpha thread from canvas"));
  drop(250, 140); // A stale transfer without a new picker drag is ignored.
  assert.equal(slot.getAllByRole("article").length, 1);
  assert.ok(slot.getByRole("button", { name: "Add Alpha thread" }));
  assert.deepEqual(slot.inspection.rpcCalls, []);
  assert.deepEqual(slot.inspection.navigateCalls, []);
});

test("background drag, wheel and pinch use viewport pixels and leave chat input alone", () => {
  const slot = render(alpha.id);
  const canvas = slot.getByLabelText("Thread canvas");
  canvas.getBoundingClientRect = () => ({
    left: 80,
    top: 50,
    width: 800,
    height: 700,
  });
  const world = canvas.lastElementChild;
  capture(canvas);
  fireEvent.pointerDown(canvas, { clientX: 100, clientY: 100 });
  assert.equal(canvas.hasPointerCapture(1), true);
  fireEvent.pointerMove(canvas, { clientX: 140, clientY: 70 });
  fireEvent.lostPointerCapture(canvas);
  fireEvent.pointerMove(canvas, { clientX: 900, clientY: 120 });
  assert.equal(world.style.transform, "translate(40px, -30px) scale(1)");
  assert.equal(
    fireEvent.wheel(canvas, { deltaX: 1, deltaY: -2, deltaMode: 1 }),
    false,
  );
  assert.equal(world.style.transform, "translate(24px, 2px) scale(1)");
  const pinch = { clientX: 200, clientY: 150, ctrlKey: true, deltaY: -1000 };
  assert.equal(fireEvent.wheel(canvas, pinch), false);
  assert.equal(world.style.transform, "translate(-264px, -292px) scale(4)");
  fireEvent.click(slot.getByLabelText("Fit to contents"));
  assert.equal(world.style.transform, "translate(0px, 0px) scale(1)");
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  const chat = slot.getByTestId("bb-thread-chat");
  fireEvent.pointerDown(chat, { clientX: 150, clientY: 150 });
  fireEvent.pointerMove(chat, { clientX: 180, clientY: 200 });
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.equal(fireEvent.wheel(chat, { deltaY: 100 }), true);
  assert.equal(fireEvent.wheel(chat, pinch), true);
  assert.equal(world.style.transform, "translate(0px, 0px) scale(1)");
  fireEvent.click(slot.getByLabelText("Zoom out"));
  assert.equal(world.style.transform, "translate(80px, 70px) scale(0.8)");
  fireEvent.click(slot.getByLabelText("Reset zoom to 100%"));
  assert.equal(world.style.transform, "translate(0px, 0px) scale(1)");
  assert.equal(slot.getByTestId("bb-thread-chat"), chat);
});

function sketch(canvas, start, middle, end) {
  const coords = ([clientX, clientY]) => ({ clientX, clientY });
  fireEvent.pointerDown(canvas, coords(start));
  fireEvent.pointerMove(canvas, coords(middle));
  fireEvent.pointerUp(canvas, coords(end));
}

test("drawing follows offset, pan and zoom, and Fit includes ink on an empty board", () => {
  const slot = render(alpha.id);
  const canvas = capture(slot.getByLabelText("Thread canvas"));
  canvas.getBoundingClientRect = () => ({
    left: 80,
    top: 50,
    width: 800,
    height: 600,
  });
  const world = canvas.lastElementChild;
  const lines = () =>
    [...canvas.querySelectorAll("polyline[points]")].map((line) =>
      line.getAttribute("points"),
    );
  const draw = slot.getByText("Draw");
  fireEvent.wheel(canvas, { deltaX: -40, deltaY: 20 });
  fireEvent.click(slot.getByLabelText("Zoom out"));
  assert.equal(world.style.transform, "translate(112px, 44px) scale(0.8)");
  assert.equal(
    canvas.querySelector("svg > g").style.transform,
    world.style.transform,
  );
  fireEvent.click(draw);
  assert.equal(draw.getAttribute("aria-pressed"), "true");
  sketch(canvas, [112, 94], [272, 174], [352, 94]);
  assert.deepEqual(lines(), ["-100,0 100,100 200,0"]);
  fireEvent.wheel(canvas, {
    clientX: 192,
    clientY: 94,
    ctrlKey: true,
    deltaY: -1000,
  });
  assert.equal(world.style.transform, "translate(112px, 44px) scale(4)");
  sketch(canvas, [192, 94], [292, 134], [392, 94]);
  assert.deepEqual(lines(), ["-100,0 100,100 200,0", "0,0 25,10 50,0"]);
  fireEvent.click(draw);
  sketch(canvas, [100, 100], [150, 70], [150, 70]);
  assert.equal(world.style.transform, "translate(162px, 14px) scale(4)");
  fireEvent.click(slot.getByLabelText("Fit to contents"));
  assert.equal(world.style.transform, "translate(350px, 250px) scale(1)");
  slot.lifecycle.unmount();
  const restored = render(alpha.id).getByLabelText("Thread canvas");
  assert.equal(restored.querySelectorAll("polyline[points]").length, 2);
  assert.equal(
    restored.lastElementChild.style.transform,
    world.style.transform,
  );
});

test("ink stays above chats and groups and only Draw captures the whole canvas", () => {
  const slot = render(alpha.id);
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  nameFrame(slot, slot.getByText("New group"), "Research");
  const canvas = capture(slot.getByLabelText("Thread canvas"));
  const world = slot.getByRole("article").parentElement;
  assert.ok(world.contains(slot.getByLabelText("Group Research")));
  const overlay = canvas.querySelector(":scope > svg");
  assert.ok(world.style.transform);
  assert.ok(Number(overlay.style.zIndex) > Number(world.style.zIndex));
  assert.equal(overlay.style.pointerEvents, "none");

  fireEvent.click(slot.getByText("Draw"));
  assert.equal(overlay.style.pointerEvents, "auto");
  sketch(overlay, [50, 60], [65, 75], [80, 90]);
  fireEvent.keyDown(canvas, { key: "Escape" });
  assert.equal(overlay.style.pointerEvents, "none");
  assert.equal(
    overlay.querySelector("polyline").getAttribute("points"),
    "50,60 65,75 80,90",
  );
  fireEvent.click(slot.getByText("Erase"));
  assert.equal(overlay.style.pointerEvents, "none");
  const hit = overlay.querySelector('polyline[stroke="transparent"]');
  assert.equal(hit.style.pointerEvents, "stroke");
  fireEvent.click(hit);
  assert.equal(overlay.querySelector("polyline[points]"), null);
});

test("strokes save on release, survive card edits and erase independently across reloads", async () => {
  const slot = render("");
  const id = await createGroup(slot, "Sketch");
  const canvas = capture(slot.getByLabelText("Thread canvas"));
  fireEvent.click(slot.getByText("Draw"));
  fireEvent.pointerDown(canvas, { clientX: 600, clientY: 80 });
  fireEvent.pointerMove(canvas, { clientX: 650, clientY: 90 });
  fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 700, clientY: 80 });
  assert.equal(
    canvas.querySelector("polyline").getAttribute("points"),
    "600,80 650,90",
  );
  assert.equal((await rpc.getGroup({ id })).revision, 0);
  fireEvent.pointerUp(canvas, { clientX: 700, clientY: 80 });
  sketch(canvas, [800, 70], [850, 90], [900, 70]);
  fireEvent.click(slot.getByText("Draw"));
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  nameFrame(slot, slot.getByText("New group"), "Research");
  const chat = slot.getByTestId("bb-thread-chat");
  const draft = chat.appendChild(document.createElement("textarea"));
  draft.value = "unsent";
  sketch(draft, [50, 60], [65, 75], [80, 90]);
  assert.equal(fireEvent.wheel(chat, { deltaY: 40 }), true);
  dragHandle(slot, "Alpha thread", [30, 30], [40, 50]);
  assert.equal(slot.getByTestId("bb-thread-chat"), chat);
  assert.equal(draft.value, "unsent");
  slot.lifecycle.unmount();
  await waitFor(() => assert.equal(window.sessionStorage.length, 0));
  host = await host.harness.lifecycle.reload(plugin);
  const { layout } = await rpc.getGroup({ id });
  assert.deepEqual(layout.strokes, [
    [
      [600, 80],
      [650, 90],
      [700, 80],
    ],
    [
      [800, 70],
      [850, 90],
      [900, 70],
    ],
  ]);
  assert.equal(layout.cards[0].x, 26);
  assert.equal(layout.groups[0].name, "Research");
  const copy = await rpc.createGroup({ name: "Other", layout });
  const next = render(id);
  const restored = await next.findByLabelText("Thread canvas");
  const paths = () =>
    restored.querySelectorAll('polyline[stroke="transparent"]');
  fireEvent.click(next.getByText("Erase"));
  assert.equal(paths().length, 2);
  fireEvent.click(paths()[0]);
  assert.equal(paths().length, 1);
  assert.equal(paths()[0].getAttribute("points"), "800,70 850,90 900,70");
  route(next, copy.id);
  await next.findByRole("heading", { name: "Other" });
  assert.deepEqual((await rpc.getGroup({ id: copy.id })).layout, layout);
  route(next, id);
  const reopened = await next.findByLabelText("Thread canvas");
  assert.equal(reopened.querySelectorAll("polyline[points]").length, 1);
  assert.deepEqual((await rpc.getGroup({ id })).layout, {
    ...layout,
    strokes: layout.strokes.slice(1),
  });
  fireEvent.click(next.getByText("Erase"));
  fireEvent.click(reopened.querySelector('polyline[stroke="transparent"]'));
  await waitFor(async () =>
    assert.equal((await rpc.getGroup({ id })).layout.strokes, undefined),
  );
  assert.deepEqual(host.harness.inspection.sdk.calls, []);
});

test("Escape, capture loss and cancellation discard the preview without saving", () => {
  const slot = render(alpha.id);
  const canvas = capture(slot.getByLabelText("Thread canvas"));
  const draw = slot.getByText("Draw");
  fireEvent.click(draw);
  for (const cancel of [
    () => fireEvent.pointerCancel(canvas),
    () => fireEvent.lostPointerCapture(canvas),
    () => fireEvent.keyDown(canvas, { key: "Escape" }),
  ]) {
    fireEvent.pointerDown(canvas, { clientX: 1, clientY: 2 });
    fireEvent.pointerMove(canvas, { clientX: 10, clientY: 20 });
    cancel();
    fireEvent.pointerUp(canvas, { clientX: 30, clientY: 40 });
    assert.equal(canvas.querySelector("polyline[points]"), null);
    assert.equal(window.sessionStorage.length, 0);
  }
  assert.equal(draw.getAttribute("aria-pressed"), "false");
});

test("fit finds distant restored cards on both sides of the origin", () => {
  const second = { ...threads[0], id: "other", displayTitle: "Other" };
  window.sessionStorage.setItem(
    "thread-atlas:cards:proj_a",
    JSON.stringify([
      { id: threads[0].id, x: -1000, y: -300 },
      { id: second.id, x: 632, y: 300 },
    ]),
  );
  const slot = render(alpha.id, { threads: [...threads, second] });
  const canvas = slot.getByLabelText("Thread canvas");
  canvas.getBoundingClientRect = () => ({ width: 1032, height: 700 });
  assert.equal(slot.getAllByRole("article").length, 1);
  fireEvent.click(slot.getByLabelText("Fit to contents"));
  assert.equal(slot.getAllByRole("article").length, 2);
  assert.equal(
    canvas.lastElementChild.style.transform,
    "translate(516px, 200px) scale(0.5)",
  );
  assert.ok(slot.getByText("50%"));
});

function mapBoxes(map) {
  return Array.from(map.querySelectorAll("rect"), (rect) =>
    ["x", "y", "width", "height"].map((key) => Number(rect.getAttribute(key))),
  );
}

test("minimap jumps to distant cards by click and keyboard and switches with saved groups", async () => {
  const { id } = await rpc.createGroup({ name: "Distant" });
  const empty = await rpc.createGroup({ name: "Empty" });
  const cards = [
    { id: threads[0].id, x: -85000, y: -90000 },
    {
      id: threads[1].id,
      x: 20000,
      y: 12000,
      size: { width: 400, height: 500 },
    },
  ];
  await rpc.saveLayout({
    id,
    revision: 0,
    layout: { cards, view: { x: 0, y: 0, zoom: 4 } },
  });
  const slot = render(id);
  const map = await slot.findByLabelText("Navigate minimap");
  const world = slot.getByLabelText("Thread canvas").lastElementChild;
  assert.equal(slot.queryByRole("article"), null);
  const [a, b, visible] = mapBoxes(map);
  assert.ok(a[0] < visible[0] && visible[0] < b[0]);
  assert.ok(a[1] < visible[1] && visible[1] < b[1]);
  fireEvent.click(map.querySelector("rect"));
  assert.equal(world.style.transform, "translate(340264px, 359550px) scale(4)");
  assert.ok(slot.getByRole("article", { name: "Alpha thread" }));
  act(() => map.focus());
  fireEvent.keyDown(map, { key: "End", isComposing: true });
  const [target, , centered] = mapBoxes(map);
  for (const axis of [0, 1]) {
    assert.equal(
      target[axis] + target[axis + 2] / 2,
      centered[axis] + centered[axis + 2] / 2,
    );
  }
  fireEvent.keyDown(map, { key: "ArrowRight" });
  assert.equal(world.style.transform, "translate(-79800px, -48250px) scale(4)");
  assert.ok(slot.getByRole("article", { name: "Beta thread" }));
  const composer = slot
    .getByTestId("bb-thread-chat")
    .appendChild(document.createElement("textarea"));
  act(() => composer.focus());
  assert.equal(document.activeElement, map);
  fireEvent.keyDown(map, { key: "Home" });
  assert.ok(slot.getByRole("article", { name: "Alpha thread" }));
  fireEvent.keyDown(map, { key: "End" });
  const saved = mapBoxes(map);

  route(slot, empty.id);
  const blank = await slot.findByLabelText("Navigate minimap");
  assert.ok(blank.disabled);
  assert.equal(mapBoxes(blank).length, 1);
  assert.ok(mapBoxes(blank)[0].every(Number.isFinite));
  assert.ok(slot.getByText("100%"));
  route(slot, id);
  assert.deepEqual(
    mapBoxes(await slot.findByLabelText("Navigate minimap")),
    saved,
  );
  assert.deepEqual((await rpc.getGroup({ id })).layout, {
    cards,
    view: { x: -79800, y: -48250, zoom: 4 },
  });
  assert.equal((await rpc.getGroup({ id: empty.id })).revision, 0);
});

test("minimap tracks drag, cancellation, resize, pan and a scaled background click", () => {
  const { slot, move, resize, canvas } = arrangement();
  const map = slot.getByLabelText("Navigate minimap");
  const toggle = slot.getByLabelText("Minimap");
  const [original, visible] = mapBoxes(map);
  const start = { clientX: 100, clientY: 100 };
  const end = { clientX: 300, clientY: 200 };
  fireEvent.pointerDown(move, start);
  fireEvent.pointerMove(move, end);
  const [moved] = mapBoxes(map);
  assert.ok(moved[0] > original[0] && moved[1] > original[1]);
  fireEvent.pointerCancel(move);
  assert.deepEqual(mapBoxes(map)[0], original);
  fireEvent.pointerDown(resize, start);
  fireEvent.pointerMove(resize, end);
  const [larger] = mapBoxes(map);
  assert.ok(larger[2] > original[2] && larger[3] > original[3]);
  fireEvent.pointerUp(resize, end);
  assert.deepEqual(mapBoxes(map)[0], larger);
  fireEvent.wheel(canvas, { deltaX: -100 });
  assert.ok(mapBoxes(map)[0][0] > larger[0]);
  const svg = map.querySelector("svg");
  svg.getBoundingClientRect = () => ({
    left: 80,
    top: 50,
    width: 110,
    height: 70,
  });
  // Half-size rendering, a quarter of the visible width from the left edge.
  fireEvent.click(svg, {
    clientX: 80 + (visible[0] + visible[2] / 4) / 2,
    clientY: 50 + (visible[1] + visible[3] / 2) / 2,
  });
  assert.equal(
    canvas.lastElementChild.style.transform,
    "translate(600px, 0px) scale(1)",
  );
  fireEvent.keyDown(map, { key: "Escape" });
  assert.equal(document.activeElement, toggle);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(slot.queryByLabelText("Navigate minimap"), null);
  fireEvent.click(toggle);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.ok(
    mapBoxes(slot.getByLabelText("Navigate minimap"))[0][0] > larger[0],
  );
});

test("minimap follows group moves and viewport zoom below the manual minimum", () => {
  window.sessionStorage.setItem(
    "thread-atlas:cards:proj_a",
    JSON.stringify({
      cards: [
        { id: threads[0].id, x: 100, y: 100, parentId: "group" },
        { id: "far", x: 1000000, y: 1000000 },
      ],
      groups: [{ id: "group", name: "Nested", x: 50, y: 30 }],
      view: { x: 0, y: 0, zoom: 1 },
    }),
  );
  const slot = render(alpha.id);
  const map = slot.getByLabelText("Navigate minimap");
  const [group, card, , visible] = mapBoxes(map);
  const handle = capture(slot.getByLabelText("Move group Nested"));
  fireEvent.pointerDown(handle, { clientX: 50, clientY: 30 });
  fireEvent.pointerMove(handle, { clientX: 450, clientY: 330 });
  assert.ok(mapBoxes(map)[0][0] > group[0] && mapBoxes(map)[1][0] > card[0]);
  fireEvent.pointerUp(handle, { clientX: 450, clientY: 330 });
  fireEvent.click(slot.getByLabelText("Fit to contents"));
  assert.ok(slot.getByText("<1%"));
  const fitted = mapBoxes(map);
  assert.ok(fitted.flat().every(Number.isFinite));
  assert.ok(fitted[3][2] > visible[2]);
  fireEvent.click(slot.getByLabelText("Zoom in"));
  assert.ok(mapBoxes(map)[3][2] < fitted[3][2]);
});

test("live attention wins over work, including in overview and after reveal", () => {
  const row = { ...threads[0], runtimeStatus: "active" };
  const slot = render(alpha.id, { threads: [row] });
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  const card = slot.getByRole("article");
  const chat = within(card).getByTestId("bb-thread-chat");
  function push(update, status) {
    Object.assign(row, update);
    route(slot, alpha.id);
    const badge = within(card).getByText(status);
    assert.ok(
      within(slot.getByLabelText("Reveal Alpha thread")).getByText(status),
    );
    return badge.firstElementChild.className;
  }
  const colors = new Set([push({}, "Working")]);
  colors.add(push({ hasPendingInteraction: true }, "Waiting"));
  assert.ok(chat.isConnected);
  fireEvent.click(slot.getByLabelText("Zoom out"));
  fireEvent.click(slot.getByLabelText("Zoom out"));
  fireEvent.click(slot.getByLabelText("Zoom out"));
  assert.ok(chat.isConnected);
  fireEvent.click(slot.getByLabelText("Zoom out"));
  assert.equal(chat.isConnected, false);
  assert.ok(slot.getByLabelText("Zoom to Alpha thread · Waiting"));
  colors.add(
    push({ hasPendingInteraction: false, runtimeStatus: "error" }, "Failed"),
  );
  colors.add(push({ runtimeStatus: "idle" }, "Idle"));
  assert.equal(colors.size, 4);
  push({ runtimeStatus: "waiting-for-host" }, "Waiting");
  fireEvent.click(slot.getByLabelText("Zoom to Alpha thread · Waiting"));
  assert.ok(slot.getByText("100%"));
  assert.ok(document.activeElement === card);
  assert.equal(
    within(card).getByTestId("bb-thread-chat").dataset.threadId,
    row.id,
  );
  assert.ok(within(card).getByText("Waiting"));
});

test("large chats stay open longer and compact text counters the canvas zoom", () => {
  const key = "thread-atlas:cards:proj_a";
  const card = {
    id: threads[0].id,
    x: 16,
    y: 16,
    size: { width: 888, height: 1160 },
  };
  window.sessionStorage.setItem(
    key,
    JSON.stringify({
      view: { x: 0, y: 0, zoom: 0.53 },
      cards: [card],
    }),
  );
  const slot = render(alpha.id);
  const canvas = slot.getByLabelText("Thread canvas");
  const article = slot.getByRole("article");
  const chat = slot.getByTestId("bb-thread-chat");
  function zoom(from, to) {
    fireEvent.wheel(canvas, {
      ctrlKey: true,
      deltaY: 300 * Math.log(from / to),
    });
  }
  function screenScale(element) {
    return Number(element.style.zoom);
  }
  assert.ok(
    Math.abs(screenScale(article.firstElementChild) * 0.53 - 1) < 0.001,
  );
  zoom(0.53, 0.36);
  assert.ok(chat.isConnected);
  zoom(0.36, 0.2);
  assert.equal(chat.isConnected, false);
  const summary = slot.getByLabelText("Zoom to Alpha thread · Idle");
  const scale = () =>
    screenScale(article.firstElementChild) *
    screenScale(summary.firstElementChild);
  assert.ok(Math.abs(scale() * 0.2 - 1) < 0.001);
  zoom(0.2, 0.1);
  assert.ok(Math.abs(scale() * 0.1 - 1) < 0.001);
  canvas.getBoundingClientRect = () => ({ width: 1024, height: 796 });
  fireEvent.click(summary);
  assert.ok(slot.getByTestId("bb-thread-chat"));
  assert.ok(slot.getByText("66%"));
  const [, panY, chatZoom] = article.parentElement.style.transform
    .match(/[-.\d]+/g)
    .map(Number);
  assert.ok(panY + (card.y + card.size.height) * chatZoom <= 781);
  assert.deepEqual(geometry(article), [16, 16, 888, 1160]);
});

test("Fit reserves scaled nested headers above cards and keeps saved anchors stable", () => {
  const key = "thread-atlas:cards:proj_a";
  const groups = [
    { id: "outer", name: "Release", x: 0, y: 0 },
    { id: "inner", name: "Build", x: 16, y: 52, parentId: "outer" },
  ];
  const cards = [
    {
      id: threads[0].id,
      x: 32,
      y: 104,
      parentId: "inner",
      size: { width: 888, height: 5000 },
    },
  ];
  window.sessionStorage.setItem(
    key,
    JSON.stringify({
      view: { x: 0, y: 0, zoom: 1 },
      cards,
      groups,
    }),
  );
  const slot = render(alpha.id);
  fireEvent.click(slot.getByLabelText("Fit to contents"));
  const { view, ...saved } = JSON.parse(window.sessionStorage.getItem(key));
  assert.deepEqual(saved, { cards, groups });
  assert.ok(view.zoom < 0.3);
  const outer = slot.getByLabelText("Group Release");
  const inner = slot.getByLabelText("Group Build");
  for (const [frame, child] of [
    [outer, inner],
    [inner, slot.getByRole("article")],
  ]) {
    const scale = Number(frame.firstElementChild.style.zoom);
    assert.ok(Math.abs(scale * view.zoom - 0.9) < 0.001);
    assert.ok(geometry(frame)[1] + 40 * scale < geometry(child)[1]);
  }
  const [, y, , height] = geometry(outer);
  assert.ok(view.y + y * view.zoom >= 15);
  assert.ok(view.y + (y + height) * view.zoom <= canvasSize.height - 15);
  fireEvent.click(slot.getByLabelText("Reset zoom to 100%"));
  assert.equal(geometry(outer)[1], 0);
  assert.equal(geometry(inner)[1], 52);
});

function searchCanvas(slot, value) {
  fireEvent.click(slot.getByRole("button", { name: "Search canvas" }));
  const dialog = within(slot.getByRole("dialog", { name: "Search canvas" }));
  const input = dialog.getByRole("searchbox");
  assert.ok(document.activeElement === input);
  fireEvent.change(input, { target: { value } });
  return { dialog, input };
}

function assertFitted(element, view) {
  const [x, y, width, height] = geometry(element);
  for (const [offset, start, extent, limit] of [
    [view.x, x, width, canvasSize.width],
    [view.y, y, height, canvasSize.height],
  ]) {
    const left = offset + start * view.zoom;
    const right = left + extent * view.zoom;
    assert.ok(left >= 15.99 && right <= limit - 15.99);
    assert.ok(Math.abs((left + right - limit) / 2) < 0.01);
  }
}

test("canvas search distinguishes duplicate titles, keeps drafts and only saves a chosen view", async () => {
  const { id } = await rpc.createGroup({ name: "Work" });
  const rows = threads.map((row) => ({
    ...row,
    displayTitle: "Sign-in review",
  }));
  const groups = [
    { id: "release", name: "Release", x: 0, y: 0 },
    { id: "ios", name: "Mobile", x: 16, y: 52, parentId: "release" },
  ];
  const cards = [
    { id: rows[0].id, x: 32, y: 104, parentId: "ios" },
    { id: rows[1].id, x: -85000, y: 90000, size: { width: 4000, height: 900 } },
  ];
  const layout = { cards, groups, view: { x: 70, y: -10, zoom: 0.8 } };
  await rpc.saveLayout({ id, revision: 0, layout });
  const slot = render(id, {
    threads: [
      ...rows,
      { ...rows[0], id: "extra", displayTitle: "Only in picker" },
    ],
  });
  const canvas = await slot.findByLabelText("Thread canvas");
  const world = canvas.lastElementChild;
  const before = world.style.transform;
  const chat = slot.getByTestId("bb-thread-chat");
  const draft = chat.appendChild(document.createElement("textarea"));
  draft.value = "unsent";
  const empty = searchCanvas(slot, "picker");
  assert.equal(empty.dialog.getAllByRole("button").length, 1);
  assert.ok(empty.dialog.getByText("No matches on this canvas."));
  fireEvent.keyDown(empty.input, { key: "Enter" });
  fireEvent.keyDown(empty.input, { key: "Escape" });
  assert.equal(slot.queryByRole("dialog"), null);
  assert.equal(world.style.transform, before);
  assert.equal((await rpc.getGroup({ id })).revision, 1);

  const { dialog, input } = searchCanvas(slot, "  iN Rev ");
  const results = dialog.getAllByRole("button", { name: /Sign-in review/ });
  assert.equal(results.length, 2);
  assert.match(results[0].textContent, /Chat · Alpha · Release › Mobile/);
  assert.match(results[1].textContent, /Chat · Beta · Canvas root/);
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  assert.equal(world.style.transform, before);
  fireEvent.keyDown(input, { key: "Enter" });
  assert.ok(draft.isConnected && draft.value === "unsent");
  // BB may focus its composer as a chat becomes visible after the fit.
  act(() => draft.focus());
  assert.equal(slot.getByRole("article").style.zIndex, "2");
  assert.equal(slot.queryByRole("dialog"), null);
  await waitFor(async () =>
    assert.equal((await rpc.getGroup({ id })).revision, 2),
  );
  const second = searchCanvas(slot, "sign");
  fireEvent.keyDown(second.input, { key: "ArrowDown" });
  fireEvent.keyDown(document.activeElement, { key: "ArrowDown" });
  assert.match(document.activeElement.textContent, /Chat · Beta/);
  fireEvent.click(document.activeElement);
  await waitFor(async () => {
    const saved = await rpc.getGroup({ id });
    assert.equal(saved.revision, 3);
    assert.deepEqual(saved.layout, { ...layout, view: saved.layout.view });
    assertFitted(slot.getByRole("article"), saved.layout.view);
  });
  assert.equal(slot.getByTestId("bb-thread-chat").dataset.threadId, rows[1].id);
  fireEvent.click(slot.getByLabelText("Fit to contents"));
  assert.equal(slot.getAllByRole("article").length, 2);
  assert.equal(slot.getAllByRole("article")[0].style.zIndex, "0");
});

test("search fits a deep subtree and an empty namesake independently of distant siblings", (t) => {
  const previous = { ...canvasSize };
  Object.assign(canvasSize, { width: 900, height: 700 });
  t.after(() => Object.assign(canvasSize, previous));
  const groups = Array.from({ length: 13 }, (_, i) => ({
    id: "g" + i,
    name: i === 1 ? "Mobile" : "Level " + i,
    x: i * 16,
    y: i * 52,
    ...(i ? { parentId: "g" + (i - 1) } : {}),
  }));
  groups.push({ id: "empty", name: "Mobile", x: -90000, y: -600 });
  const cards = [{ id: threads[0].id, x: 208, y: 676, parentId: "g12" }];
  const key = "thread-atlas:cards:proj_a";
  window.sessionStorage.setItem(
    key,
    JSON.stringify({
      cards,
      groups,
      view: { x: 0, y: 0, zoom: 1 },
    }),
  );
  const slot = render(alpha.id);
  const saved = () => JSON.parse(window.sessionStorage.getItem(key));
  const { dialog } = searchCanvas(slot, "oBi");
  fireEvent.click(
    dialog.getByRole("button", { name: /Mobile Group · Level 0/ }),
  );
  const [empty, nested] = slot.getAllByLabelText("Group Mobile");
  const { view } = saved();
  assertFitted(nested, view);
  const card = slot.getByRole("article");
  assert.ok(view.y + (geometry(card)[1] + geometry(card)[3]) * view.zoom < 684);
  assert.deepEqual(
    geometry(nested.parentElement.parentElement.lastElementChild),
    geometry(nested),
  );
  const again = searchCanvas(slot, "mobile");
  fireEvent.click(
    again.dialog.getByRole("button", { name: /Mobile Group · Canvas root/ }),
  );
  assertFitted(empty, saved().view);
  assert.deepEqual(saved(), { cards, groups, view: saved().view });
  assert.equal(slot.queryByRole("article"), null);
});

test("canvas search resolves off-screen archives but skips inaccessible cards", () => {
  const cards = ["older", "lost", "hidden"].map((id) => ({
    id,
    x: 99000,
    y: 0,
  }));
  window.sessionStorage.setItem(
    "thread-atlas:cards:proj_a",
    JSON.stringify(cards),
  );
  const slot = render(
    alpha.id,
    { threads: [] },
    Object.fromEntries(
      cards.map(({ id }) => [
        id,
        {
          status: "ready",
          thread: {
            id,
            title: "History " + id,
            projectId: alpha.id,
            visibility: id === "hidden" ? "hidden" : "visible",
            archivedAt: id === "lost" ? null : 123,
          },
        },
      ]),
    ),
  );
  const { dialog } = searchCanvas(slot, "history");
  assert.equal(slot.queryByRole("article"), null);
  assert.equal(dialog.getAllByRole("button", { name: /History/ }).length, 1);
  fireEvent.click(dialog.getByRole("button", { name: /History older/ }));
  assert.equal(slot.getByTestId("bb-thread-chat").dataset.threadId, "older");
});

test("resizing the viewport mounts only intersecting cards and disconnects on exit", (t) => {
  let resize;
  let disconnected = false;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      resize = callback;
    }
    observe() {}
    disconnect() {
      disconnected = true;
    }
  };
  t.after(() => {
    delete globalThis.ResizeObserver;
  });
  const { slot, canvas } = arrangement();
  fireEvent.click(slot.getByLabelText("Add Other"));
  const initial = slot.getAllByTestId("bb-thread-chat");
  assert.equal(initial.length, 2);
  function measure(width) {
    canvas.getBoundingClientRect = () => ({
      left: 0, top: 0, width, height: 700,
    });
    act(resize);
    return slot.queryAllByTestId("bb-thread-chat");
  }
  assert.equal(measure(400).length, 1);
  const map = slot.getByLabelText("Navigate minimap");
  const [, , width, height] = mapBoxes(map).at(-1);
  assert.ok(Math.abs(width / height - 400 / 700) < 1e-8);
  assert.ok(initial[0].isConnected && !initial[1].isConnected);
  assert.equal(measure(401).length, 2);
  assert.equal(measure(0).length, 0);
  assert.equal(slot.queryByLabelText("Navigate minimap"), null);
  slot.lifecycle.unmount();
  assert.ok(disconnected);
});

test("100 cards release chat and thread subscriptions on pan, Fit and exit", async (t) => {
  const previous = { ...canvasSize };
  Object.assign(canvasSize, { width: 1600, height: 1000 });
  t.after(() => Object.assign(canvasSize, previous));
  // The SDK harness supplies static values. Track effect lifetimes at the three
  // public SDK boundaries, including mounts that could occur before measurement.
  const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
  const active = { boards: 0, lookups: 0, chats: 0 };
  let peak = 0;
  for (const [method, key] of [
    ["experimental_useSidebarThreads", "boards"],
    ["experimental_useThread", "lookups"],
    ["ThreadChat", "chats"],
  ]) {
    const original = sdk[method];
    t.mock.method(sdk, method, (...args) => {
      useEffect(() => {
        active[key]++;
        peak = Math.max(peak, active.chats);
        return () => {
          active[key]--;
        };
      }, []);
      return original(...args);
    });
  }
  const rows = Array.from({ length: 100 }, (_, i) => ({
    ...threads[0],
    id: "thread_" + i,
    displayTitle: "Task " + i,
    runtimeStatus: ["active", "active", "error", "idle"][i % 4],
    hasPendingInteraction: i % 4 === 1,
  }));
  const cards = rows.map(({ id }, i) => ({
    id,
    x: (i % 10) * 400,
    y: Math.floor(i / 10) * 500,
    size: { width: 368, height: 468 },
  }));
  const { id } = await rpc.createGroup({ name: "Busy" });
  await rpc.saveLayout({
    id,
    revision: 0,
    layout: { cards, view: { x: 0, y: 0, zoom: 1 } },
  });
  const slot = render(id, { threads: rows });
  const canvas = await slot.findByLabelText("Thread canvas");
  function sample(step, boards, lookups, chats) {
    const mounted = slot.queryAllByTestId("bb-thread-chat");
    t.diagnostic(
      `${step} · ${mounted.length} mounted chats · ${active.lookups} lookups · ${active.boards} sidebar`,
    );
    assert.equal(mounted.length, chats);
    assert.deepEqual(active, { boards, lookups, chats });
    return mounted.map((chat) => chat.dataset.threadId);
  }
  const first = sample("100%", 1, 8, 8);
  fireEvent.wheel(canvas, { deltaX: 1600 });
  const next = sample("Pan one screen", 1, 8, 8);
  assert.ok(next.every((id) => !first.includes(id)));
  fireEvent.wheel(canvas, { deltaY: 5000 });
  sample("Outside", 1, 0, 0);
  fireEvent.click(slot.getByLabelText("Fit to contents"));
  sample("Fit at 19%", 1, 100, 0);
  assert.ok(slot.getByText("19%"));
  fireEvent.click(slot.getByLabelText("Zoom to Task 1 · Waiting"));
  assert.ok(sample("Return", 1, 8, 8).includes("thread_1"));
  fireEvent.click(slot.getByLabelText("Remove Task 1 from canvas"));
  sample("Remove", 1, 7, 7);
  slot.lifecycle.unmount();
  sample("Exit", 0, 0, 0);
  assert.equal(peak, 8);
});

test("a missing or moved thread leaves only its removable reference", () => {
  const slot = render(alpha.id);
  fireEvent.click(slot.getByText("Alpha thread"));
  slot.lifecycle.unmount();
  for (const state of [
    {
      status: "ready",
      thread: { ...threads[0], id: "stale", visibility: "visible" },
    },
    {
      status: "ready",
      thread: {
        ...threads[0],
        projectId: beta.id,
        visibility: "visible",
        title: "Moved",
      },
    },
    {
      status: "ready",
      thread: { ...threads[0], visibility: "hidden", title: "Internal" },
    },
    { status: "notFound", thread: null },
  ]) {
    const next = render(alpha.id, { threads: [] }, { [threads[0].id]: state });
    assert.ok(next.getByText("Thread unavailable"));
    assert.equal(next.queryByTestId("bb-thread-chat"), null);
    assert.equal(next.queryByRole("link"), null);
    assert.equal(next.queryByText("Alpha thread"), null);
    if (state.status === "notFound") {
      fireEvent.click(next.getByLabelText("Remove thread_proj_a from canvas"));
      assert.equal(next.queryByRole("article"), null);
    }
    next.lifecycle.unmount();
  }
  const restored = render(alpha.id);
  assert.equal(restored.queryByRole("article"), null);
  assert.ok(restored.getByText("Alpha thread"));
});

test("archived cards still resolve beyond the loaded archive page", () => {
  const archived = { ...threads[0], isArchived: true };
  let pages = 0;
  const slot = render(alpha.id, {
    threads: [archived],
    experimental_archived: {
      status: "ready",
      hasNextPage: true,
      fetchNextPage: async () => {
        pages++;
      },
    },
  });
  fireEvent.click(slot.getByText("Load more archived threads"));
  assert.equal(pages, 1);
  fireEvent.click(
    slot.getByRole("button", { name: "Add Alpha thread (archived)" }),
  );
  slot.lifecycle.unmount();
  const reopened = render(
    alpha.id,
    { threads: [] },
    {
      [archived.id]: {
        status: "ready",
        thread: {
          ...archived,
          title: "Renamed",
          visibility: "visible",
          archivedAt: 123,
        },
      },
    },
  );
  assert.ok(reopened.getByText("Renamed"));
  assert.ok(reopened.getByRole("link"));
  assert.equal(
    reopened.getByTestId("bb-thread-chat").dataset.threadId,
    archived.id,
  );
});

test("rapid edits, switches and reload keep positions, stacking and zoom independent by group ID", async () => {
  const slot = render("");
  const first = await createGroup(slot, "Topic");
  const second = await rpc.createGroup({ name: "Topic" });
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  fireEvent.click(slot.getByLabelText("Add Beta thread"));
  fireEvent.keyDown(slot.getByLabelText("Move Alpha thread"), {
    key: "ArrowRight",
    shiftKey: true,
  });
  fireEvent.keyDown(slot.getByLabelText("Resize Alpha thread"), {
    key: "ArrowDown",
  });
  fireEvent.click(slot.getByLabelText("Reveal Alpha thread"));
  fireEvent.click(slot.getByLabelText("Zoom in"));
  const card = slot.getByRole("article", { name: "Alpha thread" });
  const position = geometry(card);
  const transform = card.parentElement.style.transform;
  route(slot, second.id);
  await slot.findByLabelText("Add Alpha thread");
  assert.equal(slot.queryByRole("article"), null);
  assert.ok(slot.getByText("100%"));
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  fireEvent.keyDown(slot.getByLabelText("Move Alpha thread"), {
    key: "ArrowLeft",
  });
  fireEvent.click(slot.getByLabelText("Zoom out"));
  fireEvent.wheel(slot.getByLabelText("Thread canvas"), {
    deltaX: 51,
    deltaY: -28,
  });
  const secondTransform =
    slot.getByRole("article").parentElement.style.transform;
  const other = geometry(slot.getByRole("article"));
  assert.notDeepEqual(position, other);
  route(slot, first);
  const restored = await slot.findByRole("article", { name: "Alpha thread" });
  assert.deepEqual(geometry(restored), position);
  assert.equal(restored.parentElement.style.transform, transform);
  assert.equal(restored.style.zIndex, "1");
  assert.ok(slot.getByText("125%"));
  slot.lifecycle.unmount();

  await waitFor(() => assert.equal(window.sessionStorage.length, 0));
  window.sessionStorage.clear();
  host = await host.harness.lifecycle.reload(plugin);
  const next = render(second.id);
  assert.deepEqual(geometry(await next.findByRole("article")), other);
  assert.ok(next.getByText("80%"));
  assert.equal(
    next.getByRole("article").parentElement.style.transform,
    secondTransform,
  );
  route(next, first);
  const again = await next.findByRole("article", { name: "Alpha thread" });
  assert.deepEqual(geometry(again), position);
  assert.equal(again.style.zIndex, "1");
  assert.equal(again.parentElement.style.transform, transform);
  route(next, second.id);
  await next.findByText("80%");
  const original = await rpc.getGroup({ id: first });
  fireEvent.click(next.getByText("Delete group"));
  fireEvent.click(next.getByText("Confirm deletion"));
  await waitFor(() =>
    assert.equal(next.inspection.navigateCalls.at(-1)?.options.subPath, ""),
  );
  assert.equal(await rpc.getGroup({ id: second.id }), null);
  assert.deepEqual(await rpc.getGroup({ id: first }), original);
  route(next, "");
  await next.findByText(first);
  assert.equal(next.queryByText(second.id), null);
  route(next, second.id);
  await next.findByText("Group unavailable");
  assert.deepEqual(host.harness.inspection.sdk.calls, []);
});

test("losing a thread or its project leaves one removable unavailable card and one working chat", async () => {
  const slot = render("");
  const id = await createGroup(slot, "Shared");
  for (const thread of threads)
    fireEvent.click(slot.getByLabelText("Add " + thread.displayTitle));
  slot.lifecycle.unmount();
  const lost = threads[0];
  for (const [options, state] of [
    [{ projects: [beta] }, {}],
    [{ threads: [{ ...lost, isHidden: true }, threads[1]] }, {}],
    [
      {},
      {
        [lost.id]: {
          status: "ready",
          thread: { ...lost, visibility: "hidden" },
        },
      },
    ],
    [{}, { [lost.id]: { status: "error", thread: null } }],
    [
      { threads: [threads[1]] },
      { [lost.id]: { status: "notFound", thread: null } },
    ],
  ]) {
    const next = render(id, options, state);
    const unavailable = await next.findByRole("article", { name: lost.id });
    assert.ok(within(unavailable).getByText("Thread unavailable"));
    assert.equal(within(unavailable).queryByText(lost.displayTitle), null);
    assert.equal(within(unavailable).queryByRole("link"), null);
    const chat = next.getByTestId("bb-thread-chat");
    assert.equal(chat.dataset.threadId, threads[1].id);
    assert.equal(next.getByRole("link").getAttribute("href"), threads[1].href);
    if (state[lost.id]?.status === "notFound") {
      fireEvent.click(
        next.getByLabelText("Remove " + lost.id + " from canvas"),
      );
      assert.equal(next.getByTestId("bb-thread-chat"), chat);
    }
    next.lifecycle.unmount();
  }
  const reloaded = render(id);
  assert.equal(
    (await reloaded.findByRole("article")).getAttribute("aria-label"),
    threads[1].displayTitle,
  );
  assert.ok(reloaded.getByLabelText("Add Alpha thread"));
});

test("invalid, concurrent and cross-user writes cannot overwrite another layout", async () => {
  const { id } = await rpc.createGroup({ name: "Private" });
  const { layout, revision } = await rpc.getGroup({ id });
  const input = { id, layout, revision };
  const card = { id: threads[0].id, x: 3, y: 7 };
  const note = {
    ...card,
    id: "note_" + crypto.randomUUID(),
    kind: "note",
    text: "",
  };
  for (const cards of [
    [{ ...card, kind: "task", id: "../TEST-42" }],
    [{ ...card, kind: "task", id: task.key, status: "done" }],
    [{ ...card, kind: "task", id: task.key, href: taskUrl }],
    [{ ...card, text: "not a note" }],
    [{ ...note, id: card.id }],
    [{ ...note, text: null }],
    [{ ...note, messages: [] }],
    [note, note],
    [card, card],
    [{ ...card, id: "  " }],
    [{ ...card, size: { width: 299, height: 360 } }],
    [{ ...card, title: "not a reference" }],
    [{ ...card, messages: ["private message"] }],
    [{ ...card, x: null }],
  ]) {
    await assert.rejects(
      rpc.saveLayout({ ...input, layout: { ...layout, cards } }),
    );
  }
  const other = (method, args) =>
    host.harness.behavior.callRpc(method, args, {
      experimental_user: { id: "other" },
    });
  assert.equal(await other("getGroup", { id }), null);
  assert.deepEqual(await other("listGroups"), []);
  assert.equal(await other("saveLayout", input), null);
  await other("deleteGroup", { id });
  const updated = { ...layout, cards: [card] };
  assert.deepEqual(
    await Promise.all([
      rpc.saveLayout({ ...input, layout: updated }),
      rpc.saveLayout(input),
    ]),
    [1, null],
  );
  assert.deepEqual((await rpc.getGroup({ id })).layout, updated);
  await rpc.deleteGroup({ id });
  assert.equal(await rpc.saveLayout({ ...input, revision: 1 }), null);
  assert.equal(await rpc.getGroup({ id }), null);
});

test("invalid KV records stay untouched and Retry only opens a valid record", async () => {
  const { id } = await rpc.createGroup({ name: "Broken" });
  const original = await rpc.getGroup({ id });
  const { kv } = host.bb.storage;
  const [key] = await kv.list();
  const { layout, revision } = original;
  for (const record of [
    { ...original, id: "group_" + crypto.randomUUID() },
    { ...original, revision: -1 },
    { ...original, layout: { ...layout, view: { x: 0, y: 0, zoom: 0 } } },
    { ...original, layout: { ...layout, messages: ["private"] } },
    { ...original, version: 2 },
  ]) {
    await kv.set(key, record);
    await assert.rejects(rpc.getGroup({ id }));
    await assert.rejects(rpc.saveLayout({ id, revision, layout }));
    await assert.rejects(rpc.renameGroup({ id, name: "Renamed" }));
    assert.deepEqual(await kv.get(key), record);
  }
  const slot = render(id);
  await slot.findByText(/No changes were made/);
  assert.ok(slot.getByText("All groups"));
  assert.equal(slot.queryByLabelText("Thread canvas"), null);
  assert.equal((await kv.get(key)).version, 2);
  await kv.set(key, original);
  fireEvent.click(slot.getByText("Retry"));
  await slot.findByLabelText("Thread canvas");
  assert.deepEqual(await kv.get(key), original);
});

test("reject overflow and malformed snapshots before replacing a valid KV record", async () => {
  const { id } = await rpc.createGroup({ name: "Safe" });
  const { kv } = host.bb.storage;
  const [key] = await kv.list();
  const original = await kv.get(key);
  const { layout } = original;
  for (const bad of [
    { ...layout, view: { ...layout.view, zoom: 5 } },
    { ...layout, view: { ...layout.view, draft: "private" } },
    { ...layout, strokes: [[[0, 0]]] },
    {
      ...layout,
      strokes: [
        [
          [0, 0],
          [1, 2, "text"],
        ],
      ],
    },
    {
      ...layout,
      strokes: [
        [
          [0, 0],
          [1, Number.MAX_VALUE],
        ],
      ],
    },
    { ...layout, cards: [{ id: "thr_a", x: 3, y: 4, transcript: [] }] },
  ]) {
    await assert.rejects(rpc.saveLayout({ id, revision: 0, layout: bad }));
    await assert.rejects(rpc.createGroup({ name: "Copy", layout: bad }));
  }
  assert.deepEqual(await kv.list(), [key]);
  assert.deepEqual(await kv.get(key), original);
  const revision = Number.MAX_SAFE_INTEGER;
  await kv.set(key, { ...original, revision });
  await assert.rejects(rpc.saveLayout({ id, revision, layout }));
  assert.deepEqual(await kv.get(key), { ...original, revision });
});

test("a failed KV write keeps the previous revision and does not block the next save", async () => {
  const { id } = await rpc.createGroup({ name: "Capacity" });
  const original = await rpc.getGroup({ id });
  const { layout, revision } = original;
  const cards = Array.from({ length: 1100 }, (_, index) => ({
    id: "thr_" + String(index).padStart(240, "0"),
    x: index,
    y: 0,
  }));
  // BB caps individual KV values at 256 KiB.
  await assert.rejects(
    rpc.saveLayout({ id, revision, layout: { ...layout, cards } }),
  );
  assert.deepEqual(await rpc.getGroup({ id }), original);
  const small = { ...layout, cards: cards.slice(0, 1) };
  assert.equal(await rpc.saveLayout({ id, revision, layout: small }), 1);
  assert.deepEqual((await rpc.getGroup({ id })).layout, small);
});

test("a failed background save retains the latest edits until explicit retry", async () => {
  const { id } = await rpc.createGroup({ name: "Draft" });
  const other = await rpc.createGroup({ name: "Other" });
  const save = rpc.saveLayout;
  const request = Promise.withResolvers();
  rpc.saveLayout = () => request.promise;
  const slot = render(id);
  fireEvent.click(await slot.findByLabelText("Add Alpha thread"));
  await waitFor(() => assert.ok(slot.getByText("Saving…")));
  fireEvent.click(slot.getByLabelText("Zoom in"));
  route(slot, other.id);
  await slot.findByText("Other");
  request.reject(new Error("offline"));
  rpc.saveLayout = save;
  route(slot, id);
  await slot.findByText("Retry save");
  assert.ok(slot.getByText("125%"));
  assert.ok(slot.getByRole("article", { name: "Alpha thread" }));
  fireEvent.click(slot.getByLabelText("Add Beta thread"));
  assert.equal((await rpc.getGroup({ id })).revision, 0);
  fireEvent.click(slot.getByText("Retry save"));
  await waitFor(() => assert.ok(!slot.queryByText("Saving…")));
  const saved = await rpc.getGroup({ id });
  assert.equal(saved.layout.view.zoom, 1.25);
  assert.deepEqual(
    saved.layout.cards.map((card) => card.id),
    threads.map((t) => t.id),
  );
  assert.equal((await rpc.getGroup({ id: other.id })).revision, 0);
  assert.equal(window.sessionStorage.length, 0);
});

test("failed saves can retry and stale writers can reload the winning revision", async () => {
  const { id } = await rpc.createGroup({ name: "Recovery" });
  const save = rpc.saveLayout;
  let fail = true;
  rpc.saveLayout = (input) => {
    if (fail) throw new Error("offline");
    return save(input);
  };
  const slot = render(id);
  fireEvent.click(await slot.findByLabelText("Add Alpha thread"));
  await slot.findByText("Retry save");
  assert.equal((await rpc.getGroup({ id })).layout.cards.length, 0);
  fail = false;
  fireEvent.click(slot.getByText("Retry save"));
  await waitFor(() => assert.ok(!slot.queryByText("Saving…")));
  assert.equal(slot.queryByRole("alert"), null);
  const { layout, revision } = await rpc.getGroup({ id });
  assert.equal(layout.cards.length, 1);
  await save({ id, revision, layout: { ...layout, cards: [] } });
  fireEvent.click(slot.getByLabelText("Add Beta thread"));
  await slot.findByText(/Group changed elsewhere/);
  fireEvent.click(slot.getByText("Reload saved layout"));
  await slot.findByLabelText("Add Alpha thread");
  assert.equal(slot.queryByRole("article"), null);
  assert.ok(slot.getByText("Undo").disabled);
  assert.ok(slot.getByText("Redo").disabled);
});

test("pagehide during a committed but unacknowledged save recovers only the queued changes", async () => {
  const { id } = await rpc.createGroup({ name: "Interrupted" });
  const save = rpc.saveLayout;
  const response = Promise.withResolvers();
  rpc.saveLayout = async (input) => {
    await save(input);
    return response.promise;
  };
  const slot = render(id);
  fireEvent.click(await slot.findByLabelText("Add Alpha thread"));
  await waitFor(async () =>
    assert.equal((await rpc.getGroup({ id })).revision, 1),
  );
  fireEvent.click(slot.getByLabelText("Zoom in"));
  fireEvent.click(slot.getByLabelText("Zoom in"));
  fireEvent.keyDown(slot.getByLabelText("Move Alpha thread"), {
    key: "ArrowUp",
  });
  const expected = geometry(slot.getByRole("article"));
  window.dispatchEvent(new window.Event("pagehide"));
  const key = window.sessionStorage.key(0);
  const snapshot = window.sessionStorage.getItem(key);
  assert.doesNotMatch(snapshot, /Alpha thread|displayTitle|messages|projectId/);
  assert.equal(JSON.parse(snapshot).latest.view.zoom, 1.5625);
  // Simulate a fresh document. Only the checkpoint made at pagehide survived.
  slot.lifecycle.unmount();
  response.reject(new Error("response lost"));
  await waitFor(() =>
    assert.equal(JSON.parse(window.sessionStorage.getItem(key)).status, "error"),
  );
  window.sessionStorage.setItem(key, snapshot);
  rpc.saveLayout = save;
  const next = render(id);
  assert.deepEqual(geometry(await next.findByRole("article")), expected);
  assert.ok(next.getByText("156%"));
  await waitFor(() => assert.equal(window.sessionStorage.length, 0));
  const record = await rpc.getGroup({ id });
  assert.equal(record.revision, 2);
  assert.deepEqual(record.layout, JSON.parse(snapshot).latest);
});

test("invalid or misaddressed recovery data cannot replace a saved layout", async () => {
  const { id } = await rpc.createGroup({ name: "Saved" });
  const saved = await rpc.getGroup({ id });
  const key = "thread-atlas:unsaved:" + id;
  const latest = { cards: [], view: { x: 100, y: 200, zoom: 2 } };
  const draft = { id, version: 1, revision: 0, latest, status: "saving" };
  for (const raw of [
    "{",
    JSON.stringify({ ...draft, id: "group_" + crypto.randomUUID() }),
    JSON.stringify({ ...draft, version: 3 }),
    JSON.stringify({ ...draft, latest: { ...latest, transcript: [] } }),
  ]) {
    window.sessionStorage.setItem(key, raw);
    const slot = render(id);
    await slot.findByText("100%");
    assert.equal(window.sessionStorage.getItem(key), null);
    assert.deepEqual(await rpc.getGroup({ id }), saved);
    slot.lifecycle.unmount();
  }
});

test("a stale checkpoint can be copied without modifying the winning layout", async () => {
  const { id } = await rpc.createGroup({ name: "Shared" });
  const slot = render(id);
  await slot.findByText("Shared");
  await rpc.saveLayout({
    id,
    revision: 0,
    layout: { cards: [], view: { x: 4, y: 7, zoom: 2 } },
  });
  const winner = await rpc.getGroup({ id });
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  await slot.findByText(/Group changed elsewhere/);
  fireEvent.click(slot.getByLabelText("Zoom out"));
  slot.lifecycle.unmount();
  const next = render(id);
  await next.findByText(/Group changed elsewhere/);
  assert.equal(next.queryByText("Retry save"), null);
  assert.ok(next.getByText("80%"));
  fireEvent.click(next.getByText("Save a copy"));
  const copy = await createGroupFromForm(next, "My changes");
  assert.notEqual(copy, id);
  assert.ok(next.getByRole("article", { name: "Alpha thread" }));
  assert.ok(next.getByText("80%"));
  assert.deepEqual(await rpc.getGroup({ id }), winner);
  assert.equal(window.sessionStorage.length, 0);
});

function nameFrame(slot, action, name, rename = false) {
  fireEvent.click(action);
  fireEvent.change(slot.getByLabelText("Group name"), {
    target: { value: name },
  });
  fireEvent.click(slot.getByText(rename ? "Save name" : "Create group"));
  return slot.getByLabelText("Group " + name);
}

function dragHandle(slot, name, from, to, preview) {
  const handle = capture(slot.getByLabelText("Move " + name));
  const coords = ([clientX, clientY]) => ({ clientX, clientY });
  fireEvent.pointerDown(handle, coords(from));
  fireEvent.pointerMove(handle, coords(to));
  preview?.();
  fireEvent.pointerUp(handle, coords(to));
}

function dropThread(slot, title, clientX, clientY) {
  const data = new Map();
  const dataTransfer = {
    setData: (key, value) => data.set(key, value),
    getData: (key) => data.get(key),
    get types() {
      return [...data.keys()];
    },
  };
  fireEvent.dragStart(slot.getByLabelText("Add " + title), { dataTransfer });
  fireEvent.drop(slot.getByLabelText("Thread canvas"), {
    dataTransfer,
    clientX,
    clientY,
  });
}

test("four levels keep mixed chats, sibling positions and group links through drag, ungroup, switch and reload", async () => {
  const checklist = { ...threads[0], id: "check", displayTitle: "Checklist" };
  const options = { threads: [...threads, checklist] };
  const slot = render("", options);
  const id = await createGroup(slot, "Milestone");
  const canvas = slot.getByLabelText("Thread canvas");
  canvas.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 2400,
    height: 1600,
  });
  const inside = (parent, name) =>
    nameFrame(slot, slot.getByLabelText("New group inside " + parent), name);
  nameFrame(slot, slot.getByText("New group"), "Draft");
  const release = nameFrame(
    slot,
    slot.getByLabelText("Rename group Draft"),
    "Release",
    true,
  );
  dropThread(slot, "Checklist", 40, 90);
  const mobile = inside("Release", "Mobile");
  const android = inside("Mobile", "Android");
  inside("Android", "Login");
  const signIn = nameFrame(
    slot,
    slot.getByLabelText("Rename group Login"),
    "Sign-in",
    true,
  );
  const [x, y] = geometry(signIn);
  dropThread(slot, "Alpha thread", x + 16, y + 60);
  dropThread(slot, "Beta thread", x + 332, y + 60);
  const web = inside("Release", "Web");
  const chats = slot.getAllByTestId("bb-thread-chat");
  const [check, a, b] = slot.getAllByRole("article");
  assert.equal(check.getAttribute("aria-description"), "Inside Release");
  for (const card of [a, b])
    assert.equal(card.getAttribute("aria-description"), "Inside Sign-in");
  const items = [release, mobile, android, signIn, web, check, a, b];
  const positions = () => items.map((item) => geometry(item).slice(0, 2));
  const before = positions();
  const translated = before.map(([x, y]) => [x + 80, y - 10]);
  dragHandle(slot, "group Release", [80, 36], [160, 26], () => {
    assert.deepEqual(positions(), translated);
  });
  assert.deepEqual(positions(), translated);
  const [sx, sy] = geometry(signIn);
  dragHandle(slot, "group Release", [160, 26], [sx + 30, sy + 20], () => {
    assert.ok(slot.getByText("Cannot move a group inside itself"));
  });
  assert.deepEqual(positions(), translated);

  const [ax, ay] = geometry(android);
  const [wx, wy] = geometry(web);
  dragHandle(slot, "group Android", [ax + 48, ay + 20], [wx + 72, wy + 80]);
  assert.equal(android.getAttribute("aria-description"), "Inside Web");
  for (const index of [0, 1, 4, 5])
    assert.deepEqual(positions()[index], translated[index]);
  for (const index of [2, 3, 6, 7]) {
    const [x, y] = translated[index];
    assert.deepEqual(positions()[index], [x + wx + 24 - ax, y + wy + 60 - ay]);
  }
  const finalCards = [check, a, b].map(geometry);
  const finalFrame = geometry(signIn);
  fireEvent.click(slot.getByLabelText("Ungroup Android"));
  assert.equal(signIn.getAttribute("aria-description"), "Inside Web");
  assert.equal(slot.queryByLabelText("Group Android"), null);
  assert.deepEqual([check, a, b].map(geometry), finalCards);
  assert.deepEqual(geometry(signIn), finalFrame);
  chats.forEach((chat, i) =>
    assert.equal(slot.getAllByTestId("bb-thread-chat")[i], chat),
  );

  const other = await rpc.createGroup({ name: "Separate" });
  route(slot, other.id);
  await slot.findByText("Add your first thread");
  assert.equal(slot.queryByLabelText("Group Release"), null);
  route(slot, id);
  await slot.findByLabelText("Group Sign-in");
  assert.deepEqual(slot.getAllByRole("article").map(geometry), finalCards);
  slot.lifecycle.unmount();

  const reopened = render(id, options);
  assert.deepEqual(
    geometry(await reopened.findByLabelText("Group Sign-in")),
    finalFrame,
  );
  const { layout } = await rpc.getGroup({ id });
  const names = new Map(layout.groups.map((g) => [g.id, g.name]));
  assert.deepEqual(
    layout.groups.map((g) => [g.name, names.get(g.parentId)]),
    [
      ["Release", undefined],
      ["Mobile", "Release"],
      ["Sign-in", "Web"],
      ["Web", "Release"],
    ],
  );
  assert.deepEqual(
    layout.cards.map((c) => [c.id, names.get(c.parentId)]),
    [
      ["check", "Release"],
      [threads[0].id, "Sign-in"],
      [threads[1].id, "Sign-in"],
    ],
  );
  assert.deepEqual(
    reopened
      .getAllByTestId("bb-thread-chat")
      .map((chat) => chat.dataset.threadId),
    ["check", ...threads.map((t) => t.id)],
  );
  assert.deepEqual(reopened.getAllByRole("article").map(geometry), finalCards);
  assert.deepEqual(host.harness.inspection.sdk.calls, []);
});

test("wrap existing groups and cards, move to root and back at zoom, then promote direct children", async () => {
  const slot = render("");
  const id = await createGroup(slot, "Wrap");
  const canvas = slot.getByLabelText("Thread canvas");
  canvas.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 1600,
    height: 900,
  });
  const group = nameFrame(slot, slot.getByText("New group"), "Inner");
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  const card = slot.getByRole("article");
  const original = geometry(card);
  for (const title of ["Inner", "Alpha thread"])
    fireEvent.click(slot.getByLabelText("Select " + title + " for grouping"));
  const outer = nameFrame(slot, slot.getByText("Group selected (2)"), "Outer");
  assert.deepEqual(geometry(card), original);
  for (const item of [group, card])
    assert.equal(item.getAttribute("aria-description"), "Inside Outer");
  fireEvent.click(slot.getByLabelText("Zoom in"));
  // Derive screen positions from the actual pan and zoom after reveal.
  function screen(item, dx, dy) {
    const [panX, panY, zoom] = card.parentElement.style.transform
      .match(/[-.\d]+/g)
      .map(Number);
    const [x, y] = geometry(item);
    return [panX + (x + dx) * zoom, panY + (y + dy) * zoom];
  }
  dragHandle(slot, "Alpha thread", screen(card, 16, 20), screen(group, 60, 90));
  assert.equal(card.getAttribute("aria-description"), "Inside Inner");
  dragHandle(slot, "group Inner", screen(group, 60, 20), [1200, 350]);
  assert.equal(group.getAttribute("aria-description"), "Canvas root");
  assert.equal(card.getAttribute("aria-description"), "Inside Inner");
  dragHandle(slot, "Alpha thread", screen(card, 16, 20), [850, 200]);
  assert.equal(card.getAttribute("aria-description"), null);
  dragHandle(slot, "group Inner", screen(group, 60, 20), screen(outer, 90, 90));
  dragHandle(slot, "Alpha thread", screen(card, 16, 20), screen(group, 60, 90));
  const last = geometry(card);
  fireEvent.click(slot.getByLabelText("Ungroup Inner"));
  assert.equal(card.getAttribute("aria-description"), "Inside Outer");
  fireEvent.click(slot.getByLabelText("Ungroup Outer"));
  assert.deepEqual(geometry(card), last);
  slot.lifecycle.unmount();
  const next = render(id);
  assert.deepEqual(geometry(await next.findByRole("article")), last);
  assert.equal((await rpc.getGroup({ id })).layout.groups, undefined);
});

test("selection keeps descendants attached and Escape restores a moving group", async () => {
  const slot = render("");
  const id = await createGroup(slot, "Combined");
  slot.getByLabelText("Thread canvas").getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 1400,
    height: 900,
  });
  nameFrame(slot, slot.getByText("New group"), "Parent");
  const inner = nameFrame(
    slot,
    slot.getByLabelText("New group inside Parent"),
    "Inner",
  );
  dropThread(slot, "Alpha thread", 60, 140);
  const card = slot.getByRole("article");
  const start = [geometry(inner), geometry(card)];
  for (const title of ["Inner", "Alpha thread"])
    fireEvent.click(slot.getByLabelText("Select " + title + " for grouping"));
  const wrapper = nameFrame(
    slot,
    slot.getByText("Group selected (2)"),
    "Wrapper",
  );
  assert.equal(wrapper.getAttribute("aria-description"), "Inside Parent");
  assert.equal(inner.getAttribute("aria-description"), "Inside Wrapper");
  assert.equal(card.getAttribute("aria-description"), "Inside Inner");
  const handle = capture(slot.getByLabelText("Move group Wrapper"));
  fireEvent.pointerDown(handle, { clientX: 70, clientY: 40 });
  fireEvent.pointerMove(handle, { clientX: 950, clientY: 200 });
  assert.notDeepEqual(geometry(card), start[1]);
  fireEvent.keyDown(handle, { key: "Escape" });
  fireEvent.pointerUp(handle, { clientX: 950, clientY: 200 });
  assert.deepEqual([geometry(inner), geometry(card)], start);
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  assert.equal(geometry(card)[0], start[1][0] + 8);
  slot.lifecycle.unmount();
  const restored = render(id);
  assert.equal(
    geometry(await restored.findByRole("article"))[0],
    start[1][0] + 8,
  );
  assert.equal(
    restored.getByLabelText("Group Wrapper").getAttribute("aria-description"),
    "Inside Parent",
  );
});

for (const zoom of [0.25, 1, 1.25]) {
  test(`empty group resize previews, cancels and steps in canvas units at ${zoom}x`, () => {
    const key = "thread-atlas:cards:proj_a";
    const group = { id: "g", name: "Space", x: 100, y: 200 };
    const layout = { cards: [], groups: [group], view: { x: 50, y: 30, zoom } };
    window.sessionStorage.setItem(key, JSON.stringify(layout));
    const saved = () => JSON.parse(window.sessionStorage.getItem(key));
    const slot = render(alpha.id);
    const frame = slot.getByLabelText("Group Space");
    const handle = capture(
      slot.getByRole("button", { name: "Resize group Space" }),
    );
    const [x, y, w, h] = geometry(frame);
    const start = { clientX: 120, clientY: 100 };
    const end = { clientX: 160, clientY: 160 };
    const expected = [x, y, w + 40 / zoom, h + 60 / zoom];
    for (const cancel of [
      () => fireEvent.keyDown(handle, { key: "Escape" }),
      () => fireEvent.lostPointerCapture(handle),
      () => fireEvent.pointerCancel(handle),
    ]) {
      fireEvent.pointerDown(handle, start);
      assert.equal(document.activeElement, handle);
      fireEvent.pointerMove(handle, end);
      assert.deepEqual(geometry(frame), expected);
      assert.deepEqual(saved(), layout);
      cancel();
      fireEvent.pointerUp(handle, end);
      assert.deepEqual(geometry(frame), [x, y, w, h]);
      assert.ok(slot.getByText("Undo").disabled);
    }
    fireEvent.pointerDown(handle, start);
    fireEvent.pointerMove(handle, { clientX: 0, clientY: 0 });
    assert.deepEqual(geometry(frame), [x, y, w, h]);
    fireEvent.pointerUp(handle, end);
    assert.deepEqual(geometry(frame), expected);
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    fireEvent.keyDown(handle, { key: "ArrowDown", shiftKey: true });
    assert.deepEqual(geometry(frame), [
      x,
      y,
      expected[2] - 8,
      expected[3] + 40,
    ]);
    assert.deepEqual(saved().groups, [
      {
        ...group,
        size: { width: 336 + 40 / zoom - 8, height: 144 + 60 / zoom + 40 },
      },
    ]);
    fireEvent.pointerDown(handle, start);
    fireEvent.pointerUp(handle, { clientX: -500, clientY: -500 });
    assert.deepEqual(saved().groups[0].size, { width: 336, height: 144 });
  });
}

for (const zoom of [0.5, 1.25]) {
  test(`resizing a populated group grows ancestors without disturbing chats at ${zoom}x`, async () => {
    const groups = Array.from({ length: 7 }, (_, i) => ({
      id: "g" + i,
      name: "Level " + i,
      x: 16 * i,
      y: 52 * i,
      ...(i
        ? { parentId: "g" + (i - 1) }
        : { size: { width: 400, height: 300 } }),
    }));
    const sibling = { id: "s", parentId: "g0", name: "Sibling", x: 16, y: 52 };
    const cards = [
      {
        id: threads[0].id,
        parentId: "g6",
        x: 140,
        y: 380,
        size: { width: 428, height: 512 },
      },
    ];
    const layout = {
      cards,
      groups: [...groups, sibling],
      view: { x: 0, y: 0, zoom },
    };
    const { id } = await rpc.createGroup({ name: "Tree", layout });
    const slot = render(id);
    const chat = await slot.findByTestId("bb-thread-chat");
    const draft = chat.appendChild(document.createElement("textarea"));
    draft.value = "unsent";
    const card = chat.closest("article");
    const other = slot.getByLabelText("Group Sibling");
    const fixed = [geometry(card), geometry(other)];
    const frames = groups.map((group) =>
      slot.getByLabelText("Group " + group.name),
    );
    const before = frames.map(geometry);
    const handle = capture(slot.getByLabelText("Resize group Level 6"));
    fireEvent.pointerDown(handle, { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(handle, { clientX: -900, clientY: -900 });
    assert.deepEqual(frames.map(geometry), before);
    const end = { clientX: 150, clientY: 175 };
    fireEvent.pointerMove(handle, end);
    const expanded = before.map(([x, y, w, h]) => [
      x,
      y,
      w + 50 / zoom,
      h + 75 / zoom,
    ]);
    assert.deepEqual(frames.map(geometry), expanded);
    assert.deepEqual([geometry(card), geometry(other)], fixed);
    assert.equal((await rpc.getGroup({ id })).revision, 0);
    fireEvent.pointerUp(handle, end);
    assert.deepEqual(frames.map(geometry), expanded);
    await waitFor(async () => {
      const { layout: saved } = await rpc.getGroup({ id });
      assert.deepEqual(saved.cards, cards);
      const expected = [...layout.groups];
      expected[6] = {
        ...groups[6],
        size: { width: 488 + 50 / zoom, height: 596 + 75 / zoom },
      };
      assert.deepEqual(saved.groups, expected);
    });
    const root = slot.getByLabelText("Resize group Level 0");
    fireEvent.keyDown(root, { key: "ArrowLeft" });
    assert.deepEqual(frames.map(geometry), expanded);
    fireEvent.keyDown(root, { key: "ArrowDown", shiftKey: true });
    const [x, y, w, h] = expanded[0];
    assert.deepEqual(geometry(frames[0]), [x, y, w, h + 40]);
    assert.deepEqual(frames.slice(1).map(geometry), expanded.slice(1));
    assert.deepEqual([geometry(card), geometry(other)], fixed);
    fireEvent.click(slot.getByText("Undo"));
    assert.deepEqual(frames.map(geometry), expanded);
    fireEvent.click(slot.getByLabelText("Fit group Level 6 to contents"));
    assert.deepEqual(frames.map(geometry), before);
    fireEvent.click(slot.getByText("Undo"));
    assert.deepEqual(frames.map(geometry), expanded);
    fireEvent.click(slot.getByText("Redo"));
    assert.deepEqual(frames.map(geometry), before);
    assert.deepEqual([geometry(card), geometry(other)], fixed);
    assert.ok(draft.isConnected && draft.value === "unsent");
  });
}

test("reserving a frame expanded above and left keeps its full area when the card leaves", () => {
  const slot = render(alpha.id);
  const frame = nameFrame(slot, slot.getByText("New group"), "Room");
  dropThread(slot, "Alpha thread", 20, 20);
  const card = slot.getByRole("article");
  const initial = geometry(card);
  const [x, y, w, h] = geometry(frame);
  assert.ok(x < 16 && y < 16);
  fireEvent.keyDown(slot.getByLabelText("Resize group Room"), {
    key: "ArrowRight",
  });
  assert.deepEqual(geometry(frame), [x, y, w + 8, h]);
  assert.deepEqual(geometry(card), initial);
  dragHandle(slot, "Alpha thread", [35, 40], [900, 200]);
  assert.equal(card.getAttribute("aria-description"), null);
  assert.deepEqual(geometry(frame), [x, y, w + 8, h]);
  fireEvent.click(slot.getByLabelText("Fit group Room to contents"));
  assert.deepEqual(geometry(frame), [x, y, 336, 144]);
});

test("reserved space accepts drops, survives removal and reload, and feeds canvas Fit", async () => {
  const slot = render("");
  const id = await createGroup(slot, "Reserve");
  const other = await rpc.createGroup({ name: "Other" });
  const frame = nameFrame(slot, slot.getByText("New group"), "Room");
  const handle = capture(slot.getByLabelText("Resize group Room"));
  fireEvent.pointerDown(handle, { clientX: 352, clientY: 160 });
  fireEvent.pointerUp(handle, { clientX: 2416, clientY: 816 });
  const reserved = [16, 16, 2400, 800];
  assert.deepEqual(geometry(frame), reserved);
  dropThread(slot, "Alpha thread", 1900, 720);
  assert.equal(
    slot.getByRole("article").getAttribute("aria-description"),
    "Inside Room",
  );
  assert.ok(geometry(frame)[3] > reserved[3]);
  fireEvent.click(slot.getByLabelText("Remove Alpha thread from canvas"));
  assert.deepEqual(geometry(frame), reserved);
  fireEvent.click(slot.getByLabelText("Fit to contents"));
  route(slot, other.id);
  await slot.findByText("Add your first thread");
  route(slot, id);
  const restored = await slot.findByLabelText("Group Room");
  assert.deepEqual(geometry(restored), reserved);
  const { layout } = await rpc.getGroup({ id });
  assertFitted(restored, layout.view);
  slot.lifecycle.unmount();
  host = await host.harness.lifecycle.reload(plugin);
  const next = render(id);
  const room = await next.findByLabelText("Group Room");
  assert.deepEqual(geometry(room), reserved);
  fireEvent.click(next.getByLabelText("Fit group Room to contents"));
  assert.deepEqual(geometry(room), [16, 16, 336, 144]);
  await waitFor(async () =>
    assert.equal((await rpc.getGroup({ id })).layout.groups[0].size, undefined),
  );
});

test("reject malformed hierarchies without replacing flat layouts", async () => {
  const { id } = await rpc.createGroup({ name: "Flat" });
  const { layout } = await rpc.getGroup({ id });
  const root = { id: "a", name: "Root", x: 0, y: 1 };
  const child = { ...root, id: "b", parentId: "a" };
  for (const groups of [
    [root, root],
    [child],
    [{ ...root, name: " " }],
    [{ ...root, size: { width: 335, height: 144 } }],
    [{ ...root, size: { width: 336, height: 143 } }],
    [{ ...root, size: { width: 336, height: 144, draft: "private" } }],
    [{ ...root, parentId: "a" }],
    [child, { ...root, parentId: "b" }],
  ]) {
    await assert.rejects(
      rpc.saveLayout({ id, revision: 0, layout: { ...layout, groups } }),
    );
  }
  await assert.rejects(
    rpc.saveLayout({
      id,
      revision: 0,
      layout: {
        ...layout,
        cards: [{ id: "c", x: 0, y: 1, parentId: "missing" }],
      },
    }),
  );
  assert.deepEqual((await rpc.getGroup({ id })).layout, layout);
});

function capture(handle) {
  let captured = null;
  handle.setPointerCapture = (id) => (captured = id);
  handle.hasPointerCapture = (id) => captured === id;
  handle.releasePointerCapture = () => (captured = null);
  return handle;
}

function arrangement(width = 1000, height = 700) {
  const other = { ...threads[0], id: "other", displayTitle: "Other" };
  const slot = render(alpha.id, { threads: [...threads, other] });
  const canvas = slot.getByLabelText("Thread canvas");
  canvas.getBoundingClientRect = () => ({ left: 80, top: 60, width, height });
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  const card = slot.getByRole("article");
  const move = capture(slot.getByLabelText("Move Alpha thread"));
  const resize = capture(slot.getByLabelText("Resize Alpha thread"));
  return { slot, canvas, card, move, resize };
}

function geometry({ style }) {
  return [style.left, style.top, style.width, style.height].map(parseFloat);
}

test("canvas history replays each add, gesture, raise and removal with the original stack", async () => {
  const slot = render("");
  const id = await createGroup(slot, "History");
  const undo = slot.getByRole("button", { name: "Undo" });
  const redo = slot.getByRole("button", { name: "Redo" });
  assert.ok(undo.disabled && redo.disabled);
  const state = () =>
    slot
      .queryAllByRole("article")
      .map((card) => [
        within(card).getByTestId("bb-thread-chat").dataset.threadId,
        ...geometry(card),
        card.style.zIndex,
      ]);
  const steps = [state()];
  for (const row of threads) {
    fireEvent.click(slot.getByLabelText("Add " + row.displayTitle));
    steps.push(state());
  }
  const chat = slot.getAllByTestId("bb-thread-chat")[0];
  for (const label of ["Move Alpha thread", "Resize Beta thread"]) {
    const handle = capture(slot.getByLabelText(label));
    fireEvent.pointerDown(handle, { clientX: 120, clientY: 100 });
    for (const clientX of [130, 180, 160])
      fireEvent.pointerMove(handle, { clientX, clientY: 130 });
    fireEvent.pointerUp(handle, { clientX: 160, clientY: 130 });
    steps.push(state());
  }
  assert.deepEqual(steps[3][0], [threads[0].id, 56, 46, 368, 600, "1"]);
  assert.deepEqual(steps[4][1], [threads[1].id, 400, 16, 408, 630, "1"]);
  fireEvent.pointerDown(chat);
  steps.push(state());
  assert.equal(steps[5][0].at(-1), "1");
  const remove = slot.getByLabelText("Remove Beta thread from canvas");
  fireEvent.pointerDown(remove);
  act(() => remove.focus());
  fireEvent.click(remove);
  steps.push(state());
  assert.equal(document.activeElement, slot.getByLabelText("Thread canvas"));
  for (const expected of steps.slice(0, -1).reverse()) {
    assert.ok(!undo.disabled);
    fireEvent.click(undo);
    assert.deepEqual(state(), expected);
    if (expected.length)
      assert.equal(slot.getAllByTestId("bb-thread-chat")[0], chat);
  }
  assert.ok(undo.disabled);
  for (const expected of steps.slice(1)) {
    assert.ok(!redo.disabled);
    fireEvent.click(redo);
    assert.deepEqual(state(), expected);
  }
  assert.ok(redo.disabled);
  fireEvent.click(undo);
  await waitFor(async () =>
    assert.deepEqual((await rpc.getGroup({ id })).layout.cards, [
      { id: threads[1].id, x: 400, y: 16, size: { width: 408, height: 630 } },
      { id: threads[0].id, x: 56, y: 46 },
    ]),
  );
  assert.deepEqual(host.harness.inspection.sdk.calls, []);
});

test("canvas history keeps shortcuts through restored chat autofocus until a click or Tab", () => {
  const { slot, canvas } = arrangement();
  for (const byTab of [true, false]) {
    fireEvent.click(slot.getByLabelText("Remove Alpha thread from canvas"));
    fireEvent.keyDown(canvas, { key: "z", ctrlKey: true });
    const composer = slot
      .getByTestId("bb-thread-chat")
      .appendChild(document.createElement("textarea"));
    act(() => composer.focus());
    assert.equal(document.activeElement, canvas);
    if (byTab) fireEvent.keyDown(canvas, { key: "Tab" });
    else fireEvent.pointerDown(composer);
    act(() => composer.focus());
    assert.equal(document.activeElement, composer);
    assert.equal(fireEvent.keyDown(composer, { key: "y", ctrlKey: true }), true);
    assert.ok(!slot.getByText("Redo").disabled);
  }
});

test("canvas history ignores canceled and unchanged gestures, reveal, pan and zoom", () => {
  const { slot, card, move, resize, canvas } = arrangement();
  fireEvent.pointerDown(resize, { clientX: 700, clientY: 800 });
  fireEvent.pointerUp(resize, { clientX: 0, clientY: 0 });
  fireEvent.click(slot.getByLabelText("Add Other"));
  fireEvent.click(slot.getByLabelText("Reveal Alpha thread"));
  fireEvent.click(slot.getByText("Undo"));
  const before = geometry(card);
  assert.deepEqual(before, [16, 16, 300, 360]);
  const start = { clientX: 100, clientY: 100 };
  for (const [handle, cancel] of [
    [move, () => fireEvent.keyDown(move, { key: "Escape" })],
    [resize, () => fireEvent.pointerCancel(resize)],
    [move, () => fireEvent.lostPointerCapture(move)],
    [move, () => fireEvent.pointerUp(move, start)],
    [resize, () => fireEvent.pointerUp(resize, { clientX: 50, clientY: 50 })],
  ]) {
    fireEvent.pointerDown(handle, start);
    fireEvent.pointerMove(handle, { clientX: 210, clientY: 260 });
    cancel();
    assert.equal(card.style.zIndex, "0");
    assert.deepEqual(geometry(card), before);
    assert.ok(!slot.getByText("Redo").disabled);
  }
  fireEvent.keyDown(resize, { key: "ArrowLeft" });
  fireEvent.click(slot.getByLabelText("Reveal Other"));
  fireEvent.click(slot.getByLabelText("Zoom out"));
  fireEvent.wheel(canvas, { deltaX: 33, deltaY: 45 });
  fireEvent.pointerDown(capture(canvas), start);
  fireEvent.pointerMove(canvas, { clientX: 130, clientY: 125 });
  fireEvent.pointerUp(canvas);
  assert.equal(document.activeElement, canvas);
  const view = card.parentElement.style.transform;
  assert.equal(fireEvent.keyDown(canvas, { key: "y", ctrlKey: true }), false);
  assert.equal(card.style.zIndex, "1");
  assert.equal(card.parentElement.style.transform, view);
  fireEvent.keyDown(canvas, { key: "z", metaKey: true });
  fireEvent.keyDown(canvas, { key: "z", ctrlKey: true });
  assert.deepEqual(slot.getAllByRole("article"), [card]);
  assert.equal(card.parentElement.style.transform, view);
});

test("canvas history branches independently through navigation and autosaves both restored boards", async () => {
  const slot = render("");
  const first = await createGroup(slot, "Shared name");
  const second = (await rpc.createGroup({ name: "Shared name" })).id;
  const open = async (id) => {
    route(slot, "");
    await slot.findByText(id);
    route(slot, id);
    return slot.findByLabelText("Thread canvas");
  };
  for (const id of [first, second]) {
    if (id === second) await open(id);
    assert.ok(
      slot.getByText("Undo").disabled && slot.getByText("Redo").disabled,
    );
    fireEvent.click(slot.getByLabelText("Add Alpha thread"));
    fireEvent.keyDown(slot.getByLabelText("Move Alpha thread"), {
      key: id === first ? "ArrowRight" : "ArrowDown",
    });
    fireEvent.click(slot.getByText("Undo"));
  }
  const canvas = await open(first);
  assert.ok(!slot.getByText("Redo").disabled);
  fireEvent.keyDown(slot.getByLabelText("Resize Alpha thread"), {
    key: "ArrowRight",
  });
  assert.ok(slot.getByText("Redo").disabled);
  fireEvent.keyDown(canvas, { key: "z", ctrlKey: true });
  fireEvent.keyDown(canvas, { key: "Z", ctrlKey: true, shiftKey: true });
  assert.deepEqual(geometry(slot.getByRole("article")), [16, 16, 376, 600]);
  const other = await open(second);
  fireEvent.keyDown(other, { key: "Z", metaKey: true, shiftKey: true });
  assert.deepEqual(geometry(slot.getByRole("article")), [16, 24, 368, 600]);
  await open(first);
  fireEvent.click(slot.getByText("Undo"));
  slot.lifecycle.unmount();
  await waitFor(() => assert.equal(window.sessionStorage.length, 0));
  host = await host.harness.lifecycle.reload(plugin);
  const restored = render(first);
  assert.deepEqual(
    geometry(await restored.findByRole("article")),
    [16, 16, 368, 600],
  );
  route(restored, second);
  assert.deepEqual(
    geometry(await restored.findByRole("article")),
    [16, 24, 368, 600],
  );
  assert.deepEqual(host.harness.inspection.sdk.calls, []);
});

test("canvas history yields to editors and IME, and keeps note text through layout undo", () => {
  const { slot, canvas } = arrangement();
  const chat = slot.getByTestId("bb-thread-chat");
  const composer = chat.appendChild(document.createElement("div"));
  composer.setAttribute("contenteditable", "true");
  const child = composer.appendChild(document.createElement("span"));
  child.textContent = "draft";
  fireEvent.click(slot.getByText("New note"));
  const editor = slot.getByLabelText("Note text");
  const note = editor.closest("article");
  const before = geometry(note);
  fireEvent.keyDown(slot.getByLabelText("Move Note"), { key: "ArrowDown" });
  const moved = geometry(note);
  fireEvent.change(editor, { target: { value: "latest" } });
  const search = slot.getByLabelText("Search threads");
  fireEvent.change(search, { target: { value: "Alpha" } });
  const { input } = searchCanvas(slot, "latest");
  for (const target of [input, editor, child, chat, search]) {
    for (const shortcut of [
      { key: "z", ctrlKey: true },
      { key: "z", metaKey: true, shiftKey: true },
      { key: "y", ctrlKey: true },
    ])
      assert.equal(fireEvent.keyDown(target, shortcut), true);
  }
  fireEvent.keyDown(input, { key: "Escape" });
  fireEvent.keyDown(canvas, { key: "z", ctrlKey: true, isComposing: true });
  fireEvent.keyDown(canvas, { key: "z", ctrlKey: true, altKey: true });
  assert.deepEqual(geometry(note), moved);
  assert.ok(slot.getByText("Redo").disabled);
  fireEvent.click(slot.getByText("Undo"));
  assert.deepEqual(geometry(note), before);
  assert.equal(editor.value, "latest");
  fireEvent.click(slot.getByText("Undo"));
  assert.equal(slot.queryByLabelText("Note text"), null);
  fireEvent.click(slot.getByText("Redo"));
  assert.equal(slot.getByLabelText("Note text").value, "latest");
  assert.equal(child.textContent, "draft");
  assert.ok(child.isConnected);
});

for (const zoom of [0.8, 1, 1.25]) {
  test(`header and corner track screen deltas at ${zoom}x after pan`, () => {
    const { slot, canvas, card, move, resize } = arrangement();
    fireEvent.wheel(canvas, { deltaX: 35, deltaY: -73 });
    if (zoom !== 1)
      fireEvent.click(slot.getByLabelText(zoom > 1 ? "Zoom in" : "Zoom out"));
    const transform = card.parentElement.style.transform;
    for (const handle of [move, resize]) {
      const start = { clientX: 150, clientY: 210 };
      const end = { clientX: 110, clientY: 270 };
      const before = geometry(card);
      fireEvent.pointerDown(handle, start);
      assert.equal(document.activeElement, handle);
      fireEvent.pointerMove(handle, start);
      fireEvent.pointerMove(handle, { ...end, pointerId: 2 });
      assert.deepEqual(geometry(card), before);
      fireEvent.pointerMove(handle, { clientX: 91, clientY: 235 });
      fireEvent.pointerMove(handle, end);
      const expected = [...before];
      const axis = handle === move ? 0 : 2;
      expected[axis] -= 40 / zoom;
      expected[axis + 1] += 60 / zoom;
      assert.deepEqual(geometry(card), expected);
      fireEvent.pointerUp(handle, end);
      fireEvent.lostPointerCapture(handle);
      assert.deepEqual(geometry(card), expected);
      assert.equal(card.parentElement.style.transform, transform);
    }
    const final = geometry(card);
    slot.lifecycle.unmount();
    assert.deepEqual(geometry(render(alpha.id).getByRole("article")), final);
  });
}

test("Escape, pointer cancellation and capture loss discard only the current gesture", () => {
  const { card, move, resize } = arrangement();
  fireEvent.keyDown(move, { key: "ArrowLeft", shiftKey: true });
  const before = [-24, 16, 368, 600];
  for (const [handle, cancel] of [
    [move, () => fireEvent.keyDown(move, { key: "Escape" })],
    [move, () => fireEvent.pointerCancel(move)],
    [resize, () => fireEvent.lostPointerCapture(resize)],
  ]) {
    const end = { clientX: 440, clientY: 230 };
    fireEvent.pointerDown(handle, { clientX: 120, clientY: 50 });
    fireEvent.pointerMove(handle, end);
    assert.notDeepEqual(geometry(card), before);
    cancel();
    assert.deepEqual(geometry(card), before);
    fireEvent.pointerUp(handle, end);
    assert.deepEqual(geometry(card), before);
  }
});

test("resize starts at responsive bounds, clamps both axes and feeds placement, reveal and Fit", () => {
  const { slot, canvas, card, resize } = arrangement(360, 500);
  fireEvent.pointerDown(resize, { clientX: 300, clientY: 440 });
  fireEvent.pointerMove(resize, { clientX: 0, clientY: 0 });
  assert.deepEqual(geometry(card), [16, 16, 300, 360]);
  fireEvent.pointerUp(resize, { clientX: 320, clientY: 460 });
  assert.deepEqual(geometry(card), [16, 16, 348, 488]);
  fireEvent.keyDown(resize, { key: "ArrowRight" });
  fireEvent.keyDown(resize, { key: "ArrowDown", shiftKey: true });
  assert.deepEqual(geometry(card), [16, 16, 356, 528]);
  fireEvent.click(slot.getByLabelText("Add Other"));
  assert.equal(slot.getByRole("article", { name: "Other" }).style.top, "560px");
  fireEvent.click(slot.getByLabelText("Remove Other from canvas"));
  canvas.getBoundingClientRect = () => ({ width: 500, height: 600 });
  fireEvent.wheel(canvas, { deltaX: -500, deltaY: -1000 });
  fireEvent.click(slot.getByLabelText("Reveal Alpha thread"));
  const revealed = slot.getByRole("article");
  assert.equal(
    revealed.parentElement.style.transform,
    "translate(112px, 40px) scale(1)",
  );
  canvas.getBoundingClientRect = () => ({ width: 210, height: 296 });
  fireEvent.click(slot.getByLabelText("Fit to contents"));
  assert.equal(
    revealed.parentElement.style.transform,
    "translate(8px, 8px) scale(0.5)",
  );
});

test("a new card fits beside a wider window without wasting a column", () => {
  const { slot, resize } = arrangement(900, 700);
  fireEvent.pointerDown(resize, { clientX: 380, clientY: 610 });
  fireEvent.pointerUp(resize, { clientX: 492, clientY: 610 });
  fireEvent.click(slot.getByLabelText("Add Other"));
  const other = slot.getByRole("article", { name: "Other" });
  assert.deepEqual(geometry(other), [512, 16, 368, 600]);
});

test("focus keeps both chats live, restores keyboard focus and never saves the temporary view", async () => {
  const running = { ...threads[1], runtimeStatus: "active" };
  const { id } = await rpc.createGroup({ name: "Working board" });
  const layout = {
    cards: [
      { id: threads[0].id, x: 120, y: 80, size: { width: 520, height: 640 } },
      { id: running.id, x: 500, y: 210 },
    ],
    view: { x: -53, y: 19, zoom: 0.8 },
  };
  await rpc.saveLayout({ id, revision: 0, layout });
  const slot = render(id, { threads: [threads[0], running] });
  const canvas = await slot.findByLabelText("Thread canvas");
  const [back, front] = slot.getAllByRole("article");
  const world = back.parentElement;
  const transform = world.style.transform;
  const chat = within(back).getByTestId("bb-thread-chat");
  const other = within(front).getByTestId("bb-thread-chat");
  const draft = chat.appendChild(document.createElement("textarea"));
  draft.value = "unsent";
  const previous = other.appendChild(document.createElement("textarea"));
  act(() => previous.focus());
  const button = within(back).getByLabelText("Focus Alpha thread");
  assert.ok(within(front).getByText("Working"));
  assert.equal(fireEvent.pointerDown(button), false);
  fireEvent.click(button);
  assert.ok(document.activeElement === slot.getByText("Back to board"));
  assert.equal(world.style.transform, "");
  assert.equal(back.firstElementChild.style.zoom, "1");
  assert.deepEqual(slot.getAllByRole("article"), [back]);
  assert.equal(slot.queryByRole("searchbox"), null);
  assert.equal(slot.queryByRole("group", { name: "Canvas navigation" }), null);
  assert.equal(slot.queryByRole("button", { name: "Move Alpha thread" }), null);
  assert.equal(slot.queryByRole("button", { name: "Resize Alpha thread" }), null);
  assert.ok(draft.isConnected && other.isConnected);
  assert.equal(draft.value, "unsent");
  act(() => draft.focus());
  fireEvent.pointerDown(draft);
  draft.value += " edit";
  fireEvent.wheel(canvas, { deltaX: 120 });
  running.hasPendingInteraction = true;
  route(slot, id);
  assert.ok(within(front).getByText("Waiting"));
  assert.equal(fireEvent.keyDown(draft, { key: "Escape" }), false);
  assert.ok(document.activeElement === previous);
  assert.equal(world.style.transform, transform);
  assert.deepEqual(geometry(back), [120, 80, 520, 640]);
  assert.deepEqual([back.style.zIndex, front.style.zIndex], ["0", "1"]);
  assert.ok(draft.isConnected && other.isConnected);
  assert.equal(draft.value, "unsent edit");

  act(() => button.focus());
  fireEvent.click(button);
  fireEvent.click(slot.getByText("Back to board"));
  assert.ok(document.activeElement === button);
  assert.equal(back.style.zIndex, "0");
  await act(async () => {});
  assert.equal(slot.inspection.rpcCalls.length, 1);
  const saved = await rpc.getGroup({ id });
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.layout, layout);
});

test("focused chat yields Escape to BB dialogs, other controls and composition", () => {
  const { slot, move } = arrangement();
  act(() => move.focus());
  fireEvent.click(slot.getByLabelText("Focus Alpha thread"));
  const button = slot.getByText("Back to board");
  const escape = { key: "Escape" };
  for (const role of ["dialog", "alertdialog"]) {
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("role", role);
    assert.equal(fireEvent.keyDown(dialog, escape), true);
    assert.equal(fireEvent.keyDown(button, escape), true);
    dialog.remove();
  }
  assert.equal(fireEvent.keyDown(slot.getByText("Copy link"), escape), true);
  assert.equal(fireEvent.keyDown(button, { ...escape, isComposing: true }), true);
  assert.equal(fireEvent.keyDown(button, { ...escape, repeat: true }), true);
  button.addEventListener("keydown", (e) => e.preventDefault(), { once: true });
  fireEvent.keyDown(button, escape);
  assert.ok(slot.getByText("Back to board"));
  assert.equal(fireEvent.keyDown(button, escape), false);
  assert.ok(document.activeElement === move);
  assert.equal(slot.queryByText("Back to board"), null);
  assert.equal(fireEvent.keyDown(button, escape), true);
});

test("focus opens a compact card without replacing its overview or legacy layout", () => {
  const key = "thread-atlas:cards:proj_a";
  const data = JSON.stringify({
    cards: [{ id: threads[0].id, x: 0, y: 0 }],
    view: { x: 54, y: 12, zoom: 0.2 },
  });
  window.sessionStorage.setItem(key, data);
  const slot = render(alpha.id);
  const button = slot.getByLabelText("Focus Alpha thread");
  const world = slot.getByRole("article").parentElement;
  const before = world.style.transform;
  assert.equal(slot.queryByTestId("bb-thread-chat"), null);
  fireEvent.click(button);
  assert.ok(slot.getByTestId("bb-thread-chat"));
  fireEvent.click(slot.getByText("Back to board"));
  assert.ok(document.activeElement === button);
  assert.equal(world.style.transform, before);
  assert.ok(slot.getByLabelText("Zoom to Alpha thread · Idle"));
  assert.equal(window.sessionStorage.getItem(key), data);
});

test("overlapping cards surface by pointer, focus or picker without disturbing chat input", () => {
  const { slot, card, move } = arrangement();
  fireEvent.click(slot.getByLabelText("Add Other"));
  const other = slot.getByRole("article", { name: "Other" });
  const moveOther = capture(slot.getByLabelText("Move Other"));
  fireEvent.pointerDown(moveOther, { clientX: 484, clientY: 100 });
  fireEvent.pointerUp(moveOther, { clientX: 100, clientY: 100 });
  assert.deepEqual(geometry(card), geometry(other));
  assert.equal(other.style.zIndex, "1");
  fireEvent.click(slot.getByLabelText("Reveal Alpha thread"));
  assert.equal(card.style.zIndex, "1");
  fireEvent.focus(moveOther);
  assert.equal(other.style.zIndex, "1");
  const chat = within(card).getByTestId("bb-thread-chat");
  const composer = document.createElement("textarea");
  composer.value = "unsent draft";
  chat.append(composer);
  for (const target of [chat, composer, within(card).getByRole("link")]) {
    assert.equal(
      fireEvent.pointerDown(target, { clientX: 100, clientY: 150 }),
      true,
    );
    assert.equal(card.style.zIndex, "1");
    fireEvent.pointerMove(target, { clientX: 200, clientY: 250 });
    fireEvent.pointerUp(target, { clientX: 200, clientY: 250 });
    assert.equal(
      fireEvent.keyDown(target, { key: "ArrowRight", shiftKey: true }),
      true,
    );
    assert.deepEqual(geometry(card), [16, 16, 368, 600]);
  }
  assert.equal(composer.value, "unsent draft");
  assert.equal(move.hasPointerCapture(1), false);
  assert.equal(slot.getAllByRole("article")[0], card);
  slot.lifecycle.unmount();
  const restored = render(alpha.id);
  assert.equal(
    restored.getByRole("article", { name: "Alpha thread" }).style.zIndex,
    "1",
  );
});

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alpha,
  createGroupFromForm,
  fireEvent,
  host,
  projects,
  readGroup,
  reloadHost,
  render,
  route,
  rpc,
  threads,
  waitFor,
  window,
} from "./fixtures/canvas.test.mjs";

function note(text) {
  return {
    id: "note_" + crypto.randomUUID(),
    kind: "note",
    text,
    x: 16,
    y: 16,
  };
}

const view = { x: 0, y: 0, zoom: 1 };

test("stale deletion requires review and a second confirmation, including after rename", async () => {
  const board = await rpc.createGroup({ name: "Board" });
  const { id } = board;
  const slot = render(id);
  fireEvent.click(await slot.findByText("Delete group"));
  const layout = { view, cards: [note("New content")] };
  assert.equal(await rpc.saveLayout({ id, revision: 0, layout }), 1);
  fireEvent.click(slot.getByText("Confirm deletion"));
  const review = await slot.findByText("Review saved group");
  assert.ok(slot.getByText("Confirm deletion").disabled);
  assert.deepEqual((await readGroup({ id })).layout, layout);
  fireEvent.click(review);
  assert.equal((await slot.findByLabelText("Note text")).value, "New content");
  assert.ok(!slot.queryByText("Confirm deletion"));

  await rpc.renameGroup({ id, name: "Updated", previousName: board.name });
  assert.equal(await rpc.deleteGroup({ ...board, revision: 1 }), "conflict");
  assert.equal((await readGroup({ id })).name, "Updated");
  await assert.rejects(rpc.deleteGroup({ id }));
});

test("delete waits for the current edit, and a late save cannot resurrect it", async () => {
  const { id } = await rpc.createGroup({ name: "Board" });
  const release = Promise.withResolvers();
  const save = rpc.saveLayout;
  rpc.saveLayout = async (input) => {
    await release.promise;
    return save(input);
  };
  const slot = render(id);
  fireEvent.click(await slot.findByText("New note"));
  await slot.findByText("Saving…");
  fireEvent.click(slot.getByText("Delete group"));
  fireEvent.click(slot.getByText("Confirm deletion"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await readGroup({ id })).revision, 0);
  release.resolve();
  await waitFor(async () => assert.equal(await readGroup({ id }), null));
  assert.equal(
    await save({ id, revision: 1, layout: { cards: [], view } }),
    "missing",
  );
});

test("a deleted board's draft reopens only for its owner and can be copied", async () => {
  const board = await rpc.createGroup({ name: "Board" });
  const slot = render(board.id);
  await slot.findByText("New note");
  assert.equal(await rpc.deleteGroup({ ...board, revision: 0 }), "deleted");
  fireEvent.click(slot.getByText("New note"));
  fireEvent.change(slot.getByLabelText("Note text"), {
    target: { value: "Keep me" },
  });
  await slot.findByText(/original group was deleted/);
  slot.lifecycle.unmount();

  const get = rpc.getGroup;
  rpc.getGroup = (input) =>
    host.harness.behavior.callRpc("getGroup", input, {
      experimental_user: { id: "other" },
    });
  const other = render(board.id);
  await other.findByText("Group unavailable");
  assert.ok(!other.queryByText("Save a copy"));
  other.lifecycle.unmount();
  rpc.getGroup = get;

  const restored = render(board.id);
  assert.equal((await restored.findByLabelText("Note text")).value, "Keep me");
  fireEvent.click(restored.getByText("Save a copy"));
  const id = await createGroupFromForm(restored, "Recovered");
  assert.equal((await readGroup({ id })).layout.cards[0].text, "Keep me");
  assert.equal(await readGroup({ id: board.id }), null);
  assert.equal(window.sessionStorage.length, 0);
});

test("oversized notes stay editable, can be exported, and save after shrinking", async (t) => {
  let exported;
  t.mock.method(
    globalThis.__bbPluginRuntime.pluginSdkApp,
    "experimental_saveFile",
    async (file) => {
      exported = file;
      return "started";
    },
  );
  const { id } = await rpc.createGroup({ name: "Board" });
  const slot = render(id);
  fireEvent.click(await slot.findByText("New note"));
  const field = slot.getByLabelText("Note text");
  const text = "x".repeat(270000);
  fireEvent.change(field, { target: { value: text } });
  await slot.findByText(/exceeds 256 KiB/);
  const old = await readGroup({ id });
  assert.notEqual(old.layout.cards[0]?.text, text);
  fireEvent.click(slot.getByText("Export layout"));
  const data = JSON.parse(await exported.blob.text());
  assert.equal(data.layout.cards[0].text, text);
  fireEvent.click(slot.getByText("Save a copy"));
  fireEvent.change(slot.getByLabelText("Group name"), {
    target: { value: "New" },
  });
  fireEvent.click(slot.getByText("Create group"));
  await slot.findByText(/Shorten the name/);
  assert.equal((await rpc.listGroups()).length, 1);
  fireEvent.click(slot.getByText("Cancel"));
  fireEvent.change(field, { target: { value: "Short" } });
  fireEvent.click(slot.getByText("Retry save"));
  await waitFor(() => assert.ok(!slot.queryByRole("alert")));
  await waitFor(async () =>
    assert.equal((await readGroup({ id })).layout.cards[0].text, "Short"),
  );
});

test("the KV budget includes UTF-8 bytes, escaping, drawing samples, name and revision", async () => {
  const { id } = await rpc.createGroup({ name: "A" });
  const original = await readGroup({ id });
  const layout = {
    cards: [note('😀\n"')],
    view,
    strokes: [
      [
        [0, 0],
        [1, 1],
      ],
    ],
  };
  const overhead = Buffer.byteLength(
    JSON.stringify({ ...original, revision: 1, layout }),
  );
  layout.cards[0].text += "x".repeat(256 * 1024 - overhead);
  assert.equal(await rpc.saveLayout({ id, revision: 0, layout }), 1);
  const stored = await readGroup({ id });
  assert.equal(Buffer.byteLength(JSON.stringify(stored)), 256 * 1024);
  assert.equal(
    await rpc.renameGroup({ id, name: "AB", previousName: "A" }),
    "capacity",
  );
  layout.strokes[0].push([2, 2]);
  assert.equal(await rpc.saveLayout({ id, revision: 1, layout }), "capacity");
  assert.equal(await rpc.createGroup({ name: "Copy", layout }), "capacity");
  assert.deepEqual(await readGroup({ id }), stored);
});

test("reveal and unchanged fit do not write, and a pan cannot invalidate another editor", async () => {
  const layout = { view, cards: [{ id: threads[0].id, x: 16, y: 16 }] };
  const { id } = await rpc.createGroup({ name: "Board", layout });
  const slot = render(id);
  fireEvent.click(await slot.findByLabelText("Reveal Alpha thread"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    slot.inspection.rpcCalls.map((c) => c.method),
    ["getGroup"],
  );
  fireEvent.click(slot.getByLabelText("Fit to contents"));
  await waitFor(async () =>
    assert.notDeepEqual((await readGroup({ id })).layout.view, view),
  );
  fireEvent.click(slot.getByLabelText("Fit to contents"));
  assert.ok(!slot.queryByText("Saving…"));
  fireEvent.wheel(slot.getByLabelText("Thread canvas"), { deltaX: 25 });
  await waitFor(() => assert.ok(!slot.queryByText("Saving…")));
  assert.equal((await readGroup({ id })).revision, 0);
  assert.deepEqual(
    slot.inspection.rpcCalls.map((c) => c.method),
    ["getGroup", "saveView", "saveView"],
  );
  const edited = { view, cards: [note("In tab B")] };
  assert.equal(await rpc.saveLayout({ id, revision: 0, layout: edited }), 1);
  assert.equal(
    await rpc.saveView({ id, revision: 0, view: { ...view, x: 22 } }),
    null,
  );
  assert.deepEqual((await readGroup({ id })).layout, edited);
});

test("a pan sends only navigation data even for ink-heavy boards", async () => {
  const strokes = Array.from({ length: 100 }, () =>
    Array.from({ length: 140 }, (_, i) => [i + 0.12, i + 0.34]),
  );
  const { id } = await rpc.createGroup({
    name: "Board",
    layout: { cards: [], view, strokes },
  });
  const save = rpc.saveView;
  let request;
  rpc.saveView = (input) => {
    request = input;
    return save(input);
  };
  const slot = render(id);
  fireEvent.wheel(await slot.findByLabelText("Thread canvas"), { deltaX: 3 });
  await waitFor(async () =>
    assert.equal((await readGroup({ id })).layout.view.x, -3),
  );
  const { writer, ...navigation } = request;
  assert.match(
    writer,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  assert.deepEqual(navigation, { id, revision: 0, view: { ...view, x: -3 } });
  assert.deepEqual((await readGroup({ id })).layout.strokes, strokes);
});

test("deleting a focused note restores board controls and undo", async () => {
  const { id } = await rpc.createGroup({ name: "Board" });
  const slot = render(id);
  fireEvent.click(await slot.findByText("New note"));
  fireEvent.change(slot.getByLabelText("Note text"), {
    target: { value: "Hello" },
  });
  fireEvent.click(slot.getByLabelText("Remove Note from canvas"));
  fireEvent.click(slot.getByLabelText("Focus Note"));
  assert.ok(slot.getByLabelText("Back to board"));
  fireEvent.click(slot.getByText("Delete note"));
  assert.ok(document.activeElement === slot.getByLabelText("Thread canvas"));
  assert.ok(slot.getByRole("group", { name: "Canvas navigation" }));
  assert.ok(slot.getByRole("complementary", { name: "Thread picker" }));
  fireEvent.click(slot.getByText("Undo"));
  assert.equal(slot.getByLabelText("Note text").value, "Hello");
  assert.ok(!slot.queryByLabelText("Back to board"));
});

test("card lookup overrides stale picker, search and minimap labels until access returns", (t) => {
  const row = threads[0];
  const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
  const thread = { ...row, visibility: "hidden" };
  t.mock.method(sdk, "experimental_useThread", () => ({
    status: "ready",
    thread,
  }));
  window.sessionStorage.setItem(
    "thread-atlas:cards:proj_a",
    JSON.stringify([{ id: row.id, x: 16, y: 16 }]),
  );
  const slot = render(alpha.id);
  assert.ok(slot.getByText("Thread unavailable"));
  assert.ok(!slot.queryByLabelText("Reveal Alpha thread"));
  const map = slot.getByLabelText("Navigate minimap");
  fireEvent.keyDown(map, { key: "Home" });
  assert.doesNotMatch(map.textContent, /Alpha thread/);
  fireEvent.click(slot.getByLabelText("Search canvas"));
  assert.doesNotMatch(slot.getByRole("dialog").textContent, /Alpha thread/);
  fireEvent.click(slot.getByLabelText("Close search"));
  assert.ok(!slot.queryByTestId("bb-thread-chat"));
  thread.visibility = "visible";
  route(slot, alpha.id);
  assert.ok(slot.getByLabelText("Reveal Alpha thread"));
  assert.match(map.textContent, /Alpha thread/);
});

test("typing in a note skips full picker scans, but a feed update refreshes matches", (t) => {
  const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
  let reads = 0;
  const rows = Array.from({ length: 5000 }, (_, i) => ({
    ...threads[0],
    id: "thread_" + i,
    get displayTitle() {
      reads++;
      return "Title " + i;
    },
  }));
  const feed = { projects, threads: rows, status: "ready" };
  t.mock.method(sdk, "experimental_useSidebarThreads", () => feed);
  const slot = render(alpha.id);
  fireEvent.change(slot.getByLabelText("Search threads"), {
    target: { value: "Title 4999" },
  });
  assert.ok(slot.getByLabelText("Add Title 4999"));
  fireEvent.click(slot.getByText("New note"));
  reads = 0;
  fireEvent.change(slot.getByLabelText("Note text"), {
    target: { value: "a" },
  });
  assert.ok(reads < 10, "title reads: " + reads);
  feed.threads = rows.slice(0, -1);
  route(slot, alpha.id);
  assert.ok(!slot.queryByLabelText("Add Title 4999"));
});

test("a delayed write serializes only mutations of its own board", async (t) => {
  const a = await rpc.createGroup({ name: "A" });
  const b = await rpc.createGroup({ name: "B" });
  const kv = host.bb.storage.kv;
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const set = kv.set.bind(kv);
  const writes = t.mock.method(kv, "set", async (key, value) => {
    if (key.endsWith(a.id)) {
      started.resolve();
      await release.promise;
    }
    return set(key, value);
  });
  const first = rpc.renameGroup({
    id: a.id,
    name: "First",
    previousName: a.name,
  });
  await started.promise;
  const second = rpc.renameGroup({
    id: b.id,
    name: "Second",
    previousName: b.name,
  });
  const third = rpc.renameGroup({
    id: a.id,
    name: "Third",
    previousName: "First",
  });
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(
      writes.mock.calls.map((c) => c.arguments[1].name),
      ["First", "Second"],
    );
  } finally {
    release.resolve();
    await Promise.all([first, second, third]);
  }
  assert.equal((await readGroup({ id: a.id })).name, "Third");
});

test("a rejected rename preserves the cached summary and releases its write queue", async (t) => {
  const board = await rpc.createGroup({ name: "Original" });
  const kv = host.bb.storage.kv;
  const write = t.mock.method(kv, "set", async () => {
    throw new Error("Storage unavailable");
  });
  await assert.rejects(
    rpc.renameGroup({
      id: board.id,
      name: "Uncommitted",
      previousName: board.name,
    }),
  );
  assert.deepEqual(await rpc.listGroups(), [board]);
  write.mock.restore();
  const updated = await rpc.renameGroup({
    id: board.id,
    name: "Committed",
    previousName: board.name,
  });
  assert.deepEqual(await rpc.listGroups(), [updated]);
});

test("listing bounds cold reads and reuses summaries across edits, renames and deletion", async (t) => {
  const layout = { view, cards: [note("x".repeat(100000))] };
  for (let i = 0; i < 20; i++)
    await rpc.createGroup({ name: "Board " + i, layout });
  await reloadHost();
  const kv = host.bb.storage.kv;
  const read = kv.get.bind(kv);
  let live = 0,
    peak = 0;
  const reads = t.mock.method(kv, "get", async (key) => {
    peak = Math.max(peak, ++live);
    await new Promise((resolve) => setImmediate(resolve));
    live--;
    return read(key);
  });
  const [boards, concurrent] = await Promise.all([
    rpc.listGroups(),
    rpc.listGroups(),
  ]);
  assert.deepEqual(concurrent, boards);
  assert.equal(boards.length, 20);
  assert.ok(peak > 0 && peak <= 8);
  assert.deepEqual(await rpc.listGroups(), boards);
  assert.equal(reads.mock.calls.length, 20);
  await rpc.renameGroup({
    id: boards[0].id,
    name: "New name",
    previousName: boards[0].name,
  });
  await rpc.deleteGroup({ ...boards[1], revision: 0 });
  const before = reads.mock.calls.length;
  const changed = await rpc.listGroups();
  assert.equal(reads.mock.calls.length, before);
  assert.equal(changed.length, 19);
  assert.equal(changed.find((b) => b.id === boards[0].id).name, "New name");
  assert.ok(!changed.some((b) => b.id === boards[1].id));
});

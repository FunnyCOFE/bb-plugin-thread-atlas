import assert from "node:assert/strict";
import { test } from "node:test";
import { useEffect } from "react";
import {
  alpha,
  beta,
  fireEvent,
  host,
  projects,
  readGroup,
  render,
  route,
  rpc,
  threads,
  waitFor,
  window,
} from "./fixtures/canvas.test.mjs";

const view = { x: 0, y: 0, zoom: 1 };
const note = (text) => ({
  id: "note_" + crypto.randomUUID(),
  kind: "note",
  text,
  x: 16,
  y: 16,
});
const change = (slot, text) =>
  fireEvent.change(slot.getByLabelText("Note text"), {
    target: { value: text },
  });
const checkpoint = (id) =>
  JSON.parse(window.sessionStorage.getItem("thread-atlas:unsaved:" + id));
const tick = () => new Promise((r) => setImmediate(r));

test("legacy quota failure warns, exports the current text and preserves edits across routes", async (t) => {
  const slot = render(alpha.id);
  fireEvent.click(slot.getByText("New note"));
  change(slot, "Before");
  const original = window.Storage.prototype.setItem;
  const mock = t.mock.method(
    window.Storage.prototype,
    "setItem",
    function (key, value) {
      if (value.length > 10000)
        throw new window.DOMException("Full", "QuotaExceededError");
      return original.call(this, key, value);
    },
  );
  change(slot, "x".repeat(180000));
  assert.equal(slot.getByLabelText("Note text").value.length, 180000);
  assert.ok(slot.getByText(/only in memory/));
  const unload = new window.Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unload);
  assert.ok(unload.defaultPrevented);
  fireEvent.click(slot.getByLabelText("All groups"));
  assert.equal(slot.inspection.navigateCalls.length, 0);
  let file;
  t.mock.method(
    globalThis.__bbPluginRuntime.pluginSdkApp,
    "experimental_saveFile",
    async (request) => {
      file = request;
      return "started";
    },
  );
  fireEvent.click(slot.getByText("Export layout"));
  assert.equal(
    JSON.parse(await file.blob.text()).layout.cards[0].text,
    "x".repeat(180000),
  );
  fireEvent.click(slot.getByText("Leave anyway"));
  assert.equal(slot.inspection.navigateCalls.at(-1)?.options.subPath, "");
  route(slot, "");
  await slot.findByText("Thread groups");
  route(slot, beta.id);
  assert.ok(!slot.queryByLabelText("Note text"));
  route(slot, alpha.id);
  assert.equal(slot.getByLabelText("Note text").value.length, 180000);
  mock.mock.restore();
  fireEvent.click(slot.getByText("Retry backup"));
  assert.ok(!slot.queryByText(/only in memory/));
  assert.equal(
    JSON.parse(window.sessionStorage.getItem("thread-atlas:cards:" + alpha.id))
      .cards[0].text.length,
    180000,
  );
  slot.lifecycle.unmount();
  const again = render(alpha.id);
  assert.equal(again.getByLabelText("Note text").value.length, 180000);
  assert.deepEqual(again.inspection.rpcCalls, []);
});

test("a legacy board with no backup survives denied writes and a host route change", (t) => {
  const blocked = t.mock.method(window.Storage.prototype, "setItem", () => {
    throw new Error("storage denied");
  });
  const slot = render(alpha.id);
  fireEvent.click(slot.getByText("New note"));
  change(slot, "Keep this");
  route(slot, beta.id);
  route(slot, alpha.id);
  assert.equal(slot.getByLabelText("Note text").value, "Keep this");
  assert.ok(slot.getByText(/only in memory/));
  blocked.mock.restore();
  fireEvent.click(slot.getByText("Retry backup"));
  assert.ok(!slot.queryByText(/only in memory/));
});

for (const second of [false, true])
  test(
    "a read after timeout waits for the pending write " +
      (second ? "and autosaves the follow-up" : "without duplicating it"),
    async (t) => {
      const { id } = await rpc.createGroup({
        name: "Board",
        layout: { view, cards: [note("Initial")] },
      });
      const other = await rpc.createGroup({ name: "Other" });
      const kv = host.bb.storage.kv;
      const set = kv.set.bind(kv),
        entered = Promise.withResolvers(),
        release = Promise.withResolvers();
      t.mock.method(kv, "set", async (key, v) => {
        if (key.endsWith(id)) {
          entered.resolve();
          await release.promise;
        }
        return set(key, v);
      });
      const save = rpc.saveLayout;
      let original;
      rpc.saveLayout = async (input) => {
        original = save(input);
        await entered.promise;
        throw new Error("transport timeout");
      };
      const slot = render(id);
      await slot.findByLabelText("Note text");
      change(slot, "First");
      await slot.findByText("Retry save");
      assert.equal(checkpoint(id).submitted.cards[0].text, "First");
      if (second) change(slot, "Second");
      rpc.saveLayout = save;
      const get = rpc.getGroup;
      let resolved = false;
      rpc.getGroup = async (input) => {
        const result = await get(input);
        resolved = true;
        return result;
      };
      fireEvent.click(slot.getByText("Retry save"));
      try {
        await tick();
        assert.equal((await get({ id: other.id })).record.name, "Other");
        assert.equal(resolved, false);
      } finally {
        release.resolve();
      }
      assert.equal(await original, 1);
      await waitFor(() => assert.ok(!slot.queryByText("Saving…")));
      const saved = await readGroup({ id });
      assert.equal(saved.revision, second ? 2 : 1);
      assert.equal(saved.layout.cards[0].text, second ? "Second" : "First");
      assert.equal(checkpoint(id), null);
      assert.ok(!slot.queryByRole("alert"));
    },
  );

test("an original request arriving after the retry read is reconciled once", async () => {
  const { id } = await rpc.createGroup({
    name: "Board",
    layout: { view, cards: [note("Initial")] },
  });
  const save = rpc.saveLayout;
  let delayed;
  rpc.saveLayout = async (input) => {
    delayed = input;
    throw new Error("timeout");
  };
  const slot = render(id);
  await slot.findByLabelText("Note text");
  change(slot, "First");
  await slot.findByText("Retry save");
  change(slot, "Second");
  const revisions = [];
  rpc.saveLayout = async (input) => {
    if (!revisions.length) await save(delayed);
    revisions.push(input.revision);
    return save(input);
  };
  fireEvent.click(slot.getByText("Retry save"));
  await waitFor(() => assert.ok(!slot.queryByText("Saving…")));
  assert.deepEqual(revisions, [0, 1]);
  assert.equal((await readGroup({ id })).layout.cards[0].text, "Second");
  assert.ok(!slot.queryByRole("alert"));
});

test("a pan at 256 KiB keeps the view local without pausing later content edits", async () => {
  const { id } = await rpc.createGroup({ name: "Board" });
  const group = await readGroup({ id });
  const layout = { cards: [note("")], view };
  const overhead = Buffer.byteLength(
    JSON.stringify({ ...group, revision: 1, layout }),
  );
  layout.cards[0].text = "a".repeat(256 * 1024 - overhead);
  assert.equal(await rpc.saveLayout({ id, revision: 0, layout }), 1);
  const slot = render(id);
  const canvas = await slot.findByLabelText("Thread canvas");
  fireEvent.wheel(canvas, { deltaX: 3 });
  await slot.findByText(/View only in this tab/);
  assert.ok(!slot.queryByText("Save a copy"));
  assert.equal(checkpoint(id), null);
  change(slot, "Short");
  await waitFor(async () =>
    assert.equal((await readGroup({ id })).revision, 2),
  );
  assert.equal((await readGroup({ id })).layout.cards[0].text, "Short");
});

test("content queued during a view capacity failure still gets its own size check", async () => {
  const { id } = await rpc.createGroup({
    name: "Board",
    layout: { cards: [note("Initial")], view },
  });
  const slot = render(id);
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  rpc.saveView = () => {
    entered.resolve();
    return release.promise;
  };
  fireEvent.click(await slot.findByLabelText("Zoom in"));
  await entered.promise;
  change(slot, "After pan");
  release.resolve("capacity");
  await waitFor(async () =>
    assert.equal((await readGroup({ id })).layout.cards[0].text, "After pan"),
  );
  assert.ok(!slot.queryByRole("alert"));
});

test("search releases failed lookups and rechecks changed rows in bounded batches", async (t) => {
  const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
  let active = 0,
    reads = 0,
    peak = 0;
  const rows = Array.from({ length: 100 }, (_, i) => ({
    ...threads[0],
    id: "t" + i,
    displayTitle: "Thread " + i,
  }));
  const cards = rows.map(({ id }, i) => ({ id, x: 10000 + i * 500, y: 0 }));
  const { id } = await rpc.createGroup({
    name: "Offscreen",
    layout: { cards, view },
  });
  t.mock.method(sdk, "experimental_useThread", () => {
    useEffect(() => {
      active++;
      peak = Math.max(active, peak);
      return () => {
        active--;
      };
    }, []);
    reads++;
    return { status: "error", thread: null };
  });
  const feed = { projects, threads: rows, status: "ready" };
  t.mock.method(sdk, "experimental_useSidebarThreads", () => feed);
  const slot = render(id);
  await slot.findByLabelText("Thread canvas");
  assert.equal(active, 0);
  fireEvent.click(slot.getByLabelText("Search canvas"));
  assert.equal(active, 100);
  fireEvent.click(slot.getByLabelText("Close search"));
  assert.equal(active, 0);
  fireEvent.click(slot.getByText("New note"));
  reads = 0;
  change(slot, "one");
  assert.equal(reads, 0);
  peak = 0;
  feed.threads = rows.map((row) => ({ ...row, updatedAt: 222 }));
  route(slot, id);
  await waitFor(
    () => {
      assert.ok(reads >= 100);
      assert.equal(active, 0);
    },
    { timeout: 5000 },
  );
  assert.ok(peak > 0 && peak <= 4);
  reads = 0;
  change(slot, "two");
  assert.equal(reads, 0);
});

test("an active thread returns after a temporary sidebar gap and card removal", (t) => {
  const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
  const row = threads[0],
    feed = { projects, threads: [row], status: "ready" };
  t.mock.method(sdk, "experimental_useSidebarThreads", () => feed);
  const lookup = t.mock.method(sdk, "experimental_useThread", () => ({
    status: "ready",
    thread: { ...row, archivedAt: null, visibility: "visible" },
  }));
  const slot = render(alpha.id);
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  assert.ok(slot.getByTestId("bb-thread-chat"));
  feed.threads = [];
  route(slot, alpha.id);
  assert.ok(slot.getByText("Thread unavailable"));
  fireEvent.click(slot.getByLabelText("Remove " + row.id + " from canvas"));
  const before = lookup.mock.calls.length;
  feed.threads = [{ ...row, displayTitle: "Back", updatedAt: 124 }];
  route(slot, alpha.id);
  assert.ok(lookup.mock.calls.length > before);
  assert.ok(slot.getByLabelText("Add Back"));
});

test("an off-screen thread stays hidden if access was denied during a feed gap", (t) => {
  const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
  const row = threads[0];
  const feed = { projects, threads: [row], status: "ready" };
  t.mock.method(sdk, "experimental_useSidebarThreads", () => feed);
  let visibility = "visible";
  t.mock.method(sdk, "experimental_useThread", () => ({
    status: "ready",
    thread: { ...row, visibility },
  }));
  const slot = render(alpha.id);
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  feed.threads = [];
  route(slot, alpha.id);
  fireEvent.wheel(slot.getByLabelText("Thread canvas"), { deltaX: 5000 });
  visibility = "hidden";
  feed.threads = [{ ...row, displayTitle: "Private" }];
  route(slot, alpha.id);
  assert.ok(!slot.queryByText("Private"));
  assert.ok(!slot.queryByText("Retry thread lookups"));
  assert.ok(!slot.queryByTestId("bb-thread-chat"));
});

test("failed lookups can retry without waiting for a feed change", (t) => {
  const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
  const row = threads[0];
  let state = { status: "error", thread: null };
  t.mock.method(sdk, "experimental_useThread", () => state);
  const slot = render(alpha.id);
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  fireEvent.click(slot.getByLabelText("Remove " + row.id + " from canvas"));
  state = { status: "ready", thread: { ...row, visibility: "visible" } };
  fireEvent.click(slot.getByText("Retry thread lookups"));
  assert.ok(slot.getByLabelText("Add Alpha thread"));
  assert.ok(!slot.queryByText("Retry thread lookups"));
});

test("legacy migration filters malformed references and preserves valid cards and new notes", () => {
  const key = "thread-atlas:cards:" + alpha.id;
  window.sessionStorage.setItem(
    key,
    JSON.stringify([
      { id: "bad id", x: 0, y: 0 },
      { id: "x".repeat(257), x: 0, y: 0 },
      { id: threads[0].id, x: 16, y: 16 },
    ]),
  );
  const slot = render(alpha.id);
  fireEvent.click(slot.getByText("New note"));
  change(slot, "Keep this");
  const stored = JSON.parse(window.sessionStorage.getItem(key));
  assert.ok(stored.cards.some((card) => card.text === "Keep this"));
  route(slot, "");
  route(slot, alpha.id);
  assert.equal(slot.getByLabelText("Note text").value, "Keep this");
  assert.equal(slot.queryAllByRole("article").length, 2);
  assert.ok(slot.getByLabelText("Reveal Alpha thread"));
});

test("invalid legacy snapshots stay intact and can be exported before retry", async (t) => {
  const key = "thread-atlas:cards:" + alpha.id;
  const raw = JSON.stringify({
    view,
    cards: [note("Original"), { id: "bad id", x: 0, y: 0 }],
  });
  window.sessionStorage.setItem(key, raw);
  let file;
  t.mock.method(
    globalThis.__bbPluginRuntime.pluginSdkApp,
    "experimental_saveFile",
    async (request) => {
      file = request;
      return "started";
    },
  );
  const slot = render(alpha.id);
  assert.ok(!slot.queryByText("New note"));
  fireEvent.click(slot.getByText("Export original"));
  assert.equal(await file.blob.text(), raw);
  assert.equal(window.sessionStorage.getItem(key), raw);
  window.sessionStorage.setItem(
    key,
    JSON.stringify({ view, cards: [note("Repaired")] }),
  );
  fireEvent.click(slot.getByText("Retry"));
  assert.equal(slot.getByLabelText("Note text").value, "Repaired");
});

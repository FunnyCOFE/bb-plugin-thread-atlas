import assert from "node:assert/strict";
import { test } from "node:test";
import { useEffect } from "react";
import {
  act,
  host,
  reloadHost,
  alpha,
  fireEvent,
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
const projectKey = "thread-atlas:cards:" + alpha.id;

function unload() {
  const event = new window.Event("beforeunload", { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

test("a paused edit is protected after immediate navigation, even with multiple pending drafts", async (t) => {
  const { id } = await rpc.createGroup({
    name: "Board",
    layout: { view, cards: [note("Initial")] },
  });
  const slot = render(id);
  await slot.findByLabelText("Note text");
  await rpc.saveLayout({
    id,
    revision: 0,
    layout: { view, cards: [note("Winner")] },
  });
  change(slot, "Old draft");
  await slot.findByText(/Group changed elsewhere/);
  const set = window.Storage.prototype.setItem;
  const blocked = t.mock.method(
    window.Storage.prototype,
    "setItem",
    function (key, value) {
      if (value.length > 10000) throw new Error("quota");
      return set.call(this, key, value);
    },
  );
  change(slot, "x".repeat(180000));
  route(slot, "");
  assert.ok(await slot.findByText(/Edits to Board/));
  assert.equal(checkpoint(id).stale, true);
  assert.ok(unload());
  fireEvent.click(slot.getByText("Reopen draft"));
  assert.equal(slot.inspection.navigateCalls.at(-1).options.subPath, id);
  route(slot, alpha.id);
  fireEvent.click(slot.getByText("New note"));
  change(slot, "y".repeat(180000));
  route(slot, "");
  await slot.findByText(/Edits to Board/);
  assert.equal(slot.getAllByText("Reopen draft").length, 2);
  route(slot, id);
  assert.equal((await slot.findByLabelText("Note text")).value.length, 180000);
  fireEvent.click(slot.getByText("Reload saved layout"));
  await waitFor(() =>
    assert.equal(slot.getByLabelText("Note text").value, "Winner"),
  );
  route(slot, "");
  assert.equal(checkpoint(id), null);
  assert.ok(unload());
  blocked.mock.restore();
  assert.equal(unload(), false);
  assert.equal(
    JSON.parse(window.sessionStorage.getItem(projectKey)).cards[0].text,
    "y".repeat(180000),
  );
  assert.ok(!slot.queryByText("Reopen draft"));
});

test("a successful detached save releases its guard even when storage stays blocked", async (t) => {
  const { id } = await rpc.createGroup({ name: "Pending" });
  const slot = render(id);
  await slot.findByText("New note");
  const save = rpc.saveLayout;
  const gate = Promise.withResolvers();
  rpc.saveLayout = async (input) => {
    await gate.promise;
    return save(input);
  };
  t.mock.method(window.Storage.prototype, "setItem", () => {
    throw new Error("quota");
  });
  fireEvent.click(slot.getByText("New note"));
  route(slot, "");
  await slot.findByText(/Edits to Pending/);
  assert.ok(unload());
  gate.resolve();
  await waitFor(() => assert.ok(!slot.queryByText("Reopen draft")));
  assert.equal((await readGroup({ id })).revision, 1);
  assert.ok(!unload());
});

test("a detached named backup stays private and can retry from the list", async (t) => {
  const board = await rpc.createGroup({ name: "Gone" });
  const slot = render(board.id);
  await slot.findByText("New note");
  await rpc.deleteGroup({ ...board, revision: 0 });
  const blocked = t.mock.method(window.Storage.prototype, "setItem", () => {
    throw new Error("denied");
  });
  fireEvent.click(slot.getByText("New note"));
  await slot.findByText(/original group was deleted/);
  change(slot, "Keep me");
  const get = rpc.getGroup;
  rpc.getGroup = (input) =>
    host.harness.behavior.callRpc("getGroup", input, {
      experimental_user: { id: "other" },
    });
  route(slot, "");
  await slot.findByText(/Create your first/);
  assert.ok(!slot.queryByText("Reopen draft"));
  slot.lifecycle.unmount();
  assert.ok(unload());
  rpc.getGroup = async () => {
    throw new Error("offline");
  };
  const next = render("");
  await next.findByText("Retry access");
  assert.ok(!next.queryByText("Reopen draft"));
  rpc.getGroup = get;
  fireEvent.click(next.getByText("Retry access"));
  await next.findByText(/Edits to a deleted group/);
  blocked.mock.restore();
  fireEvent.click(next.getByText("Retry backup"));
  assert.equal(checkpoint(board.id).latest.cards[0].text, "Keep me");
  assert.ok(!unload());
});

for (const choice of ["Restore", "Replace"])
  test(
    choice + " a previously unread legacy layout only after explicit review",
    async (t) => {
      const old = JSON.stringify({ view, cards: [note("Original")] });
      window.sessionStorage.setItem(projectKey, old);
      const get = t.mock.method(window.Storage.prototype, "getItem", () => {
        throw new Error("storage denied");
      });
      const slot = render(alpha.id);
      assert.ok(slot.getByText(/Couldn’t access tab storage/));
      fireEvent.click(slot.getByText("New note"));
      change(slot, "Second version");
      get.mock.restore();
      fireEvent.click(slot.getByText("Retry backup"));
      assert.equal(window.sessionStorage.getItem(projectKey), old);
      route(slot, "");
      route(slot, alpha.id);
      const files = [];
      t.mock.method(
        globalThis.__bbPluginRuntime.pluginSdkApp,
        "experimental_saveFile",
        async ({ blob }) => {
          files.push(blob);
          return "started";
        },
      );
      fireEvent.click(slot.getByText("Export original"));
      fireEvent.click(slot.getByText("Export layout"));
      assert.equal(await files[0].text(), old);
      assert.equal(
        JSON.parse(await files[1].text()).layout.cards[0].text,
        "Second version",
      );
      assert.ok(unload());
      const updated = JSON.stringify({ view, cards: [note("New original")] });
      window.sessionStorage.setItem(projectKey, updated);
      fireEvent.click(slot.getByText(choice + " stored layout"));
      assert.equal(window.sessionStorage.getItem(projectKey), updated);
      assert.ok(unload());
      fireEvent.click(slot.getByText(choice + " stored layout"));
      const expected = choice === "Replace" ? "Second version" : "New original";
      assert.equal(slot.getByLabelText("Note text").value, expected);
      assert.equal(
        JSON.parse(window.sessionStorage.getItem(projectKey)).cards[0].text,
        expected,
      );
      assert.ok(!unload());
    },
  );

test("an initially unread empty project can retry directly", (t) => {
  const get = t.mock.method(window.Storage.prototype, "getItem", () => {
    throw new Error("storage denied");
  });
  const slot = render(alpha.id);
  fireEvent.click(slot.getByText("New note"));
  change(slot, "Only version");
  get.mock.restore();
  fireEvent.click(slot.getByText("Retry backup"));
  assert.equal(
    JSON.parse(window.sessionStorage.getItem(projectKey)).cards[0].text,
    "Only version",
  );
  assert.ok(!slot.queryByText("Retry backup"));
});

for (const winner of ["First", "Other"])
  test(
    "retry after reopening reconciles the delayed request against " + winner,
    async () => {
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
      route(slot, "");
      await slot.findByText("Thread groups");
      assert.equal(checkpoint(id).submitted.cards[0].text, "First");
      rpc.saveLayout = save;
      route(slot, id);
      await slot.findByText("Retry save");
      assert.equal(checkpoint(id).submitted.cards[0].text, "First");
      if (winner === "Other") delayed.layout = { view, cards: [note(winner)] };
      assert.equal(await save(delayed), 1);
      fireEvent.click(slot.getByText("Retry save"));
      if (winner === "First") {
        await waitFor(() => assert.equal(checkpoint(id), null));
        const saved = await readGroup({ id });
        assert.equal(saved.layout.cards[0].text, "Second");
        assert.equal(saved.revision, 2);
        return;
      }
      await slot.findByText(/Group changed elsewhere/);
      assert.equal((await readGroup({ id })).layout.cards[0].text, "Other");
      assert.equal(slot.getByLabelText("Note text").value, "Second");
      assert.equal(checkpoint(id).latest.cards[0].text, "Second");
    },
  );

test("a lost acknowledgement on Save a copy returns the same board on retry", async () => {
  const { id } = await rpc.createGroup({
    name: "Board",
    layout: { view, cards: [note("Initial")] },
  });
  const slot = render(id);
  await slot.findByLabelText("Note text");
  await rpc.saveLayout({
    id,
    revision: 0,
    layout: { view, cards: [note("Other")] },
  });
  change(slot, "Mine");
  fireEvent.click(await slot.findByText("Save a copy"));
  fireEvent.change(slot.getByLabelText("Group name"), {
    target: { value: "Backup" },
  });
  const create = rpc.createGroup;
  rpc.createGroup = async (input) => {
    await create(input);
    throw new Error("reply lost");
  };
  fireEvent.click(slot.getByText("Create group"));
  await slot.findByText(/Couldn’t save group/);
  rpc.createGroup = create;
  fireEvent.click(slot.getByText("Create group"));
  await waitFor(() => assert.ok(slot.inspection.navigateCalls.length));
  const copies = (await rpc.listGroups()).filter(
    (row) => row.name === "Backup",
  );
  assert.equal(copies.length, 1);
  assert.equal(
    slot.inspection.navigateCalls.at(-1).options.subPath,
    copies[0].id,
  );
  for (const copy of copies)
    assert.equal(
      (await readGroup({ id: copy.id })).layout.cards[0].text,
      "Mine",
    );
});

test("stalled background lookups release slots for later threads and wait for manual retry", async (t) => {
  const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
  const rows = Array.from({ length: 6 }, (_, i) => ({
    ...threads[0],
    id: "t" + i,
    displayTitle: "Thread " + i,
  }));
  const feed = { projects, threads: rows, status: "ready" };
  t.mock.method(sdk, "experimental_useSidebarThreads", () => feed);
  const calls = new Set();
  let recovering = false,
    unblock = false,
    active = 0,
    peak = 0;
  t.mock.method(sdk, "experimental_useThread", (id) => {
    useEffect(() => {
      peak = Math.max(peak, ++active);
      return () => {
        active--;
      };
    }, [id]);
    if (!recovering) return { status: "error", thread: null };
    calls.add(id);
    const index = Number(id.slice(1));
    if (!unblock && index < 4) return { status: "loading", thread: null };
    return {
      status: "ready",
      thread: { ...rows[index], visibility: "visible" },
    };
  });
  const cards = rows.map(({ id }, i) => ({ id, x: 10000 + i * 500, y: 0 }));
  const { id } = await rpc.createGroup({
    name: "Board",
    layout: { cards, view },
  });
  const slot = render(id);
  fireEvent.click(await slot.findByLabelText("Search canvas"));
  fireEvent.click(slot.getByLabelText("Close search"));
  recovering = true;
  peak = 0;
  fireEvent.click(slot.getByText("Retry thread lookups"));
  await waitFor(() => assert.equal(calls.size, 4));
  feed.threads = rows.map((r) => ({ ...r, updatedAt: 222 }));
  route(slot, id);
  await slot.findByLabelText("Reveal Thread 5", {}, { timeout: 5000 });
  assert.ok(slot.getByLabelText("Reveal Thread 4"));
  assert.ok(!slot.queryByLabelText("Reveal Thread 0"));
  assert.equal(active, 0);
  assert.equal(peak, 4);
  feed.threads = rows.map((r) => ({ ...r, updatedAt: 333 }));
  route(slot, id);
  assert.equal(active, 0);
  unblock = true;
  fireEvent.click(slot.getByText("Retry thread lookups"));
  await slot.findByLabelText("Reveal Thread 0");
  assert.equal(calls.size, 6);
});

test("returning to the previous zoom keeps the stale notice until content recovery", async () => {
  const { id } = await rpc.createGroup({
    name: "Board",
    layout: { view, cards: [note("Old")] },
  });
  const slot = render(id);
  await slot.findByLabelText("Note text");
  await rpc.saveLayout({
    id,
    revision: 0,
    layout: { view, cards: [note("Winner")] },
  });
  fireEvent.click(slot.getByLabelText("Zoom in"));
  await slot.findByText("Refresh group");
  fireEvent.click(slot.getByLabelText("Zoom out"));
  await waitFor(() => assert.ok(!slot.queryByText("Saving…")));
  assert.equal(
    slot.inspection.rpcCalls.filter((e) => e.method === "saveView").length,
    1,
  );
  assert.ok(slot.getByText("Refresh group"));
  assert.equal(slot.getByLabelText("Note text").value, "Old");
  change(slot, "Edit");
  await slot.findByText(/Group changed elsewhere/);
  assert.equal((await readGroup({ id })).layout.cards[0].text, "Winner");
});

test("creation is serialized, owner-scoped and safe to replay after restart", async () => {
  const input = { operationId: crypto.randomUUID(), name: "Board" };
  const [a, b] = await Promise.all([
    rpc.createGroup(input),
    rpc.createGroup(input),
  ]);
  assert.deepEqual(a, b);
  await reloadHost();
  assert.deepEqual(await rpc.createGroup(input), a);
  await assert.rejects(rpc.createGroup({ ...input, name: "Different" }));
  await assert.rejects(
    rpc.createGroup({ ...input, layout: { view, cards: [note("Changed")] } }),
  );
  const other = await host.harness.behavior.callRpc("createGroup", input, {
    experimental_user: { id: "other" },
  });
  assert.notEqual(other.id, a.id);
  assert.equal((await rpc.listGroups()).length, 1);
});

test("new groups reuse an uncertain operation until the form or name changes", async () => {
  const slot = render("");
  const create = rpc.createGroup;
  rpc.createGroup = async (input) => {
    await create(input);
    throw new Error("lost reply");
  };
  fireEvent.click(slot.getByText("New group"));
  const submit = async (name) => {
    fireEvent.change(slot.getByLabelText("Group name"), {
      target: { value: name },
    });
    fireEvent.click(slot.getByText("Create group"));
    await waitFor(() => assert.ok(!slot.getByText("Create group").disabled));
  };
  await submit("Board");
  await submit("Board");
  assert.equal((await rpc.listGroups()).length, 1);
  await submit("Changed");
  assert.equal((await rpc.listGroups()).length, 2);
  fireEvent.click(slot.getByText("Cancel"));
  fireEvent.click(slot.getByText("New group"));
  await submit("Board");
  assert.equal((await rpc.listGroups()).length, 3);
});

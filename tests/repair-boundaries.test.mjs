import assert from "node:assert/strict";
import { test } from "node:test";
import {
  act,
  alpha,
  fireEvent,
  host,
  readGroup,
  reloadHost,
  render,
  route,
  rpc,
  waitFor,
  window,
} from "./fixtures/canvas.test.mjs";

const view = { x: 0, y: 0, zoom: 1 };
const board = () => ({
  name: "Board",
  operationId: crypto.randomUUID(),
  layout: {
    view,
    cards: [
      {
        kind: "note",
        id: "note_" + crypto.randomUUID(),
        text: "Original",
        x: 16,
        y: 16,
      },
    ],
  },
});
const key = (id) => "thread-atlas:unsaved:" + id;
const edit = (slot, value) =>
  fireEvent.change(slot.getByLabelText("Note text"), { target: { value } });

for (const stage of ["receipt", "board"]) {
  test(
    "creation resumes after losing the response to the " + stage + " write",
    async (t) => {
      const input = board();
      const kv = host.bb.storage.kv;
      const set = kv.set.bind(kv);
      const mock = t.mock.method(kv, "set", async (key, value) => {
        await set(key, value);
        if (key.startsWith(stage === "receipt" ? "creation:" : "groups:"))
          throw Error("interrupted");
      });
      await assert.rejects(rpc.createGroup(input));
      mock.mock.restore();
      await reloadHost();
      assert.equal(
        (await rpc.listGroups()).length,
        stage === "receipt" ? 0 : 1,
      );
      await assert.rejects(rpc.createGroup({ ...input, name: "Different" }));
      const created = await rpc.createGroup(input);
      assert.deepEqual(await rpc.listGroups(), [created]);
      assert.deepEqual(
        (await readGroup({ id: created.id })).layout,
        input.layout,
      );
    },
  );
}

for (const removed of [false, true])
  test(
    "interrupted delete " + (removed ? "after" : "before") + " board removal",
    async (t) => {
      const input = board();
      const created = await rpc.createGroup(input);
      const kv = host.bb.storage.kv;
      const del = kv.delete.bind(kv);
      const mock = t.mock.method(kv, "delete", async (key) => {
        if (removed) await del(key);
        throw Error("interrupted");
      });
      await assert.rejects(rpc.deleteGroup({ ...created, revision: 0 }));
      mock.mock.restore();
      await reloadHost();
      if (!removed) {
        assert.deepEqual(await rpc.createGroup(input), created);
        assert.equal(
          await rpc.deleteGroup({ ...created, revision: 0 }),
          "deleted",
        );
      }
      assert.equal(await rpc.createGroup(input), "deleted");
      assert.equal(await readGroup({ id: created.id }), null);
      assert.deepEqual(await rpc.listGroups(), []);
      assert.equal(
        await rpc.saveLayout({
          id: created.id,
          revision: 0,
          layout: input.layout,
        }),
        "missing",
      );
      const reopened = await rpc.createGroup({
        ...input,
        operationId: crypto.randomUUID(),
      });
      assert.notEqual(reopened.id, created.id);
    },
  );

test("a lost copy reply followed by deletion keeps the source draft recoverable", async () => {
  const { id } = await rpc.createGroup(board());
  const slot = render(id);
  await slot.findByLabelText("Note text");
  await rpc.saveLayout({ id, revision: 0, layout: board().layout });
  edit(slot, "Unsaved");
  fireEvent.click(await slot.findByText("Save a copy"));
  fireEvent.change(slot.getByLabelText("Group name"), {
    target: { value: "Backup" },
  });
  const create = rpc.createGroup;
  rpc.createGroup = async (input) => {
    const copy = await create(input);
    await rpc.deleteGroup({ ...copy, revision: 0 });
    throw Error("lost reply");
  };
  fireEvent.click(slot.getByText("Create group"));
  await slot.findByText(/Couldn’t save group/);
  rpc.createGroup = create;
  fireEvent.click(slot.getByText("Create group"));
  await slot.findByText(/created and later deleted/);
  assert.equal(slot.inspection.navigateCalls.length, 0);
  assert.equal(
    JSON.parse(window.sessionStorage.getItem(key(id))).latest.cards[0].text,
    "Unsaved",
  );
});

test("blocked backup reads recover via Retry without clearing the stored draft", async (t) => {
  const { id } = await rpc.createGroup(board());
  const { scope } = await rpc.getGroup({ id });
  const raw = JSON.stringify({
    id,
    scope,
    version: 1,
    revision: 0,
    status: "conflict",
    latest: board().layout,
  });
  window.sessionStorage.setItem(key(id), raw);
  const blocked = t.mock.method(window.Storage.prototype, "getItem", () => {
    throw Error("denied");
  });
  const slot = render(id);
  await slot.findByText(/Restore storage access/);
  assert.ok(!slot.queryByLabelText("Thread canvas"));
  blocked.mock.restore();
  assert.equal(window.sessionStorage.getItem(key(id)), raw);
  fireEvent.click(slot.getByText("Retry"));
  await slot.findByText(/Group changed elsewhere/);
  assert.ok(slot.getByLabelText("Note text"));
});

test("retrying a blocked cleanup leaves a newer generation intact", async (t) => {
  const { id } = await rpc.createGroup(board());
  const slot = render(id);
  await slot.findByLabelText("Note text");
  await rpc.saveLayout({ id, revision: 0, layout: board().layout });
  edit(slot, "Discarded");
  await slot.findByText("Save a copy");
  const stored = JSON.parse(window.sessionStorage.getItem(key(id)));
  const blocked = t.mock.method(window.Storage.prototype, "removeItem", () => {
    throw Error("denied");
  });
  fireEvent.click(slot.getByText("Reload saved layout"));
  await slot.findByText(/needs to be removed/);
  assert.equal(window.sessionStorage.getItem(key(id)), "");
  const event = new window.Event("beforeunload", { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  assert.ok(event.defaultPrevented);
  route(slot, "");
  await slot.findByText("Retry cleanup");
  const next = JSON.stringify({
    ...stored,
    generation: crypto.randomUUID(),
    latest: board().layout,
  });
  window.sessionStorage.setItem(key(id), next);
  blocked.mock.restore();
  fireEvent.click(slot.getByText("Retry cleanup"));
  assert.equal(window.sessionStorage.getItem(key(id)), next);
  assert.ok(!slot.queryByText("Retry cleanup"));
});

test("many uncertain saves stay bounded and drain the latest edit after reopening", async () => {
  const { id } = await rpc.createGroup(board());
  const slot = render(id);
  await slot.findByLabelText("Note text");
  const save = rpc.saveLayout,
    delayed = [];
  rpc.saveLayout = async (request) => {
    delayed.push(request);
    throw Error("timeout");
  };
  for (let i = 0; i < 6; i++) {
    edit(slot, "Draft " + i);
    if (i) fireEvent.click(slot.getByText("Retry save"));
    await slot.findByText("Retry save");
  }
  const stored = JSON.parse(window.sessionStorage.getItem(key(id)));
  assert.equal(stored.earlier, undefined);
  assert.equal(stored.fingerprints, undefined);
  const metadata = JSON.parse(
    window.sessionStorage.getItem("thread-atlas:attempts:" + id),
  );
  assert.equal(metadata.generation, stored.generation);
  assert.equal(metadata.fingerprints.length, 5);
  for (const entry of metadata.fingerprints) {
    assert.match(entry.digest, /^[0-9a-f]{64}$/);
    assert.deepEqual(Object.keys(entry).sort(), ["digest", "view"]);
  }
  assert.equal(stored.submitted.cards[0].text, "Draft 5");
  assert.equal(stored.latest.cards[0].text, "Draft 5");
  assert.deepEqual(
    delayed.map((r) => r.layout.cards[0].text),
    Array.from({ length: 6 }, (_, i) => "Draft " + i),
  );
  rpc.saveLayout = save;
  route(slot, "");
  route(slot, id);
  await slot.findByText("Retry save");
  fireEvent.click(slot.getByText("Retry save"));
  await waitFor(() =>
    assert.equal(window.sessionStorage.getItem(key(id)), null),
  );
  const saved = await readGroup({ id });
  assert.equal(saved.layout.cards[0].text, "Draft 5");
  assert.equal(
    window.sessionStorage.getItem("thread-atlas:attempts:" + id),
    null,
  );
  // No timed-out request reached BB. Only the final edit should commit.
  assert.equal(saved.revision, 1);
  for (const request of delayed) assert.equal(await save(request), null);
});

test("a delayed write winning between the retry read and write still drains the latest edit", async () => {
  const { id } = await rpc.createGroup(board());
  const slot = render(id);
  await slot.findByLabelText("Note text");
  const save = rpc.saveLayout;
  let first;
  rpc.saveLayout = async (input) => {
    first = input;
    throw Error("timeout");
  };
  edit(slot, "First");
  await slot.findByText("Retry save");
  edit(slot, "Latest");
  rpc.saveLayout = async (input) => {
    rpc.saveLayout = save;
    await save(first);
    return save(input);
  };
  fireEvent.click(slot.getByText("Retry save"));
  await waitFor(() =>
    assert.equal(window.sessionStorage.getItem(key(id)), null),
  );
  const record = await readGroup({ id });
  assert.equal(record.revision, 2);
  assert.equal(record.layout.cards[0].text, "Latest");
});

test("panning a legacy thread-only layout preserves the view across routes", () => {
  const slot = render(alpha.id);
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  fireEvent.wheel(slot.getByLabelText("Thread canvas"), { deltaX: 30 });
  const transform = slot.getByRole("article").parentElement.style.transform;
  route(slot, "");
  route(slot, alpha.id);
  assert.equal(
    slot.getByRole("article").parentElement.style.transform,
    transform,
  );
});

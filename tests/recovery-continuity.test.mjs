import assert from "node:assert/strict";
import { test } from "node:test";
import { NamedBackup } from "../lib/named-backup.ts";
import {
  fireEvent,
  host,
  readGroup,
  render,
  route,
  rpc,
  waitFor,
  window,
} from "./fixtures/canvas.test.mjs";

async function interruptedView() {
  const view = { x: 0, y: 0, zoom: 1 };
  const note = {
    kind: "note",
    id: "note_" + crypto.randomUUID(),
    x: 16,
    y: 16,
  };
  const layout = (text) => ({ view, cards: [{ ...note, text }] });
  const { id } = await rpc.createGroup({
    name: "Board",
    layout: layout("Initial"),
  });
  const key = "thread-atlas:unsaved:" + id;
  const slot = render(id);
  const edit = (value) =>
    fireEvent.change(slot.getByLabelText("Note text"), { target: { value } });
  const click = (name) => fireEvent.click(slot.getByText(name));
  const open = async () => {
    route(slot, "");
    route(slot, id);
    await slot.findByLabelText("Note text");
  };
  const send = rpc.saveView;
  let late;
  rpc.saveView = async (input) => {
    late = input;
    throw Error("timeout");
  };
  fireEvent.click(await slot.findByLabelText("Zoom in"));
  await slot.findByText("Retry save");
  rpc.saveView = send;
  return {
    id,
    slot,
    key,
    edit,
    click,
    open,
    late,
    layout,
    snap: () => JSON.parse(window.sessionStorage.getItem(key)),
  };
}

for (const committed of [false, true]) {
  test(
    "blocked cancellation keeps export available and retries the same writer, committed=" +
      committed,
    async (t) => {
      const { id, slot, edit, click, open, late, snap } =
        await interruptedView();
      const cancel = rpc.cancelWrites;
      const writers = [];
      rpc.cancelWrites = async (input) => {
        writers.push(input.writer);
        if (committed) await cancel(input);
        throw Error("offline");
      };
      edit("Unpublished");
      await open();
      let exported;
      t.mock.method(
        globalThis.__bbPluginRuntime.pluginSdkApp,
        "experimental_saveFile",
        async ({ blob }) => {
          exported = blob;
          return "started";
        },
      );
      click("Export layout");
      assert.equal(
        JSON.parse(await exported.text()).layout.cards[0].text,
        "Unpublished",
      );
      click("Retry save");
      await slot.findByText("Retry save");
      click("Reload saved layout");
      await slot.findByText(/cancel the pending save/);
      assert.equal((await readGroup({ id })).revision, 0);
      assert.equal(snap().generation, late.writer);
      assert.equal(slot.getByLabelText("Note text").value, "Unpublished");
      assert.deepEqual(writers, [late.writer, late.writer, late.writer]);
      rpc.cancelWrites = cancel;
      await open();
      assert.equal(snap().generation, undefined);
      await open();
      click("Retry save");
      await waitFor(() => assert.equal(snap(), null));
      assert.equal(
        (await readGroup({ id })).layout.cards[0].text,
        "Unpublished",
      );
      assert.equal(await rpc.saveView(late), null);
      assert.equal((await host.bb.storage.kv.list("canceled:")).length, 1);
    },
  );
}

test("a confirmed cancellation survives a lost reply and read-only recovery", async (t) => {
  const { slot, open, edit, late, snap } = await interruptedView();
  edit("Unpublished");
  const kv = host.bb.storage.kv;
  const set = kv.set.bind(kv);
  const writes = t.mock.method(kv, "set", async (key, value) => {
    if (!key.startsWith("canceled:")) return set(key, value);
    if (!(await kv.get(key))) await set(key, value);
    throw Error("acknowledgement lost");
  });
  await open();
  assert.equal(snap().generation, late.writer);
  await open();
  assert.equal(snap().generation, undefined);
  assert.equal(slot.getByLabelText("Note text").value, "Unpublished");
  assert.equal(writes.mock.calls.length, 1);
  assert.equal(await rpc.saveView(late), null);
});

test("reset equal to the initial view waits for cancellation after a failed reopen", async () => {
  const { id, slot, open, click, late, snap } = await interruptedView();
  fireEvent.click(slot.getByLabelText("Zoom out"));
  const cancel = rpc.cancelWrites;
  rpc.cancelWrites = async () => {
    throw Error("offline");
  };
  await open();
  assert.equal(snap().generation, late.writer);
  assert.equal(await rpc.saveView(late), 0);
  rpc.cancelWrites = cancel;
  click("Retry save");
  await waitFor(() => assert.equal(snap(), null));
  const saved = await readGroup({ id });
  assert.equal(saved.revision, 0);
  assert.equal(saved.layout.view.zoom, 1);
});

test("a competing edit during failed cancellation never gets overwritten", async () => {
  const { id, slot, open, edit, click, layout } = await interruptedView();
  edit("Mine");
  const cancel = rpc.cancelWrites;
  rpc.cancelWrites = async () => {
    throw Error("offline");
  };
  await open();
  await rpc.saveLayout({
    id,
    revision: 0,
    writer: crypto.randomUUID(),
    layout: layout("Theirs"),
  });
  rpc.cancelWrites = cancel;
  click("Retry save");
  await slot.findByText(/changed elsewhere/);
  assert.equal(slot.getByLabelText("Note text").value, "Mine");
  assert.equal((await readGroup({ id })).layout.cards[0].text, "Theirs");
});

test("a full tab retains the outstanding writer when a retry uses a new ID", async (t) => {
  const { id, slot, key, open, edit, click, late, layout, snap } =
    await interruptedView();
  edit("Small");
  await open();
  assert.equal(await rpc.saveView(late), null);
  const set = window.Storage.prototype.setItem;
  const quota = t.mock.method(
    window.Storage.prototype,
    "setItem",
    function (k, v) {
      if (v.length > 10000) throw Error("quota");
      return set.call(this, k, v);
    },
  );
  const save = rpc.saveLayout;
  let pending;
  rpc.saveLayout = async (input) => {
    pending = input;
    throw Error("timeout");
  };
  edit("x".repeat(18000));
  click("Retry save");
  await slot.findByText(/only in memory/);
  rpc.saveLayout = save;
  route(slot, "");
  await slot.findByText(/Edits to Board/);
  const raw = window.sessionStorage.getItem(key);
  assert.equal(snap().stale, true);
  quota.mock.restore();
  // Release the retained in-memory copy, then replay only the tab's older bytes.
  click("Retry backup");
  window.sessionStorage.setItem(key, raw);
  route(slot, id);
  await slot.findByText(/Recovered an older backup/);
  await open();
  assert.equal(slot.getByLabelText("Note text").value, "Small");
  click("Reload saved layout");
  await waitFor(() => assert.equal(snap(), null));
  assert.equal(await save(pending), null);
  assert.equal(
    await save({
      id,
      revision: 0,
      writer: crypto.randomUUID(),
      layout: layout("Other"),
    }),
    1,
  );
});

test("a paused edit preserves room for the next writer and revision at full quota", async (t) => {
  const { key, id, open, edit, snap, layout } = await interruptedView();
  edit("Small");
  await open();
  const draft = snap();
  assert.equal(draft.generation, undefined);
  const limit = window.sessionStorage.getItem(key).length;
  const set = window.Storage.prototype.setItem;
  const quota = t.mock.method(
    window.Storage.prototype,
    "setItem",
    function (k, v) {
      if (k === key && v.length > limit) throw Error("quota");
      return set.call(this, k, v);
    },
  );
  const backup = NamedBackup.open(id, draft.scope);
  const editor = Symbol(id);
  const latest = layout("x".repeat(18000));
  assert.equal(backup.remember(editor, { ...draft, latest }), false);
  assert.equal(snap().stale, true);
  assert.equal(snap().generation, undefined);
  const generation = crypto.randomUUID();
  const revision = Number.MAX_SAFE_INTEGER;
  assert.equal(
    backup.remember(editor, {
      ...draft,
      latest,
      generation,
      revision,
      submitted: latest,
    }),
    false,
  );
  assert.equal(snap().generation, generation);
  assert.equal(snap().revision, revision);
  assert.equal(snap().latest.cards[0].text, "Small");
  quota.mock.restore();
  backup.forget(editor);
});

test("an unpadded legacy draft stays retryable and warns if a later writer cannot fit", async (t) => {
  const { key, id, slot, open, edit, click, snap } = await interruptedView();
  edit("Small");
  await open();
  route(slot, "");
  const legacy = JSON.stringify(snap());
  window.sessionStorage.setItem(key, legacy);
  const set = window.Storage.prototype.setItem;
  const quota = t.mock.method(
    window.Storage.prototype,
    "setItem",
    function (k, v) {
      if (k === key && v.length > legacy.length) throw Error("quota");
      return set.call(this, k, v);
    },
  );
  route(slot, id);
  await slot.findByText("Retry save");
  assert.equal(window.sessionStorage.getItem(key), legacy);
  const save = rpc.saveLayout;
  rpc.saveLayout = async () => {
    throw Error("timeout");
  };
  edit("x".repeat(18000));
  click("Retry save");
  await slot.findByText(/only in memory/);
  rpc.saveLayout = save;
  route(slot, "");
  await slot.findByText(/Edits to Board/);
  const raw = window.sessionStorage.getItem(key);
  assert.equal(snap().generation, undefined);
  assert.equal(snap().stale, true);
  quota.mock.restore();
  click("Retry backup");
  window.sessionStorage.setItem(key, raw);
  route(slot, id);
  await slot.findByText(/A delayed save could still change/);
  assert.equal(slot.getByLabelText("Note text").value, "Small");
  assert.ok(slot.getByText("Export layout"));
  assert.equal((await readGroup({ id })).revision, 0);
});

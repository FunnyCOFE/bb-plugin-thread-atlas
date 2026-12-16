// Additional audit at 9960407. Run with node --import tsx --test tests/probes/quota-boundary.mjs
// Compare with tests/recovery-continuity.test.mjs, which gives the fallback
// checkpoint a 10,000-character budget after the first failed zoom.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as fx from "../fixtures/canvas.test.mjs";
const { fireEvent, readGroup, render, route, waitFor, window } = fx;

async function interruptedView() {
  const { rpc } = fx;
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

// Compare identical room for growth, a common fixed storage limit, and a
// route change with the memory-only snapshot still available.
for (const budget of [
  "full",
  "36 spare",
  "37 spare",
  "64 spare",
  "fixed 407",
  "memory only",
])
  for (const action of ["discard", "copy"])
    test("writer rotation / " + budget + " / " + action, async (t) => {
      const { rpc } = fx;
      const { id, slot, key, open, edit, click, late, layout, snap } =
        await interruptedView();
      edit("Small");
      await open();
      assert.equal(await rpc.saveView(late), null);
      // Use each revision's actual checkpoint as the starting point. The fixed
      // case applies the same absolute cap to both versions.
      const before = window.sessionStorage.getItem(key).length;
      const cap =
        budget === "fixed 407"
          ? 407
          : before + (Number.parseInt(budget, 10) || 0);
      const sizes = new Set();
      const set = window.Storage.prototype.setItem;
      const quota = t.mock.method(
        window.Storage.prototype,
        "setItem",
        function (k, v) {
          if (k === key && v.length > cap) {
            sizes.add(v.length);
            throw new window.DOMException("Full", "QuotaExceededError");
          }
          return set.call(this, k, v);
        },
      );
      const save = rpc.saveLayout;
      let pending;
      rpc.saveLayout = async (input) => {
        pending = input;
        throw Error("timeout");
      };
      const large = "x".repeat(18000);
      edit(large);
      click("Retry save");
      await slot.findByText(/only in memory/);
      rpc.saveLayout = save;
      route(slot, "");
      await slot.findByText(/Edits to Board/);
      const raw = window.sessionStorage.getItem(key);
      assert.equal(snap().stale, true);
      t.diagnostic(
        JSON.stringify({
          before,
          cap,
          rejected: [...sizes],
          stored: raw.length,
          retainedWriter: snap().generation === pending.writer,
        }),
      );
      quota.mock.restore();
      const reload = budget !== "memory only";
      if (reload) {
        // Empty the memory-only queue, then restore exactly the bytes that
        // survive a forced reload despite the storage warning.
        click("Retry backup");
        assert.equal(snap().latest.cards[0].text.length, large.length);
        window.sessionStorage.setItem(key, raw);
      }
      const expected = reload ? "Small" : large;
      route(slot, id);
      if (reload) await slot.findByText(/Recovered an older backup/);
      await slot.findByLabelText("Note text");
      assert.ok(slot.getByLabelText("Note text").value === expected);
      if (action === "discard") {
        click("Reload saved layout");
        await waitFor(() =>
          assert.equal(slot.getByLabelText("Note text").value, "Initial"),
        );
      } else {
        click("Save a copy");
        fireEvent.change(slot.getByLabelText("Group name"), {
          target: { value: "Destination" },
        });
        click("Create group");
        await waitFor(() => assert.ok(slot.inspection.navigateCalls.length));
        route(slot, slot.inspection.navigateCalls.at(-1).options.subPath);
        assert.ok((await slot.findByLabelText("Note text")).value === expected);
      }
      await waitFor(() => assert.equal(snap(), null));
      assert.equal((await readGroup({ id })).revision, 0);
      assert.ok(pending.layout.cards[0].text === large);
      await save(pending);
      assert.equal(
        (await readGroup({ id })).revision,
        0,
        "Delayed content reached the source after " + action,
      );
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

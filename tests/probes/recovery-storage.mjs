// Standalone audit at d29e83f. See docs/ENGINEERING-AUDIT-d29e83f.md.
// node --import tsx --test tests/probes/recovery-storage.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import * as fx from "../fixtures/canvas.test.mjs";

const { fireEvent, readGroup, render, route, waitFor, window } = fx;
const view = { x: 0, y: 0, zoom: 1 };
async function setup() {
  const note = {
    kind: "note",
    id: "note_" + crypto.randomUUID(),
    x: 16,
    y: 16,
  };
  const layout = (text) => ({ view, cards: [{ ...note, text }] });
  const rpc = fx.rpc;
  const { id } = await rpc.createGroup({
    name: "Board",
    layout: layout("Initial"),
  });
  const slot = render(id);
  await slot.findByLabelText("Note text");
  const edit = (value) =>
    fireEvent.change(slot.getByLabelText("Note text"), { target: { value } });
  const snap = () =>
    JSON.parse(window.sessionStorage.getItem("thread-atlas:unsaved:" + id));
  const read = () => readGroup({ id });
  const click = (text) => fireEvent.click(slot.getByText(text));
  return { id, slot, read, edit, snap, click, rpc };
}

async function interrupt(mode) {
  const board = await setup();
  const { slot, rpc, edit } = board;
  const method = mode === "edit" ? "saveLayout" : "saveView";
  const send = rpc[method];
  let pending;
  rpc[method] = async (input) => {
    pending = structuredClone(input);
    throw Error("timeout");
  };
  if (mode === "edit") edit("Earlier edit");
  else fireEvent.click(slot.getByLabelText("Zoom in"));
  await slot.findByText("Retry save");
  rpc[method] = send;
  return { ...board, deliver: () => send(pending) };
}

for (const mode of ["edit", "zoom"])
  for (const recovery of ["normal", "memory", "older backup"])
    for (const action of ["discard", "copy"]) {
      test(mode + " timeout / " + recovery + " / " + action, async (t) => {
        const { id, slot, read, edit, snap, click, deliver } =
          await interrupt(mode);
        const key = "thread-atlas:unsaved:" + id;
        if (recovery !== "normal") {
          const set = window.Storage.prototype.setItem;
          const quota = t.mock.method(
            window.Storage.prototype,
            "setItem",
            function (k, v) {
              if (v.length > 10000) throw Error("quota");
              return set.call(this, k, v);
            },
          );
          edit("x".repeat(18000));
          route(slot, "");
          await slot.findByText(/Edits to Board/);
          const raw = window.sessionStorage.getItem(key);
          assert.equal(snap().stale, true);
          quota.mock.restore();
          // Release the memory-only backup, then restore exactly the bytes available
          // to a newly loaded tab after the browser dropped the in-memory editor.
          fireEvent.click(slot.getByText("Retry backup"));
          assert.equal(snap().latest.cards[0].text.length, 18000);
          if (recovery === "older backup")
            window.sessionStorage.setItem(key, raw);
        } else route(slot, "");
        route(slot, id);
        await slot.findByLabelText("Note text");
        const source = slot.getByLabelText("Note text").value;
        if (recovery === "older backup")
          await slot.findByText(/Recovered an older backup/);
        if (action === "discard") {
          click("Reload saved layout");
          await waitFor(() =>
            assert.equal(slot.getByLabelText("Note text").value, "Initial"),
          );
          await waitFor(() => assert.equal(snap(), null));
        } else {
          click("Save a copy");
          fireEvent.change(slot.getByLabelText("Group name"), {
            target: { value: "Destination" },
          });
          click("Create group");
          await waitFor(() => assert.ok(slot.inspection.navigateCalls.length));
          route(slot, slot.inspection.navigateCalls.at(-1).options.subPath);
          assert.equal((await slot.findByLabelText("Note text")).value, source);
          assert.equal(snap(), null);
        }
        assert.equal((await read()).revision, 0);
        await deliver();
        const after = await read();
        assert.deepEqual(
          [after.revision, after.layout.cards[0].text, after.layout.view.zoom],
          [0, "Initial", 1],
        );
      });
    }

for (const mode of ["edit", "zoom"])
  for (const failed of [false, true]) {
    test(
      mode + " timeout with new text / storage writes unavailable=" + failed,
      async (t) => {
        const { id, slot, edit, snap, read } = await interrupt(mode);
        edit("Mixed draft");
        route(slot, "");
        const kv = fx.host.bb.storage.kv;
        const set = kv.set.bind(kv);
        const keys = new Set();
        t.mock.method(kv, "set", async (key, value) => {
          keys.add(key);
          if (failed) throw Error("write unavailable");
          return set(key, value);
        });
        for (let n = 0; n < 4; n++) {
          route(slot, id);
          await waitFor(() =>
            assert.ok(
              slot.queryByLabelText("Note text") ||
                slot.queryByText(/load the saved layout/),
            ),
          );
          assert.equal(snap().latest.cards[0].text, "Mixed draft");
          assert.equal((await read()).revision, 0);
          assert.ok(
            slot.queryByText("Export layout"),
            "Cannot export a pending note after " +
              keys.size +
              " attempted storage writes",
          );
          assert.equal(slot.getByLabelText("Note text").value, "Mixed draft");
          route(slot, "");
        }
        await fx.reloadHost();
        const persisted = await fx.host.bb.storage.kv.list("canceled:");
        assert.ok(
          persisted.length <= 1,
          "One timeout created " +
            persisted.length +
            " different storage records in four opens",
        );
      },
    );
  }

for (const mode of ["zoom", "edit"])
  for (const action of ["discard", "copy"])
    for (const outcome of ["committed", "rejected", "lost reply"]) {
      test(mode + " / " + action + " / cancellation " + outcome, async (t) => {
        const { id, slot, read, edit, click, snap, deliver } =
          await interrupt(mode);
        edit("Latest");
        const kv = fx.host.bb.storage.kv;
        const set = kv.set.bind(kv);
        const gate = t.mock.method(kv, "set", async (key, value) => {
          if (!key.startsWith("canceled:")) return set(key, value);
          if (outcome === "rejected") throw Error("no write");
          await set(key, value);
          if (outcome === "lost reply") throw Error("no acknowledgement");
        });
        const start = () => {
          if (action === "discard") click("Reload saved layout");
          else click("Create group");
        };
        if (action === "copy") {
          click("Save a copy");
          fireEvent.change(slot.getByLabelText("Group name"), {
            target: { value: "Destination" },
          });
        }
        start();
        await waitFor(() =>
          assert.ok(
            slot.inspection.navigateCalls.length ||
              slot.queryByText(/cancel the pending save|Couldn.t save group/) ||
              slot.queryByLabelText("Note text")?.value === "Initial",
          ),
        );
        gate.mock.restore();
        if (slot.queryByText(/cancel the pending save|Couldn.t save group/)) {
          assert.equal(slot.getByLabelText("Note text").value, "Latest");
          await waitFor(() =>
            assert.equal(snap().latest.cards[0].text, "Latest"),
          );
          start();
        }
        if (action === "copy") {
          await waitFor(() => assert.ok(slot.inspection.navigateCalls.length));
          route(slot, slot.inspection.navigateCalls.at(-1).options.subPath);
          assert.equal(
            (await slot.findByLabelText("Note text")).value,
            "Latest",
          );
        } else
          await waitFor(() =>
            assert.equal(slot.getByLabelText("Note text").value, "Initial"),
          );
        await waitFor(() => assert.equal(snap(), null));
        await deliver();
        const after = await read();
        assert.deepEqual(
          [after.revision, after.layout.cards[0].text, after.layout.view.zoom],
          [0, "Initial", 1],
        );
      });
    }

// Compare the list to the authoritative group after each split outcome.
for (const operation of ["rename", "delete"])
  for (const failure of ["before write", "after write", "lost RPC reply"]) {
    test(operation + " / " + failure, async (t) => {
      const { id, rpc, read } = await setup();
      const kv = fx.host.bb.storage.kv;
      assert.equal((await rpc.listGroups())[0].name, "Board");
      const method = operation === "rename" ? "set" : "delete";
      const send = kv[method].bind(kv);
      const gate = t.mock.method(kv, method, async (key, ...args) => {
        if (!key.startsWith("groups:")) return send(key, ...args);
        if (failure === "before write") throw Error("rejected");
        const result = await send(key, ...args);
        if (failure === "after write") throw Error("acknowledgement lost");
        return result;
      });
      const call =
        operation === "rename"
          ? rpc.renameGroup({ id, previousName: "Board", name: "New" })
          : rpc.deleteGroup({ id, name: "Board", revision: 0 });
      if (failure === "lost RPC reply")
        await call; // Client never consumes the returned value.
      else await assert.rejects(call, /rejected|acknowledgement lost/);
      gate.mock.restore();
      const board = await read();
      assert.equal(
        board?.name,
        failure === "before write"
          ? "Board"
          : operation === "rename"
            ? "New"
            : undefined,
      );
      const expected = board ? [{ id, name: board.name }] : [];
      const warm = await rpc.listGroups();
      await fx.reloadHost();
      assert.deepEqual(await rpc.listGroups(), expected);
      assert.deepEqual(warm, expected);
    });
  }

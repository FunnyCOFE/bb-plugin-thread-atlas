// Supplemental UI + fake host probes for fff8a43. Run separately with
// node --import tsx --test tests/probes/retry-outcomes.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import * as fx from "../fixtures/canvas.test.mjs";

const { act, fireEvent, readGroup, render, route, waitFor, window } = fx;
const view = { x: 0, y: 0, zoom: 1 };
const layout = (text) => ({
  view,
  cards: [
    { kind: "note", id: "note_" + crypto.randomUUID(), x: 16, y: 16, text },
  ],
});
const open = async () => {
  const { id } = await fx.rpc.createGroup({ name: "B", layout: layout("") });
  const slot = render(id);
  await slot.findByLabelText("Note text");
  const edit = (value) =>
    fireEvent.change(slot.getByLabelText("Note text"), { target: { value } });
  const snap = () =>
    JSON.parse(window.sessionStorage.getItem("thread-atlas:unsaved:" + id));
  const read = () => readGroup({ id });
  const click = (text) => fireEvent.click(slot.getByText(text));
  const settle = async () => {
    await act(async () => await new Promise((r) => setImmediate(r)));
    await waitFor(() => assert.ok(!slot.queryByText("Saving…")), {
      timeout: 3000,
    });
  };
  return { id, slot, read, edit, snap, click, settle };
};

for (const change of ["none", "pan", "rename", "content", "delete"])
  test("lost copy reply then " + change, async () => {
    const { id, slot, read, edit, snap, click, settle } = await open();
    const rpc = fx.rpc;
    await rpc.saveLayout({ id, revision: 0, layout: layout("Remote") });
    edit("Local");
    await slot.findByText("Save a copy");
    click("Save a copy");
    fireEvent.change(slot.getByLabelText("Group name"), {
      target: { value: "Backup" },
    });
    const create = rpc.createGroup;
    let copy;
    rpc.createGroup = async (input) => {
      copy = await create(input);
      throw Error("reply lost");
    };
    click("Create group");
    await slot.findByText(/Couldn.t save group/);
    rpc.createGroup = create;
    const target = { id: copy.id, revision: 0 };
    if (change === "pan")
      await rpc.saveView({ ...target, view: { ...view, x: 20 } });
    if (change === "rename")
      await rpc.renameGroup({
        id: copy.id,
        previousName: copy.name,
        name: "Renamed",
      });
    if (change === "content") {
      const live = await readGroup({ id: copy.id });
      live.layout.cards[0].text = "Changed";
      assert.equal(await rpc.saveLayout({ ...target, layout: live.layout }), 1);
    }
    if (change === "delete") await rpc.deleteGroup({ ...copy, revision: 0 });
    click("Create group");
    await waitFor(() =>
      assert.ok(
        slot.inspection.navigateCalls.length ||
          !slot.getByText("Create group").disabled,
      ),
    );
    await settle();
    const targetBoard = await readGroup({ id: copy.id });
    const destination = slot.inspection.navigateCalls.at(-1)?.options.subPath;
    if (destination) route(slot, destination);
    const local = snap()?.latest?.cards[0].text;
    assert.equal((await read()).layout.cards[0].text, "Remote");
    if (change === "content") {
      assert.equal(targetBoard.layout.cards[0].text, "Changed");
    } else if (change === "delete") {
      assert.equal(targetBoard, null);
      assert.equal(destination, undefined);
    } else {
      assert.equal(destination, copy.id);
    }

    assert.ok(
      local === "Local" || targetBoard?.layout.cards[0].text === "Local",
      "Local text no longer recoverable",
    );
  });

for (const count of [1, 2, 3, 4])
  for (const reopen of [false, true])
    test(
      "reduce size after " + count + " timeouts and rename, reopen=" + reopen,
      async () => {
        const { id, slot, read, edit, snap, click, settle } = await open();
        const rpc = fx.rpc;
        const size =
          256 * 1024 -
          Buffer.byteLength(
            JSON.stringify({ ...(await read()), revision: 1 }),
          ) -
          20;
        const save = rpc.saveLayout;
        rpc.saveLayout = async () => {
          throw Error("timeout");
        };
        for (let i = 0; i < count; i++) {
          edit(i === Math.min(count - 1, 2) ? "x".repeat(size) : "Draft " + i);
          if (i) click("Retry save");
          await slot.findByText("Retry save");
        }
        const name = "B".repeat(120);
        assert.equal(
          (await rpc.renameGroup({ id, previousName: "B", name })).name,
          name,
        );
        const requests = [];
        rpc.saveLayout = async (input) => {
          const verdict = await save(input);
          requests.push([input.layout.cards[0].text.length, verdict]);
          return verdict;
        };
        if (reopen) {
          route(slot, "");
          route(slot, id);
          await slot.findByText("Retry save");
        }
        edit("Short");
        for (let i = 0; i < 3 && slot.queryByText("Retry save"); i++) {
          click("Retry save");
          await settle();
        }
        const state = await read();
        const stillPaused = !!slot.queryByText("Retry save");
        // Positive control using the same server and the paused editor's actual draft.
        if (stillPaused) {
          const direct = await save({
            id,
            revision: state.revision,
            layout: snap().latest,
          });
          assert.equal(direct, state.revision + 1);
          assert.fail(
            "Editor remained paused despite a successful direct save. [length, result] = " +
              JSON.stringify(requests),
          );
        }

        assert.ok(state.layout.cards[0].text === "Short");
      },
    );

for (const reopen of [false, true])
  for (const commit of [true, false])
    test(
      "lost view reply, reset then retry, committed=" +
        commit +
        ", reopen=" +
        reopen,
      async () => {
        const { slot, read, click, settle, id } = await open();
        const rpc = fx.rpc,
          save = rpc.saveView;
        rpc.saveView = async (input) => {
          if (commit) await save(input);
          throw Error("timeout");
        };
        fireEvent.click(slot.getByLabelText("Zoom in"));
        await slot.findByText("Retry save");
        rpc.saveView = save;
        fireEvent.click(slot.getByLabelText("Zoom out"));
        await slot.findByText("100%");
        if (reopen) {
          route(slot, "");
          route(slot, id);
          await slot.findByLabelText("Note text");
        }
        if (slot.queryByText("Retry save")) click("Retry save");
        await settle();
        const state = await read();

        assert.equal(state.revision, 0);
        assert.equal(state.layout.view.zoom, 1);
      },
    );

// None of the timed-out requests reaches BB. The next one does,
// then the connection drops before another write can complete.
for (const count of [2, 3])
  for (const reopen of [true, false])
    test(
      "only one write gets through after " +
        count +
        " timeouts, reopen=" +
        reopen,
      async () => {
        const { slot, read, edit, click, settle, id } = await open();
        const rpc = fx.rpc,
          save = rpc.saveLayout;
        rpc.saveLayout = async () => {
          throw Error("offline");
        };
        for (let i = 1; i <= count; i++) {
          edit("Superseded " + i);
          if (i > 1) click("Retry save");
          await slot.findByText("Retry save");
        }
        edit("Latest");
        if (reopen) {
          route(slot, "");
          route(slot, id);
          await slot.findByText("Retry save");
        }
        let sent = false;
        rpc.saveLayout = async (input) => {
          if (sent) throw Error("offline again");
          sent = true;
          return save(input);
        };
        click("Retry save");
        await settle();
        const state = await read();

        assert.equal(state.layout.cards[0].text, "Latest");
      },
    );

for (const winner of [0, 1])
  for (const reopen of [false, true])
    test(
      "same note, different zoom, winner=" + winner + ", reopen=" + reopen,
      async () => {
        const { slot, read, click, settle, id, edit } = await open();
        const rpc = fx.rpc,
          save = rpc.saveLayout,
          delayed = [];
        rpc.saveLayout = async (input) => {
          delayed.push(structuredClone(input));
          throw Error("timeout");
        };
        edit("Mine");
        await slot.findByText("Retry save");
        fireEvent.click(slot.getByLabelText("Zoom in"));
        click("Retry save");
        await slot.findByText("Retry save");
        assert.deepEqual(
          delayed.map((x) => x.layout.view.zoom),
          [1, 1.25],
        );
        rpc.saveLayout = save;
        assert.equal(await save(delayed[winner]), 1);
        assert.equal(await save(delayed[1 - winner]), null);
        if (reopen) {
          route(slot, "");
          route(slot, id);
          await slot.findByLabelText("Note text");
        }
        if (slot.queryByText("Retry save")) click("Retry save");
        await settle();
        const state = await read();

        assert.equal(state.layout.cards[0].text, "Mine");
        assert.equal(state.revision, 1);
        assert.equal(state.layout.view.zoom, 1.25);
      },
    );

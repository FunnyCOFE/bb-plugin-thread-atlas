// Standalone delivery-order audit. See docs/ENGINEERING-AUDIT-d4c2ec0.md.
// node --import tsx --test tests/probes/delivery-order.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import * as fx from "../fixtures/canvas.test.mjs";

const { act, fireEvent, readGroup, render, route, waitFor, window } = fx;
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
  const settled = async () => {
    await act(async () => await new Promise((r) => setImmediate(r)));
    await waitFor(() => assert.ok(!slot.queryByText("Saving…")), {
      timeout: 3000,
    });
  };
  return { id, slot, read, edit, snap, click, settled, layout, rpc };
}

// Place a timed-out request on either side of the retry. "edit" changes both content and zoom.
for (const mode of ["view", "content"])
  for (const order of ["before", "after"])
    for (const action of ["replace", "reset", "edit"])
      test([mode, order, action].join("/"), async () => {
        const { slot, read, edit, snap, click, settled, rpc } = await setup();
        const method = mode === "view" ? "saveView" : "saveLayout";
        const send = rpc[method];
        let pending;
        rpc[method] = async (input) => {
          pending = structuredClone(input);
          throw Error("timeout");
        };
        if (mode === "view") fireEvent.click(slot.getByLabelText("Zoom in"));
        else edit("Old edit");
        await slot.findByText("Retry save");
        rpc[method] = send;
        if (mode === "view" && action !== "edit")
          fireEvent.click(
            slot.getByLabelText(action === "reset" ? "Zoom out" : "Zoom in"),
          );
        else {
          edit(action === "reset" ? "Initial" : "Latest");
          if (mode === "content" && action === "edit")
            fireEvent.click(slot.getByLabelText("Zoom in"));
        }
        if (order === "before") await send(pending);
        click("Retry save");
        await settled();

        if (order === "after") await send(pending);
        const saved = await read();
        const text =
          (mode === "view" && action !== "edit") || action === "reset"
            ? "Initial"
            : "Latest";
        const zoom =
          action === "edit"
            ? 1.25
            : mode === "content" || action === "reset"
              ? 1
              : 1.5625;

        assert.equal(saved.layout.cards[0].text, text);
        assert.equal(
          saved.layout.view.zoom,
          zoom,
          "A superseded view replaced the latest zoom",
        );
        assert.equal(snap(), null);
      });

// The RPC times out before reaching BB. Deliver it only after the recovery action completes.
for (const mode of ["reload", "copy"])
  for (const delivered of [false, true])
    test(
      "original edit after " + mode + ", delivered=" + delivered,
      async () => {
        const { slot, read, edit, click, settled, rpc } = await setup();
        const send = rpc.saveLayout;
        let pending;
        rpc.saveLayout = async (input) => {
          pending = structuredClone(input);
          throw Error("timeout");
        };
        edit("Unconfirmed");
        await slot.findByText("Retry save");
        rpc.saveLayout = send;
        edit("Later");
        if (mode === "reload") {
          click("Reload saved layout");
          await waitFor(() =>
            assert.equal(slot.getByLabelText("Note text").value, "Initial"),
          );
        } else {
          click("Save a copy");
          fireEvent.change(slot.getByLabelText("Group name"), {
            target: { value: "Copy" },
          });
          click("Create group");
          await waitFor(() => assert.ok(slot.inspection.navigateCalls.length));
          const copy = slot.inspection.navigateCalls[0].options.subPath;
          route(slot, copy);
          assert.equal(
            (await slot.findByLabelText("Note text")).value,
            "Later",
          );
        }
        await settled();
        assert.equal((await read()).layout.cards[0].text, "Initial");
        if (delivered) await send(pending);
        const record = await read();

        assert.equal(
          record.layout.cards[0].text,
          "Initial",
          "A delayed edit changed the source after recovery",
        );
      },
    );

// Mutate the destination while the first reply is in transit, before retrying
// a lost reply, or after BB has answered the retry but before the UI receives it.
for (const timing of ["original", "beforeReplay", "afterReplay"])
  for (const mutation of ["none", "view", "edit", "delete"])
    test("copy " + timing + " then " + mutation, async () => {
      const { id, slot, read, edit, snap, click, settled, layout, rpc } =
        await setup();
      await rpc.saveLayout({ id, revision: 0, layout: layout("Remote") });
      edit("Local");
      fireEvent.click(await slot.findByText("Save a copy"));
      fireEvent.change(slot.getByLabelText("Group name"), {
        target: { value: "Backup" },
      });
      const create = rpc.createGroup;
      let copy;
      const mutate = async () => {
        if (mutation === "edit")
          assert.equal(
            await rpc.saveLayout({
              id: copy.id,
              revision: 0,
              layout: layout("Changed"),
            }),
            1,
          );
        if (mutation === "view")
          assert.equal(
            await rpc.saveView({
              id: copy.id,
              revision: 0,
              view: { ...view, x: 5 },
            }),
            0,
          );
        if (mutation === "delete")
          assert.equal(
            await rpc.deleteGroup({ ...copy, revision: 0 }),
            "deleted",
          );
      };
      rpc.createGroup = async (input) => {
        const first = !copy;
        const answer = await create(input);
        if (first) copy = answer;
        if (first && timing !== "original") throw Error("reply lost");
        if (timing !== "beforeReplay") await mutate();
        return answer;
      };
      click("Create group");
      if (timing !== "original") {
        await slot.findByText(/Couldn.t save group/);
        if (timing === "beforeReplay") await mutate();
        click("Create group");
      }
      await waitFor(() =>
        assert.ok(
          slot.inspection.navigateCalls.length ||
            !slot.getByText("Create group").disabled,
        ),
      );
      await settled();
      const destination = slot.inspection.navigateCalls.at(-1)?.options.subPath;
      if (destination) {
        assert.equal(destination, copy.id);
        route(slot, destination);
      }
      await settled();
      const target = await readGroup({ id: copy.id });
      const local = snap()?.latest.cards[0].text;

      assert.equal((await read()).layout.cards[0].text, "Remote");
      if (mutation === "edit")
        assert.equal(target.layout.cards[0].text, "Changed");
      if (mutation === "delete") assert.equal(target, null);
      assert.ok(
        local === "Local" || target?.layout.cards[0].text === "Local",
        "Local text unavailable in the source draft and destination",
      );
    });

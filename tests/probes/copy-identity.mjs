// Run with node --import tsx --test tests/probes/copy-identity.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import * as fx from "../fixtures/canvas.test.mjs";

const { fireEvent, readGroup, render, waitFor } = fx;
const cases = [
  "unchanged",
  "restore name",
  "restore text",
  "restore zoom",
  "new name",
  "new text",
  "new zoom",
  "new form",
];
for (const deleted of [false, true])
  for (const change of cases) {
    test("lost copy reply / " + change + " / deleted=" + deleted, async () => {
      const { rpc } = fx;
      const note = {
        kind: "note",
        id: "note_" + crypto.randomUUID(),
        x: 16,
        y: 16,
      };
      const layout = (text) => ({
        view: { x: 0, y: 0, zoom: 1 },
        cards: [{ ...note, text }],
      });
      const { id } = await rpc.createGroup({
        name: "Board",
        layout: layout("Initial"),
      });
      const slot = render(id);
      await slot.findByLabelText("Note text");
      await rpc.saveLayout({ id, revision: 0, layout: layout("Remote") });
      const input = (label, value) =>
        fireEvent.change(slot.getByLabelText(label), { target: { value } });
      const click = (text) => fireEvent.click(slot.getByText(text));
      input("Note text", "Mine");
      fireEvent.click(await slot.findByText("Save a copy"));
      input("Group name", "Backup");
      const create = rpc.createGroup;
      const requests = [];
      let copy;
      rpc.createGroup = async (request) => {
        requests.push(structuredClone(request));
        const result = await create(request);
        if (requests.length === 1) {
          copy = result;
          throw Error("lost reply");
        }
        return result;
      };
      click("Create group");
      await slot.findByText(/Couldn.t save group/);
      if (deleted)
        assert.equal(
          await rpc.deleteGroup({ ...copy, revision: 0 }),
          "deleted",
        );
      if (change.endsWith("name")) {
        input("Group name", "Different");
        if (change === "restore name") input("Group name", "Backup");
      }
      if (change.endsWith("text")) {
        input("Note text", "Edited");
        if (change === "restore text") input("Note text", "Mine");
      }
      if (change.endsWith("zoom")) {
        fireEvent.click(slot.getByLabelText("Zoom in"));
        if (change === "restore zoom")
          fireEvent.click(slot.getByLabelText("Zoom out"));
      }
      if (change === "new form") {
        click("Cancel");
        click("Save a copy");
        input("Group name", "Backup");
      }
      click("Create group");
      await waitFor(() =>
        assert.ok(
          slot.inspection.navigateCalls.length ||
            slot.queryByText(/created and later deleted/),
        ),
      );
      const same = !change.startsWith("new");
      assert.equal(requests.length, 2);
      // Compare both submitted values before testing operation IDs. A new
      // form is a separate intent even if its payload happens to match.
      const payloads = requests.map(({ name, layout }) =>
        JSON.stringify({ name, layout }),
      );
      assert.equal(payloads[0] === payloads[1], same || change === "new form");
      const copies = (await rpc.listGroups()).filter(
        (board) => board.id !== id,
      );
      const target = slot.inspection.navigateCalls.at(-1)?.options.subPath;
      assert.equal((await readGroup({ id })).layout.cards[0].text, "Remote");
      if (deleted) assert.equal(await readGroup({ id: copy.id }), null);
      if (target)
        assert.deepEqual(
          (await readGroup({ id: target })).layout,
          requests[1].layout,
        );
      const expectedCopies = (deleted ? 0 : 1) + (same ? 0 : 1);
      assert.equal(
        copies.length,
        expectedCopies,
        "Unexpected number of live copies after retry",
      );
      assert.equal(requests[0].operationId === requests[1].operationId, same);
      if (same && deleted) {
        assert.equal(target, undefined);
        assert.ok(slot.getByText(/created and later deleted/));
        assert.equal(slot.getByLabelText("Note text").value, "Mine");
      } else if (same) assert.equal(target, copy.id);
      else assert.ok(target && target !== copy.id);
    });
  }

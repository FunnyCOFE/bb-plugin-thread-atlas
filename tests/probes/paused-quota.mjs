// Standalone audit at b848727. Run with node --import tsx --test tests/probes/paused-quota.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import * as fx from "../fixtures/canvas.test.mjs";

const { fireEvent, readGroup, render, window } = fx;

// Keep the absolute cap identical across versions. For this fixture the first
// plain checkpoint takes 347 characters in conflict and 346 after deletion.
// The larger budget controls for normal writes with the reserve in place.
for (const state of ["conflict", "missing"]) {
  for (const limit of [347, 407]) {
    for (const replacement of ["First", "Final", "N"]) {
      test([state, limit, replacement].join(" / "), async (t) => {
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
        const board = await rpc.createGroup({
          name: "Board",
          layout: layout("Initial"),
        });
        const { id } = board;
        const slot = render(id);
        await slot.findByLabelText("Note text");
        if (state === "conflict")
          assert.equal(
            await rpc.saveLayout({ id, revision: 0, layout: layout("Remote") }),
            1,
          );
        else
          assert.equal(
            await rpc.deleteGroup({ ...board, revision: 0 }),
            "deleted",
          );
        const remote = await readGroup({ id });
        const key = "thread-atlas:unsaved:" + id;
        const raw = () => window.sessionStorage.getItem(key);
        const edit = (value) =>
          fireEvent.change(slot.getByLabelText("Note text"), {
            target: { value },
          });
        const set = window.Storage.prototype.setItem;
        const quota = t.mock.method(
          window.Storage.prototype,
          "setItem",
          function (k, v) {
            if (k === key && v.length > limit)
              throw new window.DOMException("Full", "QuotaExceededError");
            return set.call(this, k, v);
          },
        );
        edit("First");
        await slot.findByText("Save a copy");
        const first = JSON.parse(raw());
        assert.equal(first.status, state);
        assert.equal(first.generation, undefined);
        assert.equal(first.latest.cards[0].text, "First");
        assert.ok(!slot.queryByText("Retry save"));
        assert.ok(!slot.queryByText(/only in memory/));
        first.latest.cards[0].text = replacement;
        assert.ok(JSON.stringify(first).length <= limit);

        edit(replacement);
        fireEvent.click(slot.getByLabelText("All groups"));
        const stored = JSON.parse(raw());
        const warned = !!slot.queryByText(/only in memory/);
        const navigated = slot.inspection.navigateCalls.length;
        quota.mock.restore();
        // Clear any retained memory-only draft before the next case.
        if (warned) {
          assert.equal(slot.getByLabelText("Note text").value, replacement);
          fireEvent.click(slot.getByText("Retry backup"));
          assert.equal(JSON.parse(raw()).latest.cards[0].text, replacement);
        }
        assert.deepEqual(await readGroup({ id }), remote);
        assert.deepEqual(
          [stored.latest.cards[0].text, !!stored.stale, warned, navigated],
          [replacement, false, false, 1],
          "A paused draft with no outstanding writer should use the space available for its text",
        );
      });
    }
  }
}

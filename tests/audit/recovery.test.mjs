// Opt-in acceptance checks for the consolidated engineering audit.
// Run from the repository root with node --import tsx --test tests/audit/*.test.mjs.
// Every assertion describes the desired outcome, including currently open issues.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  act,
  alpha,
  fireEvent,
  projects,
  readGroup,
  reloadHost,
  render,
  route,
  rpc,
  threads,
  waitFor,
  window,
} from "../fixtures/canvas.test.mjs";

const view = { x: 0, y: 0, zoom: 1 };
const layout = (text) => ({
  view,
  cards: [
    { id: "note_" + crypto.randomUUID(), kind: "note", text, x: 16, y: 16 },
  ],
});
const create = () =>
  rpc.createGroup({ name: "Board", layout: layout("Initial") });
const checkpoint = (id) =>
  JSON.parse(window.sessionStorage.getItem("thread-atlas:unsaved:" + id));
const edit = (slot, text) =>
  fireEvent.change(slot.getByLabelText("Note text"), {
    target: { value: text },
  });
const reload = (slot, id) => {
  route(slot, "");
  route(slot, id);
};
const settle = async (slot) => {
  await act(async () => {
    await new Promise((resolve) => setImmediate(resolve));
  });
  await waitFor(() => assert.ok(!slot.queryByText("Saving…")), {
    timeout: 3000,
  });
};

function deny(t, methods = ["getItem", "setItem", "removeItem"]) {
  const mocks = methods.map((method) =>
    t.mock.method(window.Storage.prototype, method, () => {
      throw new window.DOMException("Denied", "SecurityError");
    }),
  );
  return () => mocks.forEach((mock) => mock.mock.restore());
}

for (const blocked of ["reads", "all operations"])
  for (const action of ["leave", "zoom", "pagehide"]) {
    test(`unread backup survives ${action} when storage blocks ${blocked}`, async (t) => {
      const { id } = await create();
      const first = render(id);
      await first.findByLabelText("Note text");
      await rpc.saveLayout({ id, revision: 0, layout: layout("Winner") });
      edit(first, "Local");
      await first.findByText(/Group changed elsewhere/);
      first.lifecycle.unmount();
      assert.equal(checkpoint(id).latest.cards[0].text, "Local");
      const allow = deny(t, blocked === "reads" ? ["getItem"] : undefined);
      const slot = render(id);
      await slot.findByRole("heading", { name: "Board" });
      allow();
      const gate = Promise.withResolvers();
      const save = rpc.saveView;
      rpc.saveView = async (request) => {
        await gate.promise;
        return save(request);
      };
      if (action !== "leave") {
        const zoom = slot.queryByLabelText("Zoom in");
        if (zoom && !zoom.disabled) fireEvent.click(zoom);
        else
          assert.ok(
            slot.queryByRole("alert"),
            "Explain why navigation is unavailable",
          );
      }
      if (action === "pagehide")
        act(() => {
          window.dispatchEvent(new window.Event("pagehide"));
        });
      else route(slot, "");
      const protectedText = checkpoint(id)?.latest.cards[0].text;
      gate.resolve();
      await settle(slot);
      assert.equal(protectedText, "Local");
      assert.equal(checkpoint(id)?.latest.cards[0].text, "Local");
      assert.equal((await readGroup({ id })).layout.cards[0].text, "Winner");
    });
  }

for (const denial of ["none", "remove", "all"]) {
  test(
    "discarded text stays discarded when storage denial affects " +
      { none: "no operations", remove: "only removal", all: "all operations" }[
        denial
      ],
    async (t) => {
      const { id } = await create();
      const slot = render(id);
      await slot.findByLabelText("Note text");
      const save = rpc.saveLayout,
        gate = Promise.withResolvers();
      rpc.saveLayout = async () => gate.promise;
      edit(slot, "Discarded text");
      await slot.findByText("Saving…");
      fireEvent.click(slot.getByLabelText("All groups"));
      route(slot, "");
      assert.equal(checkpoint(id).status, "saving");
      const allow = deny(
        t,
        denial === "none"
          ? []
          : denial === "remove"
            ? ["removeItem"]
            : undefined,
      );
      await act(async () => {
        gate.reject(new Error("offline"));
      });
      rpc.saveLayout = save;
      route(slot, id);
      await slot.findByText("Retry save");
      fireEvent.click(slot.getByText("Reload saved layout"));
      await settle(slot);
      allow();
      reload(slot, id);
      await slot.findByLabelText("Note text");
      await settle(slot);
      const record = await readGroup({ id });
      assert.equal(record.revision, 0, "Discard must not start a later write");
      assert.equal(record.layout.cards[0].text, "Initial");
      assert.equal(
        slot.getByLabelText("Note text").value,
        "Initial",
        "Discarded text reappeared in the editor",
      );
    },
  );
}

for (const restart of [false, true])
  for (const kind of ["empty", "copy"])
    for (const change of ["none", "pan", "edit", "rename", "delete"]) {
      test(
        ["create replay", kind, change, restart ? "cold" : "warm"].join(" / "),
        async () => {
          const input = {
            name: "Original",
            operationId: crypto.randomUUID(),
            ...(kind === "copy" ? { layout: layout("Copy text") } : {}),
          };
          const [board, concurrent] = await Promise.all([
            rpc.createGroup(input),
            rpc.createGroup(input),
          ]);
          assert.deepEqual(board, concurrent);
          const { id } = board;
          if (change === "pan")
            assert.equal(
              await rpc.saveView({ id, revision: 0, view: { ...view, x: 5 } }),
              0,
            );
          if (change === "edit")
            assert.equal(
              await rpc.saveLayout({
                id,
                revision: 0,
                layout: layout("Later"),
              }),
              1,
            );
          if (change === "rename")
            assert.equal(
              (
                await rpc.renameGroup({
                  id,
                  name: "Renamed",
                  previousName: board.name,
                })
              ).name,
              "Renamed",
            );
          if (change === "delete")
            assert.equal(
              await rpc.deleteGroup({ ...board, revision: 0 }),
              "deleted",
            );
          const expected = await readGroup({ id });
          if (restart) await reloadHost();
          const replay = await rpc.createGroup(input).catch((error) => error);
          assert.deepEqual(
            await readGroup({ id }),
            expected,
            "A replay must never rewrite the live record or restore a deletion",
          );
          assert.equal((await rpc.listGroups()).length, expected ? 1 : 0);
          if (expected) {
            if (replay instanceof Error) throw replay;
            assert.equal(replay.id, id);
          } else
            assert.notEqual(
              replay?.id,
              id,
              "Do not report a deleted board as created",
            );
        },
      );
    }

for (const attempts of [1, 2, 3])
  for (const reopen of [false, true]) {
    for (const winner of [...Array(attempts).keys(), "external"]) {
      test(`save after ${attempts} timeouts, winner ${winner}, reopen ${reopen}`, async () => {
        const { id } = await create();
        const slot = render(id);
        await slot.findByLabelText("Note text");
        const save = rpc.saveLayout,
          delayed = [];
        rpc.saveLayout = async (input) => {
          delayed.push(structuredClone(input));
          throw new Error("timeout");
        };
        for (let i = 0; i < attempts; i++) {
          edit(slot, "Edit " + i);
          if (i) fireEvent.click(slot.getByText("Retry save"));
          await slot.findByText("Retry save");
        }
        assert.equal(delayed.length, attempts);
        rpc.saveLayout = save;
        if (reopen) {
          reload(slot, id);
          await slot.findByText("Retry save");
        }
        const foreign = winner === "external";
        const first = foreign
          ? { id, revision: 0, layout: layout("Other") }
          : delayed[winner];
        assert.equal(await save(first), 1);
        for (const other of delayed)
          if (other !== first) assert.equal(await save(other), null);
        fireEvent.click(slot.getByText("Retry save"));
        await settle(slot);
        const record = await readGroup({ id });
        const latest = "Edit " + (attempts - 1);
        assert.equal(record.layout.cards[0].text, foreign ? "Other" : latest);
        assert.equal(slot.getByLabelText("Note text").value, latest);
        if (foreign) assert.ok(slot.queryByText(/Group changed elsewhere/));
        else assert.equal(checkpoint(id), null);
      });
    }
  }

for (const reopen of [false, true])
  for (const arrival of ["before", "after"]) {
    test(`zoom after timed-out edit, reopen ${reopen}, delivered ${arrival} recovery read`, async () => {
      const { id } = await create();
      const save = rpc.saveLayout;
      let delayed;
      rpc.saveLayout = async (input) => {
        delayed = input;
        throw Error("timeout");
      };
      const slot = render(id);
      await slot.findByLabelText("Note text");
      edit(slot, "New");
      await slot.findByText("Retry save");
      fireEvent.click(slot.getByLabelText("Zoom in"));
      rpc.saveLayout = save;
      if (arrival === "before") assert.equal(await save(delayed), 1);
      if (reopen) {
        reload(slot, id);
        await slot.findByText("Retry save");
      }
      if (arrival === "after") assert.equal(await save(delayed), 1);
      fireEvent.click(slot.getByText("Retry save"));
      await settle(slot);
      const after = await readGroup({ id });
      assert.equal(after.layout.view.zoom, 1.25);
      assert.equal(after.layout.cards[0].text, "New");
      assert.equal(
        after.revision,
        1,
        "Only the initial edit changes the revision",
      );
    });
  }

for (const rename of ["same", "shorter", "longer"]) {
  test("capacity with board name " + rename, async () => {
    const long = "B".repeat(120),
      short = "B";
    const name = rename === "longer" ? short : long;
    const { id } = await rpc.createGroup({ name, layout: layout("") });
    const stored = await readGroup({ id });
    const slot = render(id);
    await slot.findByLabelText("Note text");
    const currentName = rename === "shorter" ? short : long;
    if (currentName !== name)
      await rpc.renameGroup({ id, name: currentName, previousName: name });
    const text = "x".repeat(
      256 * 1024 -
        Buffer.byteLength(
          JSON.stringify({ ...stored, name: short, revision: 1 }),
        ) -
        20,
    );
    edit(slot, text);
    await settle(slot);
    if (slot.queryByText("Retry save")) {
      fireEvent.click(slot.getByText("Retry save"));
      await settle(slot);
    }
    const record = await readGroup({ id });
    assert.equal(record.name, currentName);
    assert.equal(record.revision, currentName === short ? 1 : 0);
    assert.equal(!!slot.queryByText(/exceeds 256 KiB/), currentName === long);
  });
}

for (const visible of [false, true]) {
  test(
    "revalidate a removed thread when it returns, permission " + visible,
    async (t) => {
      const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
      const row = threads[0],
        feed = { projects, threads: [row], status: "ready" };
      t.mock.method(sdk, "experimental_useSidebarThreads", () => feed);
      let hidden = true;
      t.mock.method(sdk, "experimental_useThread", () => ({
        status: "ready",
        thread: { ...row, visibility: hidden ? "hidden" : "visible" },
      }));
      const slot = render(alpha.id);
      fireEvent.click(slot.getByLabelText("Add Alpha thread"));
      fireEvent.click(slot.getByLabelText("Remove " + row.id + " from canvas"));
      feed.threads = [];
      route(slot, alpha.id);
      hidden = !visible;
      feed.threads = [
        { ...row, displayTitle: "Available again", updatedAt: 222 },
      ];
      route(slot, alpha.id);
      const retry = slot.queryByText("Retry thread lookups");
      if (retry) fireEvent.click(retry);
      await settle(slot);
      assert.equal(
        !!slot.queryByLabelText("Add Available again"),
        visible,
        "Only a positive lookup should restore the row without leaving the board",
      );
    },
  );
}

for (const remove of [false, true]) {
  test(
    "legacy project retains zoom after reopen, last note removed " + remove,
    async () => {
      const slot = render(alpha.id);
      fireEvent.click(slot.getByLabelText("Add Alpha thread"));
      fireEvent.click(slot.getByText("New note"));
      fireEvent.click(slot.getByLabelText("Zoom in"));
      if (remove)
        fireEvent.click(slot.getByLabelText("Remove Note from canvas"));
      assert.ok(slot.queryByText("125%"));
      reload(slot, alpha.id);
      assert.ok(
        slot.queryByText("125%"),
        "Expected the last view to survive the route switch",
      );
    },
  );
}

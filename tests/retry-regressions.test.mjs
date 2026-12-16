import assert from "node:assert/strict";
import { test } from "node:test";
import {
  act,
  fireEvent,
  readGroup,
  reloadHost,
  render,
  route,
  rpc,
  waitFor,
  window,
} from "./fixtures/canvas.test.mjs";
import { compact, reconcile } from "../lib/layout-recovery.ts";
import { NamedBackup, maxFingerprints } from "../lib/named-backup.ts";

const view = { x: 0, y: 0, zoom: 1 };
async function setup() {
  const note = {
    kind: "note",
    id: "note_" + crypto.randomUUID(),
    x: 16,
    y: 16,
  };
  const layout = (text) => ({ cards: [{ ...note, text }], view });
  const { id } = await rpc.createGroup({
    name: "Board",
    layout: layout("Initial"),
  });
  const slot = render(id);
  await slot.findByLabelText("Note text");
  const key = "thread-atlas:unsaved:" + id;
  return {
    id,
    slot,
    key,
    layout,
    edit(text) {
      fireEvent.change(slot.getByLabelText("Note text"), {
        target: { value: text },
      });
    },
    checkpoint: () => JSON.parse(window.sessionStorage.getItem(key)),
    click: (text) => fireEvent.click(slot.getByText(text)),
  };
}

for (const inspect of [true, false])
  test(
    "a changed copy preserves the draft when choosing " +
      (inspect ? "Open existing copy" : "a separate copy"),
    async (t) => {
      const { id, slot, layout, edit, checkpoint, click } = await setup();
      await rpc.saveLayout({ id, revision: 0, layout: layout("Remote") });
      edit("Local");
      await slot.findByText("Save a copy");
      const startCopy = () => {
        click("Save a copy");
        fireEvent.change(slot.getByLabelText("Group name"), {
          target: { value: "Backup" },
        });
        click("Create group");
      };
      const create = rpc.createGroup;
      let copy;
      rpc.createGroup = async (input) => {
        copy = await create(input);
        throw Error("lost reply");
      };
      startCopy();
      await slot.findByText(/Couldn’t save group/);
      rpc.createGroup = create;
      await rpc.saveLayout({
        id: copy.id,
        revision: 0,
        layout: layout("Changed"),
      });
      await reloadHost();
      click("Create group");
      await slot.findByText("Open existing copy");
      assert.equal(slot.inspection.navigateCalls.length, 0);
      assert.equal(checkpoint().latest.cards[0].text, "Local");
      if (inspect) {
        const denied = t.mock.method(
          window.Storage.prototype,
          "setItem",
          () => {
            throw Error("blocked");
          },
        );
        edit("Newer");
        click("Open existing copy");
        assert.equal(slot.inspection.navigateCalls.length, 0);
        denied.mock.restore();
        click("Open existing copy");
        assert.equal(
          slot.inspection.navigateCalls.at(-1).options.subPath,
          copy.id,
        );
        route(slot, copy.id);
        assert.equal(
          (await slot.findByLabelText("Note text")).value,
          "Changed",
        );
        route(slot, id);
        assert.equal((await slot.findByLabelText("Note text")).value, "Newer");
        assert.equal((await rpc.listGroups()).length, 2);
      } else {
        click("Cancel");
        startCopy();
        await waitFor(() => assert.ok(slot.inspection.navigateCalls.length));
        const separate = slot.inspection.navigateCalls.at(-1).options.subPath;
        assert.notEqual(separate, copy.id);
        assert.equal(
          (await readGroup({ id: separate })).layout.cards[0].text,
          "Local",
        );
        assert.equal(checkpoint().latest.cards[0].text, "Local");
        route(slot, separate);
        assert.equal((await slot.findByLabelText("Note text")).value, "Local");
        assert.equal(checkpoint(), null);
      }
      assert.equal(
        (await readGroup({ id: copy.id })).layout.cards[0].text,
        "Changed",
      );
      assert.equal((await readGroup({ id })).layout.cards[0].text, "Remote");
    },
  );

for (const winner of [0, 3, "other"])
  test(
    "delayed save after six distinct attempts and reopen, winner " + winner,
    async () => {
      const { id, slot, layout, edit, checkpoint, click } = await setup();
      const save = rpc.saveLayout,
        delayed = [];
      rpc.saveLayout = async (request) => {
        delayed.push(structuredClone(request));
        throw Error("timeout");
      };
      for (let i = 0; i < 6; i++) {
        edit("Draft " + i);
        if (i) click("Retry save");
        await slot.findByText("Retry save");
      }
      rpc.saveLayout = save;
      route(slot, "");
      await save(
        winner === "other"
          ? { id, revision: 0, layout: layout("Elsewhere") }
          : delayed[winner],
      );
      route(slot, id);
      if (winner === "other") {
        await slot.findByText(/Group changed elsewhere/);
        assert.equal(checkpoint().latest.cards[0].text, "Draft 5");
        assert.equal(
          (await readGroup({ id })).layout.cards[0].text,
          "Elsewhere",
        );
      } else {
        fireEvent.click(await slot.findByText("Retry save"));
        await waitFor(() => assert.equal(checkpoint(), null));
        const saved = await readGroup({ id });
        assert.equal(saved.layout.cards[0].text, "Draft 5");
        assert.equal(saved.revision, 2);
      }
      for (const previous of delayed) assert.equal(await save(previous), null);
    },
  );

test("an older full-layout checkpoint can reconcile a late write after upgrading", async () => {
  const { id, key, slot, layout, checkpoint } = await setup();
  route(slot, "");
  const { scope } = await rpc.getGroup({ id });
  window.sessionStorage.setItem(
    key,
    JSON.stringify({
      id,
      scope,
      version: 1,
      revision: 0,
      status: "error",
      submitted: layout("Third"),
      earlier: [layout("Second"), layout("First")],
      latest: layout("Latest"),
    }),
  );
  route(slot, id);
  await slot.findByText("Retry save");
  assert.equal(checkpoint().earlier, undefined);
  assert.equal(checkpoint().fingerprints, undefined);
  const metadata = JSON.parse(
    window.sessionStorage.getItem("thread-atlas:attempts:" + id),
  );
  assert.equal(metadata.generation, checkpoint().generation);
  assert.equal(metadata.fingerprints.length, 2);
  await rpc.saveLayout({ id, revision: 0, layout: layout("First") });
  fireEvent.click(slot.getByText("Retry save"));
  await waitFor(() => assert.equal(checkpoint(), null));
  assert.equal((await readGroup({ id })).layout.cards[0].text, "Latest");
});

test("edits and pagehide during a retry digest retain the newest payload", async (t) => {
  const { slot, id, edit, checkpoint, click } = await setup();
  const save = rpc.saveLayout;
  rpc.saveLayout = async () => {
    throw Error("offline");
  };
  edit("Lost");
  await slot.findByText("Retry save");
  rpc.saveLayout = save;
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  t.mock.method(crypto.subtle, "digest", async (...args) => {
    entered.resolve();
    await release.promise;
    return digest(...args);
  });
  edit("Superseded");
  click("Retry save");
  await entered.promise;
  try {
    edit("Latest");
    act(() => {
      window.dispatchEvent(new window.Event("pagehide"));
    });
    assert.equal(checkpoint().latest.cards[0].text, "Latest");
    assert.equal(checkpoint().submitted.cards[0].text, "Lost");
  } finally {
    release.resolve();
  }
  await waitFor(() => assert.equal(checkpoint(), null));
  const saved = await readGroup({ id });
  assert.equal(saved.revision, 1);
  assert.equal(saved.layout.cards[0].text, "Latest");
});

test("bounded history deduplicates repeats and treats an evicted winner as a conflict", async () => {
  const { id, layout } = await setup();
  let fingerprints = [];
  for (let i = 0; i <= maxFingerprints; i++)
    fingerprints = await compact({
      submitted: layout(String(i)),
      fingerprints,
    });
  assert.equal(fingerprints.length, maxFingerprints);
  assert.deepEqual(
    await compact({ submitted: layout(String(maxFingerprints)), fingerprints }),
    fingerprints,
  );
  const attempts = { submitted: layout("Latest"), fingerprints };
  const successor = { ...(await readGroup({ id })), revision: 1 };
  assert.equal(
    await reconcile({ ...successor, layout: layout("0") }, 0, attempts),
    "conflict",
  );
  assert.deepEqual(
    await reconcile({ ...successor, layout: layout("1") }, 0, attempts),
    view,
  );
});

test("retrying a lost zoom reset leaves a newer content revision untouched", async () => {
  const { id, slot, layout, click } = await setup();
  const save = rpc.saveView;
  rpc.saveView = async (request) => {
    await save(request);
    throw Error("lost");
  };
  fireEvent.click(slot.getByLabelText("Zoom in"));
  await slot.findByText("Retry save");
  rpc.saveView = save;
  fireEvent.click(slot.getByLabelText("Zoom out"));
  const other = { ...layout("Other"), view: { ...view, x: 200 } };
  await rpc.saveLayout({ id, revision: 0, layout: other });
  click("Retry save");
  await slot.findByText("Refresh group");
  assert.deepEqual((await readGroup({ id })).layout, other);
});

for (const mutation of ["edit", "delete", "read failure", "rename"]) {
  test(
    "copy handoff waits for destination mount after " + mutation,
    async () => {
      const { id, slot, layout, edit, checkpoint, click } = await setup();
      await rpc.saveLayout({ id, revision: 0, layout: layout("Remote") });
      edit("Local");
      fireEvent.click(await slot.findByText("Save a copy"));
      fireEvent.change(slot.getByLabelText("Group name"), {
        target: { value: "Destination" },
      });
      click("Create group");
      await waitFor(() =>
        assert.equal(slot.inspection.navigateCalls.length, 1),
      );
      const destination = slot.inspection.navigateCalls[0].options.subPath;
      assert.equal(checkpoint().latest.cards[0].text, "Local");
      const get = rpc.getGroup;
      switch (mutation) {
        case "edit":
          await rpc.saveLayout({
            id: destination,
            revision: 0,
            layout: layout("Other"),
          });
          break;
        case "delete":
          await rpc.deleteGroup({
            id: destination,
            revision: 0,
            name: "Destination",
          });
          break;
        case "rename":
          await rpc.renameGroup({
            id: destination,
            previousName: "Destination",
            name: "New name",
          });
          break;
        case "read failure":
          rpc.getGroup = async () => {
            throw Error("offline");
          };
          break;
      }
      route(slot, destination);
      if (mutation === "rename") {
        await slot.findByRole("heading", { name: "New name" });
        assert.equal(slot.getByLabelText("Note text").value, "Local");
        assert.equal(checkpoint(), null);
        return;
      }
      fireEvent.click(await slot.findByText("Return to draft"));
      assert.equal(slot.inspection.navigateCalls.at(-1).options.subPath, id);
      rpc.getGroup = get;
      route(slot, id);
      assert.equal((await slot.findByLabelText("Note text")).value, "Local");
      await slot.findByText("Save a copy");
      assert.equal((await readGroup({ id })).layout.cards[0].text, "Remote");
      if (mutation === "read failure") {
        route(slot, destination);
        await slot.findByLabelText("Note text");
        assert.equal(checkpoint().latest.cards[0].text, "Local");
      }
    },
  );
}

test("abandoning an edit after reopen survives host restart and leaves other writers free", async () => {
  const { id, slot, edit, layout, click, checkpoint } = await setup();
  const send = rpc.saveLayout;
  let late;
  rpc.saveLayout = async (request) => {
    late = request;
    throw Error("timeout");
  };
  edit("Unconfirmed");
  await slot.findByText("Retry save");
  rpc.saveLayout = send;
  route(slot, "");
  route(slot, id);
  await slot.findByText("Retry save");
  click("Reload saved layout");
  await waitFor(() =>
    assert.equal(slot.getByLabelText("Note text").value, "Initial"),
  );
  assert.equal(checkpoint(), null);
  await reloadHost();
  assert.equal(await send(late), null);
  assert.equal(
    await send({
      ...late,
      writer: crypto.randomUUID(),
      layout: layout("Other editor"),
    }),
    1,
  );
  assert.equal((await readGroup({ id })).layout.cards[0].text, "Other editor");
});

for (const reopen of [true, false]) {
  test(
    "lost cancellation reply keeps the draft retryable, reopen=" + reopen,
    async () => {
      const { id, slot, edit, click, checkpoint } = await setup();
      const send = rpc.saveLayout,
        cancel = rpc.cancelWrites;
      let late;
      rpc.saveLayout = async (request) => {
        late = request;
        throw Error("timeout");
      };
      edit("Unsure");
      await slot.findByText("Retry save");
      rpc.saveLayout = send;
      rpc.cancelWrites = async (input) => {
        await cancel(input);
        throw Error("reply lost");
      };
      click("Reload saved layout");
      await slot.findByText(/cancel the pending save/);
      assert.equal(checkpoint().latest.cards[0].text, "Unsure");
      rpc.cancelWrites = cancel;
      if (reopen) {
        route(slot, "");
        route(slot, id);
        await slot.findByText("Retry save");
      }
      edit("Latest");
      click("Retry save");
      await waitFor(() => assert.equal(checkpoint(), null));
      assert.equal(await send(late), null);
      assert.equal((await readGroup({ id })).layout.cards[0].text, "Latest");
    },
  );
}

for (const mixed of [true, false]) {
  test(
    "a timed-out view cannot return after reopening and resetting, pending content=" +
      mixed,
    async () => {
      const { id, slot, edit, click, checkpoint } = await setup();
      const send = rpc.saveView;
      let late;
      rpc.saveView = async (request) => {
        late = request;
        throw Error("timeout");
      };
      fireEvent.click(slot.getByLabelText("Zoom in"));
      await slot.findByText("Retry save");
      rpc.saveView = send;
      fireEvent.click(slot.getByLabelText("Zoom out"));
      if (mixed) edit("Next");
      route(slot, "");
      route(slot, id);
      await slot.findByLabelText("Note text");
      assert.equal(await send(late), null);
      if (mixed) click("Retry save");
      await waitFor(() => assert.equal(checkpoint(), null));
      const board = await readGroup({ id });
      assert.equal(board.layout.view.zoom, 1);
      assert.equal(board.layout.cards[0].text, mixed ? "Next" : "Initial");
    },
  );
}

for (const fault of ["inline", "wrong generation", "quota"]) {
  test(
    "optional retry history preserves the complete version-1 draft, " + fault,
    async (t) => {
      const { id, key, slot, edit, click, checkpoint } = await setup();
      const extra = "thread-atlas:attempts:" + id;
      const store = window.sessionStorage;
      rpc.saveLayout = async () => {
        throw Error("timeout");
      };
      edit("First");
      await slot.findByText("Retry save");
      edit("Latest");
      click("Retry save");
      await slot.findByText("Retry save");
      route(slot, "");
      const metadata = JSON.parse(store.getItem(extra));
      if (fault === "inline") {
        store.setItem(
          key,
          JSON.stringify({
            ...checkpoint(),
            fingerprints: metadata.fingerprints,
          }),
        );
        store.removeItem(extra);
      } else if (fault === "wrong generation") {
        store.setItem(
          extra,
          JSON.stringify({ ...metadata, generation: crypto.randomUUID() }),
        );
      } else {
        const set = window.Storage.prototype.setItem;
        t.mock.method(window.Storage.prototype, "setItem", function (k, v) {
          if (k === extra || (k === key && store.getItem(extra)))
            throw Error("quota");
          return set.call(this, k, v);
        });
      }
      route(slot, id);
      await slot.findByText("Retry save");
      assert.equal(slot.getByLabelText("Note text").value, "Latest");
      assert.equal(checkpoint().fingerprints, undefined);
      assert.equal(checkpoint().latest.cards[0].text, "Latest");
      if (fault === "inline")
        assert.deepEqual(JSON.parse(store.getItem(extra)), metadata);
      if (fault === "quota") assert.equal(store.getItem(extra), null);
      if (fault === "wrong generation") {
        const opened = NamedBackup.open(id, checkpoint().scope);
        assert.equal(opened.draft.fingerprints, undefined);
      }
    },
  );
}

for (const format of [{ version: 3 }, { version: 1, extraMetadata: true }])
  test(
    "opening an unknown draft format leaves it intact, version " +
      format.version,
    async () => {
      const { id, key, slot, layout } = await setup();
      route(slot, "");
      const raw = JSON.stringify({
        id,
        ...format,
        revision: 0,
        status: "saving",
        latest: layout("Later version"),
      });
      window.sessionStorage.setItem(key, raw);
      route(slot, id);
      await slot.findByText(/read this draft format/);
      fireEvent.click(slot.getByText("Retry"));
      await slot.findByText(/read this draft format/);
      assert.equal(window.sessionStorage.getItem(key), raw);
      assert.equal((await readGroup({ id })).layout.cards[0].text, "Initial");
    },
  );

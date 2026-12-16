import assert from "node:assert/strict";
import { test } from "node:test";
import {
  act,
  alpha,
  fireEvent,
  projects,
  readGroup,
  render,
  route,
  rpc,
  threads,
  waitFor,
  window,
} from "./fixtures/canvas.test.mjs";

const view = { x: 0, y: 0, zoom: 1 };
const note = (text) => ({
  id: "note_" + crypto.randomUUID(),
  kind: "note",
  text,
  x: 16,
  y: 16,
});
const change = (slot, text) =>
  fireEvent.change(slot.getByLabelText("Note text"), {
    target: { value: text },
  });
const checkpoint = (id) =>
  JSON.parse(window.sessionStorage.getItem("thread-atlas:unsaved:" + id));

async function conflict() {
  const { id } = await rpc.createGroup({
    name: "Board",
    layout: { view, cards: [note("Initial")] },
  });
  const slot = render(id);
  await slot.findByLabelText("Note text");
  await rpc.saveLayout({
    id,
    revision: 0,
    layout: { view, cards: [note("Remote")] },
  });
  change(slot, "First");
  await slot.findByText("Save a copy");
  return { id, slot };
}

function submitCopy(slot) {
  fireEvent.click(slot.getByText("Save a copy"));
  fireEvent.change(slot.getByLabelText("Group name"), {
    target: { value: "Snapshot" },
  });
  fireEvent.click(slot.getByText("Create group"));
}

test("late copy response preserves newer draft after switching boards", async () => {
  const { id, slot } = await conflict();
  const create = rpc.createGroup;
  const submitted = Promise.withResolvers(),
    release = Promise.withResolvers();
  rpc.createGroup = async (input) => {
    const result = await create(input);
    submitted.resolve(result);
    await release.promise;
    return result;
  };
  submitCopy(slot);
  const copy = await submitted.promise;
  route(slot, "");
  await slot.findByText("Thread groups");
  route(slot, id);
  await slot.findByText("Save a copy");
  change(slot, "Second");
  route(slot, "");
  await slot.findByText("Thread groups");
  assert.equal(checkpoint(id).latest.cards[0].text, "Second");
  await act(async () => {
    release.resolve();
  });
  assert.equal(checkpoint(id).latest.cards[0].text, "Second");
  assert.equal((await readGroup({ id })).layout.cards[0].text, "Remote");
  assert.equal(
    (await readGroup({ id: copy.id })).layout.cards[0].text,
    "First",
  );
  assert.equal(slot.inspection.navigateCalls.length, 0);
  route(slot, id);
  assert.equal((await slot.findByLabelText("Note text")).value, "Second");
});

test("transient lookup recovers after removing card and refreshing feed", (t) => {
  const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
  let error = true,
    reads = 0;
  const row = threads[0];
  const feed = { projects, threads: [row], status: "ready" };
  t.mock.method(sdk, "experimental_useSidebarThreads", () => feed);
  t.mock.method(sdk, "experimental_useThread", () => {
    reads++;
    return error
      ? { status: "error", thread: null }
      : { status: "ready", thread: { ...row, visibility: "visible" } };
  });
  const slot = render(alpha.id);
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  fireEvent.click(slot.getByLabelText("Remove " + row.id + " from canvas"));
  const before = reads;
  error = false;
  feed.threads = [{ ...row, displayTitle: "Updated" }];
  route(slot, alpha.id);
  assert.ok(reads > before);
  assert.ok(slot.getByLabelText("Add Updated"));
});

test("off-screen lookup retries stop at a confirmed denial and keep stale titles hidden", (t) => {
  const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
  const row = threads[0];
  const feed = { projects, threads: [row], status: "ready" };
  t.mock.method(sdk, "experimental_useSidebarThreads", () => feed);
  let state = { status: "error", thread: null };
  const lookup = t.mock.method(sdk, "experimental_useThread", () => state);
  const slot = render(alpha.id);
  fireEvent.click(slot.getByLabelText("Add Alpha thread"));
  fireEvent.wheel(slot.getByLabelText("Thread canvas"), { deltaX: 5000 });
  assert.ok(!slot.queryByRole("article"));
  state = { status: "ready", thread: { ...row, visibility: "hidden" } };
  feed.threads = [{ ...row, updatedAt: 124 }];
  route(slot, alpha.id);
  const before = lookup.mock.calls.length;
  feed.threads = [{ ...row, updatedAt: 125 }];
  route(slot, alpha.id);
  assert.equal(lookup.mock.calls.length, before);
  assert.ok(!slot.queryByText("Alpha thread"));
  assert.ok(!slot.queryByTestId("bb-thread-chat"));
});

test("a stale pan offers refresh without creating a local draft", async () => {
  const { id } = await rpc.createGroup({ name: "Board" });
  const slot = render(id);
  const canvas = await slot.findByLabelText("Thread canvas");
  await rpc.saveLayout({
    id,
    revision: 0,
    layout: { view, cards: [note("Other tab")] },
  });
  fireEvent.wheel(canvas, { deltaX: 3 });
  const refresh = await slot.findByText("Refresh group");
  assert.equal(checkpoint(id), null);
  assert.ok(!slot.queryByText("Save a copy"));
  fireEvent.click(refresh);
  assert.equal((await slot.findByLabelText("Note text")).value, "Other tab");
});

test("rename from a stale tab requires review and preserves the proposed name", async () => {
  const { id } = await rpc.createGroup({ name: "Initial" });
  const slot = render(id);
  fireEvent.click(await slot.findByText("Rename"));
  await rpc.renameGroup({ id, name: "First tab", previousName: "Initial" });
  fireEvent.change(slot.getByLabelText("Group name"), {
    target: { value: "Second tab" },
  });
  fireEvent.click(slot.getByText("Save name"));
  await slot.findByText(/Renamed elsewhere to “First tab”/);
  assert.equal((await readGroup({ id })).name, "First tab");
  assert.equal(slot.getByLabelText("Group name").value, "Second tab");
  fireEvent.click(slot.getByText("Save name"));
  await slot.findByRole("heading", { name: "Second tab" });
  const saved = await readGroup({ id });
  assert.equal(saved.name, "Second tab");
  assert.equal(saved.revision, 0);
  assert.ok(!slot.queryByRole("alert"));
});

test("concurrent renames compare the name inside the queue independently of layout edits", async () => {
  const { id } = await rpc.createGroup({ name: "Original" });
  await assert.rejects(rpc.renameGroup({ id, name: "Unchecked" }));
  const rename = (name) =>
    rpc.renameGroup({ id, name, previousName: "Original" });
  const layout = { view, cards: [note("Edit")] };
  const [first, revision, second] = await Promise.all([
    rename("First"),
    rpc.saveLayout({ id, revision: 0, layout }),
    rename("Second"),
  ]);
  assert.deepEqual(first, { id, name: "First" });
  assert.equal(revision, 1);
  assert.deepEqual(second, { currentName: "First" });
  assert.deepEqual((await readGroup({ id })).layout, layout);
  assert.deepEqual(await rpc.listGroups(), [first]);
});

test("edits made during a copy survive its response in the same editor", async () => {
  const { id, slot } = await conflict();
  const response = Promise.withResolvers();
  rpc.createGroup = () => response.promise;
  submitCopy(slot);
  change(slot, "Second");
  await act(async () => response.resolve({ id: "copy" }));
  assert.equal(slot.inspection.navigateCalls.length, 0);
  await waitFor(() =>
    assert.equal(checkpoint(id).latest.cards[0].text, "Second"),
  );
});

test("a rejected copy does not redirect or remove the draft after leaving", async () => {
  const { id, slot } = await conflict();
  const response = Promise.withResolvers();
  rpc.createGroup = () => response.promise;
  submitCopy(slot);
  route(slot, "");
  await act(async () => response.reject(new Error("offline")));
  assert.equal(slot.inspection.navigateCalls.length, 0);
  assert.equal(checkpoint(id).latest.cards[0].text, "First");
});

test("quota failure warns before leaving, exports the latest edit and retries the backup", async (t) => {
  const { id, slot } = await conflict();
  const original = window.Storage.prototype.setItem;
  const quota = t.mock.method(
    window.Storage.prototype,
    "setItem",
    function (key, value) {
      if (value.length > 10000)
        throw new window.DOMException("Full", "QuotaExceededError");
      return original.call(this, key, value);
    },
  );
  let exported;
  t.mock.method(
    globalThis.__bbPluginRuntime.pluginSdkApp,
    "experimental_saveFile",
    async ({ blob }) => {
      exported = blob;
      return "started";
    },
  );
  change(slot, "x".repeat(180000));
  await slot.findByText(/only in memory/);
  assert.equal(checkpoint(id).latest.cards[0].text, "First");
  assert.equal(checkpoint(id).stale, true);
  change(slot, "y".repeat(180000));
  fireEvent.click(slot.getByLabelText("All groups"));
  assert.equal(slot.inspection.navigateCalls.length, 0);
  const event = new window.Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  assert.ok(event.defaultPrevented);
  fireEvent.click(slot.getByText("Export layout"));
  assert.equal(
    JSON.parse(await exported.text()).layout.cards[0].text,
    "y".repeat(180000),
  );
  quota.mock.restore();
  fireEvent.click(slot.getByText("Retry backup"));
  assert.ok(!slot.queryByText(/only in memory/));
  assert.equal(checkpoint(id).latest.cards[0].text, "y".repeat(180000));
  slot.lifecycle.unmount();
  const next = render(id);
  assert.equal(
    (await next.findByLabelText("Note text")).value,
    "y".repeat(180000),
  );
});

test("denied storage without an older backup preserves the draft across routes", async (t) => {
  t.mock.method(window.Storage.prototype, "setItem", () => {
    throw new Error("Denied");
  });
  const { id, slot } = await conflict();
  assert.ok(slot.getByText(/only in memory/));
  assert.equal(checkpoint(id), null);
  route(slot, "");
  route(slot, id);
  await slot.findByText(/only in memory/);
  assert.equal(slot.getByLabelText("Note text").value, "First");
});

test("a stale backup is identified and cannot resume autosave after a reload", async () => {
  const { id } = await rpc.createGroup({ name: "Board" });
  window.sessionStorage.setItem(
    "thread-atlas:unsaved:" + id,
    JSON.stringify({
      id,
      version: 1,
      revision: 0,
      latest: { view, cards: [note("Earlier")] },
      status: "saving",
      stale: true,
    }),
  );
  const slot = render(id);
  await slot.findByText(/Recovered an older backup/);
  assert.equal(slot.getByLabelText("Note text").value, "Earlier");
  assert.equal((await readGroup({ id })).revision, 0);
});

for (const followUp of ["", "Follow-up"]) {
  test(
    "lost acknowledgement reconciles on retry " +
      (followUp ? "with more edits" : "without duplicate writes"),
    async () => {
      const { id } = await rpc.createGroup({
        name: "Board",
        layout: { view, cards: [note("Initial")] },
      });
      const save = rpc.saveLayout;
      rpc.saveLayout = async (input) => {
        await save(input);
        throw new Error("lost reply");
      };
      const slot = render(id);
      await slot.findByLabelText("Note text");
      change(slot, "Committed");
      await slot.findByText("Retry save");
      assert.equal((await readGroup({ id })).revision, 1);
      if (followUp) change(slot, followUp);
      rpc.saveLayout = save;
      fireEvent.click(slot.getByText("Retry save"));
      await waitFor(() => assert.ok(!slot.queryByText("Saving…")));
      assert.ok(!slot.queryByRole("alert"));
      assert.equal(checkpoint(id), null);
      const record = await readGroup({ id });
      assert.equal(record.revision, followUp ? 2 : 1);
      assert.equal(record.layout.cards[0].text, followUp || "Committed");
    },
  );
}

test("retry cannot adopt a different writer's revision", async () => {
  const { id } = await rpc.createGroup({ name: "Board" });
  const save = rpc.saveLayout;
  rpc.saveLayout = async () => {
    throw new Error("offline");
  };
  const slot = render(id);
  fireEvent.click(await slot.findByText("New note"));
  await slot.findByText("Retry save");
  change(slot, "Mine");
  rpc.saveLayout = save;
  await save({ id, revision: 0, layout: { view, cards: [note("Theirs")] } });
  fireEvent.click(slot.getByText("Retry save"));
  await slot.findByText(/Group changed elsewhere/);
  assert.equal(checkpoint(id).latest.cards[0].text, "Mine");
  assert.equal((await readGroup({ id })).layout.cards[0].text, "Theirs");
});

test("a rejected pan preserves edits made during the request", async () => {
  const { id } = await rpc.createGroup({ name: "Board" });
  const slot = render(id);
  const received = Promise.withResolvers(),
    reply = Promise.withResolvers();
  rpc.saveView = () => {
    received.resolve();
    return reply.promise;
  };
  fireEvent.click(await slot.findByLabelText("Zoom in"));
  await received.promise;
  fireEvent.click(slot.getByText("New note"));
  change(slot, "Keep this");
  reply.resolve(null);
  await slot.findByText("Save a copy");
  assert.ok(!slot.queryByText("Refresh group"));
  assert.equal(checkpoint(id).latest.cards[0].text, "Keep this");
});

import assert from "node:assert/strict";
import { afterEach, beforeEach } from "node:test";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin, { contract } from "../../server.ts";

const { window } = new JSDOM("", { url: "https://bb.example/" });
// jsdom has no DragEvent. Preserve the pointer coordinates on test drops.
window.DragEvent = window.MouseEvent;
// jsdom exposes the dialog element but not its modal lifecycle.
window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
window.HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
// jsdom has no layout. Give the viewport a measurable area before first paint.
const rect = window.HTMLElement.prototype.getBoundingClientRect;
const canvasSize = { width: 2000, height: 1500 };
window.HTMLElement.prototype.getBoundingClientRect = function () {
  return this.getAttribute("aria-label") === "Thread canvas"
    ? { left: 0, top: 0, ...canvasSize }
    : rect.call(this);
};
window.PointerEvent = class extends window.MouseEvent {
  constructor(type, options) {
    super(type, options);
    this.pointerId = options.pointerId ?? 1;
  }
};
Object.assign(globalThis, {
  window,
  document: window.document,
  location: window.location,
});
const { act, cleanup, fireEvent, within, waitFor } = await import(
  "@testing-library/react"
);
const { loadPluginApp, renderSlot } = await import(
  "@get-bb/plugin-sdk/testing/app"
);
// The SDK scanner restricts testing imports to .test.mjs modules.
const app = await loadPluginApp(() => import("../../app.tsx"));
const panel = app.navPanels[0];
let host, rpc;
beforeEach(() => {
  host = createFakePluginHost({ pluginId: "thread-atlas" });
  plugin(host.bb);
  rpc = Object.fromEntries(
    Object.keys(contract).map((method) => [
      method,
      (input) => host.harness.behavior.callRpc(method, input),
    ]),
  );
});
afterEach(async () => {
  cleanup();
  window.sessionStorage.clear();
  await host.harness.lifecycle.dispose();
});

const alpha = { id: "proj_a", name: "Alpha" };
const beta = { id: "proj_b", name: "Beta" };
const projects = [alpha, beta];
const threads = projects.map(({ id, name }) => ({
  id: "thread_" + id,
  projectId: id,
  href: "/thread/" + id,
  displayTitle: name + " thread",
  updatedAt: 123,
}));

async function readGroup(input) {
  return (await rpc.getGroup(input)).record;
}

function render(subPath, overrides = {}, threadStates = {}) {
  return renderSlot(
    panel,
    { subPath },
    {
      pluginId: "thread-atlas",
      rpc,
      openUrl: () => true,
      threads: {
        ...Object.fromEntries(
          (overrides.threads ?? threads).map((row) => [
            row.id,
            {
              status: "ready",
              thread: {
                ...row,
                visibility: row.isHidden ? "hidden" : "visible",
                archivedAt: row.isArchived ? 123 : null,
              },
            },
          ]),
        ),
        ...threadStates,
      },
      sidebarThreads: { projects, threads, ...overrides },
    },
  );
}

function route(slot, subPath) {
  slot.lifecycle.rerender(createElement(panel.component, { subPath }));
}

async function createGroup(slot, name) {
  fireEvent.click(slot.getByText("New group"));
  return createGroupFromForm(slot, name);
}

async function createGroupFromForm(slot, name) {
  const count = slot.inspection.navigateCalls.length;
  fireEvent.change(slot.getByLabelText("Group name"), {
    target: { value: name },
  });
  fireEvent.click(slot.getByText("Create group"));
  await waitFor(() =>
    assert.equal(slot.inspection.navigateCalls.length, count + 1),
  );
  const { method, path, options } = slot.inspection.navigateCalls.at(-1);
  assert.equal(method, "toPluginPanel");
  assert.equal(path, "canvas");
  route(slot, options.subPath);
  await slot.findByRole("heading", { name });
  return options.subPath;
}

async function reloadHost() {
  host = await host.harness.lifecycle.reload(plugin);
}

export {
  act,
  alpha,
  beta,
  canvasSize,
  createGroup,
  createGroupFromForm,
  fireEvent,
  host,
  panel,
  projects,
  readGroup,
  reloadHost,
  render,
  renderSlot,
  route,
  rpc,
  threads,
  waitFor,
  window,
  within,
};

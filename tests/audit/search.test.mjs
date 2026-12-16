import assert from "node:assert/strict";
import { test } from "node:test";
import { useEffect } from "react";
import {
  fireEvent,
  projects,
  render,
  rpc,
  threads,
} from "../fixtures/canvas.test.mjs";
const view = { x: 0, y: 0, zoom: 1 };

for (const count of [50, 250, 1000])
  test(`closing search releases lookups for ${count} off-screen cards`, async (t) => {
    const sdk = globalThis.__bbPluginRuntime.pluginSdkApp;
    const rows = Array.from({ length: count }, (_, i) => ({
      ...threads[0],
      id: "t" + i,
      displayTitle: "Thread " + i,
    }));
    const feed = { projects, threads: rows, status: "ready" };
    t.mock.method(sdk, "experimental_useSidebarThreads", () => feed);
    let active = 0,
      peak = 0,
      calls = 0;
    t.mock.method(sdk, "experimental_useThread", (id) => {
      calls++;
      useEffect(() => {
        peak = Math.max(peak, ++active);
        return () => {
          active--;
        };
      }, [id]);
      return {
        status: "ready",
        thread: { ...rows[Number(id.slice(1))], visibility: "visible" },
      };
    });
    const cards = rows.map(({ id }, i) => ({ id, x: 10000 + i * 500, y: 0 }));
    const { id } = await rpc.createGroup({
      name: "Board",
      layout: { view, cards },
    });
    const slot = render(id);
    const btn = await slot.findByLabelText("Search canvas");
    assert.equal(active, 0);
    fireEvent.click(btn);
    const opened = active;
    assert.ok(opened > 0);
    calls = 0;
    const query = slot.getByLabelText(
      "Group name, chat title, task key or title, or note text",
    );

    fireEvent.change(query, { target: { value: "nothing" } });
    const queryCalls = calls;
    fireEvent.click(slot.getByLabelText("Close search"));
    t.diagnostic(
      JSON.stringify({ opened, peak, queryCalls, afterClose: active }),
    );
    assert.equal(active, 0);
  });

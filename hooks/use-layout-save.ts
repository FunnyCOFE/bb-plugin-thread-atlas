import { useEffect, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { forget, recover, remember } from "../lib/layout-recovery";
import type { contract, Group, Layout } from "../server";

// A quick switch away and back can remount a group before its last RPC finishes.
const pending = new Map<string, Promise<void>>();
export function pendingSave(id: string) {
  return pending.get(id);
}

type Status = "saved" | "saving" | "error" | "conflict";

export function useLayoutSave(group: Group | undefined) {
  const rpc = useRpc<typeof contract>();
  const [draft] = useState(() => group && recover(group));
  const [status, setStatus] = useState<Status>(draft?.status ?? "saved");
  const [queue] = useState(() => {
    if (!group) return;
    const { id } = group;
    let revision = group.revision;
    let latest = draft?.latest;
    let submitted: Layout | undefined;
    let paused = draft?.status === "saving" ? undefined : draft?.status;
    let running = false;
    let detached = false;
    let lastWrite = 0;

    function checkpoint() {
      if (latest)
        remember({
          id,
          version: 1,
          revision,
          latest,
          submitted,
          status: paused ?? "saving",
        });
    }

    function discard() {
      latest = undefined;
      forget(id);
    }

    async function flush() {
      try {
        while (latest) {
          // Keep the first edit immediate and coalesce continuous pan/zoom.
          const delay = lastWrite + 120 - Date.now();
          if (delay > 0)
            await new Promise((resolve) => setTimeout(resolve, delay));
          if (!latest) return;
          lastWrite = Date.now();
          submitted = latest;
          if (detached) checkpoint();
          const next = await rpc.call("saveLayout", {
            id,
            revision,
            layout: submitted,
          });
          if (next === null) {
            paused = "conflict";
            setStatus(paused);
            checkpoint();
            return;
          }
          if (next !== revision + 1) throw new Error("Invalid save revision");
          revision = next;
          if (latest === submitted) latest = undefined;
          submitted = undefined;
        }
        forget(id);
        setStatus("saved");
      } catch {
        paused = "error";
        setStatus(paused);
        checkpoint();
      } finally {
        running = false;
        pending.delete(id);
      }
    }

    function start() {
      if (paused || running || !latest) return;
      running = true;
      setStatus("saving");
      pending.set(id, Promise.resolve().then(flush));
    }

    return {
      discard,
      mount() {
        detached = false;
        if (!latest) forget(id);
        start();
        window.addEventListener("pagehide", checkpoint);
        return () => {
          detached = true;
          window.removeEventListener("pagehide", checkpoint);
          checkpoint();
        };
      },
      save(layout: Layout) {
        latest = layout;
        start();
      },
      retry() {
        if (paused === "error") paused = undefined;
        start();
      },
      current: () => latest,
    };
  });

  useEffect(() => queue?.mount(), [queue]);

  return {
    status,
    initial: draft?.latest ?? group?.layout,
    save: queue?.save,
    retry: queue?.retry,
    discard: queue?.discard,
    current: queue?.current,
  };
}

import { useLayoutEffect, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { watchEditor } from "../lib/draft-guard";
import {
  remaining,
  reconcile,
  compact,
  type OpenBoard,
  type Submissions,
} from "../lib/layout-recovery";
import { exceedsCapacity, openedGroup } from "../lib/layout";
import { sameView, type View } from "../lib/viewport";
import type { contract, Layout } from "../server";

// A quick switch away and back can remount a group before its last RPC finishes.
const pending = new Map<string, Promise<void>>();
export function pendingSave(id: string) {
  return pending.get(id);
}

type Status =
  | "saved"
  | "saving"
  | "error"
  | "stale"
  | "localView"
  | "conflict"
  | "capacity"
  | "missing";

export function useLayoutSave(group: OpenBoard | undefined) {
  const rpc = useRpc<typeof contract>();
  const draft = group?.recovery;
  const [status, setStatus] = useState<Status>(draft?.status ?? "saved");
  const [memoryOnly, setMemoryOnly] = useState(false);
  const [queue] = useState(() => {
    if (!group) return;
    const { id, scope, backup } = group;
    const editor = Symbol(id);
    let writer = draft?.writer ?? crypto.randomUUID();
    let saved = group.layout;
    let revision = group.revision;
    let latest = draft?.latest;
    let attempts: Submissions | undefined = draft?.attempts;
    let cancelBeforeSave = draft?.cancelBeforeSave ?? false;
    let stale = false;
    let paused = draft?.status === "saving" ? undefined : draft?.status;
    let running = false;
    let detached = false;
    let lastWrite = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function onlyView(layout: Layout) {
      return (
        layout.cards === saved.cards &&
        layout.groups === saved.groups &&
        layout.strokes === saved.strokes
      );
    }

    function checkpoint() {
      clearTimeout(timer);
      if (!latest) return backup.retryCleanup();
      const persisted = backup.remember(editor, {
        id,
        scope,
        generation: attempts || cancelBeforeSave ? writer : undefined,
        stale: draft?.stale ?? false,
        viewOnly: onlyView(latest),
        version: 1,
        revision,
        latest,
        submitted: attempts?.submitted,
        fingerprints: attempts?.fingerprints.length
          ? attempts.fingerprints
          : undefined,
        status: paused ?? "saving",
      });
      if (!detached) setMemoryOnly(!persisted);
      return persisted;
    }

    async function retireWriter() {
      cancelBeforeSave = true;
      const { scope: owner, record } = openedGroup.parse(
        await rpc.call("cancelWrites", { id, revision, writer }),
      );
      if (owner !== scope || (record && record.id !== id))
        throw new Error("Wrong group");
      cancelBeforeSave = false;
      // Requests from this batch can no longer land at the old revision.
      // Subsequent retries must use a new writer, even if the copy fails.
      writer = crypto.randomUUID();
      if (record?.revision === revision) {
        attempts = undefined;
        saved = { ...saved, view: record.layout.view };
      } else {
        // A reset equal to the old view still needs a revision check.
        stale = true;
      }
      checkpoint();
    }

    function discard() {
      if (detached) return;
      backup.forget(editor);
      clearTimeout(timer);
      latest = undefined;
      setMemoryOnly(false);
    }

    function pause(reason: "capacity" | "missing" | "conflict") {
      paused = reason;
      if (reason !== "capacity") attempts = undefined;
      setStatus(reason);
      checkpoint();
    }

    async function checkSubmissions(candidates: Submissions) {
      const { record, scope: owner } = openedGroup.parse(
        await rpc.call("getGroup", { id }),
      );
      if (owner !== scope || (record && record.id !== id))
        throw new Error("Wrong group");
      if (!record) return pause("missing");
      const result = await reconcile(record, revision, candidates);
      if (result === "conflict") return pause("conflict");
      if (result === "base") return false;
      revision = record.revision;
      saved = record.layout;
      stale = false;
      if (latest) latest = remaining(record, latest, result);
      attempts = undefined;
      return true;
    }

    async function flush() {
      try {
        if (cancelBeforeSave) await retireWriter();
        if (attempts) {
          await checkSubmissions(attempts);
          if (paused) return;
        }
        while (latest) {
          // Keep the first edit immediate and coalesce continuous pan/zoom.
          const delay = lastWrite + 120 - Date.now();
          if (delay > 0)
            await new Promise((resolve) => setTimeout(resolve, delay));
          // Compact evidence before choosing the payload. Edits can arrive
          // while waiting for the digest, just as during the throttle delay.
          const previous = attempts;
          const fingerprints = previous ? await compact(previous) : [];
          if (!latest) return;
          lastWrite = Date.now();
          const request = latest;
          const viewOnly = onlyView(request);
          // A lost view reply invalidates the cached coordinates. Even a
          // reset to the old zoom needs a revision-checked write in that case.
          if (viewOnly && !stale && sameView(request.view, saved.view)) {
            latest = undefined;
            break;
          }
          const expected = viewOnly ? revision : revision + 1;
          // Only reject locally if even a one-byte name cannot fit. A concurrent
          // rename can change the real budget without advancing the revision.
          if (
            !viewOnly &&
            exceedsCapacity({
              id,
              name: "x",
              revision: expected,
              version: 1,
              layout: request,
            })
          )
            return pause("capacity");
          if (!viewOnly) attempts = { submitted: request, fingerprints };
          else cancelBeforeSave = true;
          if (detached) checkpoint();
          const next = viewOnly
            ? await rpc.call("saveView", {
                id,
                revision,
                writer,
                view: request.view,
              })
            : await rpc.call("saveLayout", {
                id,
                revision,
                writer,
                layout: request,
              });
          if (
            viewOnly &&
            (next === null || next === "capacity" || next === "missing")
          )
            cancelBeforeSave = false;
          if (viewOnly && (next === null || next === "capacity")) {
            // A larger view offset can exceed the byte limit on its own.
            // Let any queued content edit try its own capacity check.
            if (!onlyView(latest)) {
              if (next === "capacity") continue;
              return pause("conflict");
            }
            latest = undefined;
            stale = next === null;
            backup.forget(editor);
            setMemoryOnly(false);
            setStatus(next === null ? "stale" : "localView");
            return;
          }
          if (next === "capacity" || next === "missing" || next === null) {
            // A definite rejection cannot win. A previous timed-out write
            // may have arrived after the reconciliation read.
            attempts = previous;
            if (next !== null) return pause(next);
            if (attempts) {
              const accepted = await checkSubmissions(attempts);
              if (accepted) continue;
              // The revision is still current but this writer was canceled
              // (e.g. a lost cancellation reply followed by a tab reload).
              if (accepted === false) {
                await retireWriter();
                continue;
              }
            }
            if (!paused) pause("conflict");
            return;
          }
          if (next !== expected) throw new Error("Invalid save revision");
          revision = next;
          attempts = undefined;
          cancelBeforeSave = false;
          saved = request;
          if (latest === request) latest = undefined;
        }
        backup.forget(editor);
        setMemoryOnly(false);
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
      if (!latest) return;
      if (paused) {
        clearTimeout(timer);
        timer = setTimeout(checkpoint, 200);
        return;
      }
      if (running) return;
      running = true;
      setStatus("saving");
      pending.set(id, Promise.resolve().then(flush));
    }

    return {
      discard,
      cancelPending() {
        if (!attempts && !cancelBeforeSave) return;
        // A quick return to the source must wait for the rotated checkpoint.
        const cancellation = retireWriter();
        pending.set(
          id,
          cancellation.catch(() => {}).finally(() => pending.delete(id)),
        );
        return cancellation;
      },
      checkpoint,
      mount() {
        detached = false;
        if (!latest) backup.forget();
        else checkpoint();
        if (!paused) start();
        const unwatch = watchEditor(backup.key, checkpoint);
        return () => {
          detached = true;
          checkpoint();
          unwatch();
        };
      },
      save(layout: Layout) {
        latest = layout;
        start();
      },
      saveView(view: View) {
        // Navigation cannot establish that the content revision is current.
        if (stale && !latest) return;
        latest = { ...(latest ?? saved), view };
        start();
      },
      async settledRevision() {
        await pendingSave(id);
        return latest || paused || stale ? undefined : revision;
      },
      retry() {
        clearTimeout(timer);
        if (paused === "error" || paused === "capacity") paused = undefined;
        start();
      },
      current: () => latest,
    };
  });

  useLayoutEffect(() => queue?.mount(), [queue]);

  return {
    status,
    memoryOnly,
    olderBackup: draft?.stale,
    cancellationUnknown: draft?.cancellationUnknown,
    checkpoint: queue?.checkpoint,
    initial: draft?.latest ?? group?.layout,
    save: queue?.save,
    saveView: queue?.saveView,
    settledRevision: queue?.settledRevision,
    retry: queue?.retry,
    discard: queue?.discard,
    cancelPending: queue?.cancelPending,
    current: queue?.current,
  };
}

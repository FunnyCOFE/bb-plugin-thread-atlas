import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReportVisibility } from "./use-card-thread";
import {
  experimental_useSidebarThreads,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";

type Block =
  | "denied"
  | "absent"
  | { last?: PluginSidebarThread; retryAfter?: number };
const retryLimit = 4;
const cooldownMs = 5000;

function sameRow(a?: PluginSidebarThread, b?: PluginSidebarThread) {
  return (
    a === b ||
    (a?.projectId === b?.projectId &&
      a?.updatedAt === b?.updatedAt &&
      a?.displayTitle === b?.displayTitle &&
      a?.isArchived === b?.isArchived)
  );
}

export function useThreadIndex(legacyProjectId?: string) {
  // The active-only project filter misses archived rows on legacy boards.
  const {
    status,
    threads,
    projects,
    experimental_archived: archive,
  } = experimental_useSidebarThreads({
    experimental_lifecycles: ["active", "archived"],
  });

  const sources = useMemo(() => {
    const names = new Set<string>();
    const duplicates = new Set<string>();
    for (const project of projects) {
      if (names.has(project.name)) duplicates.add(project.name);
      names.add(project.name);
    }
    const result = new Map<string, string>();
    for (const { id, name } of projects) {
      if (!legacyProjectId || legacyProjectId === id)
        result.set(id, duplicates.has(name) ? `${name} · ${id}` : name);
    }
    return result;
  }, [projects, legacyProjectId]);

  const { available, hidden } = useMemo(() => {
    const hidden = new Set<string>();
    const available = new Map<string, PluginSidebarThread>();
    if (status === "ready") {
      for (const thread of threads) {
        if (thread.isHidden) hidden.add(thread.id);
        else if (sources.has(thread.projectId))
          available.set(thread.id, thread);
      }
    }
    return { available, hidden };
  }, [status, sources, threads]);

  // A settled card/search lookup supersedes a stale sidebar row. Keep the
  // raw summary available to that lookup so it can observe access returning.
  const [unavailable, setUnavailable] = useState(new Map<string, Block>());
  const reportVisibility = useCallback<ReportVisibility>(
    (id, result, summary) => {
      const retryAfter =
        result === "timeout" ? Date.now() + cooldownMs : undefined;
      setUnavailable((previous) => {
        const old = previous.get(id);
        if (result === "visible" && !old) return previous;
        if (result === "denied" && typeof old === "string") return previous;
        if (
          result === "retry" &&
          old &&
          typeof old !== "string" &&
          sameRow(old.last, summary)
        )
          return previous;
        const next = new Map(previous);
        // Move stalled IDs behind waiting rows. As with other errors, wait
        // for changed data or an explicit retry before observing them again.
        if (result === "timeout") next.delete(id);
        if (result === "visible") next.delete(id);
        else
          next.set(
            id,
            result === "denied" ? "denied" : { last: summary, retryAfter },
          );
        return next;
      });
    },
    [],
  );

  // A denial stays final across ordinary feed updates. If that entry
  // disappears entirely, allow a manual lookup when it returns. Its title
  // remains blocked until the individual lookup confirms access.
  useEffect(() => {
    if (status !== "ready") return;
    setUnavailable((previous) => {
      let next: Map<string, Block> | undefined;
      for (const [id, reason] of previous) {
        if (reason === "denied" && !available.has(id)) {
          next ??= new Map(previous);
          next.set(id, "absent");
        }
      }
      return next ?? previous;
    });
  }, [status, available]);

  // One wake-up for all stalled rows. A manual retry bypasses the cooldown.
  useEffect(() => {
    let earliest = Infinity;
    for (const reason of unavailable.values()) {
      if (typeof reason !== "string" && reason.retryAfter)
        earliest = Math.min(earliest, reason.retryAfter);
    }
    if (!Number.isFinite(earliest)) return;
    const timer = setTimeout(
      () => {
        const now = Date.now();
        setUnavailable((previous) => {
          const next = new Map(previous);
          for (const [id, reason] of previous) {
            if (
              typeof reason !== "string" &&
              reason.retryAfter &&
              reason.retryAfter <= now
            )
              next.set(id, { last: reason.last });
          }
          return next;
        });
      },
      Math.max(0, earliest - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [unavailable]);

  // Let mounted cards and search report first. Retry off-screen errors once
  // per relevant row change, in small batches that yield between bursts.
  const candidates = useMemo(() => {
    const result: PluginSidebarThread[] = [];
    for (const [id, reason] of unavailable) {
      const row = available.get(id);
      if (
        row &&
        typeof reason !== "string" &&
        !reason.retryAfter &&
        !sameRow(reason.last, row)
      )
        result.push(row);
      if (result.length > retryLimit) break;
    }
    return result;
  }, [available, unavailable]);
  const [batch, setBatch] = useState<string[]>([]);
  useEffect(() => {
    const ids = candidates.slice(0, retryLimit).map((row) => row.id);
    if (ids.length === batch.length && ids.every((id, i) => id === batch[i]))
      return;
    if (candidates.length <= retryLimit) {
      setBatch(ids);
      return;
    }
    const timer = setTimeout(() => setBatch(ids), 0);
    return () => clearTimeout(timer);
  }, [batch, candidates]);
  const retries = candidates.filter((row) => batch.includes(row.id));
  const canRetry = useMemo(() => {
    for (const [id, reason] of unavailable) {
      if (
        available.has(id) &&
        (reason === "absent" || (reason !== "denied" && reason.last))
      )
        return true;
    }
    return false;
  }, [available, unavailable]);

  function retryThreads() {
    setUnavailable((previous) => {
      const next = new Map(previous);
      for (const [id, reason] of previous) {
        if (reason !== "denied" && available.has(id)) next.set(id, {});
      }
      return next;
    });
  }
  const rows = useMemo(
    () => [...available.values()].filter((row) => !unavailable.has(row.id)),
    [available, unavailable],
  );
  return {
    status,
    archive,
    sources,
    available,
    hidden,
    rows,
    unavailable,
    retries,
    retryThreads: canRetry && !candidates.length ? retryThreads : undefined,
    reportVisibility,
  };
}

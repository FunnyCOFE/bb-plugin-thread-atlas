import { useLayoutEffect, useRef } from "react";
import {
  experimental_threadDisplayTitle,
  experimental_useThread,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";

export type ReportVisibility = (
  id: string,
  result: "visible" | "denied" | "retry" | "timeout",
  summary?: PluginSidebarThread,
) => void;

// Cards and canvas search must agree about which titles are safe to display.
export function useCardThread(
  id: string,
  sources: ReadonlyMap<string, string>,
  summary: PluginSidebarThread | undefined,
  hidden: boolean,
  notice: string | null,
  reportVisibility: ReportVisibility,
) {
  const { status, thread } = experimental_useThread(id);
  const source = thread && sources.get(thread.projectId);
  // Active threads must still be listed. Archived threads can be beyond the
  // picker's loaded pages, so resolve those from the individual lookup.
  const accessible =
    !hidden &&
    !notice &&
    status === "ready" &&
    thread?.id === id &&
    thread.visibility === "visible" &&
    source &&
    (summary
      ? summary.projectId === thread.projectId
      : thread.archivedAt != null);
  const title = accessible
    ? (summary?.displayTitle ?? experimental_threadDisplayTitle(thread))
    : null;
  // The sidebar and the individual lookup can refresh in either order.
  const incomplete =
    !hidden && !summary && thread?.id === id && thread.visibility === "visible";
  useLayoutEffect(() => {
    if (notice || status === "loading") return;
    if (title !== null) reportVisibility(id, "visible");
    else if (!hidden && (status === "error" || incomplete))
      reportVisibility(id, "retry", summary);
    else reportVisibility(id, "denied");
  }, [
    id,
    notice,
    status,
    title,
    hidden,
    incomplete,
    summary,
    reportVisibility,
  ]);
  return { title, source, thread, loading: status === "loading" };
}

// A card can be removed or culled before a transient lookup recovers.
// Revalidate a changed feed entry before exposing its title again.
export function RetryThreadLookup({
  sources,
  summary,
  reportVisibility,
}: {
  sources: ReadonlyMap<string, string>;
  summary: PluginSidebarThread;
  reportVisibility: ReportVisibility;
}) {
  const { id } = summary;
  const { loading } = useCardThread(
    id,
    sources,
    summary,
    false,
    null,
    reportVisibility,
  );
  // A busy feed must not restart the deadline on every sidebar update.
  const current = useRef(summary);
  useLayoutEffect(() => {
    current.current = summary;
  }, [summary]);
  useLayoutEffect(() => {
    if (!loading) return;
    const timer = setTimeout(
      () => reportVisibility(id, "timeout", current.current),
      2000,
    );
    return () => clearTimeout(timer);
  }, [loading, id, reportVisibility]);
  return null;
}

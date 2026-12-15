import {
  experimental_threadDisplayTitle,
  experimental_useThread,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";

// Cards and canvas search must agree about which titles are safe to display.
export function useCardThread(
  id: string,
  sources: ReadonlyMap<string, string>,
  summary: PluginSidebarThread | undefined,
  hidden: boolean,
  notice: string | null,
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
  return { title, source, thread, loading: status === "loading" };
}

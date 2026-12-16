import {
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type RefObject,
} from "react";
import type {
  PluginSidebarThread,
  PluginSidebarThreadsState,
} from "@get-bb/plugin-sdk/app";
import { isImeComposing } from "../lib/ime-keyboard";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";
import { Input } from "./ui/input";
import { ThreadStatus, threadStatus } from "./thread-status";

interface PickerProps {
  retryThreads?: () => void;
  hidden: boolean;
  threads: PluginSidebarThread[];
  sources: ReadonlyMap<string, string>;
  archive: PluginSidebarThreadsState["experimental_archived"];
  notice: string | null;
  search: RefObject<HTMLInputElement | null>;
  selected: Set<string>;
  add: (id: string) => void;
  onDragStart: (event: DragEvent, id: string) => void;
  onDragEnd: () => void;
}

const pageSize = 50;

export function ThreadPicker({
  retryThreads,
  hidden,
  threads,
  sources,
  archive,
  notice,
  search,
  selected,
  add,
  onDragStart,
  onDragEnd,
}: PickerProps) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const results = useRef<HTMLDivElement>(null);
  const term = query.trim().toLowerCase();
  const sorted = useMemo(
    () => [...threads].sort((a, b) => b.updatedAt - a.updatedAt),
    [threads],
  );
  const matches = useMemo(
    () =>
      term
        ? sorted.filter(
            ({ displayTitle, id }) =>
              displayTitle.toLowerCase().includes(term) ||
              id.toLowerCase().includes(term),
          )
        : sorted,
    [sorted, term],
  );
  const groups = new Map<string, PluginSidebarThread[]>();
  for (const thread of matches.slice(0, limit)) {
    const rows = groups.get(thread.projectId) ?? [];
    rows.push(thread);
    groups.set(thread.projectId, rows);
  }
  const canLoad = archive?.hasNextPage || archive?.isFetchNextPageError;
  const loading = archive?.status === "loading" || archive?.isFetchingNextPage;

  const picker = (
    <aside
      style={hidden ? { display: "none" } : undefined}
      aria-label="Thread picker"
      className={`${expanded ? "flex" : "hidden"} h-2/5 min-h-0 flex-col overflow-y-auto border-b border-border @min-[600px]:flex @min-[600px]:h-full @min-[600px]:w-64 @min-[600px]:border-b-0 @min-[600px]:border-r`}
    >
      <div className="p-3 pb-2">
        <h2 className="mb-2 flex items-center justify-between text-sm font-medium">
          Threads
          <span className="text-xs font-normal text-muted-foreground">
            {selected.size} on canvas
          </span>
        </h2>
        <Input
          ref={search}
          type="search"
          aria-label="Search threads"
          placeholder="Search by title or ID"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(pageSize);
            if (results.current) results.current.scrollTop = 0;
          }}
          onKeyDown={(event) => {
            if (isImeComposing(event) || !matches.length) return;
            if (event.key === "Enter") {
              event.preventDefault();
              add(matches[0].id);
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              results.current?.querySelector("button")?.focus();
            }
          }}
        />
      </div>
      {retryThreads && (
        <Button size="sm" variant="ghost" onClick={retryThreads}>
          Retry thread lookups
        </Button>
      )}
      <div
        ref={results}
        className="min-h-24 overflow-auto px-2 pb-2 @min-[600px]:min-h-0"
      >
        {[...groups].map(([projectId, rows]) => (
          <section key={projectId} aria-label={sources.get(projectId)}>
            <h3
              className="sticky top-0 truncate bg-background px-2 py-1.5 text-xs font-semibold text-muted-foreground"
              title={sources.get(projectId)}
            >
              {sources.get(projectId)}
            </h3>
            {rows.map((thread) => {
              const { id, displayTitle, isArchived } = thread;
              const placed = selected.has(id);
              const status = placed && threadStatus(thread);
              return (
                <button
                  key={id}
                  className="flex w-full cursor-grab items-center gap-2 rounded-lg px-2 py-2.5 text-left text-muted-foreground hover:bg-state-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing"
                  draggable
                  aria-label={`${placed ? "Reveal" : "Add"} ${displayTitle}${isArchived ? " (archived)" : ""}`}
                  aria-description={status ? `${status} · ${id}` : id}
                  title={`${displayTitle} · ${status ? status + " · " : ""}${id}`}
                  onClick={() => add(id)}
                  onDragStart={(event) => onDragStart(event, id)}
                  onDragEnd={onDragEnd}
                  onKeyDown={(event) => {
                    const { key, currentTarget } = event;
                    if (!["Escape", "ArrowUp", "ArrowDown"].includes(key))
                      return;
                    event.preventDefault();
                    const buttons = Array.from(
                      results.current?.querySelectorAll<HTMLButtonElement>(
                        "button[draggable]",
                      ) ?? [],
                    );
                    const next =
                      buttons[
                        buttons.indexOf(currentTarget) +
                          (key === "ArrowDown" ? 1 : -1)
                      ];
                    if (key === "Escape" || (key === "ArrowUp" && !next)) {
                      search.current?.focus();
                    } else if (next instanceof window.HTMLButtonElement) {
                      next.focus();
                    }
                  }}
                >
                  <span
                    aria-hidden
                    className="h-[15px] w-[10px] shrink-0 opacity-60"
                    style={{
                      background:
                        "radial-gradient(currentColor 1px, transparent 1.5px) 0 0 / 5px 5px",
                    }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-sm text-foreground [overflow-wrap:anywhere]">
                      {displayTitle}
                    </span>
                    <span className="mt-1 flex items-center gap-2 text-xs">
                      {status && <ThreadStatus status={status} />}
                      <span className="truncate">
                        {isArchived && "Archived · "}
                        {id}
                      </span>
                    </span>
                  </span>
                  <Icon
                    name={placed ? "Check" : "Plus"}
                    className="size-4 shrink-0"
                  />
                </button>
              );
            })}
          </section>
        ))}
        {!matches.length && (
          <p role="status" className="p-2 text-sm text-muted-foreground">
            {notice ??
              (loading
                ? "Loading threads…"
                : term
                  ? "No matching threads."
                  : "No visible threads.")}
          </p>
        )}
        {matches.length > limit ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setLimit(limit + pageSize)}
          >
            Show more threads
          </Button>
        ) : canLoad ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={loading}
            onClick={() => void archive.fetchNextPage()}
          >
            {loading
              ? "Loading…"
              : archive.isFetchNextPageError
                ? "Retry loading archived threads"
                : "Load more archived threads"}
          </Button>
        ) : (
          archive?.status === "error" && (
            <p role="status" className="p-2 text-sm text-muted-foreground">
              Couldn’t load archived threads.
            </p>
          )
        )}
      </div>
    </aside>
  );
  return (
    <>
      {!hidden && (
        <Button
          size="sm"
          variant="ghost"
          className="shrink-0 @min-[600px]:hidden"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <Icon name={expanded ? "ChevronUp" : "ChevronDown"} />
          {expanded ? "Hide threads" : "Show threads"} · {selected.size} on
          canvas
        </Button>
      )}
      {picker}
    </>
  );
}

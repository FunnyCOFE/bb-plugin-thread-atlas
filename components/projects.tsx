import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  experimental_copyToClipboard,
  experimental_saveFile,
  experimental_usePluginId,
  useBbNavigate,
  useRpc,
  type PluginSidebarProject,
} from "@get-bb/plugin-sdk/app";
import type { contract, GroupInfo, Layout } from "../server";
import type { OpenBoard } from "../lib/layout-recovery";
import { exceedsCapacity, layoutContent } from "../lib/layout";
import { sameView } from "../lib/viewport";
import { stageCopy } from "../lib/copy-transfer";
import { useLayoutSave } from "../hooks/use-layout-save";
import { useLegacyLayout } from "../hooks/use-legacy-layout";
import { ThreadBoard } from "./thread-board";
import { forgetHistory } from "../hooks/use-board-history";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";
import { Input } from "./ui/input";
import { NameForm } from "./name-form";
import { PendingBackups } from "./pending-backups";
import { usePendingBackups, retryBackup } from "../lib/draft-guard";

// Editing and reverting creates a new object for the same copy request.
// The creation receipt includes the view as well as the board contents.
function sameSnapshot(a?: Layout, b?: Layout) {
  if (a === b) return true;
  if (!a || !b || !sameView(a.view, b.view)) return false;
  return layoutContent(a) === layoutContent(b);
}

// Each form opening is a new intent. Reuse an uncertain request only
// within that form and only for the same name and layout.
function useCreation() {
  const rpc = useRpc<typeof contract>();
  const last = useRef<{
    name: string;
    layout?: Layout;
    operationId: string;
  } | null>(null);
  return {
    reset() {
      last.current = null;
    },
    create(name: string, layout?: Layout) {
      if (
        last.current?.name !== name ||
        !sameSnapshot(last.current.layout, layout)
      )
        last.current = {
          name,
          ...(layout && { layout }),
          operationId: crypto.randomUUID(),
        };
      return rpc.call("createGroup", last.current);
    },
  };
}

// Route changes can unmount a form before its mutation returns.
function useMounted() {
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return active;
}

export function GroupPicker({
  open,
  retry,
}: {
  open: (id: string) => void;
  retry: () => void;
}) {
  const rpc = useRpc<typeof contract>();
  const active = useMounted();
  const [groups, setGroups] = useState<GroupInfo[]>();
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const creation = useCreation();
  const [query, setQuery] = useState("");
  useEffect(() => {
    let active = true;
    rpc.call("listGroups").then(
      (rows) => {
        if (active)
          setGroups(rows.sort((a, b) => a.name.localeCompare(b.name)));
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [rpc]);
  const search = query.trim().toLowerCase();
  const matches = groups?.filter(
    ({ name, id }) =>
      name.toLowerCase().includes(search) || id.includes(search),
  );
  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-3xl space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">Thread groups</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Arrange conversations from any BB project on one canvas.
            </p>
          </div>
          {!creating && (
            <Button
              onClick={() => {
                creation.reset();
                setCreating(true);
              }}
            >
              <Icon name="Plus" />
              New group
            </Button>
          )}
        </div>
        <PendingBackups open={open} />
        {creating && (
          <NameForm
            cancel={() => setCreating(false)}
            submit={async (name) => {
              const group = await creation.create(name);
              if (typeof group === "string") return group;
              if (active.current) open(group.id);
            }}
          />
        )}
        <Input
          type="search"
          aria-label="Search groups"
          placeholder="Search groups by name or ID"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {failed ? (
          <p role="alert">
            Couldn’t load groups.{" "}
            <Button variant="outline" onClick={retry}>
              Retry
            </Button>
          </p>
        ) : !matches?.length ? (
          <p role="status" className="text-sm text-muted-foreground">
            {!groups
              ? "Loading groups…"
              : groups.length
                ? "No matching groups."
                : "Create your first group to get started."}
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {matches.map(({ id, name }) => (
              <li key={id}>
                <button
                  onClick={() => open(id)}
                  aria-label={name}
                  aria-description={id}
                  className="flex w-full cursor-pointer items-center gap-3 p-4 text-left hover:bg-state-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <Icon
                    name="LayoutGrid"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {name}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {id}
                    </span>
                  </span>
                  <Icon
                    name="ChevronRight"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function GroupCanvas({
  group,
  back,
  reload,
}: {
  group: OpenBoard | PluginSidebarProject;
  back: () => void;
  reload: () => void;
}) {
  const pluginId = experimental_usePluginId();
  const active = useMounted();
  const rpc = useRpc<typeof contract>();
  const named = "layout" in group ? group : undefined;
  const navigate = useBbNavigate();
  const remote = useLayoutSave(named);
  const legacy = useLegacyLayout(pluginId, named ? undefined : group.id);
  const creation = useCreation();
  const original = legacy.invalid;
  const { save, saveView, initial, memoryOnly, checkpoint, current } = named
    ? remote
    : legacy;
  const cleanup = usePendingBackups().find(
    (item) => item.cleanup && item.key === named?.backup.key,
  );
  const { status, olderBackup, discard, retry, settledRevision } = remote;
  const missing = status === "missing";
  const stale = status === "stale";
  const unsaved =
    status === "capacity" ||
    status === "conflict" ||
    status === "error" ||
    missing;
  const [name, setName] = useState(group.name);
  const [action, setAction] = useState<"rename" | "delete" | "copy" | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState<
    "conflict" | "missing" | "error"
  >();
  const [copied, setCopied] = useState<boolean>();
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(undefined), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const url = new URL(
    `/plugins/${pluginId}/canvas/${encodeURIComponent(group.id)}`,
    location.origin,
  );
  const title = named ? name : group.name;

  const controls = (
    <div
      className="max-h-[40%] shrink-0 overflow-y-auto"
      role="group"
      aria-label="Board controls"
      tabIndex={0}
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <Button
          size="icon"
          variant="ghost"
          aria-label="All groups"
          disabled={deleting}
          onClick={() => {
            if (checkpoint?.() !== false) back();
          }}
        >
          <Icon name="ArrowLeft" />
        </Button>
        <h1
          className="min-w-32 flex-1 truncate text-sm font-semibold"
          title={title}
        >
          {title}
        </h1>
        {named && !missing && (
          <>
            <span className="text-xs text-muted-foreground" role="status">
              {status === "saving"
                ? "Saving…"
                : status === "localView"
                  ? "View only in this tab · Board storage full"
                  : ""}
            </span>
            <Button
              size="sm"
              variant="ghost"
              disabled={!!action}
              onClick={() => setAction("rename")}
            >
              Rename
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!!action || unsaved || stale}
              onClick={() => setAction("delete")}
            >
              Delete group
            </Button>
          </>
        )}
        {!named && (
          <span className="text-xs text-muted-foreground">
            Project layout · This tab
          </span>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={missing}
          onClick={async () =>
            setCopied(await experimental_copyToClipboard({ text: url.href }))
          }
        >
          <Icon name={copied ? "Check" : "Link"} />
          <span aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
        </Button>
      </div>
      {copied === false && (
        <Input
          readOnly
          aria-label="Canvas link"
          value={url.href}
          onFocus={(event) => event.target.select()}
        />
      )}
      {action === "rename" && (
        <div className="border-b border-border p-3">
          <NameForm
            initial={name}
            cancel={() => setAction(null)}
            submit={async (value) => {
              const updated = await rpc.call("renameGroup", {
                id: group.id,
                name: value,
                previousName: name,
              });
              if (!active.current) return;
              if (updated === "capacity") return updated;
              if ("currentName" in updated) {
                setName(updated.currentName);
                return updated;
              }
              setName(updated.name);
              setAction(null);
            }}
          />
        </div>
      )}
      {action === "delete" && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3 text-sm">
          <span className="[overflow-wrap:anywhere]">
            Delete “{title}” and its layout? BB threads and other groups will be
            kept.
          </span>
          <Button
            size="sm"
            variant="destructive"
            disabled={
              deleting ||
              deleteFailed === "conflict" ||
              deleteFailed === "missing"
            }
            onClick={async () => {
              setDeleting(true);
              try {
                const revision = await settledRevision?.();
                if (!active.current) return;
                if (revision === undefined) {
                  setAction(null);
                  return;
                }
                const result = await rpc.call("deleteGroup", {
                  id: group.id,
                  name,
                  revision,
                });
                if (!active.current) return;
                if (result !== "deleted") {
                  setDeleteFailed(result);
                  return;
                }
                forgetHistory(group.id);
                discard?.();
                back();
              } catch {
                setDeleteFailed("error");
              } finally {
                setDeleting(false);
              }
            }}
          >
            Confirm deletion
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={deleting}
            onClick={() => {
              setAction(null);
              setDeleteFailed(undefined);
            }}
          >
            Cancel
          </Button>
          {deleteFailed === "error" && (
            <span role="alert">Couldn’t delete group. Try again.</span>
          )}
          {deleteFailed === "conflict" && (
            <span role="alert">
              Group changed elsewhere. Review the latest version before
              deleting.
              <Button size="sm" onClick={reload}>
                Review saved group
              </Button>
            </span>
          )}
          {deleteFailed === "missing" && (
            <span role="alert">Group already deleted.</span>
          )}
        </div>
      )}
      {stale && (
        <div role="status" className="flex items-center gap-2 p-2 text-sm">
          A newer version is available. Your view wasn’t saved.
          <Button size="sm" onClick={reload}>
            Refresh group
          </Button>
        </div>
      )}
      {cleanup && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 p-2 text-sm"
        >
          An old backup still needs to be removed. Keep this tab open.
          <Button size="sm" onClick={() => retryBackup(cleanup.key)}>
            Retry cleanup
          </Button>
        </div>
      )}
      {memoryOnly && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 p-2 text-sm"
        >
          Latest edits are only in memory. Export before leaving or reloading.
          {legacy.original === undefined ? (
            <Button size="sm" onClick={checkpoint}>
              Retry backup
            </Button>
          ) : (
            <>
              {legacy.changed
                ? "The stored layout changed. Review it again."
                : "A stored layout was found."}{" "}
              Export both versions before choosing which to keep.
              <ExportOriginal raw={legacy.original} />
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  if (legacy.restore?.()) {
                    forgetHistory(group.id);
                    reload();
                  }
                }}
              >
                Restore stored layout
              </Button>
              <Button size="sm" onClick={() => legacy.replace?.()}>
                Replace stored layout
              </Button>
            </>
          )}
          <Button size="sm" variant="outline" onClick={back}>
            Leave anyway
          </Button>
        </div>
      )}
      {(unsaved || memoryOnly) && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 p-2 text-sm"
        >
          {olderBackup &&
            "Recovered an older backup. Later edits may be missing. "}
          {remote.cancellationUnknown &&
            "This backup has no save ID. A delayed save could still change the original group. "}
          {!unsaved ? null : missing ? (
            "The original group was deleted. Save a copy or export your local edits."
          ) : status === "conflict" ? (
            "Group changed elsewhere. Local edits weren’t saved."
          ) : (
            <>
              {status === "capacity"
                ? "Board exceeds 256 KiB. Shorten notes or erase drawings, then retry."
                : "Couldn’t save layout."}
              <Button
                size="sm"
                disabled={action === "copy" || discarding}
                onClick={retry}
              >
                Retry save
              </Button>
            </>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              const layout = current?.();
              if (!layout) return;
              void experimental_saveFile({
                fileName: "thread-atlas-layout.json",
                blob: new Blob([JSON.stringify({ version: 1, name, layout })], {
                  type: "application/json",
                }),
              });
            }}
          >
            Export layout
          </Button>
          {unsaved && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={!!action || discarding}
                onClick={() => {
                  creation.reset();
                  setAction("copy");
                }}
              >
                Save a copy
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={action === "copy" || discarding}
                onClick={async () => {
                  const previous = current?.();
                  setDiscarding(true);
                  setDiscardError(false);
                  try {
                    const cancellation = remote.cancelPending?.();
                    if (cancellation) await cancellation;
                    if (!active.current || current?.() !== previous) return;
                    discard?.();
                    forgetHistory(group.id);
                    if (missing) back();
                    else reload();
                  } catch {
                    if (active.current) setDiscardError(true);
                  } finally {
                    if (active.current) setDiscarding(false);
                  }
                }}
              >
                {missing ? "Discard local edits" : "Reload saved layout"}
              </Button>
              {discardError && (
                <span>
                  Couldn’t cancel the pending save. Your draft is still here.
                  Try again when connected.
                </span>
              )}
              {action === "copy" && (
                <NameForm
                  cancel={() => setAction(null)}
                  submit={async (name) => {
                    const layout = current?.();
                    if (!layout) return;
                    if (
                      exceedsCapacity({
                        id: group.id,
                        name,
                        revision: 0,
                        version: 1,
                        layout,
                      })
                    )
                      return "capacity";
                    const cancellation = remote.cancelPending?.();
                    if (cancellation) await cancellation;
                    if (!active.current) return;
                    if (current?.() !== layout) {
                      setAction(null);
                      return;
                    }
                    const copy = await creation.create(name, layout);
                    if (!active.current) return;
                    if (typeof copy === "string") return copy;
                    if (copy.copyChanged) {
                      return {
                        openCopy() {
                          if (checkpoint?.() !== false)
                            navigate.toPluginPanel("canvas", {
                              subPath: copy.id,
                            });
                        },
                      };
                    }
                    if (!named || current?.() !== layout) {
                      setAction(null);
                      return;
                    }
                    checkpoint?.();
                    stageCopy(copy.id, named.id, named.backup, layout);
                    navigate.toPluginPanel("canvas", { subPath: copy.id });
                  }}
                />
              )}
            </>
          )}
        </div>
      )}
      {legacy.unread && !memoryOnly && (
        <div role="alert" className="flex items-center gap-2 p-3 text-sm">
          Couldn’t access tab storage. Saved items may be missing.
          <Button size="sm" onClick={reload}>
            Retry
          </Button>
        </div>
      )}
    </div>
  );
  return (
    <section
      aria-label={title}
      className="flex h-full flex-col overflow-y-auto"
    >
      {controls}
      {original !== undefined ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 p-3 text-sm"
        >
          Couldn’t read this project layout. The original is still in this tab.
          <Button size="sm" onClick={reload}>
            Retry
          </Button>
          <ExportOriginal raw={original} />
        </div>
      ) : (
        <div
          className="contents"
          inert={deleting || discarding || !!deleteFailed}
        >
          <ThreadBoard
            id={group.id}
            legacyProjectId={named ? undefined : group.id}
            layout={initial}
            save={save}
            saveView={saveView}
          />
        </div>
      )}
    </section>
  );
}

function ExportOriginal({ raw }: { raw: string }) {
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => {
        void experimental_saveFile({
          fileName: "thread-atlas-original.json",
          blob: new Blob([raw], { type: "application/json" }),
        });
      }}
    >
      Export original
    </Button>
  );
}

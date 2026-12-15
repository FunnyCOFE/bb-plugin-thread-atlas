import { useEffect, useState } from "react";
import {
  experimental_copyToClipboard,
  experimental_usePluginId,
  useBbNavigate,
  useRpc,
  type PluginSidebarProject,
} from "@get-bb/plugin-sdk/app";
import type { contract, Group, GroupInfo } from "../server";
import { useLayoutSave } from "../hooks/use-layout-save";
import { ThreadBoard } from "./thread-board";
import { forgetHistory } from "../hooks/use-board-history";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";
import { Input } from "./ui/input";
import { NameForm } from "./name-form";

export function GroupPicker({
  open,
  retry,
}: {
  open: (id: string) => void;
  retry: () => void;
}) {
  const rpc = useRpc<typeof contract>();
  const [groups, setGroups] = useState<GroupInfo[]>();
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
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
            <Button onClick={() => setCreating(true)}>
              <Icon name="Plus" />
              New group
            </Button>
          )}
        </div>
        {creating && (
          <NameForm
            cancel={() => setCreating(false)}
            submit={async (name) => {
              const group = await rpc.call("createGroup", { name });
              open(group.id);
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
  group: Group | PluginSidebarProject;
  back: () => void;
  reload: () => void;
}) {
  const pluginId = experimental_usePluginId();
  const rpc = useRpc<typeof contract>();
  const named = "layout" in group ? group : undefined;
  const navigate = useBbNavigate();
  const { save, status, initial, discard, current, retry } = useLayoutSave(named);
  const [name, setName] = useState(group.name);
  const [action, setAction] = useState<"rename" | "delete" | "copy" | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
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

  return (
    <section aria-label={title} className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <Button
          size="icon"
          variant="ghost"
          aria-label="All groups"
          onClick={back}
        >
          <Icon name="ArrowLeft" />
        </Button>
        <h1
          className="min-w-32 flex-1 truncate text-sm font-semibold"
          title={title}
        >
          {title}
        </h1>
        {named ? (
          <>
            <span className="text-xs text-muted-foreground" role="status">
              {status === "saving" ? "Saving…" : ""}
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
              disabled={!!action}
              onClick={() => setAction("delete")}
            >
              Delete group
            </Button>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">
            Project layout · This tab
          </span>
        )}
        <Button
          size="sm"
          variant="outline"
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
              });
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
            disabled={deleting}
            onClick={async () => {
              setDeleting(true);
              try {
                await rpc.call("deleteGroup", { id: group.id });
                forgetHistory(group.id);
                discard?.();
                back();
              } catch {
                setDeleting(false);
                setDeleteFailed(true);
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
              setDeleteFailed(false);
            }}
          >
            Cancel
          </Button>
          {deleteFailed && (
            <span role="alert">Couldn’t delete group. Try again.</span>
          )}
        </div>
      )}
      {(status === "conflict" || status === "error") && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 p-2 text-sm"
        >
          {status === "conflict" ? (
            "Group changed elsewhere. Local edits weren’t saved."
          ) : (
            <>
              Couldn’t save layout.{" "}
              <Button size="sm" disabled={action === "copy"} onClick={retry}>
                Retry save
              </Button>
            </>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={!!action}
            onClick={() => setAction("copy")}
          >
            Save a copy
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={action === "copy"}
            onClick={() => {
              discard?.();
              forgetHistory(group.id);
              reload();
            }}
          >
            Reload saved layout
          </Button>
          {action === "copy" && (
            <NameForm
              cancel={() => setAction(null)}
              submit={async (name) => {
                const layout = current?.();
                if (!layout) return;
                const copy = await rpc.call("createGroup", { name, layout });
                if (current?.() === layout) discard?.();
                navigate.toPluginPanel("canvas", { subPath: copy.id });
              }}
            />
          )}
        </div>
      )}
      <ThreadBoard
        id={group.id}
        layout={initial}
        save={save}
      />
    </section>
  );
}

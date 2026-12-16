import { useEffect, useLayoutEffect, useState } from "react";
import {
  definePluginApp,
  experimental_useSidebarThreads,
  useBbNavigate,
  useRpc,
  type PluginNavPanelProps,
} from "@get-bb/plugin-sdk/app";
import { GroupCanvas, GroupPicker } from "@/components/projects";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { pendingSave } from "./hooks/use-layout-save";
import { openedGroup } from "./lib/layout";
import { openBoard, type OpenBoard } from "./lib/layout-recovery";
import { NamedBackup } from "./lib/named-backup";
import { finishCopy, matchesCopy, pendingCopy } from "./lib/copy-transfer";
import type { contract } from "./server";

function readId(subPath: string) {
  try {
    const id = decodeURIComponent(subPath);
    return id.includes("/") ? null : id;
  } catch {
    return null;
  }
}

function CanvasPage({ subPath }: PluginNavPanelProps) {
  const navigate = useBbNavigate();
  const open = (id: string) =>
    navigate.toPluginPanel("canvas", { subPath: id });
  const back = () => open("");
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt((value) => value + 1);
  if (!subPath) return <GroupPicker key={attempt} open={open} retry={retry} />;

  const id = readId(subPath);
  const props = { back, retry };
  if (!id) return <Notice title="Group unavailable" back={back} />;
  return id.startsWith("group_") ? (
    <GroupPage key={id + ":" + attempt} id={id} {...props} />
  ) : (
    <LegacyPage key={id + ":" + attempt} id={id} {...props} />
  );
}

interface PageProps {
  id: string;
  back: () => void;
  retry: () => void;
}

function GroupPage({ id, back, retry }: PageProps) {
  const rpc = useRpc<typeof contract>();
  const navigate = useBbNavigate();
  const [copy] = useState(() => pendingCopy(id));
  const [group, setGroup] = useState<OpenBoard | null>();
  const [blocked, setBlocked] = useState<{
    name: string;
    reason: "unread" | "cleanup" | "unsupported";
  }>();
  const [failed, setFailed] = useState(false);
  const copyMismatch =
    !!copy &&
    group !== undefined &&
    (!group ||
      group.missing ||
      !!group.recovery ||
      !matchesCopy(copy, group.layout));
  useLayoutEffect(() => {
    if (copy && (group !== undefined || failed || blocked))
      finishCopy(copy, !!group && !copyMismatch);
  }, [copy, group, copyMismatch, failed, blocked]);
  useEffect(() => {
    let active = true;
    async function load() {
      await pendingSave(id);
      const { record, scope } = openedGroup.parse(
        await rpc.call("getGroup", { id }),
      );
      if (record && record.id !== id) throw new Error("Wrong group");
      if (!active) return;
      const backup = NamedBackup.open(id, scope);
      if (typeof backup === "string") {
        setBlocked({
          name: record?.name ?? "Group unavailable",
          reason: backup,
        });
        return;
      }
      const board = await openBoard(id, scope, backup, record, (request) =>
        rpc.call("cancelWrites", request),
      );
      if (active) setGroup(board);
    }
    load().catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [rpc, id]);

  if (copy && (copyMismatch || failed || blocked))
    return (
      <div role="alert" className="space-y-3 p-6">
        <p>
          Couldn’t confirm the copy. Your original draft is still available.
        </p>
        <Button
          onClick={() =>
            navigate.toPluginPanel("canvas", { subPath: copy.source })
          }
        >
          Return to draft
        </Button>
        <Button variant="ghost" onClick={back}>
          All groups
        </Button>
      </div>
    );
  if (failed)
    return (
      <Notice
        title="Couldn’t load the saved layout. No changes were made."
        back={back}
        retry={retry}
      />
    );
  if (blocked)
    return (
      <div className="p-6 space-y-3">
        <h1 className="text-xl font-semibold">{blocked.name}</h1>
        <p role="alert">
          {blocked.reason === "unsupported"
            ? "Atlas can’t read this draft format. Keep this tab open and retry with the version that saved it."
            : blocked.reason === "cleanup"
              ? "An old backup still needs to be removed. Keep this tab open and retry before reloading."
              : "Couldn’t check this tab for unsaved edits. Restore storage access and retry to open the board safely."}
        </p>
        <Button onClick={retry}>Retry</Button>
        <Button variant="ghost" onClick={back}>
          All groups
        </Button>
      </div>
    );
  if (group === undefined) return <Notice title="Loading group…" />;
  if (!group) return <Notice title="Group unavailable" back={back} />;
  return <GroupCanvas group={group} back={back} reload={retry} />;
}

// Old links still address the project's original tab-local layout.
function LegacyPage({ id, back, retry }: PageProps) {
  const { status, projects } = experimental_useSidebarThreads({
    experimental_paginateActive: true,
  });
  if (status === "loading") return <Notice title="Loading projects…" />;
  if (status === "error")
    return <Notice title="Couldn’t load projects" back={back} retry={retry} />;
  const project = projects.find((item) => item.id === id);
  if (!project) return <Notice title="Project unavailable" back={back} />;
  return <GroupCanvas group={project} back={back} reload={retry} />;
}

function Notice({
  title,
  back,
  retry,
}: {
  title: string;
  back?: () => void;
  retry?: () => void;
}) {
  return (
    <div className="flex h-full items-center justify-center overflow-auto p-6 text-center">
      <div className="max-w-sm" role="status">
        <Icon
          name="Folder"
          className="mx-auto mb-3 size-8 text-muted-foreground"
        />
        <h1 className="mb-3 text-lg font-semibold">{title}</h1>
        {retry && <Button onClick={retry}>Retry</Button>}
        {back && (
          <Button variant="ghost" onClick={back}>
            All groups
          </Button>
        )}
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "canvas",
    title: "Thread Atlas",
    icon: "LayoutGrid",
    path: "canvas",
    component: CanvasPage,
  });
});

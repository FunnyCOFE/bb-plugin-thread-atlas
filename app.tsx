import { useEffect, useState } from "react";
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
import { group as groupSchema } from "./lib/layout";
import type { contract, Group } from "./server";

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
  const [group, setGroup] = useState<Group | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      await pendingSave(id);
      const record = groupSchema
        .nullable()
        .parse(await rpc.call("getGroup", { id }));
      if (record && record.id !== id) throw new Error("Wrong group");
      if (active) setGroup(record);
    }
    load().catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [rpc, id]);

  if (failed)
    return (
      <Notice
        title="Couldn’t load the saved layout. No changes were made."
        back={back}
        retry={retry}
      />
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

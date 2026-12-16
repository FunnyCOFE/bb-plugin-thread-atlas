import { useEffect, useState } from "react";
import { experimental_useSidebarThreads, useRpc } from "@get-bb/plugin-sdk/app";
import { retryBackup, usePendingBackups } from "../lib/draft-guard";
import type { contract } from "../server";
import { Button } from "./ui/button";

type Entry = ReturnType<typeof usePendingBackups>[number];
type Props = { entry: Entry; open: (id: string) => void };

function Warning({ entry, open, name }: Props & { name: string }) {
  if (entry.cleanup)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
        An old backup for {name} still needs to be removed. Keep this tab open.
        <Button size="sm" onClick={() => retryBackup(entry.key)}>
          Retry cleanup
        </Button>
      </div>
    );
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      <span className="min-w-0 truncate">
        Edits to {name} are only in memory. Back up or export before reloading.
      </span>
      <Button size="sm" onClick={() => retryBackup(entry.key)}>
        Retry backup
      </Button>
      <Button size="sm" variant="outline" onClick={() => open(entry.id)}>
        Reopen draft
      </Button>
    </div>
  );
}

function NamedWarning(props: Props) {
  const { id, scope } = props.entry;
  const rpc = useRpc<typeof contract>();
  const [name, setName] = useState<string | null>();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setName(undefined);
    setFailed(false);
    rpc.call("getGroup", { id }).then(
      (result) => {
        if (active)
          setName(
            result.scope === scope
              ? (result.record?.name ?? "a deleted group")
              : null,
          );
      },
      () => {
        // Storage can be full at the same time that BB is offline.
        // Keep the generic warning without exposing any board metadata.
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [rpc, id, scope, attempt]);
  if (name === undefined)
    return (
      <div role="alert" className="flex items-center gap-2 text-sm">
        {props.entry.cleanup
          ? "An old backup needs to be removed."
          : "A draft in this tab is only in memory."}{" "}
        Keep this tab open.
        <Button size="sm" onClick={() => retryBackup(props.entry.key)}>
          {props.entry.cleanup ? "Retry cleanup" : "Retry backup"}
        </Button>
        {failed && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Retry access
          </Button>
        )}
      </div>
    );
  return name ? <Warning {...props} name={name} /> : null;
}

function ProjectWarning(props: Props) {
  const { status, projects } = experimental_useSidebarThreads({
    experimental_paginateActive: true,
  });
  const project = projects.find((row) => row.id === props.entry.id);
  return status === "ready" && project ? (
    <Warning {...props} name={project.name} />
  ) : null;
}

export function PendingBackups({ open }: Pick<Props, "open">) {
  const entries = usePendingBackups();
  return entries.map((entry) =>
    entry.scope ? (
      <NamedWarning key={entry.key} entry={entry} open={open} />
    ) : (
      <ProjectWarning key={entry.key} entry={entry} open={open} />
    ),
  );
}

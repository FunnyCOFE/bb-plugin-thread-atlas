import type {
  ExperimentalThread,
  PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";

// An approval or question can block a turn that BB still reports as active.
export function threadStatus(
  row?: PluginSidebarThread,
  thread?: ExperimentalThread,
) {
  const status =
    row?.runtimeStatus ??
    thread?.runtime?.displayStatus ??
    row?.status ??
    thread?.status;
  if (row?.hasPendingInteraction || row?.indicator === "waiting-for-input")
    return "Waiting";
  if (
    status === "error" ||
    thread?.runtime?.failure ||
    row?.queuedWork === "failed"
  )
    return "Failed";
  if (status === "waiting-for-host" || status === "pending") return "Waiting";
  if (
    status === "active" ||
    status === "starting" ||
    status === "stopping" ||
    status === "provisioning" ||
    (row?.activity && Object.values(row.activity).some((count) => count > 0))
  )
    return "Working";
  return row?.queuedWork === "waiting" ? "Waiting" : "Idle";
}

const colors = {
  Waiting: "bg-amber-500",
  Working: "bg-blue-500",
  Failed: "bg-red-500",
  Idle: "bg-muted-foreground",
};

export function ThreadStatus({
  status,
}: {
  status: ReturnType<typeof threadStatus>;
}) {
  return (
    <span className="inline-flex shrink-0 items-center gap-[0.4em] font-medium">
      <span
        aria-hidden="true"
        className={`size-[0.65em] rounded-full ${colors[status]}`}
      />
      {status}
    </span>
  );
}

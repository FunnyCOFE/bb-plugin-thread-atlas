import { memo } from "react";
import {
  ThreadChat,
  useBbNavigate,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "./ui/icon";
import { useCardThread, type ReportVisibility } from "../hooks/use-card-thread";
import type { cardPresentation } from "../lib/card-layout";
import { CardFrame, useCardPresentation, type CardProps } from "./card-frame";
import { ThreadStatus, threadStatus } from "./thread-status";

interface ThreadProps extends CardProps {
  sources: ReadonlyMap<string, string>;
  summary?: PluginSidebarThread;
  hidden: boolean;
  reportVisibility: ReportVisibility;
  notice: string | null;
  openChat: () => void;
}

export function ThreadCard(props: ThreadProps) {
  const presentation = useCardPresentation(props);
  return presentation && <VisibleCard {...props} {...presentation} />;
}

const Chat = memo(ThreadChat);

const VisibleCard = memo(function VisibleCard({
  sources,
  summary,
  hidden,
  reportVisibility,
  notice,
  overview,
  summaryZoom,
  openChat,
  ...props
}: ThreadProps & ReturnType<typeof cardPresentation>) {
  const { id, parent } = props;
  const navigate = useBbNavigate();
  const { title, source, thread, loading } = useCardThread(
    id,
    sources,
    summary,
    hidden,
    notice,
    reportVisibility,
  );
  const label = title ?? id;
  const subtitle = parent ? `${source} · ${parent}` : source;
  const status = title && thread && threadStatus(summary, thread);

  return (
    <CardFrame
      {...props}
      label={label}
      heading={
        title && (
          <a
            className="relative flex min-w-0 items-center gap-2 text-sm font-medium hover:underline focus-visible:underline"
            href={summary?.href ?? navigate.experimental_threadHref(id)}
            title={`Open ${label} in BB`}
          >
            {(!summary || summary.isArchived) && (
              <Icon
                name="Archive"
                className="size-4 shrink-0 text-muted-foreground"
              />
            )}
            <span className={overview ? "sr-only" : "min-w-0"}>
              <span className="block truncate">{label}</span>
              <span
                className="block truncate text-xs font-normal text-muted-foreground"
                title={subtitle ?? undefined}
              >
                {subtitle}
              </span>
            </span>
            <Icon
              name="ExternalLink"
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          </a>
        )
      }
      status={
        status && !overview && (
          <span className="pointer-events-none relative mr-1 text-xs">
            <ThreadStatus status={status} />
          </span>
        )
      }
    >
      {title && status && overview ? (
        <button
          type="button"
          aria-label={`Zoom to ${label} · ${status}`}
          title={`${label} · ${status} · ${subtitle} · Zoom to chat`}
          className={`relative min-h-0 flex-1 cursor-zoom-in overflow-hidden text-left hover:bg-state-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${status === "Waiting" ? "bg-amber-500/10" : ""}`}
          onClick={(event) => {
            event.currentTarget
              .closest("article")
              ?.focus({ preventScroll: true });
            openChat();
          }}
        >
          <span
            className="absolute inset-0 flex flex-col justify-center"
            style={{ zoom: summaryZoom, containerType: "size" }}
          >
            <span className="flex flex-col gap-[clamp(3px,4cqh,10px)] px-[clamp(3px,7cqw,18px)]">
              <span className="text-[clamp(11px,10cqw,15px)] leading-tight">
                <ThreadStatus status={status} />
              </span>
              <span className="line-clamp-2 text-[clamp(12px,11cqw,18px)] font-semibold leading-tight [overflow-wrap:anywhere] [@container(min-height:100px)]:line-clamp-3 [@container(min-height:180px)]:line-clamp-4">
                {label}
              </span>
              <span className="hidden text-[13px] leading-tight text-muted-foreground [overflow-wrap:anywhere] [@container(min-height:150px)_and_(min-width:110px)]:line-clamp-2">
                {subtitle}
              </span>
            </span>
          </span>
        </button>
      ) : title ? (
        <div data-atlas-chat className="min-h-0 flex-1">
          <Chat
            threadId={id}
            variant="compact"
            layout="contained"
            permissionPolicy="inherit"
          />
        </div>
      ) : (
        <div
          className="flex h-full flex-col justify-center gap-1 px-4 pr-11 text-sm"
          role="status"
        >
          {notice ?? (loading ? "Loading thread…" : "Thread unavailable")}
          <span className="truncate text-xs text-muted-foreground">{id}</span>
        </div>
      )}
    </CardFrame>
  );
});

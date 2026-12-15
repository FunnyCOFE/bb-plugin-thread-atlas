import { useCardControls, type CardControls } from "../hooks/use-card-controls";
import { groupHeaderZoom, type CanvasGroup } from "../lib/group-layout";
import type { Point, Size } from "../lib/viewport";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";

export interface Selection {
  checked: boolean;
  toggle: () => void;
}

export function SelectItem({
  label,
  selection,
}: {
  label: string;
  selection: Selection;
}) {
  return (
    <label
      className="relative flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-state-hover"
      title="Select items to group together"
    >
      <input
        type="checkbox"
        className="size-3.5 cursor-pointer accent-foreground"
        aria-label={`Select ${label} for grouping`}
        checked={selection.checked}
        onChange={selection.toggle}
      />
    </label>
  );
}

interface FrameProps extends CardControls {
  zoom: number;
  group: CanvasGroup;
  parent?: string;
  bounds: Point & Size;
  selection: Selection;
  target: boolean;
  empty: boolean;
  create: () => void;
  rename: () => void;
  fit: () => void;
  ungroup: () => void;
}

export function GroupFrame({
  zoom,
  group,
  parent,
  bounds,
  selection,
  target,
  empty,
  create,
  rename,
  fit,
  ungroup,
  ...controls
}: FrameProps) {
  const { handle } = useCardControls(controls);
  const { name } = group;
  const { x, y, width, height } = bounds;
  const scale = Math.min(groupHeaderZoom(zoom), width / 84);
  const compact = width / scale < 280;
  const stacked = width / scale < 170;
  // In stacked headers the checkbox and icon buttons share the second row.
  const actionWidth = 32 + 36 * (group.size ? 4 : 3);
  const actionZoom = stacked
    ? 70 / actionWidth
    : Math.min(1, width / scale / (actionWidth + 90));
  return (
    <section
      aria-label={`Group ${name}`}
      aria-description={parent ? `Inside ${parent}` : "Canvas root"}
      className={`absolute rounded-2xl border-2 ${target ? "border-ring bg-ring/10 ring-2 ring-ring" : "border-foreground/30 bg-foreground/[0.03]"}`}
      style={{ left: x, top: y, width, height }}
    >
      <div
        className={`pointer-events-auto flex h-10 items-center rounded-t-xl border-b border-border bg-card px-1 ${stacked ? "flex-wrap justify-center" : ""}`}
        style={{ zoom: scale }}
      >
        <div style={{ zoom: actionZoom }}>
          <SelectItem label={name} selection={selection} />
        </div>
        <button
          {...handle("Move", `group ${name}`)}
          className={`flex min-w-0 cursor-grab touch-none select-none items-center gap-2 rounded-md px-1 text-sm font-semibold hover:bg-state-hover focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing ${stacked ? "order-first h-5 w-full justify-center" : "h-full flex-1"}`}
        >
          {!compact && (
            <span
              aria-hidden
              className="h-4 w-2 shrink-0 text-muted-foreground"
              style={{
                background:
                  "radial-gradient(currentColor 1px, transparent 1.5px) 0 0 / 4px 5px",
              }}
            />
          )}
          <span className="truncate" title={name}>
            {name}
          </span>
        </button>
        <div
          className="flex shrink-0 items-center"
          style={{ zoom: actionZoom }}
        >
          <Button
            size="icon"
            variant="ghost"
            aria-label={`New group inside ${name}`}
            onClick={create}
          >
            <Icon name="Plus" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Rename group ${name}`}
            onClick={rename}
          >
            <svg
              aria-hidden
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinejoin="round"
            >
              <path d="M2 14l1-4 9-9 3 3-9 9-4 1zM10 3l3 3" />
            </svg>
          </Button>
          {group.size && (
            <button
              type="button"
              className="flex size-9 items-center justify-center rounded-md hover:bg-state-hover focus-visible:ring-2 focus-visible:ring-ring"
              title="Fit to contents"
              aria-label={`Fit group ${name} to contents`}
              onClick={fit}
            >
              <svg
                aria-hidden
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M1 6h5V1M1 1l5 5M15 10h-5v5m5 0-5-5" />
              </svg>
            </button>
          )}
          <Button
            size={compact ? "icon" : "sm"}
            variant="ghost"
            aria-label={`Ungroup ${name}`}
            onClick={ungroup}
          >
            {compact ? (
              <svg
                aria-hidden
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              >
                <path d="M1 1h6v6H1zM9 9h6v6H9zM10 4h3v3M6 12H3V9" />
              </svg>
            ) : (
              "Ungroup"
            )}
          </Button>
        </div>
      </div>
      {empty && (
        <div className="flex h-24 select-none items-center justify-center text-xs text-muted-foreground">
          Drop a card or group here
        </div>
      )}
      <button
        {...handle("Resize", `group ${name}`)}
        className="pointer-events-auto absolute -right-1.5 -bottom-1.5 flex size-6 cursor-nwse-resize touch-none select-none items-center justify-center rounded-md text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        style={{ zoom: Math.min(scale, 3) }}
      >
        <svg
          aria-hidden
          width="16"
          height="16"
          viewBox="0 0 16 16"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        >
          <path d="M3 13 13 3M9 13l4-4" />
        </svg>
      </button>
    </section>
  );
}

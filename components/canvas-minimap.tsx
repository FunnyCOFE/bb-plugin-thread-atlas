import { useId, useMemo, useRef, useState } from "react";
import { cardBounds, type CardLayout } from "../lib/card-layout";
import { isImeComposing } from "../lib/ime-keyboard";
import {
  fitContents,
  screenToWorld,
  worldToScreen,
  type Point,
  type Size,
  type View,
} from "../lib/viewport";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";

export interface MapItem extends CardLayout {
  id: string;
  label: string;
  group?: boolean;
  z?: number;
}

interface Props {
  items: readonly MapItem[];
  preview: { id: string; layout: CardLayout } | null;
  viewport: Size;
  view: View;
  navigate: (next: View) => void;
}

const map = { width: 220, height: 140 };
const hint =
  "Click to center. Arrow keys jump between items. Home and End jump to the first and last. Escape collapses the minimap.";

function center(box: Point & Size) {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export function CanvasMinimap(props: Props) {
  const [open, setOpen] = useState(true);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();
  return (
    <>
      <Button
        ref={toggle}
        size="sm"
        variant="ghost"
        aria-label="Minimap"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <Icon name="Map" fallback="LayoutGrid" />
        <span className="hidden @min-[460px]:inline">Minimap</span>
      </Button>
      {open && (
        <Overview
          {...props}
          id={id}
          collapse={() => {
            setOpen(false);
            toggle.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}

function Overview({
  items: layouts,
  preview,
  viewport,
  view,
  navigate,
  id,
  collapse,
}: Props & { id: string; collapse: () => void }) {
  const [current, setCurrent] = useState<string | null>(null);
  // Paint frames first, then cards in stacking order, without reordering chats.
  const items = useMemo(
    () => [...layouts].sort((a, b) => (a.z ?? -1) - (b.z ?? -1)),
    [layouts],
  );
  const width = Math.min(
    map.width,
    viewport.width * 0.45,
    viewport.height * 0.6,
  );
  if (width <= 0) return null;

  // Fit the visible world as well as the board, even when panned past every card.
  const visible = {
    ...screenToWorld(view, { x: 0, y: 0 }),
    width: viewport.width / view.zoom,
    height: viewport.height / view.zoom,
  };
  const boxes = items.map((item) =>
    cardBounds(
      preview?.id === item.id ? { ...item, ...preview.layout } : item,
      viewport,
    ),
  );
  const projection = fitContents(map, [...boxes, visible]);
  function project(box: Point & Size, minimum: number) {
    // Keep tiny targets clickable without shifting their true centers.
    const point = worldToScreen(projection, center(box));
    const width = Math.max(minimum, box.width * projection.zoom);
    const height = Math.max(minimum, box.height * projection.zoom);
    return { x: point.x - width / 2, y: point.y - height / 2, width, height };
  }

  const index = items.findIndex((item) => item.id === current);
  function jump(target: number) {
    const point = center(boxes[target]);
    setCurrent(items[target].id);
    pan(point);
  }
  function pan(point: Point) {
    navigate({
      x: viewport.width / 2 - point.x * view.zoom,
      y: viewport.height / 2 - point.y * view.zoom,
      zoom: view.zoom,
    });
  }

  return (
    <button
      type="button"
      data-atlas-minimap
      id={id}
      className="absolute bottom-full right-3 mb-3 overflow-hidden rounded-xl border border-border bg-card shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring enabled:cursor-crosshair"
      style={{ width }}
      aria-label="Navigate minimap"
      aria-description={items.length ? hint : "Empty canvas"}
      title={items.length ? hint : "Empty canvas"}
      disabled={!items.length}
      onKeyDown={(event) => {
        if (
          isImeComposing(event) ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey
        )
          return;
        const last = items.length - 1;
        switch (event.key) {
          case "Escape":
            collapse();
            break;
          case "Home":
            jump(0);
            break;
          case "End":
            jump(last);
            break;
          case "ArrowUp":
          case "ArrowLeft":
            jump(index <= 0 ? last : index - 1);
            break;
          case "ArrowDown":
          case "ArrowRight":
            jump(index === last ? 0 : index + 1);
            break;
          default:
            return;
        }
        event.preventDefault();
        event.stopPropagation();
      }}
      onClick={() => jump(Math.max(index, 0))}
    >
      <svg
        aria-hidden="true"
        className="block w-full"
        viewBox={`0 0 ${map.width} ${map.height}`}
        onClick={(event) => {
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          if (!items.length || !rect.width || !rect.height) return;
          setCurrent(null);
          pan(
            screenToWorld(projection, {
              x: ((event.clientX - rect.left) * map.width) / rect.width,
              y: ((event.clientY - rect.top) * map.height) / rect.height,
            }),
          );
        }}
      >
        {items.map((item, i) => (
          <rect
            key={item.id}
            {...project(boxes[i], 6)}
            rx={2}
            className={
              item.group
                ? "cursor-pointer fill-muted stroke-muted-foreground hover:fill-ring"
                : "cursor-pointer fill-muted-foreground hover:fill-blue-500"
            }
            strokeDasharray={item.group ? "3 2" : undefined}
            onClick={(event) => {
              event.stopPropagation();
              jump(i);
            }}
          >
            <title>Center on {item.label}</title>
          </rect>
        ))}
        <rect
          {...project(visible, 3)}
          rx={2}
          className="pointer-events-none text-blue-500"
          fill="currentColor"
          fillOpacity={0.12}
          stroke="currentColor"
          strokeWidth={2}
        />
      </svg>
      <span className="sr-only" aria-live="polite">
        {index >= 0 && `${items[index].label}, ${index + 1} of ${items.length}`}
      </span>
    </button>
  );
}

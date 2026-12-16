import {
  createContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type DragEventHandler,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import {
  fitContents,
  gap,
  initialView,
  maxZoom,
  minZoom,
  revealCard,
  sameView,
  screenToWorld,
  zoomAt,
  type Point,
  type Size,
  type View,
} from "../lib/viewport";
import {
  cardBounds,
  freePosition,
  minChatZoom,
  type CardLayout,
} from "../lib/card-layout";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";
import { CanvasDrawing, sample } from "./canvas-drawing";
import { CanvasMinimap, type MapItem } from "./canvas-minimap";
import type { Stroke } from "../lib/layout";
import { isNonImeKey } from "../lib/ime-keyboard";

// Pan updates should reach card visibility checks without rerendering the picker.
export const CanvasView = createContext<View>(initialView);

export interface CanvasHandle {
  focus: () => void;
  previewCard: (id: string, layout: CardLayout | null) => void;
  placement: (client?: Point, size?: Size) => Point;
  reveal: (card: CardLayout) => void;
  fit: (id: string) => View;
  openChat: (card: CardLayout) => void;
  measure: (card: CardLayout) => Point & Size & { zoom: number };
}

interface CanvasProps {
  focused: boolean;
  canvasRef: Ref<CanvasHandle>;
  initial: View;
  onViewChange: (view: View) => void;
  onSizeChange: (size: Size) => void;
  tools: ReactNode;
  cards: readonly MapItem[];
  viewport: Size;
  strokes: Stroke[];
  onStrokesChange: (strokes: Stroke[]) => void;
  fitView: (viewport: Size, targetId?: string) => View;
  children: ReactNode;
  empty: ReactNode;
  onDragOver: DragEventHandler;
  onDrop: DragEventHandler;
}

export function CanvasViewport({
  focused,
  canvasRef,
  initial,
  onViewChange,
  onSizeChange,
  tools,
  cards,
  viewport,
  strokes,
  onStrokesChange,
  fitView,
  children,
  empty,
  onDragOver,
  onDrop,
}: CanvasProps) {
  const canvas = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"pan" | "draw" | "erase">("pan");
  const preview = useRef<SVGPolylineElement>(null);
  const drag = useRef<(Point & { id: number; stroke?: Stroke }) | null>(null);
  const [view, setView] = useState(initial);
  // Single-card previews need only update the handle owner and the minimap.
  const [cardPreview, setCardPreview] = useState<{
    id: string;
    layout: CardLayout;
  } | null>(null);
  const previous = useRef(view);
  useLayoutEffect(() => {
    if (sameView(previous.current, view)) return;
    previous.current = view;
    onViewChange(view);
  }, [view, onViewChange]);

  function bounds() {
    return canvas.current!.getBoundingClientRect();
  }

  function cancel() {
    const active = drag.current;
    drag.current = null;
    preview.current?.removeAttribute("points");
    if (active && canvas.current?.hasPointerCapture(active.id))
      canvas.current.releasePointerCapture(active.id);
  }

  useLayoutEffect(() => {
    if (focused) cancel();
  }, [focused]);

  function interrupt(event: PointerEvent) {
    if (drag.current?.id === event.pointerId) cancel();
  }

  useLayoutEffect(() => {
    // The full-size chat temporarily occupies the picker and toolbar space.
    // Keep using board dimensions for culling until the board returns.
    if (focused) return;
    function measure() {
      const { width, height } = bounds();
      onSizeChange({ width, height });
    }
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(canvas.current!);
    return () => observer.disconnect();
  }, [onSizeChange, focused]);

  useImperativeHandle(canvasRef, () => ({
    focus: () => canvas.current?.focus({ preventScroll: true }),
    previewCard: (id, layout) => setCardPreview(layout && { id, layout }),
    placement(client, size) {
      const rect = bounds();
      return client
        ? screenToWorld(view, {
            x: client.x - rect.left,
            y: client.y - rect.top,
          })
        : freePosition(view, rect, cards, size);
    },
    measure(card) {
      return { ...cardBounds(card, bounds()), zoom: view.zoom };
    },
    reveal(card) {
      const rect = bounds();
      setView((prev) => revealCard(prev, rect, cardBounds(card, rect)));
    },
    fit(id) {
      const next = fitView(bounds(), id);
      setView(next);
      return next;
    },
    openChat(card) {
      const rect = bounds();
      const box = cardBounds(card, rect);
      const { x, y, width, height } = box;
      const zoom = Math.max(minChatZoom(box), fitContents(rect, [box]).zoom);
      setView({
        x: Math.max(gap, (rect.width - width * zoom) / 2) - x * zoom,
        y: Math.max(gap, (rect.height - height * zoom) / 2) - y * zoom,
        zoom,
      });
    },
  }));

  useEffect(() => {
    if (focused) return;
    const element = canvas.current!;
    function wheel(event: WheelEvent) {
      // Cards, including the native transcript and composer, own their input.
      if (
        event.target !== element &&
        !preview.current?.ownerSVGElement?.contains(event.target as Node)
      )
        return;
      event.preventDefault();
      if (drag.current?.stroke) return;
      const rect = element.getBoundingClientRect();
      const unit =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      const dx = event.deltaX * unit;
      const dy = event.deltaY * unit;
      if (event.ctrlKey || event.metaKey) {
        const anchor = {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        };
        setView((prev) =>
          zoomAt(prev, anchor, prev.zoom * Math.exp(-dy / 300)),
        );
      } else {
        setView((prev) => ({ ...prev, x: prev.x - dx, y: prev.y - dy }));
      }
    }
    // React's passive wheel listener cannot suppress browser pinch zoom.
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [focused]);

  function zoom(factor: number | null) {
    const rect = bounds();
    const center = { x: rect.width / 2, y: rect.height / 2 };
    setView((prev) => zoomAt(prev, center, factor ? prev.zoom * factor : 1));
  }

  // Keep the grid legible at overview scales.
  const step =
    20 * view.zoom * 2 ** Math.max(0, Math.ceil(Math.log2(0.5 / view.zoom)));
  const transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={canvas}
        role="region"
        aria-label="Thread canvas"
        tabIndex={0}
        className={`relative min-h-0 flex-1 touch-none overflow-clip bg-muted/30 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${mode === "pan" ? "cursor-grab active:cursor-grabbing" : "cursor-crosshair"}`}
        style={{
          isolation: "isolate",
          backgroundImage:
            "radial-gradient(color-mix(in srgb, currentColor 14%, transparent) 1px, transparent 1px)",
          backgroundSize: `${step}px ${step}px`,
          backgroundPosition: `${view.x % step}px ${view.y % step}px`,
        }}
        onDragOver={focused ? undefined : onDragOver}
        onDrop={focused ? undefined : onDrop}
        onKeyDown={(event) => {
          if (
            event.target !== event.currentTarget ||
            !isNonImeKey(event, "Escape")
          )
            return;
          cancel();
          setMode("pan");
        }}
        onPointerDown={(event) => {
          if (
            focused ||
            (event.target !== event.currentTarget &&
              event.target !== preview.current?.ownerSVGElement) ||
            event.button !== 0 ||
            event.isPrimary === false ||
            mode === "erase" ||
            drag.current
          )
            return;
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          const stroke: Stroke | undefined = mode === "draw" ? [] : undefined;
          if (stroke) {
            sample(stroke, view, bounds(), event.nativeEvent);
          }
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            stroke,
          };
        }}
        onPointerMove={(event) => {
          const last = drag.current;
          if (focused || !last || last.id !== event.pointerId) return;
          if (last.stroke) {
            const rect = bounds();
            for (const point of event.nativeEvent.getCoalescedEvents?.() ?? [])
              sample(last.stroke, view, rect, point);
            sample(last.stroke, view, rect, event.nativeEvent);
            // Preview locally. Only a completed gesture enters autosave.
            preview.current?.setAttribute("points", last.stroke.join(" "));
            return;
          }
          const dx = event.clientX - last.x;
          const dy = event.clientY - last.y;
          last.x = event.clientX;
          last.y = event.clientY;
          setView((prev) => ({ ...prev, x: prev.x + dx, y: prev.y + dy }));
        }}
        onPointerUp={(event) => {
          const active = drag.current;
          if (!active || active.id !== event.pointerId) return;
          cancel();
          if (active.stroke && !focused) {
            sample(active.stroke, view, bounds(), event.nativeEvent, true);
            if (active.stroke.length >= 2)
              onStrokesChange([...strokes, active.stroke]);
          }
        }}
        onPointerCancel={interrupt}
        onLostPointerCapture={interrupt}
      >
        {cards.length === 0 && !strokes.length && mode === "pan" && empty}
        {/* Keep the drawing surface viewport-sized, above the transformed card stack. */}
        {!focused && (
          <CanvasDrawing
            strokes={strokes}
            preview={preview}
            drawing={mode === "draw"}
            transform={transform}
            zoom={view.zoom}
            erase={
              mode === "erase"
                ? (index) =>
                    onStrokesChange(strokes.filter((_, i) => i !== index))
                : undefined
            }
          />
        )}
        <div
          className="pointer-events-none absolute inset-0 origin-top-left"
          style={focused ? undefined : { transform }}
        >
          <CanvasView.Provider value={view}>{children}</CanvasView.Provider>
        </div>
      </div>
      <div
        className="relative flex flex-wrap items-center justify-end border-t border-border px-2 py-1"
        role="group"
        style={focused ? { display: "none" } : undefined}
        aria-label="Canvas navigation"
      >
        {tools}
        {(["draw", "erase"] as const).map((tool) => (
          <Button
            key={tool}
            size="sm"
            variant={mode === tool ? "default" : "ghost"}
            aria-pressed={mode === tool}
            onClick={() => {
              cancel();
              setMode(mode === tool ? "pan" : tool);
              canvas.current?.focus({ preventScroll: true });
            }}
          >
            {tool === "draw" ? "Draw" : "Erase"}
          </Button>
        ))}
        <span className="mr-auto hidden pl-2 text-xs text-muted-foreground @min-[1160px]:block">
          {mode === "draw"
            ? "Drag to draw · Esc to pan"
            : mode === "erase"
              ? "Click a stroke to erase · Esc to pan"
              : "Drag to pan · Pinch or Ctrl + scroll to zoom"}
        </span>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Zoom out"
          disabled={view.zoom <= minZoom}
          onClick={() => zoom(0.8)}
        >
          <Icon name="Minus" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="w-16 tabular-nums"
          aria-label="Reset zoom to 100%"
          onClick={() => zoom(null)}
        >
          {view.zoom < 0.01 ? "<1" : Math.round(view.zoom * 100)}%
        </Button>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Zoom in"
          disabled={view.zoom >= maxZoom}
          onClick={() => zoom(1.25)}
        >
          <Icon name="Plus" />
        </Button>
        <span className="mx-1 h-5 border-l border-border" />
        <Button
          size="sm"
          variant="ghost"
          aria-label="Fit to contents"
          onClick={() => setView(fitView(bounds()))}
        >
          <svg
            aria-hidden="true"
            className="size-4"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4" />
          </svg>
          Fit
        </Button>
        <CanvasMinimap
          items={cards}
          preview={cardPreview}
          viewport={viewport}
          view={view}
          navigate={setView}
        />
      </div>
    </div>
  );
}

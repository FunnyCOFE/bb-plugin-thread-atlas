import {
  useContext,
  useRef,
  type ReactNode,
  type Ref,
  type SyntheticEvent,
} from "react";
import { Button } from "./ui/button";
import { SelectItem, type Selection } from "./group-frame";
import { Icon } from "./ui/icon";
import { useCardControls, type CardControls } from "../hooks/use-card-controls";
import {
  cardBounds,
  cardPresentation,
  intersectsViewport,
} from "../lib/card-layout";
import type { Size } from "../lib/viewport";
import { CanvasView } from "./canvas-viewport";

export interface CardProps extends CardControls {
  viewport: Size;
  moving: boolean;
  focusedId: string | null;
  toggleFocus: (button: HTMLButtonElement) => void;
  selection: Selection;
  parent?: string;
  id: string;
  cardRef: Ref<HTMLElement>;
  zIndex: number;
  raiseOnFocus: boolean;
  activate: () => void;
  remove: () => void;
}

export function useCardPresentation(props: CardProps) {
  const view = useContext(CanvasView);
  const bounds = cardBounds(props.layout, props.viewport);
  // Keep the handle that owns pointer capture alive until the drag ends.
  if (!props.moving && !intersectsViewport(bounds, props.viewport, view))
    return null;
  const zoom = props.focusedId === props.id ? 1 : view.zoom;
  return cardPresentation(bounds, zoom);
}

export function CardFrame({
  label,
  heading,
  status,
  children,
  cardZoom,
  focusedId,
  toggleFocus,
  selection,
  parent,
  id,
  cardRef,
  zIndex,
  raiseOnFocus,
  activate,
  remove,
  ...controls
}: CardProps & {
  label: string;
  heading: ReactNode;
  status?: ReactNode;
  children: ReactNode;
  cardZoom: number;
}) {
  const { handle, isDragging, style } = useCardControls(controls, activate);
  const focused = focusedId === id;
  const boardOnly = focused ? { display: "none" } : undefined;
  const focusButton = useRef<HTMLButtonElement>(null);
  function activateCard(event: SyntheticEvent) {
    const target = event.target as Element;
    if (
      focusedId ||
      focusButton.current?.contains(target) ||
      target.closest("[data-remove-card]") ||
      isDragging()
    )
      return;
    // Handle pointer gestures commit their stacking change on release. BB
    // can also auto-focus its composer when a chat scrolls back into view.
    if (event.type === "pointerdown" && target.closest("[data-card-handle]"))
      return;
    if (event.type === "focus" && target.closest("[data-atlas-chat]")) return;
    activate();
  }

  return (
    <article
      ref={cardRef}
      tabIndex={-1}
      aria-label={label}
      aria-description={parent ? `Inside ${parent}` : undefined}
      style={
        focused
          ? { inset: 0 }
          : { ...style, zIndex, display: focusedId ? "none" : undefined }
      }
      onPointerDownCapture={activateCard}
      onFocusCapture={raiseOnFocus ? activateCard : undefined}
      className="pointer-events-auto absolute flex cursor-auto flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm hover:border-ring focus-within:ring-2 focus-within:ring-ring focus:outline-none"
    >
      <div
        className="absolute inset-0 flex flex-col"
        style={{ zoom: cardZoom }}
      >
        <header
          className={`relative flex h-11 shrink-0 items-center gap-2 border-b border-border pr-1 ${focused ? "pl-3" : "pl-9"}`}
        >
          <button
            data-card-handle
            style={boardOnly}
            {...handle("Move", label)}
            className="absolute inset-y-0 left-0 right-11 flex cursor-grab touch-none select-none items-center rounded-lg pl-2.5 text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing"
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 16 16"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
            >
              <path d="M5 3h0m6 0h0M5 8h0m6 0h0M5 13h0m6 0h0" />
            </svg>
          </button>
          {heading}
          <div className="ml-auto flex shrink-0 items-center">
            {status}
            <div style={boardOnly}>
              <SelectItem label={label} selection={selection} />
            </div>
            <Button
              ref={focusButton}
              size={focused ? "sm" : "icon"}
              variant={focused ? "outline" : "ghost"}
              className="relative shrink-0"
              aria-label={focused ? "Back to board" : `Focus ${label}`}
              aria-keyshortcuts={focused ? "Escape" : undefined}
              onPointerDown={(event) => {
                // Preserve the previous keyboard target until click.
                if (!focused && event.button === 0) event.preventDefault();
              }}
              onClick={(event) => toggleFocus(event.currentTarget)}
            >
              <Icon name={focused ? "ArrowLeft" : "Maximize2"} />
              {focused && "Back to board"}
            </Button>
            <Button
              data-remove-card
              style={boardOnly}
              size="icon"
              variant="ghost"
              className="relative shrink-0 text-muted-foreground"
              aria-label={`Remove ${label} from canvas`}
              onClick={remove}
            >
              <Icon name="X" />
            </Button>
          </div>
        </header>
        {children}
        <button
          data-card-handle
          style={boardOnly}
          {...handle("Resize", label)}
          className="flex h-5 w-7 shrink-0 cursor-nwse-resize touch-none select-none items-center justify-end self-end rounded-md pr-1 text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <svg
            aria-hidden="true"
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
      </div>
    </article>
  );
}

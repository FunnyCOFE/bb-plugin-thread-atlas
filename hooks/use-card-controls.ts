import {
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type PointerEvent,
} from "react";
import { cardStyle, constrainSize, type CardLayout } from "../lib/card-layout";
import { isImeComposing } from "../lib/ime-keyboard";
import type { Point, Size } from "../lib/viewport";

type Measurement = Point & Size & { zoom: number; minimum?: Size };

export interface CardControls {
  layout: CardLayout;
  measure: () => Measurement;
  change: (layout: CardLayout, drop?: Point) => void;
  gesture: (active: boolean) => void;
  previewMove?: (layout: Point | null, client?: Point) => void;
  previewResize?: (layout: CardLayout | null) => void;
  previewLocal: (layout: CardLayout | null) => void;
}

type Action = "Move" | "Resize";

function adjust(
  action: Action,
  layout: CardLayout,
  size: Measurement,
  dx: number,
  dy: number,
): CardLayout {
  if (action === "Move") return { x: layout.x + dx, y: layout.y + dy };
  return {
    x: size.x,
    y: size.y,
    size: constrainSize(
      { width: size.width + dx, height: size.height + dy },
      size.minimum,
    ),
  };
}

export function useCardControls(
  {
    layout,
    measure,
    change,
    previewMove,
    previewResize,
    previewLocal,
    gesture,
  }: CardControls,
  activate?: () => void,
) {
  const [preview, setPreview] = useState<CardLayout | null>(null);
  const drag = useRef<{
    pointerId: number;
    action: Action;
    target: HTMLButtonElement;
    moved: boolean;
    position: (event: PointerEvent) => CardLayout | null;
  } | null>(null);

  function cancel() {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    gesture(false);
    if (active.action === "Move") previewMove?.(null);
    else previewResize?.(null);
    setPreview(null);
    previewLocal(null);
    if (active.target.hasPointerCapture(active.pointerId)) {
      active.target.releasePointerCapture(active.pointerId);
    }
  }

  function handle(
    action: Action,
    label: string,
  ): ButtonHTMLAttributes<HTMLButtonElement> {
    const hint = `Drag or use arrow keys to ${action.toLowerCase()}. Hold Shift for larger steps. Escape cancels a drag.`;
    return {
      type: "button",
      "aria-label": `${action} ${label}`,
      "aria-description": hint,
      title: hint,
      onPointerDown(event) {
        if (event.button !== 0 || event.isPrimary === false || drag.current)
          return;
        event.preventDefault();
        const { currentTarget: target, pointerId, clientX, clientY } = event;
        const size = measure();
        drag.current = {
          pointerId,
          action,
          target,
          moved: false,
          // Always measure from the grab point, even after hitting a minimum.
          position(next) {
            const dx = (next.clientX - clientX) / size.zoom;
            const dy = (next.clientY - clientY) / size.zoom;
            return dx || dy ? adjust(action, layout, size, dx, dy) : null;
          },
        };
        gesture(true);
        target.focus({ preventScroll: true });
        target.setPointerCapture(pointerId);
      },
      onPointerMove(event) {
        const active = drag.current;
        if (active && active.pointerId === event.pointerId) {
          const next = active.position(event);
          if (next) active.moved = true;
          if (action === "Move" && previewMove) {
            previewMove(next, { x: event.clientX, y: event.clientY });
          } else if (action === "Resize" && previewResize) {
            previewResize(next);
          } else {
            setPreview(next);
            previewLocal(next);
          }
        }
      },
      onPointerUp(event) {
        const active = drag.current;
        if (!active || active.pointerId !== event.pointerId) return;
        const next = active.position(event);
        cancel();
        if (next)
          change(
            next,
            action === "Move"
              ? { x: event.clientX, y: event.clientY }
              : undefined,
          );
        else if (!active.moved) activate?.();
      },
      onLostPointerCapture(event) {
        if (drag.current?.pointerId === event.pointerId) cancel();
      },
      onPointerCancel(event) {
        if (drag.current?.pointerId === event.pointerId) cancel();
      },
      onBlur(event) {
        if (drag.current?.target === event.currentTarget) cancel();
      },
      onKeyDown(event) {
        if (isImeComposing(event)) return;
        if (drag.current && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          cancel();
          return;
        }
        if (drag.current || event.altKey || event.ctrlKey || event.metaKey)
          return;
        const step = event.shiftKey ? 40 : 8;
        const dx =
          event.key === "ArrowLeft"
            ? -step
            : event.key === "ArrowRight"
              ? step
              : 0;
        const dy =
          event.key === "ArrowUp"
            ? -step
            : event.key === "ArrowDown"
              ? step
              : 0;
        if (!dx && !dy) return;
        event.preventDefault();
        event.stopPropagation();
        change(adjust(action, layout, measure(), dx, dy));
      },
    };
  }

  return {
    handle,
    isDragging: () => !!drag.current,
    style: cardStyle({ ...layout, ...preview }),
  };
}

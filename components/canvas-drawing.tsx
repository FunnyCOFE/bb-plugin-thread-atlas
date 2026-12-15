import { useMemo, type Ref } from "react";
import type { Stroke } from "../lib/layout";
import { screenToWorld, type View } from "../lib/viewport";

export function sample(
  stroke: Stroke,
  view: View,
  rect: DOMRect,
  event: PointerEvent,
  final = false,
) {
  const point = screenToWorld(view, {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  });
  // Ignore subpixel jitter and avoid saving long fractional coordinates.
  const x = Math.round(point.x * 100) / 100;
  const y = Math.round(point.y * 100) / 100;
  const last = stroke.at(-1);
  if (last) {
    const distance = Math.hypot(x - last[0], y - last[1]) * view.zoom;
    if (!distance || (!final && distance < 1)) return;
  }
  stroke.push([x, y]);
}

export function CanvasDrawing({
  strokes,
  preview,
  drawing,
  transform,
  zoom,
  erase,
}: {
  strokes: Stroke[];
  preview: Ref<SVGPolylineElement>;
  drawing: boolean;
  transform: string;
  zoom: number;
  erase?: (index: number) => void;
}) {
  const lines = useMemo(() => strokes.map((line) => line.join(" ")), [strokes]);
  return (
    <svg
      aria-hidden
      className="absolute inset-0 size-full text-blue-500"
      style={{ zIndex: 1, pointerEvents: drawing ? "auto" : "none" }}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5 / zoom}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g style={{ transform, pointerEvents: "none" }}>
        {lines.map((points, index) => (
          <g
            key={index}
            className={erase ? "hover:stroke-destructive" : undefined}
          >
            <polyline points={points} />
            {erase && (
              <polyline
                points={points}
                stroke="transparent"
                strokeWidth={14 / zoom}
                style={{ pointerEvents: "stroke", cursor: "pointer" }}
                onClick={() => erase(index)}
              />
            )}
          </g>
        ))}
        <polyline ref={preview} />
      </g>
    </svg>
  );
}

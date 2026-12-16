export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

// Translation is in viewport pixels. Card positions and sizes are in world units.
export interface View extends Point {
  zoom: number;
}

export const initialView: View = { x: 0, y: 0, zoom: 1 };
export const minZoom = 0.1;
export const maxZoom = 4;
export const gap = 16;

export function sameView(a: View, b: View) {
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
}

export function worldToScreen(view: View, point: Point): Point {
  return {
    x: point.x * view.zoom + view.x,
    y: point.y * view.zoom + view.y,
  };
}

export function screenToWorld(view: View, point: Point): Point {
  return {
    x: (point.x - view.x) / view.zoom,
    y: (point.y - view.y) / view.zoom,
  };
}

export function zoomAt(view: View, anchor: Point, requested: number): View {
  // Fit may take us below the manual minimum. Allow gradual zoom back in.
  const zoom = Math.min(
    maxZoom,
    Math.max(Math.min(minZoom, view.zoom), requested),
  );
  if (zoom === view.zoom) return view;
  const fixed = screenToWorld(view, anchor);
  return { x: anchor.x - fixed.x * zoom, y: anchor.y - fixed.y * zoom, zoom };
}

export function fitContents(
  size: Size,
  cards: readonly (Point & Size)[],
): View {
  if (!cards.length || size.width <= 0 || size.height <= 0) return initialView;
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const card of cards) {
    left = Math.min(left, card.x);
    top = Math.min(top, card.y);
    right = Math.max(right, card.x + card.width);
    bottom = Math.max(bottom, card.y + card.height);
  }
  const padding = Math.min(gap, size.width / 4, size.height / 4);
  const zoom = Math.min(
    1,
    (size.width - 2 * padding) / (right - left),
    (size.height - 2 * padding) / (bottom - top),
  );
  return {
    x: (size.width - (left + right) * zoom) / 2,
    y: (size.height - (top + bottom) * zoom) / 2,
    zoom,
  };
}

export function revealCard(view: View, size: Size, card: Point & Size): View {
  const { x, y } = worldToScreen(view, card);
  // Keep the header accessible even when a zoomed card exceeds the viewport.
  function shift(start: number, extent: number, limit: number) {
    const last = Math.max(gap, limit - gap - extent * view.zoom);
    return Math.max(gap, Math.min(start, last)) - start;
  }
  const dx = shift(x, card.width, size.width);
  const dy = shift(y, card.height, size.height);
  return dx || dy ? { x: view.x + dx, y: view.y + dy, zoom: view.zoom } : view;
}

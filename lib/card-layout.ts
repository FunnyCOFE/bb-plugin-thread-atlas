import {
  gap,
  screenToWorld,
  worldToScreen,
  type Point,
  type Size,
  type View,
} from "./viewport";

// Cards follow the available space until the user sizes them explicitly.
export interface CardLayout extends Point {
  size?: Size;
}

const minimum = { width: 300, height: 360 };
const preferred = { width: 368, height: 600 };

export function constrainSize({ width, height }: Size, min = minimum): Size {
  return {
    width: Math.max(min.width, width),
    height: Math.max(min.height, height),
  };
}

export function cardStyle({ x, y, size }: CardLayout) {
  return {
    left: x,
    top: y,
    ...(size ?? {
      ...preferred,
      minWidth: minimum.width,
      minHeight: minimum.height,
      maxWidth: `calc(100% - ${2 * gap}px)`,
      maxHeight: `calc(100% - ${2 * gap}px)`,
    }),
  };
}

export function cardBounds(card: CardLayout, viewport: Size): Point & Size {
  const size =
    card.size ??
    constrainSize({
      width: Math.min(preferred.width, viewport.width - 2 * gap),
      height: Math.min(preferred.height, viewport.height - 2 * gap),
    });
  return { x: card.x, y: card.y, ...size };
}

export function intersectsViewport(
  card: Point & Size,
  viewport: Size,
  view: View,
) {
  if (viewport.width <= 0 || viewport.height <= 0) return false;
  const { x, y } = worldToScreen(view, card);
  return (
    x < viewport.width &&
    y < viewport.height &&
    x + card.width * view.zoom > 0 &&
    y + card.height * view.zoom > 0
  );
}

export function minChatZoom({ width, height }: Size) {
  const fit = Math.max(minimum.width / width, minimum.height / height);
  return Math.max(0.3, Math.min(0.45, fit));
}

// Counter the canvas transform inside the card without changing its world
// bounds. Keep enough layout space for BB's composer, even on narrow cards.
export function cardPresentation(size: Size, zoom: number) {
  const { width, height } = size;
  const overview = zoom < minChatZoom(size);
  if (!overview) {
    const room = Math.min(width / minimum.width, height / minimum.height);
    return { overview, cardZoom: Math.max(1, Math.min(1 / zoom, room)) };
  }

  // Give the controls at most one sixth of the height. The summary can
  // stay at screen size until even two lines and a status no longer fit.
  const cardZoom = Math.min(0.75 / zoom, width / 210, height / 400);
  const summaryZoom = Math.min(1 / zoom, width / 68, height / 88);
  return { overview, cardZoom, summaryZoom: summaryZoom / cardZoom };
}

export function freePosition(
  view: View,
  size: Size,
  cards: readonly CardLayout[],
  cardSize?: Size,
): Point {
  const start = screenToWorld(view, { x: gap, y: gap });
  const card = cardSize ?? cardBounds(start, size);
  const others = cards.map((other) => cardBounds(other, size));
  const room = (size.width - 2 * gap) / view.zoom;
  const lastX = start.x + Math.max(0, room - card.width);
  // Jump to actual card edges so resizing doesn't waste a whole grid column.
  let y = start.y;
  for (;;) {
    let nextRow = Infinity;
    let x = start.x;
    while (x <= lastX) {
      const hit = others.find(
        (other) =>
          other.x < x + card.width + gap &&
          other.x + other.width + gap > x &&
          other.y < y + card.height + gap &&
          other.y + other.height + gap > y,
      );
      if (!hit) return { x, y };
      x = hit.x + hit.width + gap;
      nextRow = Math.min(nextRow, hit.y + hit.height + gap);
    }
    y = nextRow;
  }
}

import type { Layout, Stroke } from "./layout";
import { cardBounds, type CardLayout } from "./card-layout";
import { fitContents, gap, minZoom, type Point, type Size } from "./viewport";

interface Member {
  id: string;
  parentId?: string;
}

// A parent-first walk also detects cycles and dangling links: neither is
// reachable from a root. Keep the saved format flat even for very deep trees.
export function groupOrder<T extends Member>(groups: T[]) {
  const children = new Map<string | undefined, T[]>();
  for (const group of groups) {
    const siblings = children.get(group.parentId) ?? [];
    siblings.push(group);
    children.set(group.parentId, siblings);
  }
  const order = [...(children.get(undefined) ?? [])];
  for (const group of order) {
    for (const child of children.get(group.id) ?? []) order.push(child);
  }
  return order.length === groups.length ? order : null;
}

export type CanvasGroup = NonNullable<Layout["groups"]>[number];
export type Card = Layout["cards"][number] & { z: number };
export interface Board {
  cards: Card[];
  groups: CanvasGroup[];
}

export function isNote(
  item: Card | CanvasGroup,
): item is Extract<Card, { kind: "note" }> {
  return "kind" in item && item.kind === "note";
}

export function isTask(
  item: Card | CanvasGroup,
): item is Extract<Card, { kind: "task" }> {
  return "kind" in item && item.kind === "task";
}

type Bounds = Point & Size;
export const emptyGroup = { width: 336, height: 144 };
const header = 52;

// Reserve space above each group for its header without moving its contents
// or writing zoom-dependent offsets back into the saved anchors.
export function groupHeaderZoom(zoom: number) {
  return Math.max(1, 0.9 / Math.max(minZoom, zoom));
}

export function frameBounds(
  { cards, groups }: Board,
  viewport: Size,
  zoom = 1,
) {
  const top = Math.max(header, 44 * groupHeaderZoom(zoom));
  const frames = new Map<string, Bounds>();
  const ordered = groupOrder(groups)!;
  for (const { id, x, y, size = emptyGroup } of ordered) {
    const extra = top - header;
    frames.set(id, {
      x,
      y: y - extra,
      width: size.width,
      height: size.height + extra,
    });
  }

  // Include the saved anchor so empty groups keep a drop area. Expand around
  // content without changing the position of any other card or group.
  function include(parentId: string, child: Bounds) {
    const frame = frames.get(parentId)!;
    const right = Math.max(frame.x + frame.width, child.x + child.width + gap);
    const bottom = Math.max(
      frame.y + frame.height,
      child.y + child.height + gap,
    );
    frame.x = Math.min(frame.x, child.x - gap);
    frame.y = Math.min(frame.y, child.y - top);
    frame.width = right - frame.x;
    frame.height = bottom - frame.y;
  }
  for (const card of cards) {
    if (card.parentId) include(card.parentId, cardBounds(card, viewport));
  }
  for (let i = ordered.length - 1; i >= 0; i--) {
    const { id, parentId } = ordered[i];
    if (parentId) include(parentId, frames.get(id)!);
  }
  return frames;
}

export function setGroupSize(
  board: Board,
  id: string,
  layout?: CardLayout,
): Board {
  return {
    cards: board.cards,
    groups: board.groups.map((group) => {
      if (group.id !== id) return group;
      if (layout) return { ...group, ...layout };
      const { size, ...auto } = group;
      return auto;
    }),
  };
}

// Reserve the whole frame, including any expansion to the left or above the
// original anchor. Measure at 100% so zoom-dependent headers stay temporary.
export function measureGroup(board: Board, group: CanvasGroup, viewport: Size) {
  const auto = group.size ? setGroupSize(board, group.id) : board;
  const { x, y, width, height } = frameBounds(auto, viewport).get(group.id)!;
  const minimum = {
    width: Math.max(emptyGroup.width, width),
    height: Math.max(emptyGroup.height, height),
  };
  const size = group.size ?? emptyGroup;
  return {
    x,
    y,
    width: Math.max(minimum.width, size.width + (group.x - x)),
    height: Math.max(minimum.height, size.height + (group.y - y)),
    minimum,
  };
}

export function fitBoard(
  board: Board,
  viewport: Size,
  targetId?: string,
  strokes: Stroke[] = [],
) {
  const cards = board.cards
    .filter((card) => !targetId || card.id === targetId)
    .map((card) => cardBounds(card, viewport));
  if (!targetId) {
    for (const stroke of strokes) {
      let left = Infinity,
        top = Infinity,
        right = -Infinity,
        bottom = -Infinity;
      for (const [x, y] of stroke) {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
      cards.push({
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      });
    }
  }
  if (!board.groups.length || (targetId && cards.length))
    return fitContents(viewport, cards);

  // Fit can enlarge several nested headers. Measure them at the proposed zoom.
  function fitAt(zoom: number) {
    const frames = frameBounds(board, viewport, zoom);
    // Each frame already encloses every descendant, including empty groups.
    return fitContents(
      viewport,
      targetId ? [frames.get(targetId)!] : [...cards, ...frames.values()],
    );
  }
  const first = fitAt(1);
  const next = fitAt(first.zoom);
  if (next.zoom === first.zoom) return next;
  if (next.zoom <= minZoom) return fitAt(minZoom);

  // Screen extents grow monotonically with zoom. Bisect when the headers
  // affect the fit, so deep groups stay centered even on short viewports.
  let low = minZoom;
  let high = next.zoom;
  while ((high - low) * viewport.height > 0.01 * low) {
    const zoom = (low + high) / 2;
    if (fitAt(zoom).zoom >= zoom) low = zoom;
    else high = zoom;
  }
  return fitAt(high);
}

export function targetAt(
  frames: Map<string, Bounds>,
  point: Point,
  moving?: string,
) {
  // Frames are painted in parent-first order. The topmost hit wins.
  let target: string | undefined;
  for (const [id, { x, y, width, height }] of frames) {
    if (
      id !== moving &&
      point.x >= x &&
      point.x <= x + width &&
      point.y >= y &&
      point.y <= y + height
    )
      target = id;
  }
  return target;
}

function reparent<T extends Member>(item: T, parentId?: string) {
  const next = { ...item };
  if (parentId) next.parentId = parentId;
  else delete next.parentId;
  return next;
}

export function subtree({ groups, cards }: Board, id: string) {
  const ids = new Set([id]);
  if (!groups.some((group) => group.id === id)) return ids;
  for (const item of [...groupOrder(groups)!, ...cards]) {
    if (item.parentId && ids.has(item.parentId)) ids.add(item.id);
  }
  return ids;
}

export interface Movement {
  id: string;
  moving: Set<string>;
  delta: Point;
  parentId?: string;
}

export function translate<T extends Point>(item: T, delta: Point): T {
  return { ...item, x: item.x + delta.x, y: item.y + delta.y };
}

export function move(
  board: Board,
  { id, moving, delta, parentId }: Movement,
): Board {
  if (parentId && moving.has(parentId)) return board;
  function apply<T extends Member & Point>(item: T) {
    if (!moving.has(item.id)) return item;
    const next = translate(item, delta);
    return item.id === id ? reparent(next, parentId) : next;
  }
  return { cards: board.cards.map(apply), groups: board.groups.map(apply) };
}

export function ungroup(board: Board, group: CanvasGroup): Board {
  function promote<T extends Member>(item: T) {
    return item.parentId === group.id ? reparent(item, group.parentId) : item;
  }
  return {
    cards: board.cards.map(promote),
    groups: board.groups.filter(({ id }) => id !== group.id).map(promote),
  };
}

export function createFrame(
  board: Board,
  frames: Map<string, Bounds>,
  viewport: Size,
  group: CanvasGroup,
  selection: Set<string>,
): Board {
  const { groups, cards } = board;
  const members = [...groups, ...cards];
  const bounds = (item: Card | CanvasGroup) =>
    "z" in item ? cardBounds(item, viewport) : frames.get(item.id)!;

  if (selection.size) {
    // When both an ancestor and a descendant are selected, keep their link.
    const parents = new Map(groups.map((g) => [g.id, g.parentId]));
    const roots = new Set<string>();
    let x = Infinity;
    let y = Infinity;
    let commonParent: string | undefined;
    for (const item of members) {
      if (!selection.has(item.id)) continue;
      const ancestors = new Set<string>();
      let parent = item.parentId;
      while (parent && !selection.has(parent)) {
        ancestors.add(parent);
        parent = parents.get(parent);
      }
      if (parent) continue;
      if (!roots.size) commonParent = item.parentId;
      while (commonParent && !ancestors.has(commonParent))
        commonParent = parents.get(commonParent);
      roots.add(item.id);
      const child = bounds(item);
      x = Math.min(x, child.x - gap);
      y = Math.min(y, child.y - header);
    }
    function wrap<T extends Member>(item: T) {
      return roots.has(item.id) ? reparent(item, group.id) : item;
    }
    return {
      cards: cards.map(wrap),
      groups: [...groups.map(wrap), reparent({ ...group, x, y }, commonParent)],
    };
  }

  if (group.parentId) {
    const parent = frames.get(group.parentId)!;
    let x = parent.x + gap;
    for (const item of members) {
      if (item.parentId !== group.parentId) continue;
      const child = bounds(item);
      x = Math.max(x, child.x + child.width + gap);
    }
    group = { ...group, x, y: parent.y + header };
  }
  return { cards, groups: [...groups, group] };
}

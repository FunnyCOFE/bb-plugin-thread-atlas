import { z } from "zod";
import { maxZoom } from "./viewport";
import { emptyGroup, groupOrder } from "./group-layout";

const coordinate = z
  .number()
  .min(-Number.MAX_SAFE_INTEGER)
  .max(Number.MAX_SAFE_INTEGER);
// Keep samples compact within the per-canvas KV budget.
const stroke = z.array(z.tuple([coordinate, coordinate])).min(2);
export type Stroke = z.infer<typeof stroke>;
export const name = z.string().trim().min(1).max(120);
const itemId = z.string().min(1).max(256).regex(/^\S+$/);
const item = z.strictObject({
  id: itemId,
  parentId: itemId.optional(),
  x: coordinate,
  y: coordinate,
});
export const threadCard = item.extend({
  size: z
    .strictObject({
      width: coordinate.min(300),
      height: coordinate.min(360),
    })
    .optional(),
});
const canvasGroup = item.extend({
  name,
  size: z
    .strictObject({
      width: coordinate.min(emptyGroup.width),
      height: coordinate.min(emptyGroup.height),
    })
    .optional(),
});
// Only explicitly tagged notes can carry text. Existing thread references
// keep their original shape and reject any extra fields.
const noteCard = threadCard.extend({
  id: z.string().regex(/^note_[0-9a-f-]{36}$/),
  kind: z.literal("note"),
  text: z.string(),
});
// Task keys are stable links, including after a move to another tracker.
export const taskKey = z.string().regex(/^[A-Z][A-Z0-9]{0,9}-[1-9]\d{0,15}$/);
const taskCard = threadCard.extend({
  id: taskKey,
  kind: z.literal("task"),
});
export const layout = z
  .strictObject({
    // Back to front, with no thread content or cached project metadata.
    cards: z.array(z.union([threadCard, noteCard, taskCard])),
    groups: z.array(canvasGroup).optional(),
    strokes: z.array(stroke).optional(),
    view: z.strictObject({
      x: coordinate,
      y: coordinate,
      zoom: z.number().positive().max(maxZoom),
    }),
  })
  .refine(({ cards, groups = [] }) => {
    const ids = new Set(groups.map(({ id }) => id));
    if (ids.size !== groups.length || !groupOrder(groups)) return false;
    for (const card of cards) {
      if (card.parentId && !ids.has(card.parentId)) return false;
    }
    for (const card of cards) ids.add(card.id);
    return ids.size === groups.length + cards.length;
  }, "Invalid canvas hierarchy");

export type Layout = z.infer<typeof layout>;

// Normalize field order for both creation replays and save recovery.
// The view can change independently of the content revision.
export function layoutContent(value: Layout) {
  const { view, ...items } = layout.parse(value);
  return JSON.stringify(items);
}

export const identity = z.strictObject({
  id: z.string().regex(/^group_[0-9a-f-]{36}$/),
});
export const info = identity.extend({ name });
export const revision = z.int().nonnegative();
export const group = info.extend({ version: z.literal(1), revision, layout });

// Keep the scope outside the persisted record. It binds tab-local drafts to
// the same BB caller even when the board was deleted on another device.
export const openedGroup = z.strictObject({
  scope: z.string().min(1),
  record: group.nullable(),
});

export const maxGroupBytes = 256 * 1024;
export function exceedsCapacity(record: z.infer<typeof group>) {
  return (
    new TextEncoder().encode(JSON.stringify(record)).length > maxGroupBytes
  );
}

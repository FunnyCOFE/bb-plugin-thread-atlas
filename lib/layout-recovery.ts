import { z } from "zod";
import { identity, layout, revision } from "./layout";
import type { Group } from "../server";

// Only unfinished saves need a tab-local checkpoint. Read it only after
// getGroup has confirmed access to this board and validated the stored record.
const checkpoint = identity.extend({
  version: z.literal(1),
  revision,
  latest: layout,
  submitted: layout.optional(),
  status: z.enum(["saving", "error", "conflict"]),
});
type Checkpoint = z.infer<typeof checkpoint>;
const fallback = new Map<string, Checkpoint>();
const key = (id: string) => `thread-atlas:unsaved:${id}`;

export function remember(value: Checkpoint) {
  const parsed = checkpoint.safeParse(value);
  if (!parsed.success) return;
  try {
    window.sessionStorage.setItem(key(value.id), JSON.stringify(parsed.data));
    fallback.delete(value.id);
  } catch {
    // Board switches still work when the browser denies session storage.
    fallback.set(value.id, parsed.data);
  }
}

export function forget(id: string) {
  fallback.delete(id);
  try {
    window.sessionStorage.removeItem(key(id));
  } catch {
    // Plugin storage remains available independently.
  }
}

export function recover(group: Group) {
  const { id } = group;
  let draft = fallback.get(id);
  if (!draft) {
    try {
      const raw = window.sessionStorage.getItem(key(id));
      if (!raw) return;
      draft = checkpoint.parse(JSON.parse(raw));
    } catch {
      return;
    }
  }
  if (draft.id !== id) return;
  // Both sides are normalized by the same strict layout schema. A reload
  // can land between the server committing a write and our receiving its ACK.
  const saved = JSON.stringify(group.layout);
  if (saved === JSON.stringify(draft.latest)) return;
  const current =
    group.revision === draft.revision ||
    (group.revision === draft.revision + 1 &&
      saved === JSON.stringify(draft.submitted));
  return {
    latest: draft.latest,
    status: current ? draft.status : ("conflict" as const),
  };
}

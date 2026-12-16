import { useLayoutEffect, useState } from "react";
import { trackBackup, watchEditor } from "../lib/draft-guard";
import { constrainSize } from "../lib/card-layout";
import { layout, threadCard, type Layout } from "../lib/layout";
import { initialView, sameView, type View } from "../lib/viewport";

// Legacy project links never write to BB. Keep failed writes alive across
// route changes within this plugin runtime, isolated by plugin and project.
type Draft = { latest: Layout; unreadBase: boolean; original?: string };
const drafts = new Map<string, Draft>();

function decode(raw: string): Layout {
  const data = JSON.parse(raw);
  if (!Array.isArray(data)) return layout.parse(data);

  // The old flat format allowed extra fields and undersized cards. Validate
  // each migrated reference before it can enter a strict layout snapshot.
  const cards = new Map<string, Layout["cards"][number]>();
  for (const item of data) {
    if (!item) continue;
    const { id, x, y, size } = item;
    const parsed = threadCard.safeParse({ id, x, y });
    if (!parsed.success) continue;
    if (Number.isFinite(size?.width) && Number.isFinite(size?.height)) {
      const result = threadCard.shape.size.safeParse(constrainSize(size));
      if (result.success) parsed.data.size = result.data;
    }
    cards.set(id, parsed.data);
  }
  return { cards: [...cards.values()], view: initialView };
}

function open(key: string) {
  const pending = drafts.get(key);
  if (pending)
    return {
      initial: pending.latest,
      unreadBase: pending.unreadBase,
      original: pending.original,
    };
  let raw: string;
  try {
    raw = window.sessionStorage.getItem(key) ?? "[]";
  } catch {
    return { initial: { cards: [], view: initialView }, unreadBase: true };
  }
  try {
    return { initial: decode(raw), unreadBase: false };
  } catch {
    return { invalid: raw };
  }
}

function flat(layout: Layout) {
  return (
    sameView(layout.view, initialView) &&
    !layout.groups?.length &&
    !layout.strokes?.length &&
    !layout.cards.some((card) => "kind" in card)
  );
}

function clear(key: string) {
  drafts.delete(key);
  trackBackup(key);
}

function retain(key: string, id: string, draft: Draft) {
  drafts.set(key, draft);
  trackBackup(key, { id, retry: () => persist(key, id, draft) });
  return false;
}

function persist(
  key: string,
  id: string,
  draft: Draft,
  choice?: "replace" | "restore",
) {
  try {
    if (draft.unreadBase) {
      const stored = window.sessionStorage.getItem(key);
      // A choice applies only to the exact original presented for review.
      if (stored !== null && (!choice || stored !== draft.original)) {
        draft.original = stored;
        return retain(key, id, draft);
      }
      if (stored !== null && choice === "restore") {
        clear(key);
        return true;
      }
      if (stored === null) {
        draft.unreadBase = false;
        draft.original = undefined;
      }
    }
    const next = draft.latest;
    window.sessionStorage.setItem(
      key,
      JSON.stringify(flat(next) ? next.cards : next),
    );
    draft.unreadBase = false;
    draft.original = undefined;
    clear(key);
    return true;
  } catch {
    return retain(key, id, draft);
  }
}

export function useLegacyLayout(pluginId: string, id?: string) {
  const key = id && `${pluginId}:cards:${id}`;
  const [opened] = useState(() => (key ? open(key) : undefined));
  const [unread, setUnread] = useState(opened?.unreadBase);
  const [original, setOriginal] = useState(opened?.original);
  const [changed, setChanged] = useState(false);
  const [memoryOnly, setMemoryOnly] = useState(() => !!key && drafts.has(key));
  const [storage] = useState(() => {
    if (!key || !id || !opened?.initial) return;
    const draft: Draft = {
      latest: opened.initial,
      unreadBase: opened.unreadBase,
      original: opened.original,
    };
    const write = (choice?: "replace" | "restore") => {
      const before = draft.original;
      const saved = persist(key, id, draft, choice);
      if (before !== undefined && before !== draft.original) setChanged(!saved);
      setUnread(draft.unreadBase);
      setOriginal(draft.original);
      setMemoryOnly(!saved);
      return saved;
    };
    const save = (next: Layout) => {
      draft.latest = next;
      return write();
    };
    return {
      initial: draft.latest,
      current: () => draft.latest,
      save,
      saveView(view: View) {
        save({ ...draft.latest, view });
      },
      checkpoint: () => !drafts.has(key) || write(),
      replace: () => write("replace"),
      restore: () => write("restore"),
    };
  });

  useLayoutEffect(() => {
    if (key && storage && memoryOnly)
      return watchEditor(key, storage.checkpoint);
  }, [key, storage, memoryOnly]);

  return {
    ...storage,
    memoryOnly,
    invalid: opened?.invalid,
    unread,
    original,
    changed,
  };
}

import { useLayoutEffect, useState } from "react";
import { isNote, isTask, type Board } from "../lib/group-layout";
import type { Layout } from "../lib/layout";

interface History {
  past: Board[];
  present: Board;
  future: Board[];
}

// Navigating through the group picker unmounts the board. Keep the stacks
// in this tab's plugin runtime, outside the persisted layout and save queue.
const histories = new Map<string, History>();
const limit = 100;

export function forgetHistory(id: string) {
  histories.delete(id);
}

// The saved array is in stacking order, while the mounted board preserves
// DOM order for live chats. Never apply old edits over an external change.
function matches(board: Board, loaded: Board) {
  return (
    board.cards.length === loaded.cards.length &&
    board.groups.length === loaded.groups.length &&
    board.cards.every((card) => {
      const other = loaded.cards[card.z];
      return (
        card.id === other.id &&
        card.parentId === other.parentId &&
        card.x === other.x &&
        card.y === other.y &&
        card.size?.width === other.size?.width &&
        card.size?.height === other.size?.height &&
        isTask(card) === isTask(other) &&
        (isNote(card)
          ? isNote(other) && card.text === other.text
          : !isNote(other))
      );
    }) &&
    board.groups.every((group, i) => {
      const other = loaded.groups[i];
      return (
        group.id === other.id &&
        group.parentId === other.parentId &&
        group.x === other.x &&
        group.y === other.y &&
        group.size?.width === other.size?.width &&
        group.size?.height === other.size?.height &&
        group.name === other.name
      );
    })
  );
}

// Text edits belong to the editor. Carry them through layout changes while
// retaining the last text of a deleted note for undo.
function restore(target: Board, current: Board): Board {
  const notes = new Map(
    current.cards.filter(isNote).map((c) => [c.id, c.text]),
  );
  if (!notes.size) return target;
  return {
    groups: target.groups,
    cards: target.cards.map((card) =>
      isNote(card) ? { ...card, text: notes.get(card.id) ?? card.text } : card,
    ),
  };
}

export function useBoardHistory(
  id: string,
  initial: Layout | undefined,
  persist: (board: Board) => void,
) {
  const [history, setHistory] = useState<History>(() => {
    const present = {
      cards: (initial?.cards ?? []).map((card, z) => ({ ...card, z })),
      groups: initial?.groups ?? [],
    };
    const cached = histories.get(id);
    return cached && matches(cached.present, present)
      ? cached
      : { past: [], present, future: [] };
  });
  useLayoutEffect(() => {
    if (history.past.length || history.future.length)
      histories.set(id, history);
    else forgetHistory(id);
  }, [id, history]);

  const { past, present, future } = history;
  function apply(next: History) {
    setHistory(next);
    persist(next.present);
  }

  return {
    board: present,
    edit(next: Board) {
      apply({
        past: [...past, present].slice(-limit),
        present: next,
        future: [],
      });
    },
    editText(next: Board) {
      apply({ ...history, present: next });
    },
    undo: past.length
      ? () =>
          apply({
            past: past.slice(0, -1),
            present: restore(past.at(-1)!, present),
            future: [...future, present],
          })
      : undefined,
    redo: future.length
      ? () =>
          apply({
            past: [...past, present],
            present: restore(future.at(-1)!, present),
            future: future.slice(0, -1),
          })
      : undefined,
  };
}

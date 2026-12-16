import { useSyncExternalStore } from "react";

type Backup = () => boolean;
type Pending = {
  key: string;
  id: string;
  scope?: string;
  cleanup?: boolean;
  retry: Backup;
};

// Mounted editors may have newer, debounced changes. Once detached, retain
// only the failed snapshot and its storage retry, never the React component.
const editors = new Map<string, Backup>();
const pending = new Map<string, Pending>();
const listeners = new Set<() => void>();
let snapshot: Pending[] = [];
let watching = false;

function flush() {
  const backups = new Map(
    [...pending].map(([key, draft]) => [key, draft.retry]),
  );
  for (const [key, save] of editors) backups.set(key, save);
  let safe = true;
  for (const save of backups.values()) if (!save()) safe = false;
  return safe;
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (!flush()) {
    event.preventDefault();
    event.returnValue = true;
  }
}

function updateGuard() {
  const needed = editors.size + pending.size > 0;
  if (watching === needed) return;
  watching = needed;
  if (watching) {
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("pagehide", flush);
  } else {
    window.removeEventListener("beforeunload", beforeUnload);
    window.removeEventListener("pagehide", flush);
  }
}

export function watchEditor(key: string, save: Backup) {
  editors.set(key, save);
  updateGuard();
  return () => {
    if (editors.get(key) === save) editors.delete(key);
    updateGuard();
  };
}

export function trackBackup(key: string, draft?: Omit<Pending, "key">) {
  if (draft) pending.set(key, { key, ...draft });
  else if (!pending.delete(key)) return;
  snapshot = [...pending.values()];
  updateGuard();
  for (const notify of listeners) notify();
}

export function retryBackup(key: string) {
  (editors.get(key) ?? pending.get(key)?.retry)?.();
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

export function usePendingBackups() {
  return useSyncExternalStore(subscribe, () => snapshot);
}

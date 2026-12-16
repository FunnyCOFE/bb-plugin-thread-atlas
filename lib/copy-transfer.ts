import { layoutContent, type Layout } from "./layout";
import type { NamedBackup } from "./named-backup";
import { sameView } from "./viewport";

// Navigation can remount the plugin panel. Keep only the most recent handoff.
// Losing this transient reference leaves the source checkpoint intact.
type Transfer = {
  destination: string;
  source: string;
  backup: NamedBackup;
  editor: symbol;
  layout: Layout;
};
let pending: Transfer | undefined;

export function stageCopy(
  destination: string,
  source: string,
  backup: NamedBackup,
  layout: Layout,
) {
  const editor = backup.owner;
  if (!editor) throw new Error("Missing source draft");
  pending = { destination, source, backup, editor, layout };
}

export function pendingCopy(id: string) {
  return pending?.destination === id ? pending : undefined;
}

export function matchesCopy(copy: Transfer, layout: Layout | undefined) {
  return !!layout && layoutContent(copy.layout) === layoutContent(layout);
}

// Only the mounted destination can acknowledge the handoff. A different
// checkpoint or an edit on the way out belongs to the source editor.
export function finishCopy(copy: Transfer, confirmed: boolean) {
  if (pending !== copy) return;
  pending = undefined;
  const draft = copy.backup.draft;
  if (
    confirmed &&
    draft &&
    sameView(copy.layout.view, draft.latest.view) &&
    matchesCopy(copy, draft.latest)
  )
    copy.backup.forget(copy.editor);
}

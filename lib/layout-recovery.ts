import { layoutContent, openedGroup, type Layout } from "./layout";
import {
  maxFingerprints,
  type Checkpoint,
  type Fingerprint,
  type NamedBackup,
} from "./named-backup";
import { sameView, type View } from "./viewport";
import type { Group } from "../server";

type BoardRecord = Group & {
  scope: string;
  backup: NamedBackup;
  missing?: boolean;
};

type Recovery = {
  latest: Layout;
  status: Checkpoint["status"];
  stale?: boolean;
  cancellationUnknown?: boolean;
  writer?: string;
  cancelBeforeSave?: boolean;
  attempts?: Submissions;
};

export type OpenBoard = BoardRecord & {
  recovery?: Recovery;
};

function missingBoard(
  id: string,
  scope: string,
  backup: NamedBackup,
): BoardRecord | null {
  const draft = backup.draft;
  if (!draft || draft.scope !== scope) return null;
  return {
    id,
    scope,
    backup,
    missing: true,
    name: "Recovered board",
    version: 1,
    revision: draft.revision,
    layout: draft.latest,
  };
}

// A synchronous pagehide checkpoint needs the in-flight request immediately.
// Compact it only when another request is about to replace it.
export type Submissions = { submitted: Layout; fingerprints: Fingerprint[] };

async function digest(content: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(content),
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function compact({ submitted, fingerprints }: Submissions) {
  const hash = await digest(layoutContent(submitted));
  const others = fingerprints.filter(
    (item) => item.digest !== hash || !sameView(item.view, submitted.view),
  );
  return [{ digest: hash, view: submitted.view }, ...others].slice(
    0,
    maxFingerprints,
  );
}

// Content identifies a possible winner only at the exact next revision.
// If several submissions had identical content, prefer the one whose
// view actually arrived. A later pan by a different editor is also valid.
export async function reconcile(
  record: Group,
  revision: number,
  attempts: Submissions,
) {
  if (record.revision === revision) return "base" as const;
  if (record.revision !== revision + 1) return "conflict" as const;
  const actual = layoutContent(record.layout);
  const { submitted, fingerprints } = attempts;
  let match = layoutContent(submitted) === actual ? submitted.view : undefined;
  if (fingerprints.length && (!match || !sameView(match, record.layout.view))) {
    const hash = await digest(actual);
    for (const item of fingerprints) {
      if (item.digest !== hash) continue;
      if (sameView(item.view, record.layout.view)) return item.view;
      match ??= item.view;
    }
  }
  return match ?? ("conflict" as const);
}

// Restore array sharing after parsing so continuing navigation only writes a view.
export function remaining(record: Group, latest: Layout, acknowledged?: View) {
  if (layoutContent(record.layout) !== layoutContent(latest)) return latest;
  if (
    sameView(latest.view, record.layout.view) ||
    (acknowledged && sameView(latest.view, acknowledged))
  )
    return;
  return { ...record.layout, view: latest.view };
}

// A timed-out view can land after the initial read, even when the draft
// already matches that read. Resolve it before deciding to clear the draft.
// Content submissions use reconciliation instead. Stale backups stay paused.
export async function openBoard(
  id: string,
  scope: string,
  backup: NamedBackup,
  record: Group | null,
  cancel: (request: {
    id: string;
    revision: number;
    writer: string;
  }) => Promise<unknown>,
): Promise<OpenBoard | null> {
  const draft = backup.draft;
  if (
    draft?.generation &&
    record?.revision === draft.revision &&
    !draft.stale &&
    !draft.submitted &&
    (draft.viewOnly || draft.status === "error" || draft.status === "saving")
  ) {
    let response: unknown;
    try {
      response = await cancel({
        id,
        revision: draft.revision,
        writer: draft.generation,
      });
    } catch {
      // We can still show and export a scoped draft. Keep a pending reset
      // even if its coordinates happen to match the first read.
      return {
        ...record,
        scope,
        backup,
        recovery: {
          latest: remaining(record, draft.latest) ?? record.layout,
          status: "error",
          stale: false,
          writer: draft.generation,
          cancelBeforeSave: true,
        },
      };
    }
    const fresh = openedGroup.parse(response);
    if (fresh.scope !== scope || (fresh.record && fresh.record.id !== id))
      throw new Error("Wrong group");
    record = fresh.record;
  }
  const board = record
    ? { ...record, scope, backup }
    : missingBoard(id, scope, backup);
  return board && { ...board, recovery: await recover(board) };
}

async function recover(group: BoardRecord): Promise<Recovery | undefined> {
  const draft = group.backup.draft;
  if (!draft) return;
  if (group.missing)
    return {
      latest: group.layout,
      status: "missing" as const,
      stale: draft.stale,
    };
  // A stale snapshot must never replay. Its writer can still reach the
  // original revision, so keep it for cancellation until that revision moves.
  const writer =
    group.revision === draft.revision ? draft.generation : undefined;
  if (draft.stale)
    return {
      latest: draft.latest,
      status: "conflict" as const,
      stale: true,
      cancellationUnknown: group.revision === draft.revision && !writer,
      writer,
      cancelBeforeSave: !!writer,
    };
  let attempts: Submissions | undefined;
  if (draft.submitted) {
    let fingerprints = draft.fingerprints ?? [];
    for (const submitted of [...(draft.earlier ?? [])].reverse())
      fingerprints = await compact({ submitted, fingerprints });
    attempts = { submitted: draft.submitted, fingerprints };
  }
  const result = attempts
    ? await reconcile(group, draft.revision, attempts)
    : group.revision === draft.revision
      ? "base"
      : "conflict";
  // A revert to the base still matters while a submission is unresolved.
  if (result === "base" && attempts)
    return {
      latest: draft.latest,
      attempts,
      writer,
      status: draft.status,
      stale: false,
    };
  if (result === "conflict") {
    if (draft.viewOnly || !remaining(group, draft.latest)) return;
    return { latest: draft.latest, status: "conflict" as const, stale: false };
  }
  const latest = remaining(
    group,
    draft.latest,
    result === "base" ? undefined : result,
  );
  if (latest) return { latest, status: draft.status, stale: false };
}

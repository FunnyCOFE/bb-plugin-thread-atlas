import { z } from "zod";
import { trackBackup } from "./draft-guard";
import { identity, layout, revision } from "./layout";

// Bound retry metadata independently of board size. An unrecognized
// successor always goes to conflict review.
export const maxFingerprints = 256;
const fingerprint = z.strictObject({
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  view: layout.shape.view,
});
export type Fingerprint = z.infer<typeof fingerprint>;
const checkpoint = identity.extend({
  // Older checkpoints without a scope may only resume against a live record.
  scope: z.string().optional(),
  version: z.literal(1),
  // Keep the version-1 field name for older readers. Only a potentially
  // outstanding batch needs a durable writer ID. Editor ownership is local.
  generation: z.uuid().optional().catch(undefined),
  stale: z.boolean().optional(),
  viewOnly: z.boolean().optional(),
  revision,
  latest: layout,
  submitted: layout.optional(),
  fingerprints: z.array(fingerprint).max(maxFingerprints).optional(),
  // Read checkpoints that retained up to two older full layouts.
  earlier: z.array(layout).max(2).optional(),
  status: z.enum(["saving", "error", "conflict", "capacity", "missing"]),
});
export type Checkpoint = z.infer<typeof checkpoint>;

// A retry can acquire a new writer after the tab fills up. Reserve enough
// space to replace the changing fields with a stale checkpoint at any
// revision. JSON whitespace keeps strict v1 readers compatible and never
// looks like an outstanding request. The layout itself is serialized once.
const staleMetadataSize = JSON.stringify({
  generation: "0".repeat(36),
  revision: Number.MAX_SAFE_INTEGER,
  stale: true,
  status: "conflict",
}).length;

function encode(draft: Checkpoint, editorStatus = draft.status) {
  const raw = JSON.stringify(draft);
  // Dropping a submitted layout already frees more than the reserve.
  if (draft.submitted) return raw;
  const { generation, revision, stale, status, viewOnly } = draft;
  // These drafts cannot retry against the source. Without a pending writer
  // the entire slot is available for the user's text.
  if (!generation && (editorStatus === "conflict" || editorStatus === "missing"))
    return raw;
  const size = JSON.stringify({
    generation,
    revision,
    stale,
    status,
    viewOnly,
  }).length;
  return raw.padEnd(raw.length + staleMetadataSize - size);
}

const history = checkpoint
  .pick({ scope: true, generation: true, revision: true, fingerprints: true })
  .required();

// Keep failed writes and removals alive across route changes. A pending
// removal must never be treated as an outstanding write.
const pending = new Map<string, NamedBackup>();
const storageKey = (id: string) => "thread-atlas:unsaved:" + id;
const historyKey = (id: string) => "thread-atlas:attempts:" + id;
const ownerKey = (id: string, scope: string) => storageKey(id) + ":" + scope;

function decode(raw: string | null, id: string) {
  if (!raw) return;
  try {
    const draft = checkpoint.parse(JSON.parse(raw));
    if (draft.id === id) return draft;
  } catch {
    // Unknown formats are handled separately from corrupt records on open.
  }
}

function isUnknownFormat(raw: string, id: string) {
  try {
    const data = JSON.parse(raw);
    // A future writer may extend the object without bumping its version.
    return (
      data?.id === id &&
      (data.version > 1 ||
        (data.version === 1 &&
          Object.keys(data).some(
            (key) => !Object.hasOwn(checkpoint.shape, key),
          )))
    );
  } catch {
    return false;
  }
}

export class NamedBackup {
  readonly key: string;
  private readonly storageKey: string;
  private expected: string | null;
  private current?: Checkpoint;
  private editor?: symbol;
  private cleanup = false;

  private constructor(
    private readonly id: string,
    private readonly scope: string,
  ) {
    this.storageKey = storageKey(id);
    this.key = ownerKey(id, scope);
    this.expected = window.sessionStorage.getItem(this.storageKey);
    this.current = decode(this.expected, id);
    // Older builds strictly validate the version-1 object. Keep optional
    // retry evidence separate and still accept the previous inline format.
    const draft = this.current;
    if (
      draft &&
      !draft.fingerprints &&
      draft.scope === scope &&
      draft.generation
    ) {
      try {
        const raw = window.sessionStorage.getItem(historyKey(id));
        if (raw) {
          const extra = history.parse(JSON.parse(raw));
          if (
            extra.scope === scope &&
            extra.generation === draft.generation &&
            extra.revision === draft.revision
          )
            draft.fingerprints = extra.fingerprints;
        }
      } catch {
        // A missing digest may cause a conflict. The primary draft is complete.
      }
    }
  }

  static open(id: string, scope: string) {
    const previous = pending.get(ownerKey(id, scope));
    if (previous) {
      if (!previous.cleanup) return previous;
      if (!previous.retryCleanup()) return "cleanup" as const;
    }
    try {
      const slot = new NamedBackup(id, scope);
      if (slot.expected && !slot.current && isUnknownFormat(slot.expected, id))
        return "unsupported" as const;
      if (slot.current?.scope && slot.current.scope !== scope)
        return "unread" as const;
      return slot;
    } catch {
      return "unread" as const;
    }
  }

  get draft() {
    return this.current;
  }

  get owner() {
    return this.editor;
  }

  private release() {
    this.cleanup = false;
    if (pending.get(this.key) === this) {
      pending.delete(this.key);
      trackBackup(this.key);
    }
  }

  private retain(cleanup: boolean) {
    this.cleanup = cleanup;
    pending.set(this.key, this);
    trackBackup(this.key, {
      id: this.id,
      scope: this.scope,
      cleanup,
      retry: () => (this.cleanup ? this.retryCleanup() : this.write()),
    });
  }

  remember(editor: symbol, value: Checkpoint) {
    const parsed = checkpoint.safeParse(value);
    if (
      !parsed.success ||
      parsed.data.id !== this.id ||
      parsed.data.scope !== this.scope
    )
      return false;
    this.editor = editor;
    this.current = parsed.data;
    return this.write();
  }

  // Keep the older text for review, but bind cancellation to the latest
  // request. A retry may have changed writers since the last full backup.
  private markStale({ generation, revision, status }: Checkpoint) {
    const old = decode(this.expected, this.id);
    if (!old || old.scope !== this.scope) return;
    // A stale checkpoint never replays, so omit the submission history
    // to leave room for the writer even when storage is nearly full.
    const compact: Checkpoint = {
      id: this.id,
      scope: this.scope,
      version: 1,
      stale: true,
      status: "conflict",
      latest: old.latest,
      revision,
      generation,
    };
    // The fallback always says "conflict", but the live editor may still retry.
    // Older, unpadded entries may only fit the actual revision or stale flag.
    const padded = encode(compact, status);
    const sameWriter =
      old.generation === generation && old.revision === revision;
    for (const raw of [
      padded,
      padded.trimEnd(),
      JSON.stringify({
        ...old,
        generation: sameWriter ? generation : undefined,
        stale: true,
      }),
    ]) {
      if (raw === this.expected) return;
      try {
        if (window.sessionStorage.getItem(this.storageKey) !== this.expected)
          return;
        window.sessionStorage.setItem(this.storageKey, raw);
        this.expected = raw;
        return;
      } catch {
        // Never substitute an old writer if the new one cannot fit.
      }
    }
  }

  private storePrimary(raw: string) {
    try {
      window.sessionStorage.setItem(this.storageKey, raw);
    } catch (error) {
      // Reclaim optional history before giving up any primary storage.
      const key = historyKey(this.id);
      if (!window.sessionStorage.getItem(key)) throw error;
      window.sessionStorage.removeItem(key);
      window.sessionStorage.setItem(this.storageKey, raw);
    }
  }

  private write() {
    if (!this.current) return false;
    try {
      const stored = window.sessionStorage.getItem(this.storageKey);
      if (stored === this.expected || stored === null) {
        const { fingerprints, ...draft } = this.current;
        const raw = encode(draft);
        try {
          this.storePrimary(raw);
          this.expected = raw;
        } catch (error) {
          // Keep unchanged legacy entries retryable. Never spend an existing
          // reserve on more text unless the new writer is already included.
          const plain = raw.trimEnd();
          if (
            plain === raw ||
            (stored && plain !== stored && !draft.generation)
          )
            throw error;
          window.sessionStorage.setItem(this.storageKey, plain);
          this.expected = plain;
        }
        if (fingerprints?.length) {
          try {
            const { scope, generation, revision } = draft;
            window.sessionStorage.setItem(
              historyKey(this.id),
              JSON.stringify({ scope, generation, revision, fingerprints }),
            );
          } catch {
            // Prioritize saving the user's edits over optional retry history.
          }
        }
        this.release();
        return true;
      }
    } catch {
      this.markStale(this.current);
    }
    this.retain(false);
    return false;
  }

  // Accept a discard for this editor only. Cleanup may still need a
  // retry, but the retired snapshot is never available to recovery again.
  forget(editor?: symbol) {
    if (editor && this.editor !== editor) return false;
    this.editor = undefined;
    this.current = undefined;
    this.cleanup = true;
    this.retryCleanup();
    return true;
  }

  retryCleanup() {
    if (!this.cleanup) return true;
    try {
      // Comparing the exact source also protects pre-generation backups
      // and subsequent checkpoints from the same editing session.
      if (
        this.expected !== null &&
        window.sessionStorage.getItem(this.storageKey) === this.expected
      ) {
        try {
          window.sessionStorage.removeItem(this.storageKey);
          try {
            window.sessionStorage.removeItem(historyKey(this.id));
          } catch {
            // Orphaned fingerprints have no draft text and cannot replay.
          }
        } catch {
          // A browser can refuse removal but allow replacement. Erase the
          // payload in that case so even a hard reload cannot replay it.
          if (
            this.expected &&
            window.sessionStorage.getItem(this.storageKey) === this.expected
          ) {
            window.sessionStorage.setItem(this.storageKey, "");
            this.expected = "";
          }
          this.retain(true);
          return false;
        }
      }
      this.expected = null;
      this.release();
      return true;
    } catch {
      this.retain(true);
      return false;
    }
  }
}

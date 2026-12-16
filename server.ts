import { createHash, randomUUID } from "node:crypto";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { initialView } from "./lib/viewport";
import {
  exceedsCapacity,
  group,
  identity,
  info,
  layout,
  layoutContent,
  name,
  openedGroup,
  revision,
} from "./lib/layout";

const summary = z.object(info.shape);
const capacity = z.literal("capacity");
const receipt = z.strictObject({
  fingerprint: z.string().length(64).nullable(),
  deleted: z.boolean(),
});
const saveResult = z.union([
  revision,
  capacity,
  z.literal("missing"),
  z.null(),
]);

export type Group = z.infer<typeof group>;
export type GroupInfo = z.infer<typeof info>;
export type { Layout } from "./lib/layout";

export const contract = defineRpcContract({
  listGroups: { input: z.null(), output: z.array(info) },
  createGroup: {
    input: z.strictObject({
      name,
      layout: layout.optional(),
      operationId: z.uuid().optional(),
    }),
    output: z.union([
      info.extend({ copyChanged: z.literal(true).optional() }),
      capacity,
      z.literal("deleted"),
    ]),
  },
  getGroup: { input: identity, output: openedGroup },
  renameGroup: {
    input: info.extend({ previousName: name }),
    output: z.union([info, capacity, z.strictObject({ currentName: name })]),
  },
  deleteGroup: {
    input: info.extend({ revision }),
    output: z.enum(["deleted", "conflict", "missing"]),
  },
  cancelWrites: {
    input: identity.extend({ revision, writer: z.uuid() }),
    output: openedGroup,
  },
  saveLayout: {
    input: identity.extend({ revision, layout, writer: z.uuid().optional() }),
    output: saveResult,
  },
  saveView: {
    input: identity.extend({
      revision,
      view: layout.shape.view,
      writer: z.uuid().optional(),
    }),
    output: saveResult,
  },
});

// A retry targets the same KV record even after a plugin restart. Keep the
// existing ID format and include the owner so links remain account-specific.
function creationId(user: string, operationId: string) {
  const hash = createHash("sha256")
    .update(JSON.stringify([user, operationId]))
    .digest("hex");
  return (
    "group_" +
    [
      hash.slice(0, 8),
      hash.slice(8, 12),
      hash.slice(12, 16),
      hash.slice(16, 20),
      hash.slice(20, 32),
    ].join("-")
  );
}

export default function threadAtlas(bb: BbPluginApi) {
  const { kv } = bb.storage;
  const prefix = (user: string) => `groups:${encodeURIComponent(user)}:`;
  const summaries = new Map<string, GroupInfo>();
  const scope = (key: string) => createHash("sha256").update(key).digest("hex");
  // Only interrupted batches need a marker. Keep it outside the board's
  // byte budget and listing prefix. Other editors at this revision stay valid.
  const cancellation = (key: string, revision: number, writer: string) =>
    `canceled:${key}:${revision}:${writer}`;

  // Keep the receipt outside both the listing prefix and the board byte
  // budget. The board key includes the owner and the operation-derived ID.
  async function creationReceipt(key: string) {
    const stored = await kv.get("creation:" + key);
    return stored === undefined ? undefined : receipt.parse(stored);
  }

  async function read(key: string, id: string) {
    const value = await kv.get(key);
    if (value === undefined) return null;
    const record = group.safeParse(value);
    if (!record.success || record.data.id !== id)
      throw new Error("Invalid group record");
    return record.data;
  }

  async function store(key: string, record: Group) {
    const next = group.parse(record);
    if (exceedsCapacity(next)) return false;
    try {
      await kv.set(key, next);
    } catch (error) {
      // The write may have committed before its acknowledgement failed.
      // Let the next listing read this board through its queue.
      summaries.delete(key);
      throw error;
    }
    summaries.set(key, { id: next.id, name: next.name });
    return true;
  }

  // KV has no compare-and-swap. Serialize just the operations on one user's
  // board, including cold summary reads, so a late read can't undo a rename.
  const tails = new Map<string, Promise<void>>();
  function enqueue<T>(key: string, operation: () => Promise<T>) {
    const result = (tails.get(key) ?? Promise.resolve()).then(operation);
    function done() {
      if (tails.get(key) === tail) tails.delete(key);
    }
    const tail = result.then(done, done);
    tails.set(key, tail);
    return result;
  }

  async function loadSummary(root: string, key: string) {
    const cached = summaries.get(key);
    if (cached) return cached;
    return enqueue(key, async () => {
      const loaded = summaries.get(key);
      if (loaded) return loaded;
      const result = summary.safeParse(await kv.get(key));
      if (!result.success || root + result.data.id !== key) return null;
      summaries.set(key, result.data);
      return result.data;
    });
  }

  bb.rpc.register(contract, {
    async listGroups(_, { experimental_user: user }) {
      const root = prefix(user.id);
      const keys = await kv.list(root);
      const groups: GroupInfo[] = [];
      // Only a cold plugin instance needs to load full records.
      const batch = 8;
      for (let i = 0; i < keys.length; i += batch) {
        const rows = await Promise.all(
          keys.slice(i, i + batch).map((key) => loadSummary(root, key)),
        );
        for (const row of rows) if (row) groups.push(row);
      }
      return groups;
    },
    async createGroup(
      { name, layout, operationId },
      { experimental_user: user },
    ) {
      const id = operationId
        ? creationId(user.id, operationId)
        : "group_" + randomUUID();
      const key = prefix(user.id) + id;
      const record: Group = {
        id,
        name,
        version: 1,
        revision: 0,
        layout: layout ?? { cards: [], view: initialView },
      };
      return enqueue(key, async () => {
        if (operationId) {
          const previous = await creationReceipt(key);
          const existing = await read(key, id);
          if (previous?.deleted && !existing) return "deleted" as const;
          const original = JSON.stringify(group.parse(record));
          const fingerprint = createHash("sha256")
            .update(original)
            .digest("hex");
          if (previous && previous.fingerprint !== fingerprint)
            throw new Error("Creation ID already used for a different request");
          if (!previous) {
            // Pre-receipt boards can only be adopted on an exact match.
            if (existing && JSON.stringify(existing) !== original)
              throw new Error("Cannot verify the original creation request");
            if (exceedsCapacity(record)) return "capacity" as const;
            // Reserve first. A crash before store leaves a resumable request.
            await kv.set("creation:" + key, { fingerprint, deleted: false });
          }
          if (existing) {
            // A receipt identifies the destination. It only protects the
            // source draft if the destination still contains the copy.
            if (
              layout &&
              layoutContent(existing.layout) !== layoutContent(layout)
            )
              return { id, name: existing.name, copyChanged: true as const };
            return { id, name };
          }
        }
        if (!(await store(key, record))) return "capacity" as const;
        return { id, name };
      });
    },
    async getGroup({ id }, { experimental_user: user }) {
      const key = prefix(user.id) + id;
      return {
        scope: scope(key),
        // A client timeout can start recovery while its write is still queued.
        record: await enqueue(key, () => read(key, id)),
      };
    },
    renameGroup({ id, name, previousName }, { experimental_user: user }) {
      const key = prefix(user.id) + id;
      return enqueue(key, async () => {
        const current = await read(key, id);
        if (!current) throw new Error("Group unavailable");
        if (current.name !== previousName) return { currentName: current.name };
        if (!(await store(key, { ...current, name })))
          return "capacity" as const;
        return { id, name };
      });
    },
    deleteGroup({ id, revision, name }, { experimental_user: user }) {
      const key = prefix(user.id) + id;
      return enqueue(key, async () => {
        const current = await read(key, id);
        if (!current) return "missing" as const;
        if (current.revision !== revision || current.name !== name)
          return "conflict" as const;
        // Mark before removing the board. If deletion is interrupted, the
        // live record still wins. Once absent, no replay can recreate it.
        const previous = await creationReceipt(key);
        await kv.set("creation:" + key, {
          fingerprint: previous?.fingerprint ?? null,
          deleted: true,
        });
        await kv.delete(key);
        summaries.delete(key);
        return "deleted" as const;
      });
    },
    cancelWrites({ id, revision, writer }, { experimental_user: user }) {
      const key = prefix(user.id) + id;
      return enqueue(key, async () => {
        const record = await read(key, id);
        if (record?.revision === revision) {
          // A lost acknowledgement can be retried while writes are offline.
          const marker = cancellation(key, revision, writer);
          if (!(await kv.get(marker))) await kv.set(marker, true);
        }
        return { scope: scope(key), record };
      });
    },
    saveLayout({ id, revision, layout, writer }, { experimental_user: user }) {
      const key = prefix(user.id) + id;
      return enqueue(key, async () => {
        const current = await read(key, id);
        if (!current) return "missing" as const;
        if (current.revision !== revision) return null;
        if (writer && (await kv.get(cancellation(key, revision, writer))))
          return null;
        const next = { ...current, revision: revision + 1, layout };
        return (await store(key, next)) ? next.revision : ("capacity" as const);
      });
    },
    saveView({ id, revision, view, writer }, { experimental_user: user }) {
      const key = prefix(user.id) + id;
      return enqueue(key, async () => {
        const current = await read(key, id);
        if (!current) return "missing" as const;
        // Never apply navigation from a stale board or advance its revision.
        if (current.revision !== revision) return null;
        if (writer && (await kv.get(cancellation(key, revision, writer))))
          return null;
        const layout = { ...current.layout, view };
        return (await store(key, { ...current, layout }))
          ? revision
          : ("capacity" as const);
      });
    },
  });
}

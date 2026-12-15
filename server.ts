import { randomUUID } from "node:crypto";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { initialView } from "./lib/viewport";
import { group, identity, info, layout, name, revision } from "./lib/layout";

const summary = z.object(info.shape);

export type Group = z.infer<typeof group>;
export type GroupInfo = z.infer<typeof info>;
export type { Layout } from "./lib/layout";

export const contract = defineRpcContract({
  listGroups: { input: z.null(), output: z.array(info) },
  createGroup: {
    input: z.strictObject({ name, layout: layout.optional() }),
    output: info,
  },
  getGroup: { input: identity, output: group.nullable() },
  renameGroup: { input: info, output: info },
  deleteGroup: { input: identity, output: z.null() },
  saveLayout: {
    input: identity.extend({ revision, layout }),
    output: revision.nullable(),
  },
});

export default function threadAtlas(bb: BbPluginApi) {
  const { kv } = bb.storage;
  const prefix = (user: string) => `groups:${encodeURIComponent(user)}:`;
  async function read(user: string, id: string) {
    const value = await kv.get(prefix(user) + id);
    if (value === undefined) return null;
    const record = group.safeParse(value);
    if (!record.success || record.data.id !== id)
      throw new Error("Invalid group record");
    return record.data;
  }

  async function store(user: string, record: Group) {
    // Validate the entire next record, including the incremented revision,
    // before replacing the only saved copy.
    await kv.set(prefix(user) + record.id, group.parse(record));
  }

  // KV has no compare-and-swap. Serialize read/modify/write across clients
  // so a late save cannot undo a rename or recreate a deleted group.
  let tail = Promise.resolve();
  function write<T>(operation: () => Promise<T>) {
    const result = tail.then(operation);
    tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  bb.rpc.register(contract, {
    async listGroups(_, { experimental_user: user }) {
      const root = prefix(user.id);
      const keys = await kv.list(root);
      const groups = await Promise.all(
        keys.map(async (key) => {
          const result = summary.safeParse(await kv.get(key));
          return result.success && root + result.data.id === key
            ? result.data
            : null;
        }),
      );
      return groups.filter((item) => item !== null);
    },
    createGroup({ name, layout }, { experimental_user: user }) {
      return write(async () => {
        const id = "group_" + randomUUID();
        const record: Group = {
          id,
          name,
          version: 1,
          revision: 0,
          layout: layout ?? { cards: [], view: initialView },
        };
        await store(user.id, record);
        return { id, name };
      });
    },
    getGroup({ id }, { experimental_user: user }) {
      return read(user.id, id);
    },
    renameGroup({ id, name }, { experimental_user: user }) {
      return write(async () => {
        const current = await read(user.id, id);
        if (!current) throw new Error("Group unavailable");
        await store(user.id, { ...current, name });
        return { id, name };
      });
    },
    deleteGroup({ id }, { experimental_user: user }) {
      return write(async () => {
        await kv.delete(prefix(user.id) + id);
        return null;
      });
    },
    saveLayout({ id, revision, layout }, { experimental_user: user }) {
      return write(async () => {
        const current = await read(user.id, id);
        if (!current || current.revision !== revision) return null;
        await store(user.id, {
          ...current,
          revision: revision + 1,
          layout,
        });
        return revision + 1;
      });
    },
  });
}

import { experimental_useRpcQuery } from "@get-bb/plugin-sdk/app";
import { z } from "zod";
import { taskKey } from "../lib/layout";

const response = z.object({
  task: z
    .object({
      id: z.string(),
      projectId: z.string(),
      key: taskKey,
      title: z.string(),
      status: z.string(),
    })
    .nullable(),
});

// Match Tasks' own getTaskByKey cache and invalidation tags. BB shares reads
// between the card, canvas search and Tasks, including after a task move.
const contract = {
  getTaskByKey: {
    input: z.object({ taskKey }),
    output: response,
    tags(_: unknown, data: unknown) {
      const task = response.safeParse(data).data?.task;
      return task
        ? [`task:${task.id}`, `project:${task.projectId}`]
        : ["tasks"];
    },
  },
};

export function useCardTask(id: string) {
  const { data, error, isLoading, refetch } = experimental_useRpcQuery({
    pluginId: "tasks",
    contract,
    method: "getTaskByKey",
    input: { taskKey: id },
  });
  // The shared cache retains old results after a failed refresh. Never show
  // stale status when Tasks has been disabled or changed its response.
  const task = error ? undefined : response.safeParse(data).data?.task;
  return { task, isLoading, refetch };
}

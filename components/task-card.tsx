import { useState } from "react";
import { UrlLink } from "@get-bb/plugin-sdk/app";
import { useCardTask } from "../hooks/use-card-task";
import { isNonImeKey } from "../lib/ime-keyboard";
import { taskKey } from "../lib/layout";
import { CardFrame, useCardPresentation, type CardProps } from "./card-frame";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";
import { Input } from "./ui/input";

const taskPath = "/plugins/tasks/tasks/task/";

function readKey(value: string) {
  let key = value.trim();
  if (key.includes("/")) {
    try {
      const url = new URL(key, location.origin);
      if (url.origin !== location.origin || !url.pathname.startsWith(taskPath))
        return;
      key = url.pathname.slice(taskPath.length).replace(/\/$/, "");
    } catch {
      return;
    }
  }
  return taskKey.safeParse(key.toUpperCase()).data;
}

export function PinTaskForm({
  pin,
  cancel,
}: {
  pin: (key: string) => void;
  cancel: () => void;
}) {
  const [value, setValue] = useState("");
  const key = readKey(value);
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onKeyDown={(event) => {
        if (isNonImeKey(event, "Escape")) {
          event.preventDefault();
          cancel();
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (key) pin(key);
      }}
    >
      <Input
        autoFocus
        aria-label="Task key or link"
        placeholder="ABC-12 or BB task link"
        className="min-w-40 flex-1"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <Button disabled={!key}>Pin task</Button>
      <Button type="button" variant="ghost" onClick={cancel}>
        Cancel
      </Button>
      {value.trim() && !key && (
        <span className="text-xs text-muted-foreground">
          Use a key like ABC-12 or a task link from this BB server.
        </span>
      )}
    </form>
  );
}

export function TaskCard(props: CardProps) {
  const presentation = useCardPresentation(props);
  return (
    presentation && (
      <CardFrame
        {...props}
        cardZoom={presentation.cardZoom}
        label={`Task ${props.id}`}
        heading={
          <span className="pointer-events-none relative flex min-w-0 items-center gap-2 text-sm font-medium">
            <Icon
              name="ListTodo"
              fallback="FileText"
              className="size-4 shrink-0"
            />
            <span className="truncate">Task</span>
          </span>
        }
      >
        <TaskLink id={props.id} />
      </CardFrame>
    )
  );
}

function TaskLink({ id }: { id: string }) {
  const { task, isLoading, refetch } = useCardTask(id);
  const key = task?.key ?? id;
  const status = task?.status.replaceAll("_", " ");
  return (
    <>
      <UrlLink
        href={taskPath + id}
        aria-label={`Open ${key} in Tasks`}
        aria-description={task ? `${task.title} · ${status}` : undefined}
        className="group flex min-h-0 flex-1 flex-col items-start justify-center gap-3 p-5 hover:bg-state-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="font-mono text-sm text-muted-foreground">{key}</span>
        {task ? (
          <>
            <span className="line-clamp-5 text-lg font-semibold leading-tight [overflow-wrap:anywhere]">
              {task.title}
            </span>
            <span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-medium capitalize text-secondary-foreground">
              {status}
            </span>
          </>
        ) : (
          <span className="text-sm text-muted-foreground" role="status">
            {isLoading
              ? "Loading task…"
              : task === null
                ? "Task not found"
                : "Task details unavailable"}
          </span>
        )}
        <span className="mt-2 flex items-center gap-1 text-sm font-medium group-hover:underline">
          Open in Tasks <Icon name="ExternalLink" className="size-3.5" />
        </span>
      </UrlLink>
      {!task && !isLoading && (
        <Button size="sm" variant="outline" className="mx-5" onClick={refetch}>
          Retry
        </Button>
      )}
    </>
  );
}

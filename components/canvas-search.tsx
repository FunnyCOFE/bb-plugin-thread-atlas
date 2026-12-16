import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { useCardThread, type ReportVisibility } from "../hooks/use-card-thread";
import { useCardTask } from "../hooks/use-card-task";
import {
  isNote,
  isTask,
  type CanvasGroup,
  type Card,
} from "../lib/group-layout";
import { isImeComposing } from "../lib/ime-keyboard";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";
import { Input } from "./ui/input";

interface SearchProps {
  cards: Card[];
  groups: ReadonlyMap<string, CanvasGroup>;
  sources: ReadonlyMap<string, string>;
  available: ReadonlyMap<string, PluginSidebarThread>;
  hidden: ReadonlySet<string>;
  reportVisibility: ReportVisibility;
  notice: string | null;
  choose: (id: string) => void;
}

function Result({
  item,
  title,
  project,
  groups,
  choose,
}: Pick<SearchProps, "groups" | "choose"> & {
  item: CanvasGroup | Card;
  title: string;
  project?: string;
}) {
  const path = [];
  let parent = item.parentId;
  while (parent) {
    const group = groups.get(parent)!;
    path.push(group.name);
    parent = group.parentId;
  }
  const location = path.length ? path.reverse().join(" › ") : "Canvas root";
  const [icon, label] = isTask(item)
    ? ["ListTodo", "Task"]
    : isNote(item)
      ? ["StickyNote", "Note"]
      : project
        ? ["MessageSquare", `Chat · ${project}`]
        : ["Folder", "Group"];
  return (
    <button
      title={item.id}
      className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left hover:bg-state-hover focus-visible:bg-state-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onClick={() => choose(item.id)}
    >
      <Icon
        name={icon}
        fallback="FileText"
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
        <span className="block font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">
          {label} · {location}
        </span>
      </span>
    </button>
  );
}

function TaskResult({
  card,
  term,
  ...props
}: Pick<SearchProps, "groups" | "choose"> & { card: Card; term: string }) {
  const { task } = useCardTask(card.id);
  const title = task ? `${task.key} · ${task.title}` : card.id;
  if (!`${card.id} ${title}`.toLowerCase().includes(term)) return null;
  return <Result {...props} item={card} title={title} />;
}

// Only subscribe while the dialog is open. Off-screen cards need metadata,
// never a mounted ThreadChat, to participate in the results.
function ChatResult({
  card,
  term,
  ...props
}: SearchProps & { card: Card; term: string }) {
  const { title, source, loading } = useCardThread(
    card.id,
    props.sources,
    props.available.get(card.id),
    props.hidden.has(card.id),
    props.notice,
    props.reportVisibility,
  );
  if (loading)
    return (
      <p
        role="status"
        className="p-3 text-center text-sm text-muted-foreground [&~p]:hidden"
      >
        Loading chats…
      </p>
    );
  if (!title?.toLowerCase().includes(term) || !source) return null;
  return <Result {...props} item={card} title={title} project={source} />;
}

export function CanvasSearch(props: SearchProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        aria-label="Search canvas"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Icon name="Search" />
        <span className="hidden @min-[460px]:inline">Search canvas</span>
      </Button>
      {open && <SearchDialog {...props} dismiss={() => setOpen(false)} />}
    </>
  );
}

function SearchDialog(props: SearchProps & { dismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    input.current?.focus();
    return () => element.close();
  }, []);

  function choose(id: string) {
    props.dismiss();
    props.choose(id);
  }

  function navigate(event: KeyboardEvent) {
    if (isImeComposing(event)) return;
    const { key, target } = event;
    if (key === "Escape") {
      event.preventDefault();
      props.dismiss();
      return;
    }
    if (key === "Enter" && target === input.current) {
      event.preventDefault();
      results.current?.querySelector("button")?.click();
      return;
    }
    if (key !== "ArrowUp" && key !== "ArrowDown") return;
    event.preventDefault();
    const rows = Array.from(results.current!.querySelectorAll("button"));
    const index = rows.findIndex((button) => button === target);
    const next = index + (key === "ArrowDown" ? 1 : -1);
    if (next < 0) input.current?.focus();
    else rows[next]?.focus();
  }

  return (
    <dialog
      ref={dialog}
      aria-label="Search canvas"
      className="m-auto w-[min(30rem,94vw)] rounded-xl border border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/40"
      onCancel={props.dismiss}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.dismiss();
      }}
      onKeyDown={navigate}
    >
      <div className="flex max-h-[75dvh] flex-col">
        <div className="flex items-center gap-2 border-b border-border p-3">
          <Input
            ref={input}
            type="search"
            aria-label="Group name, chat title, task key or title, or note text"
            placeholder="Search groups, chats, tasks and notes"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              results.current!.scrollTop = 0;
            }}
          />
          <Button
            size="icon"
            variant="ghost"
            aria-label="Close search"
            onClick={props.dismiss}
          >
            <Icon name="X" />
          </Button>
        </div>
        <div ref={results} className="overflow-y-auto overscroll-contain p-2">
          {[...props.groups.values()].map((group) =>
            group.name.toLowerCase().includes(term) ? (
              <Result
                key={group.id}
                groups={props.groups}
                item={group}
                title={group.name}
                choose={choose}
              />
            ) : null,
          )}
          {props.cards.map((card) => {
            if (isTask(card)) {
              return (
                <TaskResult
                  key={card.id}
                  groups={props.groups}
                  card={card}
                  term={term}
                  choose={choose}
                />
              );
            }
            if (isNote(card)) {
              const start = card.text.toLowerCase().indexOf(term);
              if (start < 0) return null;
              const offset = Math.max(0, start - 24);
              const preview = card.text.slice(offset, offset + 100).trim();
              return (
                <Result
                  key={card.id}
                  groups={props.groups}
                  item={card}
                  title={preview || "Empty note"}
                  choose={choose}
                />
              );
            }
            return (
              <ChatResult
                key={card.id}
                {...props}
                card={card}
                term={term}
                choose={choose}
              />
            );
          })}
          <p
            role="status"
            className="hidden p-4 text-center text-sm text-muted-foreground only:block"
          >
            {props.notice ?? "No matches on this canvas."}
          </p>
        </div>
        <p className="hidden border-t border-border px-4 py-2 text-xs text-muted-foreground sm:block">
          ↑ ↓ to navigate · Enter to fit · Esc to close
        </p>
      </div>
    </dialog>
  );
}

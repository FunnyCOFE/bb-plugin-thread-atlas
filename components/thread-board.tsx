import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  experimental_usePluginId,
  experimental_useSidebarThreads,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { ThreadPicker } from "./thread-picker";
import { CanvasSearch } from "./canvas-search";
import { ThreadCard } from "./thread-card";
import { NoteCard } from "./note-card";
import { PinTaskForm, TaskCard } from "./task-card";
import type { CardProps } from "./card-frame";
import { GroupFrame } from "./group-frame";
import { NameForm } from "./name-form";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";
import { CanvasViewport, type CanvasHandle } from "./canvas-viewport";
import { cardBounds, constrainSize } from "../lib/card-layout";
import {
  createFrame,
  fitBoard,
  frameBounds,
  isNote,
  isTask,
  measureGroup,
  move,
  setGroupSize,
  subtree,
  targetAt,
  translate,
  ungroup,
  type Board,
  type Card,
  type CanvasGroup,
  type Movement,
} from "../lib/group-layout";
import type { CardControls } from "../hooks/use-card-controls";
import { initialView, type Point, type View } from "../lib/viewport";
import { useThreadFocus } from "../hooks/use-thread-focus";
import { useBoardHistory } from "../hooks/use-board-history";
import { isImeComposing } from "../lib/ime-keyboard";
import {
  layout as layoutSchema,
  type Layout,
  type Stroke,
} from "../lib/layout";

type Edit =
  | { kind: "task" }
  | { kind: "rename"; group: CanvasGroup }
  | { kind: "create"; inside?: string }
  | { kind: "wrap" };

const dragType = "application/x-thread-atlas-id";

function historyShortcut(event: KeyboardEvent) {
  const target = event.target as Element;
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey === event.metaKey ||
    isImeComposing(event) ||
    !event.currentTarget.contains(target) ||
    target.closest(
      'aside, dialog, input, textarea, select, [contenteditable], [role="textbox"], [role="dialog"], [data-atlas-chat]',
    )
  )
    return;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (key === "y" && event.ctrlKey && !event.shiftKey) return "redo";
}

// Flat legacy arrays describe threads only.
function needsSnapshot({ cards, groups }: Board, strokes: Stroke[]) {
  return (
    strokes.length > 0 ||
    groups.length > 0 ||
    cards.some((card) => "kind" in card)
  );
}

// Flat legacy arrays used a tolerant reader. Keep recovering individual
// cards there, but validate a saved hierarchy as a whole.
function readLegacy(key: string): Layout {
  const empty = { cards: [], view: initialView };
  try {
    const data = JSON.parse(window.sessionStorage.getItem(key) ?? "[]");
    if (!Array.isArray(data)) {
      const saved = layoutSchema.safeParse(data);
      return saved.success ? saved.data : empty;
    }
    const cards = new Map<string, Layout["cards"][number]>();
    for (const item of data) {
      if (
        typeof item?.id === "string" &&
        item.id &&
        Number.isFinite(item.x) &&
        Math.abs(item.x) <= Number.MAX_SAFE_INTEGER &&
        Number.isFinite(item.y) &&
        Math.abs(item.y) <= Number.MAX_SAFE_INTEGER
      ) {
        const { id, x, y, size } = item;
        const card: Layout["cards"][number] = { id, x, y };
        if (
          Number.isFinite(size?.width) &&
          size.width <= Number.MAX_SAFE_INTEGER &&
          Number.isFinite(size?.height) &&
          size.height <= Number.MAX_SAFE_INTEGER
        ) {
          card.size = constrainSize(size);
        }
        cards.set(id, card);
      }
    }
    return { cards: [...cards.values()], view: initialView };
  } catch {
    return empty;
  }
}

// Keep DOM order stable so raising a card never detaches a focused composer.
function raise(cards: Card[], selected: Card) {
  return cards.map((card) =>
    card.id === selected.id
      ? { ...card, z: cards.length - 1 }
      : card.z > selected.z
        ? { ...card, z: card.z - 1 }
        : card,
  );
}

export function ThreadBoard({
  id,
  layout,
  save,
}: {
  id: string;
  layout?: Layout;
  save?: (layout: Layout) => void;
}) {
  const pluginId = experimental_usePluginId();
  const legacyProjectId = save ? undefined : id;
  const key = legacyProjectId && `${pluginId}:cards:${legacyProjectId}`;
  const [initial] = useState(() => (key ? readLegacy(key) : layout));
  const history = useBoardHistory(id, initial, persist);
  const { board } = history;
  const { cards, groups } = board;
  const [strokes, setStrokes] = useState(initial?.strokes ?? []);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(initial?.view.zoom ?? 1);
  const [resizing, setResizing] = useState<Board | null>(null);
  const frames = useMemo(
    () => frameBounds(resizing ?? board, viewport, zoom),
    [resizing, board, viewport, zoom],
  );
  const [edit, setEdit] = useState<Edit | null>(null);
  const [selected, setSelected] = useState(new Set<string>());
  const [found, setFound] = useState<{ id: string; view: View } | null>(null);
  const [preview, setPreview] = useState<Movement | null>(null);
  const [gesture, setGesture] = useState<string | null>(null);
  const target = preview?.parentId;
  const invalid = target && preview.moving.has(target);
  const byId = new Map(groups.map((group) => [group.id, group]));
  const occupied = new Set([...groups, ...cards].map((item) => item.parentId));
  const view = useRef(initial?.view ?? initialView);
  const canvas = useRef<CanvasHandle>(null);
  const search = useRef<HTMLInputElement>(null);
  const dragging = useRef<string | null>(null);
  const reveal = useRef<HTMLElement>(null);
  const layoutFocus = useRef<Element | null>(null);
  const [pendingReveal, setPendingReveal] = useState<"note" | "card" | null>(
    null,
  );
  const { focusedId, toggleFocus, canRaise } = useThreadFocus();

  // Use the full live feed for both layouts. The active-only project filter
  // leaves legacy cards unresolved with archived rows enabled in SDK 0.6.255.
  // The sources map below limits the picker and cards to the linked project.
  const {
    status,
    threads,
    projects,
    experimental_archived: archive,
  } = experimental_useSidebarThreads({
    experimental_lifecycles: ["active", "archived"],
  });
  const sources = new Map<string, string>();
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const project of projects) {
    if (names.has(project.name)) duplicates.add(project.name);
    names.add(project.name);
  }
  for (const { id, name } of projects) {
    if (!legacyProjectId || legacyProjectId === id)
      sources.set(id, duplicates.has(name) ? `${name} · ${id}` : name);
  }
  const hidden = new Set<string>();
  const available = new Map<string, PluginSidebarThread>();
  if (status === "ready") {
    for (const thread of threads) {
      if (thread.isHidden) hidden.add(thread.id);
      if (sources.has(thread.projectId) && !thread.isHidden) {
        available.set(thread.id, thread);
      }
    }
  }

  function persist(next: Board, drawing = strokes) {
    const stack = [...next.cards]
      .sort((a, b) => a.z - b.z)
      .map(({ z, ...item }) => item);
    const snapshot = {
      cards: stack,
      view: view.current,
      ...(next.groups.length ? { groups: next.groups } : {}),
      ...(drawing.length ? { strokes: drawing } : {}),
    };
    if (key) {
      try {
        window.sessionStorage.setItem(
          key,
          JSON.stringify(needsSnapshot(next, drawing) ? snapshot : stack),
        );
      } catch {
        // Legacy layouts can still be edited with session storage disabled.
      }
    } else {
      save?.(snapshot);
    }
  }

  function update(next: Board) {
    setFound(null);
    history.edit(next);
  }

  function restore(action?: () => void) {
    if (gesture || !action) return;
    return () => {
      setFound(null);
      setEdit(null);
      setSelected(new Set());
      action();
      // The focused card may disappear or the toolbar button become disabled.
      canvas.current?.focus();
      layoutFocus.current = document.activeElement;
    };
  }
  const undo = restore(history.undo);
  const redo = restore(history.redo);

  function selection(id: string) {
    return {
      checked: selected.has(id),
      toggle() {
        const next = new Set(selected);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        setSelected(next);
      },
    };
  }

  // Keep the drop areas fixed throughout a drag, including the old parent.
  function display<T extends Point>(id: string, position: T) {
    return preview?.moving.has(id)
      ? translate(position, preview.delta)
      : position;
  }

  function controls(item: Card | CanvasGroup): CardControls {
    const origin = frames.get(item.id) ?? item;
    function measure() {
      return "z" in item
        ? canvas.current!.measure(item)
        : { ...measureGroup(board, item, viewport), zoom };
    }
    function movement(position: Point, client?: Point): Movement {
      const parentId = client
        ? targetAt(frames, canvas.current!.placement(client), item.id)
        : item.parentId;
      const delta = { x: position.x - origin.x, y: position.y - origin.y };
      const moving =
        preview?.id === item.id ? preview.moving : subtree(board, item.id);
      return { id: item.id, moving, parentId, delta };
    }
    return {
      layout: display(item.id, origin),
      gesture: (active) => setGesture(active ? item.id : null),
      measure,
      previewLocal: (next) => canvas.current?.previewCard(item.id, next),
      previewResize:
        "z" in item
          ? undefined
          : (next) => setResizing(next && setGroupSize(board, item.id, next)),
      previewMove: groups.length
        ? (next, client) => {
            setPreview(next && movement(next, client));
          }
        : undefined,
      change(next, client) {
        function commit(result: Board) {
          if ("z" in item && item.z !== cards.length - 1)
            update({ ...result, cards: raise(result.cards, item) });
          else update(result);
        }
        if (next.size) {
          const current = measure();
          if (
            current.width === next.size.width &&
            current.height === next.size.height
          )
            return;
          if (!("z" in item)) {
            update(setGroupSize(board, item.id, next));
            return;
          }
          commit({
            groups,
            cards: cards.map((card) =>
              card.id === item.id ? { ...card, size: next.size } : card,
            ),
          });
          return;
        }
        const change = movement(next, client);
        if (
          !change.delta.x &&
          !change.delta.y &&
          change.parentId === item.parentId
        )
          return;
        const moved = move(board, change);
        if (moved !== board) commit(moved);
      },
    };
  }

  async function submit(name: string) {
    if (!edit || edit.kind === "task" || !canvas.current) return;
    if (edit.kind === "rename") {
      if (edit.group.name === name) {
        setEdit(null);
        return;
      }
      update({
        cards,
        groups: groups.map((group) =>
          group.id === edit.group.id ? { ...group, name } : group,
        ),
      });
    } else {
      const id = "frame_" + crypto.randomUUID();
      const group = {
        id,
        name,
        ...canvas.current.placement(),
        ...(edit.kind === "create" && edit.inside
          ? { parentId: edit.inside }
          : {}),
      };
      const next = createFrame(
        board,
        frameBounds(board, viewport),
        viewport,
        group,
        edit.kind === "wrap" ? selected : new Set(),
      );
      const bounds = frameBounds(next, viewport, zoom).get(id)!;
      canvas.current.reveal({ ...bounds, size: bounds });
      update(next);
      setSelected(new Set());
    }
    setEdit(null);
  }

  function add(id: string, client?: Point) {
    if (available.has(id)) place({ id }, client);
  }

  function place(reference: { id: string; kind?: "task" }, client?: Point) {
    if (!canvas.current) return;
    const existing = cards.find((card) => card.id === reference.id);
    const size = reference.kind === "task" ? { width: 320, height: 360 } : undefined;
    const position = canvas.current.placement(client, size);
    const parentId = client && targetAt(frames, position);
    const card: Card = existing ?? {
      ...reference,
      ...(size ? { size } : {}),
      z: cards.length,
      ...position,
      ...(parentId ? { parentId } : {}),
    };
    if (existing || !client) canvas.current.reveal(card);
    setPendingReveal("card");
    if (existing?.z === cards.length - 1) {
      setFound(null);
      return;
    }
    update({
      groups,
      cards: existing ? raise(cards, existing) : [...cards, card],
    });
  }

  function addNote() {
    if (!canvas.current) return;
    const note: Card = {
      kind: "note",
      id: "note_" + crypto.randomUUID(),
      text: "",
      z: cards.length,
      ...canvas.current.placement(),
    };
    canvas.current.reveal(note);
    setPendingReveal("note");
    update({ groups, cards: [...cards, note] });
  }

  useLayoutEffect(() => {
    if (!pendingReveal) return;
    const target =
      pendingReveal === "note"
        ? reveal.current?.querySelector("textarea")
        : reveal.current;
    setPendingReveal(null);
    target?.focus({ preventScroll: true });
    layoutFocus.current = pendingReveal === "card" ? (target ?? null) : null;
  }, [pendingReveal]);

  const highlight =
    found &&
    (frames.get(found.id) ??
      cardBounds(cards.find((card) => card.id === found.id)!, viewport));
  const notice =
    status === "loading"
      ? "Loading threads…"
      : status === "error"
        ? "Couldn’t load threads. Reopen this canvas to retry."
        : null;

  return (
    <div
      className="@container min-h-0 flex-1"
      onPointerDownCapture={() => {
        layoutFocus.current = null;
      }}
      onFocusCapture={(event) => {
        // A newly mounted BB chat may autofocus asynchronously. Keep the
        // next shortcut on the board until the user clicks or tabs away.
        if (event.target.hasAttribute("data-atlas-minimap"))
          layoutFocus.current = event.target;
        if (
          layoutFocus.current &&
          event.relatedTarget === layoutFocus.current &&
          event.target.closest("[data-atlas-chat]")
        ) {
          if (layoutFocus.current instanceof window.HTMLButtonElement)
            layoutFocus.current.focus({ preventScroll: true });
          else canvas.current?.focus();
          layoutFocus.current = document.activeElement;
        }
      }}
      onKeyDown={(event) => {
        if (focusedId) return;
        const shortcut = historyShortcut(event);
        const action = shortcut && { undo, redo }[shortcut];
        if (!action) return;
        event.preventDefault();
        event.stopPropagation();
        action();
      }}
      onKeyDownCapture={(event) => {
        if (event.key === "Tab") layoutFocus.current = null;
        // A newly visible BB composer can focus itself. Resume normal focus
        // stacking once the user starts tabbing through the board again.
        if (
          found &&
          event.key === "Tab" &&
          !(event.target as Element).closest("dialog")
        )
          setFound(null);
      }}
    >
      <div className="flex h-full flex-col @min-[600px]:flex-row">
        <ThreadPicker
          hidden={!!focusedId}
          notice={notice}
          threads={[...available.values()]}
          sources={sources}
          archive={archive}
          search={search}
          selected={
            new Set(
              cards.filter((card) => !("kind" in card)).map(({ id }) => id),
            )
          }
          add={add}
          onDragStart={(event, id) => {
            dragging.current = id;
            event.dataTransfer.effectAllowed = "copy";
            event.dataTransfer.setData(dragType, id);
          }}
          onDragEnd={() => {
            dragging.current = null;
          }}
        />
        <CanvasViewport
          focused={!!focusedId}
          viewport={viewport}
          canvasRef={canvas}
          initial={view.current}
          onViewChange={(next) => {
            if (found && found.view !== next) setFound(null);
            if (next.zoom !== view.current.zoom) setZoom(next.zoom);
            view.current = next;
            if (save || needsSnapshot(board, strokes)) persist(board);
          }}
          strokes={strokes}
          onStrokesChange={(next) => {
            setStrokes(next);
            persist(board, next);
          }}
          onSizeChange={setViewport}
          fitView={(size, id) => fitBoard(board, size, id, strokes)}
          cards={[
            ...cards.map((card) => ({
              ...display(card.id, card),
              label: isNote(card)
                ? card.text.slice(0, 60).trim() || "Note"
                : available.get(card.id)?.displayTitle ?? card.id,
            })),
            ...Array.from(frames, ([id, frame]) => ({
              id,
              label: byId.get(id)!.name,
              group: true,
              ...display(id, frame),
              size: { width: frame.width, height: frame.height },
            })),
          ]}
          tools={
            <div className="mr-auto flex flex-wrap items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                aria-keyshortcuts="Control+z Meta+z"
                disabled={!undo}
                onClick={undo}
              >
                <Icon name="Undo2" fallback="ArrowLeft" /> Undo
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-keyshortcuts="Control+Shift+z Meta+Shift+z Control+y"
                disabled={!redo}
                onClick={redo}
              >
                <Icon name="Redo2" fallback="ArrowRight" /> Redo
              </Button>
              <CanvasSearch
                cards={cards}
                groups={byId}
                sources={sources}
                available={available}
                hidden={hidden}
                notice={notice}
                choose={(id) => setFound({ id, view: canvas.current!.fit(id) })}
              />
              {edit?.kind === "task" ? (
                <PinTaskForm
                  pin={(id) => {
                    setEdit(null);
                    place({ id, kind: "task" });
                  }}
                  cancel={() => setEdit(null)}
                />
              ) : edit ? (
                <>
                  <span className="max-w-40 truncate px-1 text-xs text-muted-foreground">
                    {edit.kind === "rename"
                      ? "Rename group"
                      : edit.kind === "wrap"
                        ? `Group ${selected.size} selected`
                        : edit.inside
                          ? `Inside ${byId.get(edit.inside)?.name}`
                          : "Canvas root"}
                  </span>
                  <NameForm
                    key={edit.kind === "rename" ? edit.group.id : edit.kind}
                    initial={
                      edit.kind === "rename" ? edit.group.name : undefined
                    }
                    submit={submit}
                    cancel={() => setEdit(null)}
                  />
                </>
              ) : preview ? (
                <span role="status" className="max-w-60 truncate text-xs">
                  {invalid
                    ? "Cannot move a group inside itself"
                    : target
                      ? `Move into ${byId.get(target)?.name}`
                      : "Move to canvas root"}
                </span>
              ) : selected.size ? (
                <>
                  <Button size="sm" onClick={() => setEdit({ kind: "wrap" })}>
                    Group selected ({selected.size})
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelected(new Set())}
                  >
                    Clear
                  </Button>
                </>
              ) : (
                <>
                  <Button size="sm" variant="outline" onClick={addNote}>
                    <Icon name="StickyNote" fallback="Plus" /> New note
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEdit({ kind: "task" })}
                  >
                    <Icon name="ListTodo" fallback="Plus" /> Pin task
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEdit({ kind: "create" })}
                  >
                    <Icon name="Plus" /> New group
                  </Button>
                </>
              )}
            </div>
          }
          onDragOver={(event) => {
            if (
              !dragging.current ||
              !event.dataTransfer.types.includes(dragType)
            )
              return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }}
          onDrop={(event) => {
            const id = dragging.current;
            dragging.current = null;
            if (!id || event.dataTransfer.getData(dragType) !== id) return;
            event.preventDefault();
            add(id, { x: event.clientX, y: event.clientY });
          }}
          empty={
            <div
              className="pointer-events-none flex h-full select-none flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground"
              role="status"
            >
              <Icon name="MessageSquare" className="mb-1 size-6" />
              {notice ?? (
                <>
                  <h2 className="font-medium text-foreground">
                    Add your first thread
                  </h2>
                  <p>Choose or drag a thread, pin a task or create a note.</p>
                </>
              )}
            </div>
          }
        >
          <div style={{ display: focusedId ? "none" : "contents" }}>
            {[...frames].map(([id, bounds]) => {
              const group = byId.get(id)!;
              return (
                <GroupFrame
                  key={id}
                  zoom={zoom}
                  group={group}
                  parent={group.parentId && byId.get(group.parentId)?.name}
                  bounds={display(id, bounds)}
                  {...controls(group)}
                  target={target === id && !invalid}
                  empty={!occupied.has(id)}
                  selection={selection(id)}
                  create={() => setEdit({ kind: "create", inside: id })}
                  rename={() => setEdit({ kind: "rename", group })}
                  fit={() => update(setGroupSize(board, id))}
                  ungroup={() => {
                    update(ungroup(board, group));
                    setSelected(new Set());
                    setEdit(null);
                  }}
                />
              );
            })}
          </div>
          {cards.map((card) => {
            const props: CardProps = {
              id: card.id,
              focusedId,
              toggleFocus: (button) => toggleFocus(card.id, button),
              viewport,
              moving: gesture === card.id,
              cardRef: card.z === cards.length - 1 ? reveal : null,
              parent: card.parentId && byId.get(card.parentId)?.name,
              selection: selection(card.id),
              ...controls(card),
              zIndex:
                (gesture ?? found?.id) === card.id ? cards.length : card.z,
              raiseOnFocus: !found,
              activate() {
                setFound(null);
                if (canRaise() && card.z !== cards.length - 1)
                  update({ groups, cards: raise(cards, card) });
              },
              remove() {
                update({
                  groups,
                  cards: raise(cards, card).filter(
                    (item) => item.id !== card.id,
                  ),
                });
                if (selected.has(card.id)) selection(card.id).toggle();
                canvas.current?.focus();
              },
            };
            return isNote(card) ? (
              <NoteCard
                key={card.id}
                {...props}
                text={card.text}
                edit={(text) =>
                  history.editText({
                    groups,
                    cards: cards.map((item) =>
                      item.id === card.id ? { ...card, text } : item,
                    ),
                  })
                }
              />
            ) : isTask(card) ? (
              <TaskCard key={card.id} {...props} />
            ) : (
              <ThreadCard
                key={card.id}
                {...props}
                openChat={() => canvas.current?.openChat(card)}
                sources={sources}
                summary={available.get(card.id)}
                hidden={hidden.has(card.id)}
                notice={notice}
              />
            );
          })}
          {highlight && !focusedId && !preview && (
            <div
              aria-hidden
              className="pointer-events-none absolute rounded-xl outline-solid outline-blue-500"
              style={{
                left: highlight.x,
                top: highlight.y,
                width: highlight.width,
                height: highlight.height,
                zIndex: cards.length + 1,
                outlineWidth: 3 / zoom,
                outlineOffset: 3 / zoom,
              }}
            />
          )}
        </CanvasViewport>
      </div>
    </div>
  );
}

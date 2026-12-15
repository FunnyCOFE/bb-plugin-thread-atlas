import { useState } from "react";
import { CardFrame, useCardPresentation, type CardProps } from "./card-frame";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";

export function NoteCard({
  text,
  edit,
  ...props
}: CardProps & { text: string; edit: (text: string) => void }) {
  const presentation = useCardPresentation(props);
  const [confirm, setConfirm] = useState(false);
  if (!presentation) return null;

  return (
    <CardFrame
      {...props}
      cardZoom={presentation.cardZoom}
      label="Note"
      heading={
        <span className="pointer-events-none relative flex min-w-0 select-none items-center gap-2 text-sm font-medium">
          <Icon
            name="StickyNote"
            fallback="FileText"
            className="size-4 shrink-0 text-amber-500"
          />
          <span className="truncate">Note</span>
        </span>
      }
      remove={() => (text ? setConfirm(true) : props.remove())}
    >
      {confirm && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-2 text-xs">
          Delete this note?
          <Button
            data-remove-card
            size="sm"
            variant="destructive"
            onClick={props.remove}
          >
            Delete note
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
            Cancel
          </Button>
        </div>
      )}
      <textarea
        aria-label="Note text"
        placeholder="Write a note…"
        className="min-h-0 flex-1 resize-none overscroll-contain bg-amber-500/5 p-4 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        value={text}
        onChange={(event) => {
          setConfirm(false);
          edit(event.currentTarget.value);
        }}
      />
    </CardFrame>
  );
}

import { useState, type ReactNode } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { isNonImeKey } from "../lib/ime-keyboard";

export function NameForm({
  initial = "",
  submit,
  cancel,
}: {
  initial?: string;
  submit: (
    name: string,
  ) => Promise<
    | void
    | "capacity"
    | "deleted"
    | { currentName: string }
    | { openCopy: () => void }
  >;
  cancel: () => void;
}) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReactNode>();
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onKeyDown={(event) => {
        if (!busy && isNonImeKey(event, "Escape")) {
          event.preventDefault();
          event.stopPropagation();
          cancel();
        }
      }}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!name.trim() || busy) return;
        setError(undefined);
        setBusy(true);
        try {
          const result = await submit(name.trim());
          if (result === "deleted") {
            setError(
              "This group was created and later deleted. Cancel and start again to create a new group.",
            );
            setBusy(false);
          } else if (result === "capacity") {
            setError(
              "Board exceeds 256 KiB. Shorten the name or notes, or erase drawings.",
            );
            setBusy(false);
          } else if (result && "openCopy" in result) {
            setError(
              <>
                The copy changed elsewhere. Your draft is still here. Cancel and
                choose Save a copy again to create a separate copy.{" "}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={result.openCopy}
                >
                  Open existing copy
                </Button>
              </>,
            );
            setBusy(false);
          } else if (result) {
            setError(
              `Renamed elsewhere to “${result.currentName}”. Review your name and save again to replace it.`,
            );
            setBusy(false);
          }
        } catch {
          setError("Couldn’t save group. Try again.");
          setBusy(false);
        }
      }}
    >
      <Input
        autoFocus
        aria-label="Group name"
        placeholder="Group name"
        maxLength={120}
        className="min-w-32 flex-1"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <Button disabled={busy || !name.trim()}>
        {initial ? "Save name" : "Create group"}
      </Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={cancel}>
        Cancel
      </Button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

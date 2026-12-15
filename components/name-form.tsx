import { useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { isNonImeKey } from "../lib/ime-keyboard";

export function NameForm({
  initial = "",
  submit,
  cancel,
}: {
  initial?: string;
  submit: (name: string) => Promise<void>;
  cancel: () => void;
}) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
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
        setBusy(true);
        try {
          await submit(name.trim());
        } catch {
          setError(true);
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
      {error && <span role="alert">Couldn’t save group. Try again.</span>}
    </form>
  );
}

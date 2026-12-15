import { useLayoutEffect, useRef, useState } from "react";
import { isNonImeKey } from "../lib/ime-keyboard";

function hasOpenDialog(card: Element) {
  // BB can portal a dialog outside the card while focus is still inside.
  const dialogs = document.querySelectorAll(
    'dialog[open], [role="dialog"], [role="alertdialog"]',
  );
  return Array.from(dialogs).some(
    (dialog) =>
      !dialog.contains(card) &&
      !dialog.closest(
        '[hidden], [aria-hidden="true"], [data-state="closed"]',
      ) &&
      (dialog.checkVisibility?.({ visibilityProperty: true }) ??
        window.getComputedStyle(dialog).display !== "none"),
  );
}

export function useThreadFocus() {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const origin = useRef<{
    button: HTMLButtonElement;
    previous: HTMLElement;
  } | null>(null);

  function toggleFocus(id: string, button: HTMLButtonElement) {
    if (focusedId) {
      setFocusedId(null);
      return;
    }
    const active = document.activeElement;
    origin.current = {
      button,
      previous:
        active instanceof window.HTMLElement && active !== document.body
          ? active
          : button,
    };
    setFocusedId(id);
  }

  useLayoutEffect(() => {
    if (!origin.current) return;
    const { button, previous } = origin.current;
    if (!focusedId) {
      // Suppress raising cards until the original keyboard target is restored.
      previous.focus({ preventScroll: true });
      if (document.activeElement !== previous)
        button.focus({ preventScroll: true });
      origin.current = null;
      return;
    }

    button.focus({ preventScroll: true });
    const card = button.closest("article")!;
    function escape(event: KeyboardEvent) {
      if (
        !isNonImeKey(event, "Escape") ||
        event.defaultPrevented ||
        event.repeat ||
        (event.target !== document &&
          event.target !== document.body &&
          event.target !== window &&
          !card.contains(event.target as Node)) ||
        hasOpenDialog(card)
      )
        return;
      event.preventDefault();
      setFocusedId(null);
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [focusedId]);

  return { focusedId, toggleFocus, canRaise: () => !origin.current };
}

import { useLayoutEffect, useRef, type KeyboardEvent } from "react";

// Focus a new line only when the user explicitly added one, never when restoring a draft.
export function useLineEntry(count: number, append: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const next = useRef<number | null>(null);
  const disabled = count >= 500;
  function add() {
    if (disabled) return;
    next.current = count;
    append();
  }
  useLayoutEffect(() => {
    if (next.current === null) return;
    if (count === next.current + 1) {
      ref.current
        ?.querySelectorAll<HTMLInputElement>("input[data-line-description]")
        .item(next.current)
        ?.focus();
    }
    next.current = null;
  }, [count]);
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.key !== "Enter" ||
      !(event.ctrlKey || event.metaKey) ||
      event.altKey ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      event.defaultPrevented ||
      !(event.target instanceof HTMLInputElement)
    )
      return;
    event.preventDefault();
    if (!event.repeat) add();
  }
  return {
    container: { ref, onKeyDown },
    button: {
      disabled,
      onClick: add,
      "aria-keyshortcuts": "Control+Enter Meta+Enter",
      "aria-label": "Add line",
    },
  };
}

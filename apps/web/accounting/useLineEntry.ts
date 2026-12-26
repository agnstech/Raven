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
    const { target, key, shiftKey } = event;
    if (
      event.altKey ||
      event.nativeEvent.isComposing ||
      event.defaultPrevented ||
      !(target instanceof HTMLInputElement) ||
      target.matches(":disabled")
    )
      return;
    if (event.ctrlKey || event.metaKey) {
      if (key === "Enter" && !shiftKey) {
        event.preventDefault();
        if (!event.repeat) add();
      }
      return;
    }
    const column = target.dataset.lineCell;
    if (!column || (shiftKey && key !== "Enter")) return;
    if (key === "Enter") {
      event.preventDefault();
      if (event.repeat) return;
      target.ownerDocument.documentElement.dataset.keyboard = "true";
    }
    const vertical = key === "ArrowUp" || key === "ArrowDown";
    const backward = shiftKey || key === "ArrowUp" || key === "ArrowLeft";
    if (!vertical && key !== "Enter") {
      if (key !== "ArrowLeft" && key !== "ArrowRight") return;
      const edge = backward ? 0 : target.value.length;
      if (target.selectionStart !== edge || target.selectionEnd !== edge) return;
    }
    const cells = Array.from(
      event.currentTarget.querySelectorAll<HTMLInputElement>("input[data-line-cell]"),
    );
    const step = backward ? -1 : 1;
    for (let i = cells.indexOf(target) + step; i >= 0 && i < cells.length; i += step) {
      const cell = cells[i];
      if (
        !cell ||
        cell.readOnly ||
        cell.matches(":disabled") ||
        (vertical && cell.dataset.lineCell !== column)
      )
        continue;
      event.preventDefault();
      target.ownerDocument.documentElement.dataset.keyboard = "true";
      cell.focus();
      cell.select();
      return;
    }
    if (key === "Enter" && !backward) add();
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

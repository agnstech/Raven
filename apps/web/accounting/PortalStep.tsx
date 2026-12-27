import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import "./portalStep.css";
import { InlineButton } from "~/components/ui/button";

// Inline reviews share keyboard dismissal and restore focus to the triggering control.
export function PortalStep({
  title,
  close,
  children,
  step,
  guide = false,
  back,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  step?: string;
  guide?: boolean;
  back?: string;
}) {
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = panel.current!;
    const trigger = document.activeElement;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "nearest" });
    return () => {
      if (
        trigger instanceof HTMLElement &&
        (node.contains(document.activeElement) || document.activeElement === document.body)
      )
        requestAnimationFrame(() => {
          if (trigger.isConnected && document.activeElement === document.body) trigger.focus();
        });
    };
  }, []);
  return (
    <section
      ref={panel}
      className={guide ? "portal-guide" : "portal-step"}
      tabIndex={-1}
      aria-label={title}
      onKeyDown={(e) => {
        if (
          e.key === "Escape" &&
          !e.defaultPrevented &&
          e.currentTarget.contains(e.target as Node) &&
          !e.currentTarget.querySelector('[aria-expanded="true"]')
        ) {
          e.stopPropagation();
          close();
        }
      }}
    >
      <header className="ac-row">
        <h2>{title}</h2>
        <InlineButton tone="muted" onClick={close}>
          <ArrowLeft size={14} />
          {back ?? (guide ? "Close guide" : "Back to references")}
        </InlineButton>
      </header>
      {step && <small>{step}</small>}
      {children}
    </section>
  );
}

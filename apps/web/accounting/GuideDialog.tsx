import { MigrationHelp } from "./MigrationHelp";
import { useState } from "react";
import { ArrowUpRight, BookOpenText } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { sectionRoute, type Route } from "./books";
import { Modal } from "./Common";
import { ravenGuide } from "./ravenGuide";

export function GuideDialog({ go, close }: { go: (route: Route) => void; close: () => void }) {
  const [query, search] = useState("");
  const terms = query.toLowerCase().trim().split(/\s+/);
  const matches = ravenGuide.filter((entry) =>
    terms.every((term) =>
      [entry.title, entry.keywords, entry.steps].some((text) => text.toLowerCase().includes(term)),
    ),
  );
  return (
    <Modal title="Raven guide" close={close} wide>
      <p className="mb-4 text-[13px] text-muted-foreground">
        Search step-by-step help offline. Your question and books stay on this device.
      </p>
      <Input
        type="search"
        aria-label="Search the Raven guide"
        placeholder="Try split payment, GST or AI models"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <div
        className="mt-3 h-[min(51dvh,30rem)] overflow-y-auto overscroll-contain divide-y divide-border"
        key={query}
      >
        {matches.map((entry) => (
          <details
            key={entry.title}
            className="group py-1"
            open={matches.length === 1 || undefined}
          >
            <summary className="cursor-pointer list-none flex items-center gap-2 rounded-lg p-2.5 hover:bg-quiet">
              <BookOpenText size={15} className="text-muted-foreground" />
              <span className="flex-1 font-medium">{entry.title}</span>
              <span aria-hidden className="text-muted-foreground group-open:rotate-45">
                +
              </span>
            </summary>
            <div className="px-3 pb-3 pl-8 text-[13px] leading-5">
              <p className="mb-3 text-muted-foreground">{entry.steps}</p>
              {entry.title.includes("TallyPrime and BUSY") && <MigrationHelp />}
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  close();
                  if (entry.page === "settings")
                    go({ page: "settings", section: entry.section ?? "general" });
                  else go(sectionRoute(entry.page));
                }}
              >
                Open {entry.page === "settings" ? "Settings" : "page"}
                <ArrowUpRight size={14} />
              </Button>
            </div>
          </details>
        ))}
        {!matches.length && (
          <p role="status" className="p-4 text-muted-foreground">
            No matching steps. Try a shorter search.
          </p>
        )}
      </div>
      <div className="pt-4 flex justify-between items-center border-t border-border">
        <span className="text-xs text-muted-foreground">{matches.length} topics</span>
        <Button
          variant="ghost-muted"
          size="sm"
          onClick={() => {
            close();
            go({ page: "settings", section: "shortcuts" });
          }}
        >
          Keyboard shortcuts
        </Button>
      </div>
    </Modal>
  );
}
export function ChatGuide({ go }: { go: (route: Route) => void }) {
  const [open, show] = useState(false);
  return (
    <>
      <Button
        size="icon-sm"
        variant="ghost-muted"
        aria-label="Raven guide"
        title="Raven guide"
        onClick={() => show(true)}
      >
        <BookOpenText size={16} />
      </Button>
      {open && <GuideDialog go={go} close={() => show(false)} />}
    </>
  );
}

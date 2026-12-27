import { TriangleAlert } from "lucide-react";
import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";

export function ReviewFlag({
  label,
  reasons,
  expanded,
  toggle,
}: {
  label: string;
  reasons: string[];
  expanded: boolean;
  toggle: () => void;
}) {
  const count = reasons.length;
  return (
    <Tooltip>
      <TooltipTrigger
        delay={120}
        className="inline-flex min-h-[34px] min-w-8 cursor-pointer items-center justify-center gap-1.5 rounded-md px-1.5 text-xs hover:bg-white/10 focus-visible:bg-white/10"
        aria-label={label + " · " + count + (count === 1 ? " issue" : " issues")}
        aria-expanded={expanded}
        onClick={toggle}
      >
        <TriangleAlert size={15} className="shrink-0 text-[#d8ad73]" aria-hidden />
        {count > 1 && count}
      </TooltipTrigger>
      <TooltipPopup align="end" sideOffset={6}>
        <div className="grid gap-1.5 px-1 py-2 text-left leading-relaxed">
          <strong className="font-medium">{label} · Review needed</strong>
          <ul className="grid list-disc gap-1 pl-4">
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

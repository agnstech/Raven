import { ArrowUpRight, type LucideIcon } from "lucide-react";

type Metric = {
  label: string;
  value: string;
  icon: LucideIcon;
  tone: "mint" | "amber" | "blue" | "purple";
  action?: () => void;
  selected?: boolean;
};

export function RegisterSummary({ items, label }: { items: Metric[]; label: string }) {
  return (
    <div className="rv-metrics" role="group" aria-label={label}>
      {items.map(({ label: caption, icon: Icon, tone, value, action, selected }) => {
        const body = (
          <>
            <span className="rv-icon" data-tone={tone}>
              <Icon size={16} />
            </span>
            <span className="rv-value">
              <span>{caption}</span>
              <strong>{value}</strong>
            </span>
          </>
        );
        return action ? (
          <button key={caption} type="button" aria-pressed={selected} onClick={action}>
            {body}
            <ArrowUpRight size={14} />
          </button>
        ) : (
          <div key={caption}>{body}</div>
        );
      })}
    </div>
  );
}

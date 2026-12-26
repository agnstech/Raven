import { useState } from "react";
import { ArrowUpRight, TrendingUp } from "lucide-react";
import {
  money,
  signed,
  snapshot,
  transactions,
  type Snapshot,
  type View,
} from "@t3tools/client-runtime/accounting-demo";
import { Direction } from "./Common";

function curve(values: number[], low: number, high: number) {
  const step = 600 / (values.length - 1);
  const y = (n: number) => (186 * (high - n)) / (high - low);
  return values
    .map((value, i) => {
      if (!i) return "M0," + y(value);
      const half = (i - 0.5) * step;
      return "C" + [half, y(values[i - 1]!), half, y(value), i * step, y(value)].join(",");
    })
    .join(" ");
}

const prior = snapshot("November");
export function Balance({ books, show }: { books: Snapshot; show: (view: View) => void }) {
  const [hover, setHover] = useState<number>();
  const [compare, setCompare] = useState(true);
  const current = books.balances;
  const earlier =
    books.month === "December" && compare ? prior.balances.slice(0, current.length) : [];
  const bottom = Math.floor((Math.min(...current, ...earlier) - 10000) / 100000) * 100000;
  const tick = Math.ceil((Math.max(...current, ...earlier) - bottom + 10000) / 4 / 50000) * 50000;
  const top = bottom + tick * 4;
  const path = curve(current, bottom, top);
  const index = hover ?? current.length - 1;
  const point = current[index]!;
  const x = (index / (current.length - 1)) * 100;
  const y = ((top - point) / (top - bottom)) * 100;
  const metrics = [
    {
      title: "Money in",
      value: money(books.received),
      view: { ...transactions, filter: "Money in" } as const,
      icon: <Direction incoming />,
    },
    {
      title: "Money out",
      value: money(books.spent),
      view: { ...transactions, filter: "Money out" } as const,
      icon: <Direction incoming={false} />,
    },
    {
      title: "Net cash flow",
      value: signed(books.net),
      view: transactions,
      icon: (
        <span className="grid size-5 place-items-center rounded-md bg-secondary text-primary">
          <TrendingUp size={14} />
        </span>
      ),
    },
  ];
  return (
    <section
      aria-label="Cash balance"
      className="rounded-2xl border border-border bg-white pt-5 shadow-[0_2px_5px_#2f2c6505]"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 px-4 @lg:px-6">
        <div>
          <p className="mb-1 text-[13px] font-medium text-muted-foreground">Cash balance</p>
          <button
            aria-description="See cash transactions"
            className="flex items-center gap-2.5 rounded-lg text-left"
            onClick={() => show(transactions)}
          >
            <b className="text-[25px] leading-tight font-semibold tracking-[-.047em] @xs:text-[29px] @lg:text-[34px]">
              {money(books.closing)}
            </b>
            <span
              aria-description="Change from opening balance"
              className="flex items-center gap-0.5 rounded-full bg-[#e3f7ef] px-2 py-1 text-[12px] font-semibold text-gain"
            >
              <ArrowUpRight size={14} />
              {books.change}
            </span>
          </button>
        </div>
        <div className="flex items-center gap-3.5 text-xs text-muted-foreground @xl:pt-2">
          <span className="flex items-center gap-1.5">
            <span className="h-[3px] w-4 rounded-full bg-primary" />
            {books.month}
          </span>
          {books.month === "December" && (
            <button
              className="flex items-center gap-1.5 rounded hover:text-foreground"
              aria-description="Toggle November comparison"
              aria-pressed={compare}
              onClick={() => setCompare(!compare)}
            >
              <span className="w-4 border-t-2 border-dashed border-[#b2b5cd]" />
              <span className={compare ? "" : "line-through"}>November</span>
            </button>
          )}
        </div>
      </div>
      <div className="relative mt-6 mr-6 mb-12 ml-[56px] h-[158px] @sm:ml-[72px] @lg:h-[182px] @3xl:h-[214px]">
        {Array.from({ length: 5 }, (_, i) => (
          <div
            key={i}
            className="absolute right-0 left-0 border-t border-dashed border-[#e6e7ef]"
            style={{ top: i * 25 + "%" }}
          >
            <span className="absolute right-full -translate-y-1/2 pr-2 text-[11px] font-medium text-[#6a7083] @sm:pr-3">
              ₹{(top - tick * i) / 100000}L
            </span>
          </div>
        ))}
        {Array.from({ length: 6 }, (_, i) => Math.round(((current.length - 1) * i) / 5)).map(
          (day) => (
            <span
              className="absolute top-full mt-3 -translate-x-1/2 text-[11px] font-medium whitespace-nowrap text-[#6a7083]"
              key={day}
              style={{ left: (day * 100) / (current.length - 1) + "%" }}
            >
              {day + 1}
              <span className="hidden @sm:inline"> {books.month.slice(0, 3)}</span>
            </span>
          ),
        )}
        <svg
          aria-hidden="true"
          className="absolute inset-0 size-full overflow-visible"
          viewBox="0 0 600 186"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="balance-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#8876ff" stopOpacity=".32" />
              <stop offset="85%" stopColor="#aaa1ff" stopOpacity=".07" />
              <stop offset="100%" stopColor="#c8bcff" stopOpacity=".01" />
            </linearGradient>
          </defs>
          <path d={path + " L600 186 H0Z"} fill="url(#balance-fill)" />
          {earlier.length > 0 && (
            <path
              d={curve(earlier, bottom, top)}
              stroke="#b3b5cf"
              strokeDasharray="5 5"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
              strokeLinecap="round"
              fill="none"
            />
          )}
          <path
            d={path}
            stroke="#614df5"
            strokeWidth="2.8"
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            fill="none"
          />
        </svg>
        {hover !== undefined && (
          <div
            className="absolute inset-y-0 border-l border-dashed border-primary/50"
            style={{ left: x + "%" }}
          />
        )}
        <div
          className="absolute size-3 -translate-1/2 rounded-full border-2 border-white bg-primary shadow-[0_0_0_4px_#6953ff24]"
          style={{ left: x + "%", top: y + "%" }}
        />
        {hover !== undefined && (
          <div
            className="pointer-events-none absolute z-10 grid -translate-x-1/2 gap-1 rounded-lg border border-border bg-white px-3 py-2 text-xs shadow-lg"
            style={{
              left: "clamp(60px, " + x + "%, 100% - 60px)",
              ...(y > 50 ? { bottom: 103 - y + "%" } : { top: y + 6 + "%" }),
            }}
          >
            <strong>
              {index + 1} {books.month}
            </strong>
            <span>{money(point)}</span>
            {earlier[index] !== undefined && (
              <span className="text-muted-foreground">Nov · {money(earlier[index])}</span>
            )}
          </div>
        )}
        <button
          className="absolute inset-0 -mx-1 cursor-crosshair"
          aria-label={
            "Daily cash balances. Use arrow keys to explore and Enter to see transactions. " +
            (index + 1) +
            " " +
            books.month +
            " " +
            money(point)
          }
          onPointerMove={(e) => {
            const box = e.currentTarget.parentElement!.getBoundingClientRect();
            setHover(
              Math.max(
                0,
                Math.min(
                  current.length - 1,
                  Math.round(((e.clientX - box.left) * (current.length - 1)) / box.width),
                ),
              ),
            );
          }}
          onFocus={() => setHover(index)}
          onBlur={() => setHover(undefined)}
          onPointerLeave={() => setHover(undefined)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              setHover(
                Math.max(0, Math.min(current.length - 1, index + (e.key === "ArrowLeft" ? -1 : 1))),
              );
            }
          }}
          onClick={(e) => {
            const box = e.currentTarget.parentElement!.getBoundingClientRect();
            const day =
              e.detail === 0
                ? index
                : Math.max(
                    0,
                    Math.min(
                      current.length - 1,
                      Math.round(((e.clientX - box.left) * (current.length - 1)) / box.width),
                    ),
                  );
            show({ ...transactions, day: day + 1 });
          }}
        />
      </div>
      <div className="grid border-t border-border px-1 py-2 @xs:grid-cols-3 @xs:py-4 @lg:py-5">
        {metrics.map(({ title, icon, value, view }) => (
          <button
            key={title}
            className="group flex items-center justify-between border-border px-3 py-1.5 text-left @xs:block @xs:px-2 @xs:py-0 @xs:not-first:border-l @lg:px-5"
            onClick={() => show(view)}
          >
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground @xs:mb-1.5 @lg:text-[13px]">
              <span className="flex @xs:hidden @sm:flex">{icon}</span>
              {title}
            </span>
            <span className="text-[clamp(13px,3cqw,21px)] font-semibold tracking-[-.035em] whitespace-nowrap group-hover:text-primary">
              {value}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

import { Popover } from "@base-ui/react/popover";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type AriaAttributes,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { today } from "./books";
import "./dateField.css";

type Selection = { name: string; value: string };
type DateFieldProps = AriaAttributes & {
  type?: "date" | "month";
  id?: string;
  className?: string;
  name?: string;
  form?: string;
  value?: string;
  defaultValue?: string;
  min?: string | undefined;
  max?: string | undefined;
  required?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  size?: "lg" | "default";
  nativeInput?: boolean;
  unstyled?: boolean;
  onChange?: (event: { target: Selection; currentTarget: Selection }) => void;
  onValidityChange?: (valid: boolean) => void;
};

const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const weekdays = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const two = (n: number) => String(n).padStart(2, "0");
const display = (iso: string) => iso.split("-").reverse().join("-");

function valid(iso: string, month: boolean) {
  const full = month ? iso + "-01" : iso;
  if (!/^\d{4}-\d\d-\d\d$/.test(full) || full.startsWith("0000")) return false;
  const date = new Date(full);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(full);
}

function formatEntry(raw: string, month: boolean) {
  // Keep partially typed separators intact. Dropping them can silently turn a
  // malformed entry into a different, valid posting date.
  if ((month ? /^\d{4}-\d\d$/ : /^\d{4}-\d\d-\d\d$/).test(raw)) return display(raw);
  const compact = month ? /^(\d\d)(\d{4})$/ : /^(\d\d)(\d\d)(\d{4})$/;
  const separated = month ? /^\d{1,2}[./-]\d{4}$/ : /^\d{1,2}[./-]\d{1,2}[./-]\d{4}$/;
  if (separated.test(raw))
    return raw
      .split(/[./-]/)
      .map((part) => part.padStart(2, "0"))
      .join("-");
  return raw.match(compact)?.slice(1).join("-") ?? raw;
}

export function parseDateEntry(raw: string, month: boolean, lower: string, upper: string) {
  const text = formatEntry(raw.trim(), month);
  const iso = display(text);
  const accepted = !text || (valid(iso, month) && iso >= lower && iso <= upper);
  return { text, value: accepted ? iso : undefined };
}

function shift(iso: string, months: number, days = 0) {
  const date = new Date(iso);
  if (months) {
    const day = date.getUTCDate();
    date.setUTCMonth(date.getUTCMonth() + months + 1, 0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
  }
  date.setUTCDate(date.getUTCDate() + days);
  if (date.getUTCFullYear() < 1) return "0001-01-01";
  if (date.getUTCFullYear() > 9999) return "9999-12-31";
  return date.toISOString().slice(0, 10);
}

function Calendar({
  value,
  month,
  min,
  max,
  required,
  active,
  choose,
}: {
  value: string;
  month: boolean;
  min: string;
  max: string;
  required: boolean;
  active: RefObject<HTMLButtonElement | null>;
  choose: (iso: string) => void;
}) {
  const now = today();
  const lower = month ? min + "-01" : min;
  const upper = month ? max + "-01" : max;
  const clamp = (iso: string) => (iso < lower ? lower : iso > upper ? upper : iso);
  const [cursor, setCursor] = useState(() => (value ? (month ? value + "-01" : value) : now));
  const [showMonths, setShowMonths] = useState(month);
  const focusMoved = useRef(false);
  const current = clamp(cursor);
  const year = current.slice(0, 4);
  const period = current.slice(0, 7);
  const first = period + "-01";
  const offset = (new Date(first).getUTCDay() + 6) % 7;
  const last = Number(shift(first, 1, -1).slice(8));
  const columns = showMonths ? 3 : 7;
  const step = showMonths ? 12 : 1;
  const heading = showMonths ? year : months[Number(period.slice(5)) - 1] + " " + year;
  const unit = showMonths ? "year" : "month";
  const before = clamp(shift(current, -step));
  const after = clamp(shift(current, step));
  const length = showMonths ? 7 : 10;
  const selected = current.slice(0, length);
  const todayValue = now.slice(0, month ? 7 : 10);

  function keyDown(event: KeyboardEvent) {
    const column = showMonths
      ? (Number(period.slice(5)) - 1) % columns
      : (new Date(current).getUTCDay() + 6) % 7;
    let delta = 0;
    let page = 0;
    switch (event.key) {
      case "ArrowLeft":
        delta = -1;
        break;
      case "ArrowRight":
        delta = 1;
        break;
      case "ArrowUp":
        delta = -columns;
        break;
      case "ArrowDown":
        delta = columns;
        break;
      case "Home":
        delta = -column;
        break;
      case "End":
        delta = columns - column - 1;
        break;
      case "PageUp":
        page = event.shiftKey ? -12 : -step;
        break;
      case "PageDown":
        page = event.shiftKey ? 12 : step;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = clamp(shift(current, page || (showMonths ? delta : 0), showMonths ? 0 : delta));
    if (next !== current) {
      focusMoved.current = true;
      setCursor(next);
    }
  }

  function cell(index: number) {
    const n = index + 1 - (showMonths ? 0 : offset);
    if (n < 1 || n > (showMonths ? 12 : last)) return <span role="gridcell" key={index} />;
    const iso = (showMonths ? year : period) + "-" + two(n);
    const label = showMonths ? months[n - 1] + " " + year : n + " " + heading;
    const disabled = iso < lower.slice(0, length) || iso > upper.slice(0, length) || lower > upper;
    return (
      <button
        type="button"
        role="gridcell"
        key={index}
        tabIndex={iso === selected ? 0 : -1}
        ref={(node) => {
          if (!node || iso !== selected) return;
          active.current = node;
          if (focusMoved.current) {
            focusMoved.current = false;
            node.focus();
          }
        }}
        disabled={disabled}
        aria-label={label}
        aria-selected={iso === value.slice(0, length)}
        aria-current={iso === now.slice(0, length) ? "date" : undefined}
        onClick={() => {
          if (showMonths && !month) {
            focusMoved.current = true;
            setCursor(clamp(shift(current, n - Number(period.slice(5)))));
            setShowMonths(false);
          } else choose(iso);
        }}
      >
        {showMonths ? months[n - 1]?.slice(0, 3) : n}
      </button>
    );
  }

  return (
    <>
      <div className="date-nav">
        <button
          type="button"
          aria-label={"Previous " + unit}
          disabled={before.slice(0, showMonths ? 4 : 7) === current.slice(0, showMonths ? 4 : 7)}
          onClick={() => setCursor(before)}
        >
          <ChevronLeft size={16} />
        </button>
        <div aria-live="polite">
          {month ? (
            heading
          ) : (
            <button
              type="button"
              aria-label={
                showMonths ? "Show days in " + period : "Choose month and year, " + heading
              }
              onClick={() => {
                focusMoved.current = true;
                setShowMonths(!showMonths);
              }}
            >
              {heading}
              <ChevronDown size={14} />
            </button>
          )}
        </div>
        <button
          type="button"
          aria-label={"Next " + unit}
          disabled={after.slice(0, showMonths ? 4 : 7) === current.slice(0, showMonths ? 4 : 7)}
          onClick={() => setCursor(after)}
        >
          <ChevronRight size={16} />
        </button>
      </div>
      <div
        role="grid"
        aria-label={heading}
        className={showMonths ? "date-months" : "date-days"}
        onKeyDown={keyDown}
      >
        {!showMonths && (
          <div role="row">
            {weekdays.map((day) => (
              <span key={day} role="columnheader">
                {day}
              </span>
            ))}
          </div>
        )}
        {Array.from({ length: showMonths ? 4 : 6 }, (_, row) => (
          <div role="row" key={row}>
            {Array.from({ length: columns }, (_, col) => cell(row * columns + col))}
          </div>
        ))}
      </div>
      <div className="date-actions">
        {!required && (
          <button type="button" onClick={() => choose("")}>
            Clear
          </button>
        )}
        <button
          type="button"
          disabled={todayValue < min || todayValue > max}
          onClick={() => choose(todayValue)}
        >
          {month ? "This month" : "Today"}
        </button>
      </div>
    </>
  );
}

export function DateField({
  type = "date",
  value,
  defaultValue = "",
  onChange,
  onValidityChange,
  name,
  form,
  id,
  className,
  size,
  min = "",
  max = "",
  disabled,
  readOnly,
  required = false,
  nativeInput: _native,
  unstyled: _unstyled,
  ...aria
}: DateFieldProps) {
  const month = type === "month";
  const lower = valid(min, month) ? min : month ? "0001-01" : "0001-01-01";
  const upper = valid(max, month) ? max : month ? "9999-12" : "9999-12-31";
  const [local, setLocal] = useState(defaultValue);
  const [draft, setDraft] = useState<{ base: string; text: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [touched, setTouched] = useState(false);
  const field = useRef<HTMLSpanElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  const triggerId = useId();
  const errorId = useId();
  const raw = value ?? local;
  const current = valid(raw, month) ? raw : "";
  if (draft && draft.base !== current) setDraft(null);
  const text = draft?.base === current ? draft.text : display(current);
  const iso = display(text);
  const format = month ? "MM-YYYY" : "DD-MM-YYYY";
  const error = !text
    ? required
      ? "Enter a " + type + "."
      : ""
    : !valid(iso, month)
      ? "Enter a valid " + type + " as " + format + "."
      : iso < lower
        ? "Choose " + display(lower) + " or later."
        : iso > upper
          ? "Choose " + display(upper) + " or earlier."
          : "";
  const editable = !disabled && !readOnly;
  const isValid = !editable || !error;
  useLayoutEffect(() => {
    onValidityChange?.(isValid);
  }, [isValid, onValidityChange]);
  const showError = editable && !!error && (touched || text.length >= format.length);
  const title = "Choose " + type;
  function commit(next: string) {
    setDraft(null);
    setTouched(false);
    if (next === current) return;
    if (value === undefined) setLocal(next);
    const target = { name: name ?? "", value: next };
    onChange?.({ target, currentTarget: target });
  }

  return (
    <Popover.Root open={open && editable} triggerId={triggerId} onOpenChange={setOpen}>
      <span
        className={"date-field " + (className ?? "")}
        data-slot="input-control"
        data-size={size}
        ref={field}
      >
        <input
          {...aria}
          id={id}
          form={form}
          type="text"
          dir="ltr"
          autoComplete="off"
          inputMode="numeric"
          placeholder={format}
          required={required}
          readOnly={readOnly}
          disabled={disabled}
          aria-invalid={showError ? true : aria["aria-invalid"]}
          aria-describedby={
            [aria["aria-describedby"], showError && errorId].filter(Boolean).join(" ") || undefined
          }
          aria-haspopup="dialog"
          aria-keyshortcuts={editable ? "ArrowDown ArrowUp F4" : undefined}
          value={text}
          ref={(node) => {
            input.current = node;
            dialog.current = node?.closest("dialog") ?? null;
            if (!node) return;
            node.setCustomValidity(error);
            const owner = node.form;
            if (!owner) return;
            const reset = (event: Event) =>
              queueMicrotask(() => {
                if (event.defaultPrevented) return;
                setOpen(false);
                setDraft(null);
                setTouched(false);
                setLocal(defaultValue);
              });
            owner.addEventListener("reset", reset);
            return () => owner.removeEventListener("reset", reset);
          }}
          onFocus={(e) => e.currentTarget.select()}
          onInvalid={(e) => {
            e.preventDefault();
            setTouched(true);
            if (
              e.currentTarget.form?.querySelector(
                "input:invalid, select:invalid, textarea:invalid",
              ) === e.currentTarget
            )
              e.currentTarget.focus();
          }}
          onKeyDown={(e) => {
            if (!editable) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "F4") {
              e.preventDefault();
              setOpen(true);
            } else if (e.key === "Escape" && (open || draft)) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              setDraft(null);
              setTouched(false);
            }
          }}
          onChange={(e) => {
            const next = parseDateEntry(e.target.value, month, lower, upper);
            if (next.value !== undefined) commit(next.value);
            else setDraft({ base: current, text: next.text });
          }}
          onBlur={() => {
            // Several editors save via buttons outside forms. Never leave their old date behind an invalid edit.
            if (draft?.base === current && error && current) {
              commit("");
              setDraft({ base: "", text });
            }
            if (error) setTouched(true);
          }}
        />
        {name && (
          <input
            type="hidden"
            form={form}
            name={name}
            disabled={disabled}
            value={error ? "" : iso}
          />
        )}
        <Popover.Trigger
          id={triggerId}
          type="button"
          className="date-trigger"
          aria-label={title}
          disabled={!editable}
        >
          <CalendarDays size={16} aria-hidden />
        </Popover.Trigger>
        {showError && (
          <span className="date-error" role="alert" id={errorId}>
            {error}
          </span>
        )}
      </span>
      <Popover.Portal container={dialog}>
        <Popover.Positioner
          className="date-positioner"
          anchor={field}
          positionMethod="fixed"
          align="start"
          sideOffset={5}
          collisionPadding={8}
        >
          <Popover.Popup
            className="date-popup"
            aria-label={title}
            initialFocus={active}
            finalFocus={input}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
              }
            }}
          >
            <Calendar
              month={month}
              value={current}
              active={active}
              min={lower}
              max={upper}
              required={required}
              choose={(next) => {
                commit(next);
                setOpen(false);
              }}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

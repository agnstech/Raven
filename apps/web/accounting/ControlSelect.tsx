import { Select } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import {
  Children,
  isValidElement,
  useId,
  useRef,
  useState,
  type AriaAttributes,
  type ComponentProps,
  type ReactNode,
} from "react";

type Selection = { name: string; value: string };
type ControlSelectProps = AriaAttributes & {
  children: ReactNode;
  id?: string;
  className?: string;
  disabled?: boolean;
  required?: boolean;
  name?: string;
  form?: string;
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (event: { target: Selection; currentTarget: Selection }) => void;
};

function optionsFrom(children: ReactNode) {
  const options: { value: string; label: string; disabled: boolean }[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement<ComponentProps<"option">>(child) || child.type !== "option") return;
    const { children: text, value, label, disabled } = child.props;
    const content = typeof text === "string" ? text : Children.toArray(text).join("");
    options.push({
      value: String(value ?? content),
      label: label ?? content,
      disabled: !!disabled,
    });
  });
  return options;
}

export function ControlSelect({
  children,
  className,
  id,
  name,
  form,
  disabled,
  required,
  value,
  defaultValue,
  onChange,
  ...aria
}: ControlSelectProps) {
  const generatedId = useId();
  const triggerId = id ?? generatedId;
  const dialog = useRef<HTMLDialogElement>(null);
  const options = optionsFrom(children);
  const [choice, setChoice] = useState(defaultValue);
  const requested = value ?? choice;
  const selected =
    (requested == null ? undefined : options.find((item) => item.value === String(requested))) ??
    options.find((item) => !item.disabled);

  return (
    <Select.Root
      id={triggerId}
      name={selected && !selected.disabled ? name : undefined}
      form={form}
      required={required}
      disabled={disabled}
      value={selected?.value ?? null}
      inputRef={(input) => {
        const owner = input?.form;
        if (!owner || value !== undefined) return;
        const reset = (event: Event) => {
          queueMicrotask(() => {
            if (!event.defaultPrevented) setChoice(defaultValue);
          });
        };
        owner.addEventListener("reset", reset);
        return () => owner.removeEventListener("reset", reset);
      }}
      onValueChange={(next) => {
        if (next === null || next === selected?.value) return;
        if (value === undefined) setChoice(next);
        const target = { name: name ?? "", value: next };
        onChange?.({ target, currentTarget: target });
      }}
    >
      <Select.Trigger
        {...aria}
        ref={(button) => {
          // A portal outside a modal dialog is inert and sits behind its backdrop.
          dialog.current = button?.closest("dialog") ?? null;
        }}
        className={`control-select ${className ?? ""}`}
      >
        <Select.Value dir="auto">{selected?.label}</Select.Value>
        <ChevronDown size={15} aria-hidden />
      </Select.Trigger>
      <Select.Portal container={dialog}>
        <Select.Positioner
          className="control-positioner"
          positionMethod="fixed"
          alignItemWithTrigger={false}
          align="start"
          sideOffset={5}
          collisionPadding={8}
        >
          <Select.Popup className="control-popup">
            <Select.List className="control-list" aria-labelledby={triggerId}>
              {options.map((item) => (
                <Select.Item
                  key={item.value}
                  value={item.value}
                  disabled={item.disabled}
                  className="control-option"
                >
                  <Select.ItemText dir="auto">{item.label}</Select.ItemText>
                  <Select.ItemIndicator>
                    <Check size={15} aria-hidden />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

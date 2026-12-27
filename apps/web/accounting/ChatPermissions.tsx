import { useState } from "react";
import { Menu } from "@base-ui/react/menu";
import { Lock, PenLine, ShieldCheck, ShieldOff } from "lucide-react";
import { permissions, type Permission } from "./chatActions";

export const permissionIcons = {
  supervised: Lock,
  edits: PenLine,
  auto: ShieldCheck,
  full: ShieldOff,
};

export function ChatPermissions({
  value,
  change,
}: {
  value: Permission;
  change: (mode: Permission) => void;
}) {
  const [preview, show] = useState<Permission>();
  const shown = permissions.find((option) => option.id === (preview ?? value))!;
  return (
    <>
      <div className="aa-permission-caption">Permissions</div>
      <Menu.RadioGroup
        aria-label="Permissions"
        value={value}
        onValueChange={change}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
          );
          const index = items.findIndex((item) => item === document.activeElement);
          event.preventDefault();
          event.stopPropagation();
          items[
            (index + (event.key === "ArrowLeft" ? -1 : 1) + items.length) % items.length
          ]?.focus();
        }}
      >
        {permissions.map((option) => {
          const Icon = permissionIcons[option.id];
          return (
            <Menu.RadioItem
              key={option.id}
              value={option.id}
              label={option.label}
              aria-label={option.label}
              aria-description={option.detail}
              closeOnClick
              onPointerEnter={() => show(option.id)}
              onPointerLeave={() => show(undefined)}
              onFocus={() => show(option.id)}
              onBlur={() => show(undefined)}
            >
              <Icon size={14} aria-hidden />
            </Menu.RadioItem>
          );
        })}
      </Menu.RadioGroup>
      <div aria-hidden="true">
        <strong>{shown.label}</strong>
        <small>{shown.detail}</small>
      </div>
    </>
  );
}

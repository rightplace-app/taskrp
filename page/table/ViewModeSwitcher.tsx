// The task views' switcher in the header: one icon button per view. Hovering a button shows the view's
// name below it in the header tooltip the RightPlace window uses (HeaderTooltip from @rightplace/ui).
// A Core UI without that export has no tooltip here; each button still carries its name as aria-label.
import type { ComponentType, ReactNode } from "react";
import * as RPUI from "@rightplace/ui";

export interface ViewModeOption<Mode extends string> {
  mode: Mode;
  label: string;
  Icon: ComponentType<{ size?: number; className?: string }>;
}

type TooltipComponent = ComponentType<{ label: string; children: ReactNode }>;

// Namespace read: on an older Core UI the export is missing and the buttons show no tooltip.
const HeaderTooltip = Reflect.get(RPUI, "HeaderTooltip") as TooltipComponent | undefined;

export function ViewModeSwitcher<Mode extends string>({ options, value, onChange, className }: {
  options: readonly ViewModeOption<Mode>[];
  value: Mode;
  onChange: (mode: Mode) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label="View" className={`comp-stage-toolbar__view-toggle flex rounded-md bg-foreground/[0.05] p-0.5 gap-0.5 ${className ?? ""}`}>
      {options.map(({ mode, label, Icon }) => {
        const active = mode === value;
        const button = (
          <button
            type="button"
            aria-label={label}
            aria-pressed={active}
            data-view-mode={mode}
            onClick={() => onChange(mode)}
            className={`comp-stage-toolbar__view-btn flex items-center justify-center w-7 h-6 rounded ${
              active ? "bg-background shadow-sm text-foreground" : "text-foreground/40 hover:text-foreground/60"
            }`}
          >
            <Icon size={14} className="shrink-0" />
          </button>
        );
        return HeaderTooltip ? <HeaderTooltip key={mode} label={label}>{button}</HeaderTooltip> : <span key={mode} className="inline-flex">{button}</span>;
      })}
    </div>
  );
}

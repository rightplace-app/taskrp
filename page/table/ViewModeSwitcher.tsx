// The task views' switcher in the header: one icon button per view; the current view also shows its name.
// Hovering another view's button shows its name below it in the header tooltip the RightPlace window uses.
// Where there is none, each button still carries its name as aria-label.
import type { ComponentType } from "react";
import { Tip } from "../lib/Tip";

export interface ViewModeOption<Mode extends string> {
  mode: Mode;
  label: string;
  Icon: ComponentType<{ size?: number; className?: string }>;
}

export function ViewModeSwitcher<Mode extends string>({ options, value, onChange, className, compact = false }: {
  options: readonly ViewModeOption<Mode>[];
  value: Mode;
  onChange: (mode: Mode) => void;
  className?: string;
  /** A narrow bar: the current view shows its icon only (its name stays in the tooltip and aria-label). */
  compact?: boolean;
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
            // Sizes in pixels: the bar is 32px high whatever the text size, and at the smaller text sizes
            // the buttons had shrunk to 23 by 20, small for a control used this often.
            className={`comp-stage-toolbar__view-btn flex items-center justify-center gap-1 h-[26px] rounded ${
              active ? `${compact ? "w-[30px]" : "px-2"} font-medium bg-background shadow-sm text-foreground` : "w-[30px] text-foreground/70 hover:text-foreground"
            }`}
          >
            <Icon size={15} className="shrink-0" />
            {active && !compact && <span className="comp-stage-toolbar__view-label whitespace-nowrap">{label}</span>}
          </button>
        );
        // The current view shows its name already; the others name themselves in the tooltip.
        return active && !compact ? <span key={mode} className="inline-flex">{button}</span> : <Tip key={mode} label={label} className="inline-flex">{button}</Tip>;
      })}
    </div>
  );
}

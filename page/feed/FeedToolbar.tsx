// The Feed's toolbar (F6): kind, group, who and ticket filters. The filters are passed to listFeed,
// so a page fills with matches.
import { ChevronDown, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger, SegmentedToggle } from "@rightplace/ui";
import type { FeedFilters, FeedKind } from "./feedApi";

export type FeedKindFilter = "all" | "comment" | "log" | "pipeline" | "progress";

const KIND_OPTIONS: { value: FeedKindFilter; label: string; title: string }[] = [
  { value: "all", label: "All", title: "Comments, changes and pipeline events" },
  { value: "comment", label: "Comments", title: "Only comments" },
  { value: "log", label: "Changes", title: "Only ticket changes (the Log)" },
  { value: "pipeline", label: "Pipelines", title: "Only pipeline events" },
  { value: "progress", label: "Progress", title: "Every progress report of running pipeline steps" },
];

/** The view state of the toolbar, kept per board. */
export interface FeedToolbarState {
  kind: FeedKindFilter;
  groupId: string | null;
  /** "user", "agent", "account:<a person's account>" or "name:<actor name>"; null = everyone. */
  who: string | null;
  ticket: { taskId: string; label: string } | null;
}

export const EMPTY_FEED_TOOLBAR: FeedToolbarState = { kind: "all", groupId: null, who: null, ticket: null };

/** `me`: the account of the person at this computer, whose older entries say "You" and no account. */
export function toFilters(state: FeedToolbarState, me?: string): FeedFilters {
  const filters: FeedFilters = {};
  if (state.kind !== "all") filters.kinds = [state.kind as FeedKind];
  if (state.groupId) filters.groupIds = [state.groupId];
  if (state.ticket) filters.taskIds = [state.ticket.taskId];
  if (state.who === "user" || state.who === "agent") filters.actor = { kind: state.who };
  else if (state.who?.startsWith("account:")) {
    const accountId = state.who.slice(8);
    filters.actor = { accountId, ...(accountId === me ? { name: "You" } : {}) };
  } else if (state.who?.startsWith("name:")) filters.actor = { name: state.who.slice(5) };
  return filters;
}

export function hasFilters(state: FeedToolbarState): boolean {
  return state.kind !== "all" || !!state.groupId || !!state.who || !!state.ticket;
}

export interface FeedToolbarProps {
  state: FeedToolbarState;
  onChange: (next: FeedToolbarState) => void;
  groups: readonly { id: string; title: string }[];
  /** Who made the loaded items, and the people of the board, for the Who menu. */
  names: readonly { value: string; label: string }[];
  /** The ticket of the item opened last: offered as "Only <ticket>". */
  openTicket?: { taskId: string; label: string } | null;
}

function Menu({ label, active, value, options, onChange, className }: {
  label: string;
  active: boolean;
  value: string;
  options: { value: string; label: string; separatorBefore?: boolean }[];
  onChange: (value: string) => void;
  className: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={`comp-task-feed__menu ${className}${active ? " comp-task-feed__menu--active" : ""}`}>
          <span className="comp-task-feed__menu-label">{label}</span>
          <ChevronDown size={12} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[320px] overflow-auto">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {options.flatMap((option) => [
            ...(option.separatorBefore ? [<DropdownMenuSeparator key={`sep:${option.value}`} />] : []),
            <DropdownMenuRadioItem key={option.value} value={option.value}>{option.label}</DropdownMenuRadioItem>,
          ])}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function FeedToolbar({ state, onChange, groups, names, openTicket }: FeedToolbarProps) {
  const group = groups.find((entry) => entry.id === state.groupId);
  const whoLabel = state.who === "user" ? "People" : state.who === "agent" ? "Agents" : state.who ? names.find((one) => one.value === state.who)?.label ?? (state.who.startsWith("name:") ? state.who.slice(5) : "One person") : "Everyone";
  return (
    <div className="comp-task-feed__toolbar" style={{ height: "var(--toolbar-height)" }}>
      <SegmentedToggle
        size="md"
        className="comp-task-feed__kinds"
        aria-label="Show"
        value={state.kind}
        onChange={(kind) => onChange({ ...state, kind: kind as FeedKindFilter })}
        options={KIND_OPTIONS}
      />
      <Menu
        className="comp-task-feed__group-filter"
        label={group?.title ?? "All groups"}
        active={!!group}
        value={state.groupId ?? ""}
        options={[{ value: "", label: "All groups" }, ...groups.map((entry, i) => ({ value: entry.id, label: entry.title, separatorBefore: i === 0 }))]}
        onChange={(groupId) => onChange({ ...state, groupId: groupId || null })}
      />
      <Menu
        className="comp-task-feed__who-filter"
        label={whoLabel}
        active={!!state.who}
        value={state.who ?? ""}
        options={[
          { value: "", label: "Everyone" },
          { value: "user", label: "People", separatorBefore: true },
          { value: "agent", label: "Agents" },
          ...names.map((one, i) => ({ ...one, separatorBefore: i === 0 })),
        ]}
        onChange={(who) => onChange({ ...state, who: who || null })}
      />
      {!state.ticket && openTicket && (
        <button type="button" className="comp-task-feed__menu comp-task-feed__only-ticket" title={`Show only ${openTicket.label}`} onClick={() => onChange({ ...state, ticket: openTicket })}>
          <span className="comp-task-feed__menu-label">Only {openTicket.label.split(" ")[0]}</span>
        </button>
      )}
      {state.ticket && (
        <span className="comp-task-feed__ticket-filter" title={state.ticket.label}>
          <span className="comp-task-feed__ticket-filter-label">{state.ticket.label}</span>
          <button type="button" aria-label="Show every ticket" onClick={() => onChange({ ...state, ticket: null })}><X size={12} /></button>
        </span>
      )}
    </div>
  );
}

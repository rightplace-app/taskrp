// "Display": the layout, the sections and the order of the tickets (docs/views-design.md).
import { ChevronDown } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@rightplace/ui";
import { ViewModeSwitcher, type ViewModeOption } from "../table/ViewModeSwitcher";
import type { TaskViewMode } from "../table/viewMode";
import { GROUP_BYS, SORT_BYS, type GroupBy, type Look, type SortBy } from "./display";
import { GROUP_LABEL, SORT_LABEL } from "./filterText";

/** Kanban's columns are the statuses; Calendar, Gantt and Graph have an order of their own. */
const GROUPED: readonly TaskViewMode[] = ["list", "table"];
const SORTED: readonly TaskViewMode[] = ["list", "table", "kanban"];

export function DisplayMenu({ look, layouts, onChange }: { look: Look; layouts: readonly ViewModeOption<TaskViewMode>[]; onChange(next: Partial<Look>): void }) {
  const choice = <Value extends string>(name: string, value: Value, values: readonly Value[], labels: Record<Value, string>, pick: (next: Value) => void) => (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="comp-task-display__row"><span>{name}</span><span className="comp-task-display__value">{labels[value]}</span></DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => pick(next as Value)}>
          {values.map((one) => <DropdownMenuRadioItem key={one} value={one}>{labels[one]}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className="comp-task-display__button">Display<ChevronDown className="opacity-70" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="comp-task-display">
        <div className="comp-task-display__row comp-task-display__row--layout"><span>Layout</span><ViewModeSwitcher options={layouts} value={look.layout} onChange={(layout) => onChange({ layout })} compact /></div>
        <DropdownMenuSeparator />
        {GROUPED.includes(look.layout) && choice<GroupBy>("Group by", look.groupBy, GROUP_BYS, GROUP_LABEL, (groupBy) => onChange({ groupBy }))}
        {SORTED.includes(look.layout) && choice<SortBy>("Sort by", look.sortBy, SORT_BYS, SORT_LABEL, (sortBy) => onChange({ sortBy }))}
        <DropdownMenuItem className="comp-task-display__row" onSelect={(event) => { event.preventDefault(); onChange({ subtasks: !look.subtasks }); }}>
          <span>Subtasks</span><span className="comp-task-display__value">{look.subtasks ? "Shown" : "Hidden"}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

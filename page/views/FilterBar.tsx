// The filters over the tickets: a chip for each, and the menu that adds one (docs/views-design.md).
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ListFilter, Plus, X } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Input } from "@rightplace/ui";
import type { Label, Task, TaskAssignee } from "../compat/stageAtoms";
import { AssigneeIcon, assigneesOf, useAssigneeName } from "../pages/stages/AssigneePicker";
import { PRIORITY_OPTIONS, STATUS_OPTIONS, StatusIcon } from "../pages/stages/statusMeta";
import { usePeople } from "../lib/people";
import { sameFilter } from "./display";
import { DATE_FIELDS, DATE_WORDS, FIELDS, isBlank, OPS, RELATIONS, type Field, type ViewFilter } from "./filter";
import { dateLabel, FIELD_LABEL, opLabel, RELATION_LABEL } from "./filterText";
import { PriorityIcon } from "./sections";

interface Option { value: string; label: string; icon?: ReactNode }
export interface FilterChoices {
  tasks: Task[];
  labels: readonly Label[];
  groups: readonly { id: string; title: string }[];
  folders: readonly { id: string; title: string }[];
  pipelines: readonly { id: string; title: string }[];
}

/** The values a filter can have, by field. */
function useOptions({ tasks, labels, groups, folders, pipelines }: FilterChoices): Partial<Record<Field, Option[]>> {
  const { people } = usePeople();
  const nameOf = useAssigneeName();
  return useMemo(() => {
    const named = (list: readonly { id: string; title: string }[]): Option[] => list.map(({ id, title }) => ({ value: id, label: title || "Untitled" }));
    const person = ({ accountId, name }: { accountId: string; name: string }): TaskAssignee => ({ kind: "user", id: accountId, name });
    const option = (who: TaskAssignee): Option => ({ value: `${who.kind}:${who.id}`, label: nameOf(who), icon: <AssigneeIcon assignee={who} /> });
    const mine = people.find((one) => one.me);
    const others = people.filter((one) => !one.me).map((one) => option(person(one as { accountId: string; name: string })));
    const listed = new Set(others.map((one) => one.value).concat(mine ? `user:${mine.accountId}` : []));
    const words: Option[] = [
      { value: "me", label: "Me", icon: <AssigneeIcon assignee={mine ? person(mine as { accountId: string; name: string }) : { kind: "user", id: "", name: "" }} /> },
      { value: "agent", label: "Any agent", icon: <AssigneeIcon assignee={{ kind: "agent", id: "", name: "" }} /> },
    ];
    const known = assigneesOf(tasks);
    const who = [...words, ...others, ...known.map(option).filter((one) => !listed.has(one.value))];
    return {
      status: STATUS_OPTIONS.map(({ value, label }) => ({ value, label, icon: <StatusIcon status={value} /> })),
      priority: PRIORITY_OPTIONS.map(({ value, label }) => ({ value, label, icon: <PriorityIcon priority={value} /> })),
      assignee: who,
      creator: who,
      label: [...labels].sort((a, b) => a.name.localeCompare(b.name)).map(({ id, name, color }) => ({ value: id, label: name, icon: <span className="comp-task-view-dot" style={{ background: color }} /> })),
      group: named(groups), folder: named(folders), pipeline: named(pipelines),
      relation: RELATIONS.map((value) => ({ value, label: RELATION_LABEL[value] })),
      decision: [{ value: "waits", label: "Waiting for an answer" }],
    };
  }, [people, nameOf, tasks, labels, groups, folders, pipelines]);
}

const valueText = (filter: ViewFilter, options: Option[] | undefined): string =>
  filter.op === "empty" ? "" : DATE_FIELDS.includes(filter.field) ? filter.values.map(dateLabel).join(", ") : filter.field === "text" ? `“${filter.values[0] ?? ""}”`
    : filter.values.map((value) => options?.find((one) => one.value === value)?.label ?? "Deleted").join(", ");

/** So many values have a field to find one. */
const MANY = 10;
const stopKeys = (event: KeyboardEvent) => { if (event.key !== "Escape") event.stopPropagation(); };

/** The operators of one filter, and its values. */
function FilterEditor({ filter, options, onChange }: { filter: ViewFilter; options: Option[] | undefined; onChange(next: ViewFilter): void }) {
  const [words, setWords] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const isDate = DATE_FIELDS.includes(filter.field);
  const takesWords = filter.field === "text" || (options?.length ?? 0) > MANY;
  // The menu takes the focus when it opens.
  useEffect(() => {
    if (!takesWords) return;
    const frame = requestAnimationFrame(() => field.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [takesWords]);
  const toggle = (value: string) => onChange({ ...filter, values: filter.values.includes(value) ? filter.values.filter((one) => one !== value) : [...filter.values, value] });
  const day = /^\d/.test(filter.values[0] ?? "") ? filter.values[0] : "";
  const found = (options ?? []).filter((one) => one.label.toLowerCase().includes(words.trim().toLowerCase()));
  return (
    <>
      <div className="comp-task-view-filter__ops" role="group" aria-label={`${FIELD_LABEL[filter.field]}: how`}>
        {OPS[filter.field].map((op) => (
          <button key={op} type="button" className="comp-task-view-filter__op" aria-pressed={op === filter.op}
            onClick={() => onChange({ ...filter, op, values: op === "empty" ? [] : filter.values })}>{opLabel({ field: filter.field, op }, true)}</button>
        ))}
      </div>
      {filter.op !== "empty" && <DropdownMenuSeparator />}
      {filter.op === "empty" ? null : isDate ? (
        <>
          <div className="comp-task-view-filter__field" onKeyDown={stopKeys}>
            <Input type="date" value={day} aria-label="Day" onChange={(event) => { if (event.target.value) onChange({ ...filter, values: [event.target.value] }); }} />
          </div>
          {DATE_WORDS.map((word) => (
            <DropdownMenuCheckboxItem key={word} checked={filter.values[0] === word} onSelect={(event) => event.preventDefault()} onCheckedChange={() => onChange({ ...filter, values: [word] })}>
              {dateLabel(word)}
            </DropdownMenuCheckboxItem>
          ))}
        </>
      ) : filter.field === "text" ? (
        <div className="comp-task-view-filter__field" onKeyDown={stopKeys}>
          <Input ref={field} value={filter.values[0] ?? ""} maxLength={200} placeholder="Words in the title or text" aria-label="Words" onChange={(event) => onChange({ ...filter, values: [event.target.value] })} />
        </div>
      ) : (
        <>
          {takesWords && (
            <div className="comp-task-view-filter__field" onKeyDown={stopKeys}>
              <Input ref={field} value={words} placeholder={`Find ${FIELD_LABEL[filter.field].toLowerCase()}`} aria-label="Find" onChange={(event) => setWords(event.target.value)} />
            </div>
          )}
          <div className="comp-task-view-filter__values">
            {found.map(({ value, label, icon }) => (
              <DropdownMenuCheckboxItem key={value} data-value={value} checked={filter.values.includes(value)} onSelect={(event) => event.preventDefault()} onCheckedChange={() => toggle(value)}>
                <span className="comp-task-view-filter__value">{icon}<span>{label}</span></span>
              </DropdownMenuCheckboxItem>
            ))}
            {found.length === 0 && <div className="comp-task-view-filter__none">{options?.length ? "Nothing found" : "None yet"}</div>}
          </div>
        </>
      )}
    </>
  );
}

/** "+ Filter": the fields, then the values of the one that was picked. */
export function AddFilter({ filters, choices, onChange, button }: { filters: ViewFilter[]; choices: FilterChoices; onChange(next: ViewFilter[]): void; button?: ReactNode }) {
  const options = useOptions(choices);
  const [open, setOpen] = useState(false);
  /** The filter that is being made, and those before it. */
  const [made, setMade] = useState<ViewFilter | null>(null);
  const before = useRef(filters);
  const put = (next: ViewFilter) => {
    setMade(next);
    onChange(isBlank(next) ? before.current : [...before.current, next]);
  };
  return (
    <DropdownMenu open={open} onOpenChange={(now) => { setOpen(now); if (now) { before.current = filters; setMade(null); } }}>
      <DropdownMenuTrigger asChild>
        {button ?? <Button type="button" variant="ghost" className="comp-task-view-filters__add"><Plus />Filter</Button>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="comp-task-view-filter__menu">
        {made ? (
          <><DropdownMenuLabel>{FIELD_LABEL[made.field]}</DropdownMenuLabel><FilterEditor key={made.field} filter={made} options={options[made.field]} onChange={put} /></>
        ) : FIELDS.map((field) => (
          <DropdownMenuItem key={field} data-field={field} onSelect={(event) => { event.preventDefault(); setMade({ field, op: OPS[field][0], values: [] }); }}>{FIELD_LABEL[field]}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The button of the bar outside a view. It stays when the first filter is set: the menu would close with it. */
export const FilterButton = <Button type="button" variant="outline" aria-label="Filter" className="comp-stage-toolbar__filter-btn"><ListFilter />Filter</Button>;

export function FilterBar({ filters, saved, choices, onChange, children, addsElsewhere = false }: {
  filters: ViewFilter[];
  /** What the open view has saved: the others are marked as changed. */
  saved?: ViewFilter[];
  choices: FilterChoices;
  onChange(next: ViewFilter[]): void;
  /** At the right: Reset, Save. */
  children?: ReactNode;
  /** "+ Filter" stands elsewhere. */
  addsElsewhere?: boolean;
}) {
  const options = useOptions(choices);
  /** The filter whose menu is open, as it is now: one that says nothing stays until the menu closes. */
  const [open, setOpen] = useState<number | null>(null);
  const put = (index: number, next: ViewFilter) => onChange(filters.map((one, i) => (i === index ? next : one)));
  return (
    <div className="comp-task-view-filters" role="group" aria-label="Filters">
      {filters.map((filter, index) => {
        const changed = !!saved && !saved.some((one) => sameFilter(one, filter));
        const text = valueText(filter, options[filter.field]);
        const name = `${FIELD_LABEL[filter.field]} ${opLabel(filter, filter.values.length > 1)} ${text}`.trim();
        return (
          <span key={`${filter.field}:${index}`} className={`comp-task-view-filter${changed ? " comp-task-view-filter--changed" : ""}`} data-field={filter.field}>
            <DropdownMenu open={open === index} onOpenChange={(now) => { setOpen(now ? index : null); if (!now && isBlank(filter)) onChange(filters.filter((_, i) => i !== index)); }}>
              <DropdownMenuTrigger asChild>
                <button type="button" className="comp-task-view-filter__open" title={name}>
                  <span className="comp-task-view-filter__what">{FIELD_LABEL[filter.field]} {opLabel(filter, filter.values.length > 1)}</span>
                  {text && <span className="comp-task-view-filter__text">{text}</span>}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="comp-task-view-filter__menu">
                <FilterEditor filter={filter} options={options[filter.field]} onChange={(next) => put(index, next)} />
              </DropdownMenuContent>
            </DropdownMenu>
            <button type="button" className="comp-task-view-filter__remove" aria-label={`Remove: ${name}`} onClick={() => onChange(filters.filter((_, i) => i !== index))}><X size={12} aria-hidden /></button>
          </span>
        );
      })}
      {!addsElsewhere && <AddFilter filters={filters} choices={choices} onChange={onChange} />}
      {children && <span className="comp-task-view-filters__end">{children}</span>}
    </div>
  );
}

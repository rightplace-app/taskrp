// What a filter is called on the screen.
import type { DATE_WORDS, Field, Op, ViewFilter } from "./filter";
import type { GroupBy, SortBy } from "./display";

export const FIELD_LABEL: Record<Field, string> = {
  status: "Status", priority: "Priority", assignee: "Assignee", creator: "Creator", label: "Label", group: "Group", folder: "Folder", pipeline: "Pipeline",
  due: "Due", start: "Start", created: "Created", updated: "Updated", done: "Done", relation: "Relation", decision: "Decision", text: "Text",
};
const DATE_LABEL: Record<(typeof DATE_WORDS)[number], string> = {
  today: "Today", yesterday: "Yesterday", tomorrow: "Tomorrow", "this-week": "This week", "last-week": "Last week", "next-week": "Next week", "this-friday": "This Friday",
  "this-month": "This month", "last-7-days": "Last 7 days", "last-30-days": "Last 30 days", "next-7-days": "Next 7 days", "next-30-days": "Next 30 days",
};
export const dateLabel = (value: string): string => {
  const word = (DATE_LABEL as Record<string, string>)[value];
  if (word) return word;
  const at = new Date(`${value}T12:00:00`);
  return Number.isNaN(at.getTime()) ? value : at.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};
export const RELATION_LABEL: Record<string, string> = { blocked: "Waits on another ticket", blocks: "Another ticket waits on it", "has-subtasks": "Has subtasks", "is-subtask": "Is a subtask" };

export function opLabel({ field, op }: Pick<ViewFilter, "field" | "op">, several = false): string {
  const words: Record<Op, string> = { any: several ? "is any of" : "is", all: "includes all of", not: several ? "is none of" : "is not", empty: "is empty", before: "before", after: "after", in: "is", has: "contains" };
  if (field === "label") return op === "any" ? (several ? "includes any of" : "includes") : op === "not" ? (several ? "includes none of" : "does not include") : words[op];
  if (field === "text" && op === "not") return "does not contain";
  if (field === "assignee" && op === "empty") return "is nobody";
  if ((field === "due" || field === "start") && op === "empty") return "is not set";
  return words[op];
}

export const GROUP_LABEL: Record<GroupBy, string> = { none: "Nothing", status: "Status", priority: "Priority", assignee: "Assignee", label: "Label", group: "Group" };
export const SORT_LABEL: Record<SortBy, string> = {
  manual: "Own order", due: "Due date, earliest first", start: "Start date, earliest first", priority: "Priority, highest first", created: "Created, newest first",
  updated: "Updated, newest first", done: "Done, newest first", title: "Title",
};

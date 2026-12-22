// The search of the app's left sidebar for a board (`toolbar.search`): every ticket at any depth,
// the pipelines, the groups and the views, from what the page already holds. Pure.
import type { SidebarItem } from "@rightplace/applet-sdk/v2";
import type { ContextRequest } from "../compat/copyContext";
import type { Task } from "../compat/stageAtoms";
import { fuzzyMatchText } from "../lib/fuzzyText";
import { matchesTicket, ticketLabel } from "../lib/ticketNumber";
import { isArchived } from "./archive";
import { groupIdOfRoot, listGroups, type GroupsState } from "./groups";

/** The host draws a search result's rows in this block (`select`, `contextMenu`). */
export const SEARCH_BLOCK = "search";
export const MAX_SEARCH_RESULTS = 100;

export type SearchTarget = { kind: "ticket" | "pipeline" | "group" | "view"; id: string };

const KINDS = ["ticket", "pipeline", "group", "view"] as const;
const resultId = (kind: SearchTarget["kind"], id: string) => `${kind}:${id}`;

/** What a result's row stands for; null for an id this search did not make. */
export function searchTarget(rowId: string): SearchTarget | null {
  const kind = KINDS.find((entry) => rowId.startsWith(`${entry}:`));
  return kind ? { kind, id: rowId.slice(kind.length + 1) } : null;
}

interface SearchEntry {
  item: SidebarItem;
  /** Set for tickets: "TASK-12", "#12" and "12" find them too. */
  task?: Task;
  /** Added to the score: few pipelines and groups before many tickets, archived tickets last. */
  bonus: number;
}

export interface BoardSearchInput {
  tasks: readonly Task[];
  groupsState: GroupsState;
  /** The rows above the groups ("All tasks", "Feed", …). */
  views: readonly { id: string; label: string }[];
  pipelines: readonly { id: string; title: string; state: string }[];
  contexts?: {
    task?: (id: string, title: string) => ContextRequest;
    group: (id: string, title: string) => ContextRequest;
    pipeline: (id: string, title: string) => ContextRequest;
  };
}

const STATUS_ICON: Record<Task["status"], Pick<SidebarItem, "icon" | "iconTone">> = {
  backlog: { icon: "CircleDashed", iconTone: "muted" },
  todo: { icon: "Circle" },
  "in-progress": { icon: "LoaderCircle", iconTone: "blue" },
  review: { icon: "MessageSquare", iconTone: "amber" },
  done: { icon: "CircleCheck", iconTone: "green" },
  canceled: { icon: "CircleX", iconTone: "muted" },
};

/** Everything that can be found, once per board change; a query then only matches titles. */
export function boardSearchEntries({ tasks, groupsState, views, pipelines, contexts }: BoardSearchInput, ticketPrefix?: string | null): SearchEntry[] {
  const groupTitles = new Map(listGroups(groupsState).map((group) => [group.id, group.title]));
  const out: SearchEntry[] = [
    ...views.map((view): SearchEntry => ({ bonus: 0.1, item: { id: resultId("view", view.id), label: view.label, icon: "Layers", description: "View" } })),
    ...pipelines.map((pipeline): SearchEntry => ({
      bonus: 0.1,
      item: {
        id: resultId("pipeline", pipeline.id), label: pipeline.title, icon: "Workflow", description: "Pipeline",
        ...(contexts ? { context: contexts.pipeline(pipeline.id, pipeline.title) } : {}),
      },
    })),
    ...[...groupTitles].map(([id, title]): SearchEntry => ({
      bonus: 0.1,
      item: { id: resultId("group", id), label: title, icon: "Rows3", description: "Group", ...(contexts ? { context: contexts.group(id, title) } : {}) },
    })),
  ];
  const walk = (list: readonly Task[], group: string | undefined, archivedAbove: boolean) => {
    for (const task of list) {
      const archived = archivedAbove || isArchived(task);
      const label = task.title.trim() || "Untitled";
      const place = [ticketLabel(ticketPrefix, task.number), archived ? "Archive" : group].filter(Boolean).join(" · ");
      out.push({
        task,
        bonus: archived ? -0.5 : 0,
        item: {
          id: resultId("ticket", task.id), label, ...STATUS_ICON[task.status],
          ...(place ? { description: place } : {}),
          ...(archived ? { muted: true } : {}),
        },
      });
      walk(task.children, group, archived);
    }
  };
  for (const root of tasks) walk([root], groupTitles.get(groupIdOfRoot(groupsState, root.id)), false);
  return out;
}

/** The best matches first; null for an empty query (the menu shows). */
export function searchBoard(entries: readonly SearchEntry[], query: string, options: { ticketPrefix?: string | null; contexts?: BoardSearchInput["contexts"] } = {}): SidebarItem[] | null {
  const text = query.trim();
  if (!text) return null;
  const found: { entry: SearchEntry; score: number; ranges: [number, number][] }[] = [];
  for (const entry of entries) {
    const match = fuzzyMatchText(entry.item.label, text);
    if (entry.task && matchesTicket(entry.task, text, options.ticketPrefix)) found.push({ entry, score: 10, ranges: match?.ranges ?? [] });
    else if (match) found.push({ entry, score: match.score + entry.bonus, ranges: match.ranges });
  }
  found.sort((a, b) => b.score - a.score);
  const contextOf = options.contexts?.task;
  return found.slice(0, MAX_SEARCH_RESULTS).map(({ entry: { item, task }, ranges }) => ({
    ...item,
    ...(ranges.length > 0 ? { highlights: { label: ranges } } : {}),
    ...(task && contextOf ? { context: contextOf(task.id, item.label) } : {}),
  }));
}

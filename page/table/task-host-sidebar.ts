// The group list of the Task table as a model for the app's left sidebar
// (`ctx.sdk.workspaces.setSidebar`). Pure: the state and every action stay in TaskTableView.
import type { ContextRequest } from "../compat/copyContext";
import type { SidebarItem, SidebarModel } from "@rightplace/applet-sdk/v2";
import { SIDEBAR_FOLDER_ID_PREFIX, type SidebarFoldersResult } from "../compat/sidebarFolders";
import { ALL_TASKS } from "./buildRows";
import { ARCHIVE } from "./archive";
import { FEED } from "../feed/feedApi";
import { DECISIONS } from "../decisions/decisionsApi";
import { INSIGHTS } from "../insights/insightsApi";
import { isViewsRow, VIEWS } from "../views/viewRows";
import { isFolder, isMessagesRow, MESSAGES, placeOfRow } from "../messages/messagesApi";
import { groupStrings } from "./groupStrings";
import { agoText } from "../graph/pipelineOverlay";

export const VIEWS_BLOCK = "task-views";
export const GROUPS_BLOCK = "task-groups";
export const ADD_GROUP_ACTION = "add-group";
export const ADD_FOLDER_ACTION = "add-folder";
/** The host keeps the open folders of the Groups tree under this key. */
export const GROUP_FOLDERS_KEY = "groups";
export const PIPELINES_BLOCK = "task-pipelines";
export const NEW_PIPELINE_ACTION = "new-pipeline";
/** The row under the pipelines that shows the rest of them, or only the live ones again. */
export const MORE_PIPELINES_BLOCK = "task-pipelines-more";
/** The two sections the person can fold. */
export const PIPELINES_SECTION = "task-pipelines-section";
export const GROUPS_SECTION = "task-groups-section";
/** At most this many pipelines stand above the groups until the person asks for all. */
const LIVE_MAX = 5;
/** A running pipeline that has not moved for a day no longer counts as running here. */
const LIVE_QUIET_SEC = 86_400;

/** A pipeline row of the sidebar's Pipelines block (plan W6, W6b): title, state, current step. */
export interface PipelineSidebarRow {
  id: string;
  title: string;
  state: string;
  stepCount: number;
  passedCount: number;
  currentTitle?: string;
  /** The current step's stored state; "pending" reads "Queued". */
  currentState?: string;
  runner?: string | null;
  progress?: string | null;
  /** A running step with no update for 10 minutes. */
  stalled?: boolean;
  /** "went back to step N", from the latest event. */
  note?: string;
  /** The pipeline this one is a sub-pipeline of (docs/sub-pipelines-design.md). */
  parentId?: string | null;
  /** Seconds since the last update of any of its steps (absent: none yet). */
  quietSec?: number;
  /** A step waits for the person's decision. */
  waiting?: boolean;
  /** A real problem (every open step waits on another ticket, or a step went back): the only amber state. */
  problem?: string;
}


/** The running icon fades with quiet time (owner, 2026-12-21): under 10 minutes indigo, then
 *  blue to 30 minutes, dark gray to an hour, light gray after. Amber only for a problem. */
function runningTone(row: PipelineSidebarRow): SidebarItem["iconTone"] {
  if (row.problem) return "amber";
  const quiet = row.quietSec ?? 0;
  if (quiet < 600) return "indigo";
  if (quiet < 1800) return "blue";
  if (quiet < 3600) return "default";
  return "muted";
}

/** A row with the rows of a closed parent (SidebarItem.flyout of a newer SDK). */
export type SidebarRow = SidebarItem & { flyout?: SidebarRow[] };

/** The pipeline rows as a flat list (owner, 2026-12-21): a one-line name (cut with an ellipsis), a second line with a
 *  progress bar, passed/total and the last update, a sub-pipeline indented under its parent, and the
 *  open/close chevron on the right. Needs the host features itemIndent, itemToggle, progressBar.
 *  With `flyout` a closed parent carries its sub-pipelines, which the host lists beside the sidebar
 *  while the pointer is on it (owner, 2026-12-22; feature itemFlyout). */
export function pipelineSidebarRows(rows: readonly PipelineSidebarRow[], open: ReadonlySet<string>, flyout = false): SidebarRow[] {
  const ids = new Set(rows.map((row) => row.id));
  const childrenOf = new Map<string, PipelineSidebarRow[]>();
  for (const row of rows) {
    if (row.parentId && ids.has(row.parentId)) childrenOf.set(row.parentId, [...(childrenOf.get(row.parentId) ?? []), row]);
  }
  const toRow = (row: PipelineSidebarRow): SidebarRow => {
    const running = row.state === "running";
    const meta = `${row.passedCount}/${row.stepCount}`;
    return {
      id: row.id,
      label: row.title,
      icon: PIPELINE_ICON[row.state] ?? "Workflow",
      ...(running ? { iconTone: runningTone(row) } : {}),
      ...(row.problem ? { badges: [{ text: row.problem, tone: "amber" as const }] } : {}),
      description: meta,
      // The last update at the right end of the second line; the name shimmers while an agent is on it (under 10 minutes quiet).
      ...(running && typeof row.quietSec === "number" ? { trailing: agoText(row.quietSec) } : {}),
      ...(running && !row.problem && (row.quietSec ?? 0) < 600 ? { shimmer: true } : {}),
      progress: { value: row.passedCount, max: Math.max(1, row.stepCount), style: "bar" },
      ...(row.state === "paused" || row.state === "canceled" ? { muted: true } : {}),
    };
  };
  const inFlyout = (row: PipelineSidebarRow): SidebarRow => {
    const children = childrenOf.get(row.id) ?? [];
    return { ...toRow(row), ...(children.length > 0 ? { flyout: children.map(inFlyout) } : {}) };
  };
  const out: SidebarRow[] = [];
  const add = (row: PipelineSidebarRow, level: number) => {
    const children = childrenOf.get(row.id) ?? [];
    out.push({
      ...toRow(row),
      ...(level > 0 ? { indent: Math.min(level, 4) } : {}),
      ...(children.length > 0 ? { toggle: open.has(row.id) ? "open" as const : "closed" as const } : {}),
      ...(flyout && children.length > 0 && !open.has(row.id) ? { flyout: children.map(inFlyout) } : {}),
    });
    if (open.has(row.id)) for (const child of children) add(child, level + 1);
  };
  for (const row of rows) if (!row.parentId || !ids.has(row.parentId)) add(row, 0);
  return out;
}

/** The pipelines worth a place above the groups: with their sub-pipelines, those that wait for the person or have a
 *  problem, then the ones that moved last, at most five, in the person's own order. The selected one always shows. */
export function livePipelines(rows: readonly PipelineSidebarRow[], selected: string | null): PipelineSidebarRow[] {
  const ids = new Set(rows.map((row) => row.id));
  const topOf = (row: PipelineSidebarRow) => (row.parentId && ids.has(row.parentId) ? pipelineAncestors(rows, row.id).filter((id) => ids.has(id)).at(-1)! : row.id);
  const needsPerson = (row: PipelineSidebarRow) => !!row.waiting || !!row.problem;
  /** The best place any row of the family has: 0 waits for the person, 1 runs; then how long it has been quiet. */
  const rank = new Map<string, [number, number]>();
  for (const row of rows) {
    if (row.state !== "running" || !(needsPerson(row) || (row.quietSec ?? 0) < LIVE_QUIET_SEC)) continue;
    const mine: [number, number] = [needsPerson(row) ? 0 : 1, row.quietSec ?? 0];
    const best = rank.get(topOf(row));
    if (!best || mine[0] < best[0] || (mine[0] === best[0] && mine[1] < best[1])) rank.set(topOf(row), mine);
  }
  const shown = new Set([...rank].sort(([, a], [, b]) => a[0] - b[0] || a[1] - b[1]).slice(0, LIVE_MAX).map(([id]) => id));
  const picked = rows.find((row) => row.id === selected);
  if (picked) shown.add(topOf(picked));
  return rows.filter((row) => shown.has(topOf(row)));
}

/** The place a drag to the end of the live list means in the whole list: before the next pipeline that is not shown. */
export function endOfLive(rows: readonly PipelineSidebarRow[], shown: readonly PipelineSidebarRow[], moved: readonly string[]): string | null {
  const last = shown.filter((row) => !moved.includes(row.id)).at(-1);
  if (!last) return null;
  return rows.slice(rows.findIndex((row) => row.id === last.id) + 1).find((row) => !moved.includes(row.id))?.id ?? null;
}

/** The rows as a plain one-line list, each sub-pipeline right after its parent with "↳" before its name. */
export function pipelineSidebarPlain(rows: readonly PipelineSidebarRow[]): SidebarItem[] {
  const ids = new Set(rows.map((row) => row.id));
  const childrenOf = new Map<string, PipelineSidebarRow[]>();
  for (const row of rows) {
    if (row.parentId && ids.has(row.parentId)) childrenOf.set(row.parentId, [...(childrenOf.get(row.parentId) ?? []), row]);
  }
  const out: SidebarItem[] = [];
  const add = (row: PipelineSidebarRow, level: number) => {
    const item = pipelineSidebarItem(row);
    out.push(level > 0 ? { ...item, label: `${"↳ ".repeat(level)}${item.label}` } : item);
    for (const child of childrenOf.get(row.id) ?? []) add(child, level + 1);
  };
  for (const row of rows) if (!row.parentId || !ids.has(row.parentId)) add(row, 0);
  return out;
}

/** The parents drawn open: the ones the person opened and those above the selected one, except what they closed. */
export function openPipelines(p: { rows: readonly PipelineSidebarRow[]; selected: string | null; expanded?: readonly string[]; closed?: readonly string[] }): Set<string> {
  return new Set([...(p.expanded ?? []), ...pipelineAncestors(p.rows, p.selected)].filter((id) => !p.closed?.includes(id)));
}

/** The ids above a pipeline, nearest first (to open the tree down to it). */
export function pipelineAncestors(rows: readonly PipelineSidebarRow[], id: string | null): string[] {
  const parent = new Map(rows.map((row) => [row.id, row.parentId ?? null]));
  const out: string[] = [];
  let at = id ? parent.get(id) ?? null : null;
  while (at && !out.includes(at)) {
    out.push(at);
    at = parent.get(at) ?? null;
  }
  return out;
}

const PIPELINE_ICON: Record<string, string> = { draft: "PencilLine", running: "Play", paused: "Pause", done: "CircleCheck", failed: "CircleX", canceled: "Ban" };

export function pipelineSidebarItem(row: PipelineSidebarRow): SidebarItem {
  const running = row.state === "running";
  return {
    id: row.id,
    // One line, the name only (owner, 2026-12-19): the state is the icon; the running step shows on the board.
    label: row.title,
    icon: PIPELINE_ICON[row.state] ?? "Workflow",
    ...(running ? { iconTone: runningTone(row) } : {}),
    // The last update as "12m ago" (quiet), and a problem in amber.
    badges: [
      ...(row.problem ? [{ text: row.problem, tone: "amber" as const }] : []),
      ...(running && typeof row.quietSec === "number" ? [{ text: agoText(row.quietSec), tone: "muted" as const, title: "Last update" }] : []),
    ],
    trailing: `${row.passedCount}/${row.stepCount}`,
    ...(row.stepCount > 0 ? { progress: { value: row.passedCount, max: row.stepCount } } : {}),
    ...(row.state === "paused" || row.state === "canceled" ? { muted: true } : {}),
  };
}

export interface GroupSidebarRow {
  id: string;
  label: string;
  count: number;
  /** Without its number. */
  noCount?: boolean;
  done?: number;
  review?: number;
  inProgress?: number;
  note?: string;
  fresh?: boolean;
  hint?: string;
  shared?: boolean;
  toggle?: "open" | "closed";
  /** The rows of a closed one, listed beside the sidebar on hover. */
  flyout?: readonly GroupSidebarRow[];
}

export interface GroupSidebarInput {
  /** "Decisions", "Feed", "Messages" with the rows under it, "Insights", "All tasks" and "Archive" first, then the default group and the user's groups. */
  items: readonly GroupSidebarRow[];
  /** The selected group or view; "" while a pipeline is shown (one selection in the sidebar). */
  selected: string;
  /** Whether the store offers groups. */
  canAdd: boolean;
  /** The host draws `unread` (sidebarFeatures itemUnread); else the Feed's dot is a small blue badge. */
  unreadDot?: boolean;
  /** The host draws `count` as the number that stands out (sidebarFeatures itemCount); else it is plain text. */
  countBadge?: boolean;
  /** The host indents a row and draws a chevron (sidebarFeatures itemIndent, itemToggle); else the rows under Messages start with "↳". */
  nested?: boolean;
  /** Lets groups and pipelines be dragged onto a chat (sidebarFeatures "itemContext"; older hosts ignore it). */
  contexts?: SidebarContexts;
  renamingId: string | null;
  error: string | null;
  /** The sidebar's search: the typed text and what it found (null: the menu shows). */
  search?: { query: string; results: SidebarItem[] | null };
  /** The Groups tree with its folders (`useSidebarFolders` over `groupSidebarItems`); absent = the groups as a flat list. */
  folders?: Pick<SidebarFoldersResult, "block" | "editing">;
  /** The board's Pipelines block, above the groups (owner, 2026-12-19) and never inside one; absent = not shown. */
  pipelines?: { rows: readonly PipelineSidebarRow[]; selected: string | null; canAdd: boolean; /** Rows can be dragged to a new place. */ reorderable?: boolean;
    /** The parent pipelines shown open. */ expanded?: readonly string[];
    /** Parents the person closed over the selected sub-pipeline: they stay closed. */ closed?: readonly string[];
    /** The host draws the flat two-line rows (pipelineSidebarRows); else the tree. */ flat?: boolean;
    /** The host lists a closed parent's rows beside the sidebar on hover (sidebarFeatures "itemFlyout"). */ flyout?: boolean;
    /** Not read yet: skeleton rows, not the empty text. */ loading?: boolean;
    /** Show every pipeline, not only the live ones. */ all?: boolean };
  /** The sections the person folded (PIPELINES_SECTION, GROUPS_SECTION). */
  folded?: readonly string[];
  /** Not read yet: skeleton rows in place of rows without their numbers (owner, 2026-12-28). The views need a host with sidebarFeatures "listLoading". */
  loading?: { views?: boolean; groups?: boolean };
}

const isView = (id: string) => id === DECISIONS || id === FEED || isMessagesRow(id) || id === INSIGHTS || isViewsRow(id) || id === ALL_TASKS || id === ARCHIVE;
/** The group's ring: done (green), review (yellow) and in progress (blue) arcs clockwise from the
 *  top; `value` is the done count for a host that draws one arc. An empty group is an empty ring. */
function ringOf(item: GroupSidebarInput["items"][number]) {
  if (item.count <= 0) return { value: 0, max: 1 };
  const segments = [
    { value: item.done ?? 0, tone: "success" as const },
    { value: item.review ?? 0, tone: "warning" as const },
    { value: item.inProgress ?? 0, tone: "info" as const },
  ].filter((segment) => segment.value > 0);
  return { value: item.done ?? 0, max: item.count, ...(segments.length > 0 ? { segments } : {}) };
}

/** What a group or pipeline row hands an agent, by its id and name (its Copy context request). */
export interface SidebarContexts {
  group: (id: string, title: string) => ContextRequest;
  pipeline: (id: string, title: string) => ContextRequest;
  /** A folder with groups. */
  folder: (id: string, title: string) => ContextRequest;
  /** "inbox", "sent", "archive" or a folder of messages. */
  messages: (place: string, title: string) => ContextRequest;
  view: (id: string, title: string) => ContextRequest | null;
}

/** What a view row hands an agent: a place of messages, or the view. */
export const viewRequest = (contexts: SidebarContexts, id: string, label: string): ContextRequest | null =>
  isMessagesRow(id) ? contexts.messages(placeOfRow(id), label) : contexts.view(id, label);

/** The folder rows of the groups' tree, with their contexts. */
export const withFolderContexts = (rows: readonly SidebarItem[], contexts: SidebarContexts): SidebarItem[] => rows.map((row) => (
  row.id.startsWith(SIDEBAR_FOLDER_ID_PREFIX)
    ? { ...row, context: contexts.folder(row.id.slice(SIDEBAR_FOLDER_ID_PREFIX.length), row.label), ...(row.children ? { children: withFolderContexts(row.children, contexts) } : {}) }
    : row
));

const toItem = (item: GroupSidebarInput["items"][number], contexts?: SidebarContexts): SidebarItem => {
  if (isView(item.id)) {
    // The Feed is a stream, not a set of tasks: no count.
    // The Core's unread dot (sidebarFeatures itemUnread); an older host ignores it.
    if (item.id === FEED) return { id: item.id, label: item.label, icon: "Activity", ...(item.fresh ? { unread: true } : {}) };
    // Messages and its folders: the unread count, as an inbox has it; Sent: what its agent has not picked up yet, quietly, since amber says that something is wrong.
    if (item.id === MESSAGES) return { id: item.id, label: item.label, icon: "Mail", ...(item.count > 0 ? { count: item.count } : {}), ...(item.toggle ? { toggle: item.toggle } : {}) };
    if (isMessagesRow(item.id)) {
      const place = placeOfRow(item.id);
      return { id: item.id, label: item.label, icon: isFolder(place) ? "Folder" : place === "sent" ? "Send" : "Archive", indent: 1, ...(item.count === 0 ? {} : item.hint ? { badges: [{ text: String(item.count), tone: "muted" as const, title: item.hint }] } : { trailing: String(item.count) }), ...(item.shared ? { badges: [{ icon: "Users", title: "For everyone on this board" }] } : {}) };
    }
    // Insights: its numbers are on its page.
    if (item.id === INSIGHTS) return { id: item.id, label: item.label, icon: "ChartColumn" };
    // Decisions: the open count, none when nothing waits for an answer.
    if (item.id === DECISIONS) return { id: item.id, label: item.label, icon: "MessageCircleQuestion", ...(item.count > 0 ? { count: item.count } : item.note ? { trailing: item.note } : {}) };
    // The saved views, and under them the ones this person starred with their number of tickets (owner, 2026-12-29).
    if (item.id === VIEWS) return { id: item.id, label: item.label, icon: "Layers", ...(item.noCount ? {} : { trailing: String(item.count) }) };
    if (isViewsRow(item.id)) return { id: item.id, label: item.label, icon: "Star", indent: 1, ...(item.noCount ? {} : { trailing: String(item.count) }) };
    return { id: item.id, label: item.label, icon: item.id === ALL_TASKS ? "ListTodo" : "Archive", trailing: String(item.count) };
  }
  // A group: done of all as a ring in the icon slot and "done/total" on the right (a host without
  // "itemIconProgress" ignores the ring and draws the icon).
  const counted = item.done !== undefined;
  return {
    id: item.id,
    label: item.label,
    icon: "Rows3",
    trailing: counted ? `${item.done}/${item.count}` : String(item.count),
    // An empty group draws the empty ring (just the track): 0 of 1.
    ...(counted ? { iconProgress: ringOf(item) } : {}),
    ...(contexts ? { context: contexts.group(item.id, item.label) } : {}),
  };
};

/** The groups (not the views) as sidebar rows, in their own order: what the folders organize. */
export function groupSidebarItems(items: GroupSidebarInput["items"], contexts?: SidebarContexts): SidebarItem[] {
  return items.filter((item) => !isView(item.id)).map((item) => toItem(item, contexts));
}

export function buildGroupSidebarModel({ items, selected, canAdd, renamingId, error, folders, pipelines, unreadDot, countBadge, nested, contexts, search, folded, loading }: GroupSidebarInput): SidebarModel {
  const views = items.filter((item) => isView(item.id));
  /** The rows under Messages on a host that does not indent them. */
  const flat = (row: SidebarItem): SidebarItem => {
    const { indent, toggle: _toggle, flyout: _flyout, ...plain } = row as SidebarRow;
    return indent ? { ...plain, label: `↳ ${row.label}` } : plain;
  };
  const viewItem = (item: GroupSidebarRow): SidebarRow => {
    const context = contexts && viewRequest(contexts, item.id, item.label);
    const under = item.flyout?.map(viewItem).map(({ indent: _indent, ...row }) => row);
    const shown = { ...toItem(item), ...(context ? { context } : {}), ...(under ? { flyout: under } : {}) };
    const { count, ...plain } = shown as SidebarItem & { count?: number };
    const row = count !== undefined && !countBadge ? { ...plain, trailing: String(count) } : shown;
    if (unreadDot || !row.unread) return row;
    const { unread: _dot, ...rest } = row;
    return { ...rest, badges: [{ text: "•", tone: "blue", title: "New since you last looked" }] };
  };
  const titles = new Map(pipelines?.rows.map((row) => [row.id, row.title]));
  const withContext = (rows: SidebarRow[]): SidebarRow[] => (contexts ? rows.map((row) => ({
    ...row, context: contexts.pipeline(row.id, titles.get(row.id) ?? row.label), ...(row.flyout ? { flyout: withContext(row.flyout) } : {}),
  })) : rows);
  const fold = (id: string) => ({ collapsible: true, collapsed: folded?.includes(id) === true });
  const live = pipelines ? livePipelines(pipelines.rows, pipelines.selected) : [];
  const shownPipelines = pipelines?.all ? pipelines.rows : live;
  // Counted as the rows are: a sub-pipeline is part of its parent.
  const count = (rows: readonly PipelineSidebarRow[]) => { const ids = new Set(rows.map((row) => row.id)); return rows.filter((row) => !row.parentId || !ids.has(row.parentId)).length; };
  const more = pipelines && live.length < pipelines.rows.length && !folded?.includes(PIPELINES_SECTION)
    ? pipelines.all ? { label: "Show fewer", icon: "ChevronUp" } : { label: `Show all (${count(pipelines.rows)})`, icon: "ChevronDown" }
    : null;
  const flatRows = pipelines?.flat ? pipelineSidebarRows(shownPipelines, openPipelines(pipelines), pipelines.flyout) : [];
  // In a closed parent the selected one does not show: the nearest one above that does is marked too.
  const shownAbove = pipelines?.selected && !flatRows.some((row) => row.id === pipelines.selected)
    ? pipelineAncestors(pipelines.rows, pipelines.selected).find((id) => flatRows.some((row) => row.id === id)) : undefined;
  const editing = renamingId ? { blockId: GROUPS_BLOCK, kind: "rename" as const, id: renamingId } : folders?.editing;
  return {
    ...(search ? { toolbar: { search: { placeholder: "Search tickets, pipelines, groups", ...search } } } : {}),
    ...(error ? { notice: { text: error, tone: "attention" } } : {}),
    body: [
      loading?.views
        ? { type: "list", id: VIEWS_BLOCK, items: [], loadingRows: views.length } as SidebarModel["body"][number]
        : { type: "list", id: VIEWS_BLOCK, items: views.map(viewItem).map((row) => (nested ? row : flat(row))), selected: isView(selected) ? [selected] : [] },
      // Layout A: the views, then Pipelines and Groups as sections under thin dividers (a host
      // without "blockDivider" drops the lines and keeps the sections).
      { type: "divider", id: "task-divider-views" },
      ...(pipelines ? [{
        type: "section" as const,
        id: PIPELINES_SECTION,
        label: "Pipelines",
        ...fold(PIPELINES_SECTION),
        // While the first read runs: skeleton rows, and nothing on a host without "sectionLoading".
        ...(pipelines.loading ? { loading: true } : { emptyText: pipelines.rows.length > 0 ? "None running" : "None yet" }),
        ...(pipelines.canAdd ? { actions: [{ type: "button" as const, id: NEW_PIPELINE_ACTION, icon: "Plus", label: "New pipeline" }] } : {}),
        // A tree: a sub-pipeline sits under its parent (owner, 2026-12-21).
        content: pipelines.flat ? {
          type: "list" as const,
          id: PIPELINES_BLOCK,
          items: withContext(flatRows),
          selected: pipelines.selected ? [pipelines.selected, ...(shownAbove ? [shownAbove] : [])] : [],
          ...(pipelines.reorderable ? { reorderable: true } : {}),
        } : {
          // A host without the two-line rows: a plain list (no tree, so no chevron space on the
          // left), a sub-pipeline right after its parent, marked "↳" (owner, 2026-12-21).
          type: "list" as const,
          id: PIPELINES_BLOCK,
          items: withContext(pipelineSidebarPlain(shownPipelines)),
          selected: pipelines.selected ? [pipelines.selected] : [],
          ...(pipelines.reorderable ? { reorderable: true } : {}),
        },
      },
      ...(more ? [{ type: "list" as const, id: MORE_PIPELINES_BLOCK, items: [{ id: MORE_PIPELINES_BLOCK, ...more, muted: true }] }] : []),
      { type: "divider" as const, id: "task-divider-pipelines" }] : []),
      {
        type: "section",
        id: GROUPS_SECTION,
        label: "Groups",
        ...fold(GROUPS_SECTION),
        ...(canAdd ? { actions: [
          ...(folders ? [{ type: "button" as const, id: ADD_FOLDER_ACTION, icon: "FolderPlus", label: groupStrings.newFolder }] : []),
          { type: "button" as const, id: ADD_GROUP_ACTION, icon: "Plus", label: groupStrings.addGroup },
        ] } : {}),
        ...(loading?.groups ? { loading: true } : {}),
        content: loading?.groups ? { type: "tree", id: GROUPS_BLOCK, items: [] } : {
          type: "tree",
          id: GROUPS_BLOCK,
          items: groupSidebarItems(items, contexts),
          ...folders?.block,
          ...(folders && contexts ? { items: withFolderContexts(folders.block.items, contexts) } : {}),
          selected: isView(selected) || !selected ? [] : [selected],
        },
      },
    ],
    ...(editing ? { editing } : {}),
  };
}

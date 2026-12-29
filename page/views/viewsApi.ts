// The saved views of a board (docs/views-design.md), read and written with `@rightplace/task.*View*`.
import { useCallback, useMemo } from "react";
import { useBoardValue } from "../lib/boardChanges";
import { resolveViewMode } from "../table/viewMode";
import { isGroupBy, isSortBy, type Look } from "./display";
import type { Facts, ViewFilter } from "./filter";

export const VIEW_COLORS = ["gray", "red", "orange", "yellow", "green", "blue", "purple"] as const;
export type ViewColor = (typeof VIEW_COLORS)[number];

export interface View extends Look {
  id: string;
  name: string;
  description?: string;
  color: ViewColor;
  who: "me" | "board";
  owner: { accountId?: string; name?: string | null };
  /** The person at this computer made it. */
  mine: boolean;
  starred: boolean;
  updatedAt?: number;
}

type MethodCtx = { methods: Record<string, (p: unknown) => Promise<unknown>> };
const call = <T>(ctx: unknown, name: string, params: object): Promise<T> => (ctx as MethodCtx).methods[`@rightplace/task.${name}`](params) as Promise<T>;

/** A view as the page shows it: what a newer Task wrote and this one does not know reads as the usual. */
export const readView = (raw: Record<string, unknown>): View => {
  const view = raw as unknown as View;
  return {
    ...view, filters: Array.isArray(view.filters) ? view.filters : [], layout: resolveViewMode(view.layout), groupBy: isGroupBy(view.groupBy) ? view.groupBy : "none",
    sortBy: isSortBy(view.sortBy) ? view.sortBy : "manual", subtasks: view.subtasks !== false, color: VIEW_COLORS.includes(view.color) ? view.color : "gray", owner: view.owner ?? {},
  };
};

export const lookOf = ({ filters, layout, groupBy, sortBy, subtasks }: Look): Look => ({ filters, layout, groupBy, sortBy, subtasks });

const NONE: View[] = [];
export function useViews(ctx: unknown, resourceId: string | null | undefined): { views: View[]; loaded: boolean; reload(): Promise<void> } {
  const [views, reload, loaded] = useBoardValue<View[]>(ctx, resourceId, NONE, async () => {
    const read = await call<{ items?: Record<string, unknown>[] } | null>(ctx, "listViews", {});
    return (read?.items ?? []).map(readView);
  });
  return { views, reload, loaded };
}

export type ViewInput = Partial<Look> & { id?: string; name?: string; description?: string; color?: ViewColor; who?: "me" | "board"; starred?: boolean; managing?: boolean };
/** The words for days in a view mean the days here. */
export const saveView = async (ctx: unknown, input: ViewInput): Promise<View> =>
  readView(await call<Record<string, unknown>>(ctx, "saveView", { ...input, utcOffsetMinutes: -new Date().getTimezoneOffset() }));
export const deleteView = (ctx: unknown, id: string, managing: boolean) => call<null>(ctx, "deleteView", { id, ...(managing ? { managing } : {}) });
export const starView = (ctx: unknown, id: string, starred: boolean) => call<null>(ctx, "starView", { id, starred });

export type TicketFacts = Required<Pick<Facts, "creators" | "doneAt" | "waiting" | "pipelines">>;
const NO_FACTS: TicketFacts = { creators: {}, doneAt: {}, waiting: [], pipelines: {} };
/** What tickets do not say themselves, read only while something asks for it. */
export function useTicketFacts(ctx: unknown, resourceId: string | null | undefined, needed: boolean): { facts: TicketFacts; ready: boolean } {
  const read = useCallback(() => (needed ? call<TicketFacts>(ctx, "ticketFacts", {}) : Promise.resolve(NO_FACTS)), [ctx, needed]);
  const [facts, , ended] = useBoardValue<TicketFacts>(ctx, `${resourceId ?? ""}:${needed}`, NO_FACTS, read);
  return useMemo(() => ({ facts, ready: !needed || ended }), [facts, needed, ended]);
}

export const emptyFilter = (field: ViewFilter["field"], op: ViewFilter["op"]): ViewFilter => ({ field, op, values: [] });

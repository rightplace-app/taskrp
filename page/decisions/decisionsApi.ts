// Decisions (docs/decisions-design.md): an agent asks the person on a ticket and waits; the person
// answers here. Read and written with `@rightplace/task.*Decision*`.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getAppletUiState, setAppletUiState, type AppletCtx } from "@rightplace/applet-sdk/v2";
import { useBoardChanges, useBoardValue } from "../lib/boardChanges";
import { oneAtATime } from "../lib/pendingChanges";
import { useChangeEffect } from "../lib/useChangeEffect";
import type { TaskActor } from "../lib/taskActivity";
import type { FetchedFile } from "../lib/taskAttachments";
import { useTabLink } from "../lib/tabLink";

/** The sidebar's Decisions row: shown above the Feed, with the open count. */
export const DECISIONS = "decisions";

/** Where the list that the Decisions view shows is kept, on this device. */
export const decisionListKey = (resourceId: string | null | undefined) => `rp:decisionsList:${resourceId ?? ""}`;

export type DecisionKind = "choice" | "multi" | "form" | "text";
export type DecisionState = "open" | "answered" | "canceled" | "expired";
export type FieldType = "text" | "longtext" | "number" | "slider" | "date" | "toggle" | "select";

export interface DecisionOption {
  id: string; label: string; detail?: string | null; recommended?: boolean;
  image?: string | null;
  /** The small picture as a data: address, while the decision is open, and the original's size. */
  picture?: string | null; width?: number | null; height?: number | null;
}

export interface DecisionField {
  id: string;
  label: string;
  type: FieldType;
  required?: boolean;
  default?: unknown;
  help?: string;
  placeholder?: string;
  min?: number | null;
  max?: number | null;
  step?: number | null;
  unit?: string;
  options?: { id: string; label: string }[];
}

export interface DecisionAnswer {
  optionIds?: string[];
  other?: string | null;
  values?: Record<string, unknown>;
  text?: string;
  note?: string | null;
}

export type DecisionActor = TaskActor & { via?: string; agent?: { product?: string; conversation?: string; connectionId?: string | null } };

export interface Decision {
  id: string;
  taskId: string;
  kind: DecisionKind;
  question: string;
  detail?: string | null;
  /** Markdown under a fold: what the question is about. Its pictures are in `pictures`. */
  more?: string | null;
  pictures?: Pick<DecisionOption, "id" | "image" | "picture" | "width" | "height">[];
  options?: DecisionOption[];
  min?: number;
  max?: number;
  fields?: DecisionField[];
  placeholder?: string | null;
  fromOutcome?: boolean;
  state: DecisionState;
  revision: number;
  askedBy: DecisionActor;
  /** Whom it asks; null or absent: anyone, that is every person. */
  to?: DecisionActor | null;
  /** The asker runs on the device that reads this; null when not known. */
  askedHere?: boolean | null;
  /** It was answered or canceled on the device that reads this; null when not known, or still open. */
  closedHere?: boolean | null;
  /** A person closed it and its agent has not picked it up yet (owner, 2026-12-22). */
  waitsForPickup?: boolean;
  pickedUpAt?: number | null;
  /** The number of the agent's receipt, `R-3F9A21C4`; answers picked up together share it. */
  receipt?: string | null;
  pickedUpBy?: DecisionActor | null;
  /** How an answer reaches an agent of this device: at once, at its next call, not at all. Absent when not known. */
  reach?: "listening" | "contact" | "none" | null;
  askedAt: number;
  expiresAt?: number | null;
  pipelineId?: string | null;
  stepId?: string | null;
  answer?: DecisionAnswer | null;
  answeredBy?: DecisionActor | null;
  answeredAt?: number | null;
  canceledBy?: DecisionActor | null;
  canceledAt?: number | null;
  cancelReason?: string | null;
  task?: { number: number | null; title: string | null; status: string | null; group?: string | null } | null;
}

/** The open questions of one recipient; `to` null: anyone. */
export interface RecipientCount { key: string; to: DecisionActor | null; open: number }

export type DecisionList = "open" | "waiting" | "closed" | "all";

type MethodCtx = { methods: Record<string, (p: unknown) => Promise<unknown>> };
/** A Task method; a host (or test) without it rejects instead of throwing. */
const call = (ctx: unknown, name: string, params: Record<string, unknown>): Promise<unknown> => {
  const fn = (ctx as Partial<MethodCtx> | null)?.methods?.[`@rightplace/task.${name}`];
  return fn ? fn(params) : Promise.reject(new Error(`@rightplace/task.${name} is not available`));
};
const ME = { author: "You", authorKind: "user" } as const;

export function listDecisions(ctx: unknown, state: DecisionList | "settled", extra: { taskId?: string; limit?: number; offset?: number; query?: string; recipient?: string; recipients?: boolean } = {}): Promise<{ items: Decision[]; next: number | null; total: number }> {
  return call(ctx, "listDecisions", { state, limit: extra.limit ?? 200, ...(extra.offset ? { offset: extra.offset } : {}), ...(extra.query ? { query: extra.query } : {}), ...(extra.taskId ? { taskId: extra.taskId } : {}), ...(extra.recipient && extra.recipient !== "mine" ? { recipient: extra.recipient } : {}), ...(extra.recipients ? { recipients: true } : {}) }) as Promise<{ items: Decision[]; next: number | null; total: number }>;
}

/** Always saved; it then waits until the asking agent picks it up. */
export function answerDecision(ctx: unknown, decision: Pick<Decision, "id" | "revision">, answer: DecisionAnswer, managing = false): Promise<Decision> {
  return call(ctx, "answerDecision", { id: decision.id, revision: decision.revision, answer, ...(managing ? { managing } : {}), ...ME }) as Promise<Decision>;
}

/** The original of an option's picture, or of one in `more`; asked again until it is here. */
export function getDecisionImage(ctx: unknown, id: string, optionId: string): Promise<FetchedFile> {
  return call(ctx, "getDecisionImage", { id, optionId }) as Promise<FetchedFile>;
}

export interface GivenAnswer { decision: Decision; answer: DecisionAnswer; /** It asks somebody else: an owner or admin answers in their place. */ managing?: boolean }

/** Several answers in one call, so an agent gets all of its answers at once. Returns the refused ones. */
export async function answerDecisions(ctx: unknown, given: GivenAnswer[]): Promise<Map<string, { code: string; field: string | null }>> {
  const { results } = await call(ctx, "answerDecisions", {
    answers: given.map(({ decision: d, answer, managing }) => ({ id: d.id, revision: d.revision, answer, ...(managing ? { managing } : {}) })), ...ME,
  }) as { results: { id: string; ok: boolean; code?: string | null; details?: { field?: string } | null }[] };
  return new Map(results.filter((r) => !r.ok).map((r) => [r.id, { code: r.code ?? "", field: r.details?.field ?? null }]));
}

export function cancelDecision(ctx: unknown, id: string, reason?: string, managing = false): Promise<Decision> {
  return call(ctx, "cancelDecision", { id, ...(reason ? { reason } : {}), ...(managing ? { managing } : {}), ...ME }) as Promise<Decision>;
}

/** The error code of a failed method call (`decision_changed`, `decision_answer_invalid`, …). */
export function errorCode(error: unknown): string {
  const e = error as { code?: string; message?: string } | null;
  const text = `${e?.code ?? ""} ${e?.message ?? String(error)}`;
  return /decision_[a-z_]+|task_[a-z_]+/.exec(text)?.[0] ?? "";
}

/** The field an `decision_answer_invalid` error names. */
export function errorField(error: unknown): string | null {
  const e = error as { details?: { field?: string }; data?: { details?: { field?: string } } } | null;
  return e?.details?.field ?? e?.data?.details?.field ?? null;
}

/** The lists as the page shows them: an answer leaves Waiting for pickup when its agent has it. */
const SHOWN = { open: "open", waiting: "waiting", closed: "settled", all: "all" } as const;

/** Decisions read at once; the next ones come when the list is scrolled to its end (owner, 2026-12-21). */
const PAGE = 100;
/** How often unfinished ones are read again: whether an agent is there is no board change. */
const REACH_REFRESH_MS = 30_000;
/** An open question can expire without a board change. */
const COUNT_REFRESH_MS = 30_000;
const NOT_READ: Decision[] = [];

export interface DecisionsState {
  items: Decision[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: unknown;
  /** Resolves once the list has been read after this call. */
  reload(): Promise<void>;
  loadMore(): void;
}

/** The board's decisions of one list, a page at a time, kept current. */
export function useDecisions(ctx: unknown, resourceId: string | null | undefined, state: DecisionList, taskId?: string, recipient?: string): DecisionsState {
  const [items, setItems] = useState<Decision[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // The list `items` came from: right after a change of list they are still the other one's.
  const [readList, setReadList] = useState<DecisionList | null>(null);
  /** Counts the lists shown one after another: a read of an earlier one is not shown. */
  const list = useRef(0);
  // How many the person has scrolled to: a reload reads that many again.
  const wanted = useRef(PAGE);
  const reload = useMemo(() => oneAtATime(async () => {
    const mine = list.current;
    try {
      const all: Decision[] = [];
      let offset: number | null = 0;
      while (offset !== null && all.length < wanted.current) {
        const page: Awaited<ReturnType<typeof listDecisions>> = await listDecisions(ctx, SHOWN[state], { limit: PAGE, offset, recipient, ...(taskId ? { taskId } : {}) });
        if (mine !== list.current) return;
        const have = new Set(all.map((d) => d.id));
        all.push(...page.items.filter((d) => !have.has(d.id)));
        offset = page.items.length > 0 ? page.next : null;
      }
      setItems(all);
      setNext(offset);
      setError(null);
    } catch (cause) {
      if (mine === list.current) setError(cause);
    } finally {
      if (mine === list.current) { setReadList(state); setLoading(false); setLoadingMore(false); }
    }
  }), [ctx, state, taskId, recipient]);
  useChangeEffect(() => {
    list.current++;
    wanted.current = PAGE;
    setItems([]);
    setNext(null);
    setLoading(true);
    void reload();
  }, () => void reload(), [reload, resourceId]);
  const loadMore = useCallback(() => {
    if (next === null || loading || loadingMore) return;
    wanted.current = items.length + PAGE;
    setLoadingMore(true);
    void reload();
  }, [next, loading, loadingMore, items.length, reload]);
  useBoardChanges(ctx, reload);
  const every = items.some(isPending) ? REACH_REFRESH_MS : 0;
  useEffect(() => {
    if (!every) return;
    const timer = setInterval(reload, every);
    return () => clearInterval(timer);
  }, [every, reload]);
  // An open decision can expire while shown.
  useEffect(() => {
    const next = items.map((d) => d.state === "open" ? d.expiresAt ?? 0 : 0).filter((at) => at > Date.now()).sort((a, b) => a - b)[0];
    if (!next) return;
    const timer = setTimeout(reload, Math.min(next - Date.now() + 500, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [items, reload]);
  if (readList !== state) return { items: NOT_READ, loading: true, loadingMore: false, hasMore: false, error: null, reload, loadMore };
  return { items, loading, loadingMore, hasMore: next !== null, error, reload, loadMore };
}

/** The number of open decisions on the board (the sidebar count). */
export function useOpenDecisionCount(ctx: unknown, resourceId: string | null | undefined): number {
  return useDecisionCounts(ctx, resourceId).open;
}

export interface DecisionCounts { open: number; waiting: number; closed: number; /** The first read has ended. */ loaded?: boolean; recipients?: RecipientCount[] }
const NO_COUNTS: DecisionCounts = { open: 0, waiting: 0, closed: 0 };

/** The board's decisions by list, read again on every board change. */
export function useDecisionCounts(ctx: unknown, resourceId: string | null | undefined, recipient?: string): DecisionCounts {
  const [counts, reload, loaded] = useBoardValue<DecisionCounts>(ctx, resourceId, NO_COUNTS, async () => {
    // One call: every read of the board waits its turn there.
    const { total, counts: all, recipients } = await listDecisions(ctx, "open", { limit: 1, recipient, recipients: recipient !== undefined }) as { total?: number; counts?: { open: number; waiting: number; settled: number }; recipients?: RecipientCount[] };
    return { open: all?.open ?? total ?? 0, waiting: all?.waiting ?? 0, closed: all?.settled ?? 0, ...(recipients ? { recipients } : {}) };
  });
  // Another recipient: read at once, not with the next change of the board.
  const readFor = useRef(recipient);
  useEffect(() => {
    if (readFor.current === recipient) return;
    readFor.current = recipient;
    void reload();
  }, [recipient, reload]);
  const watching = counts.open > 0;
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(reload, COUNT_REFRESH_MS);
    return () => clearInterval(timer);
  }, [watching, reload]);
  return useMemo(() => ({ ...counts, loaded }), [counts, loaded]);
}

/** "Claude Code" for an agent, the account's name or "You" for the person. */
export function actorName(actor: DecisionActor | null | undefined): string {
  return actor?.name || (actor?.kind === "user" ? "You" : "Agent");
}

/** The cancel reason of a skipped question begins with it (the backend and the skill read it). */
export const SKIPPED = "Skipped";

/** Who closed it, and what they did: "Answered", "Skipped", "Canceled"; null while it is open, and for the agent that took its own back. */
export function closedBy(d: Pick<Decision, "state" | "answeredBy" | "canceledBy" | "cancelReason">): { done: string; by: DecisionActor } | null {
  const by = d.state === "answered" ? d.answeredBy : d.state === "canceled" ? d.canceledBy : null;
  return by && (by.kind === "user" || d.state === "answered") ? { done: d.state === "answered" ? "Answered" : d.cancelReason?.startsWith(SKIPPED) ? "Skipped" : "Canceled", by } : null;
}

/** Asked by an agent of this device and closed by a person on another one. */
export function answeredElsewhere(d: Decision): boolean {
  const by = d.state === "answered" ? d.answeredBy : d.state === "canceled" ? d.canceledBy : null;
  return d.askedHere === true && !!d.askedBy.agent?.connectionId && by?.kind === "user" && !!by.deviceId && by.deviceId !== d.askedBy.deviceId;
}

/** "5m ago", "3h ago", "yesterday", or the date. */
export function ago(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 172800) return "yesterday";
  return new Date(at).toLocaleDateString();
}

/** The answer in one line, as the Log writes it. */
export function answerSummary(d: Decision): string {
  const a = d.answer;
  if (!a) return "";
  let main = "";
  if (d.kind === "choice" || d.kind === "multi") {
    const labels = (a.optionIds ?? []).map((id) => d.options?.find((o) => o.id === id)?.label ?? id);
    if (a.other) labels.push(`Other: "${a.other}"`);
    main = labels.join(", ");
  } else if (d.kind === "form") {
    main = (d.fields ?? []).flatMap((f) => {
      const v = a.values?.[f.id];
      if (v === undefined || v === null) return [];
      const shown = f.type === "select" ? f.options?.find((o) => o.id === v)?.label ?? String(v) : f.type === "toggle" ? (v ? "on" : "off") : String(v);
      return [`${f.label}: ${shown}`];
    }).join(", ");
  } else {
    main = a.text ?? "";
  }
  return a.note ? `${main} — note: ${a.note}` : main;
}

/** The person's word on a closed decision, in one line. */
export function closedSummary(d: Decision): string {
  return d.state === "canceled" ? d.cancelReason || "Canceled" : answerSummary(d);
}

/** The answer as a message to paste into the agent's conversation: it can go on from this alone, and
 *  picks the answer up by the id, also in a conversation that did not ask. */
export function answerPrompt(d: Decision, ticket: string, resourceId: string | null | undefined): string {
  return [
    "I answered your question from RightPlace Task. Go on with this answer.",
    "",
    ...(ticket ? [`Ticket: ${ticket}`] : []),
    `Question: ${d.question}`,
    `Answer: ${closedSummary(d)}`,
    "",
    `Pick it up first (your receipt): @rightplace/task.pickUpDecisions ${JSON.stringify({ resourceId: resourceId ?? "", ids: [d.id] })}`,
  ].join("\n");
}

/** Open, or answered and not picked up. */
export const isPending = (d: Decision) => d.state === "open" || !!d.waitsForPickup;

/** What a link can name on a board. `linkCard` (backend/src/link_card.rs) shows the same ones, but for `view`: a row of the
 *  sidebar (the Feed, a folder of messages), which only "Open in new tab" names. */
export type LinkKind = "task" | "group" | "pipeline" | "decision" | "message" | "view";

/** The id of what a link names: `/resource/<id>?item=<kind>:<id>`, or `?decision=<id>` and `?message=<id>` of a notification. */
export function linkedItem(tabPath: string | null | undefined, kind: LinkKind): string | null {
  const at = tabPath?.indexOf("?") ?? -1;
  if (at < 0) return null;
  const query = new URLSearchParams(tabPath!.slice(at + 1));
  const item = query.get("item") ?? "";
  return (item.startsWith(`${kind}:`) ? item.slice(kind.length + 1) : query.get(kind)) || null;
}

/** Opens the linked item once per link: the tab keeps its link, so a reload must not jump back.
 *  Core marks each click on a notification in the link, so the same one opens again. */
export function useLinkedItem(ctx: unknown, kind: LinkKind, resourceId: string | null | undefined, ready: boolean, open: (id: string) => void) {
  const now = useTabLink();
  const link = now ?? (ctx as { tabPath?: string }).tabPath ?? "";
  const id = linkedItem(link, kind);
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!id || !ready) return;
    let current = true;
    const key = `rp:${kind}Link:${resourceId ?? ""}`;
    void getAppletUiState<string>(ctx as AppletCtx, key, "").catch(() => "").then((opened) => {
      if (!current || opened === link) return;
      void setAppletUiState(ctx as AppletCtx, key, link).catch(() => {});
      latest.current(id);
    });
    return () => { current = false; };
  }, [ctx, kind, resourceId, id, link, ready]);
}

/** Answers given on another device go to the agent waiting on this one: at once while the page is open;
 *  with no page open Core's schedule does it (`crons` in applet.json). */
export function useAnswerRelay(ctx: unknown, resourceId: string | null | undefined) {
  const relayed = useRef(new Set<string>());
  const relay = useCallback(() => {
    void listDecisions(ctx, "waiting", { limit: 50 }).then(async (page) => {
      const ids = page.items.filter(answeredElsewhere).map((d) => d.id).filter((id) => !relayed.current.has(id));
      if (ids.length === 0) return;
      ids.forEach((id) => relayed.current.add(id));
      await call(ctx, "relayToAgents", {});
    }).catch(() => {});
  }, [ctx]);
  useEffect(() => { relay(); }, [relay, resourceId]);
  useBoardChanges(ctx, relay);
}

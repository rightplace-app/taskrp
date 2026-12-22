// Decisions (docs/decisions-design.md): an agent asks the person on a ticket and waits; the person
// answers here. Read and written with `@rightplace/task.*Decision*`.
import { useCallback, useEffect, useRef, useState } from "react";
import { getAppletUiState, setAppletUiState, type AppletCtx } from "@rightplace/applet-sdk/v2";
import { useBoardChanges } from "../lib/boardChanges";
import type { TaskActor } from "../lib/taskActivity";

/** The sidebar's Decisions row: shown above the Feed, with the open count. */
export const DECISIONS = "decisions";

export type DecisionKind = "choice" | "multi" | "form" | "text";
export type DecisionState = "open" | "answered" | "canceled" | "expired";
export type FieldType = "text" | "longtext" | "number" | "slider" | "date" | "toggle" | "select";

export interface DecisionOption { id: string; label: string; detail?: string | null; image?: string | null; recommended?: boolean }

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
  options?: DecisionOption[];
  min?: number;
  max?: number;
  fields?: DecisionField[];
  placeholder?: string | null;
  fromOutcome?: boolean;
  state: DecisionState;
  revision: number;
  askedBy: DecisionActor;
  /** The asker runs on the device that reads this; null when not known. */
  askedHere?: boolean | null;
  /** How the answer went out: to a waiting agent, or copied by the person to hand over. */
  delivery?: "submitted" | "copied" | null;
  /** A submitted answer: the asking agent of this device has read it. Absent when not known. */
  pickedUp?: boolean | null;
  /** Not read yet, but the agent's wait has seen that there is an answer. */
  waitEnded?: boolean | null;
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
  /** The asker waited for the answer and stopped (no read for 2 minutes, known on its own device only). */
  lostConnection?: boolean;
}

export type DecisionList = "open" | "closed" | "all";

type MethodCtx = { methods: Record<string, (p: unknown) => Promise<unknown>> };
/** A Task method; a host (or test) without it rejects instead of throwing. */
const call = (ctx: unknown, name: string, params: Record<string, unknown>): Promise<unknown> => {
  const fn = (ctx as Partial<MethodCtx> | null)?.methods?.[`@rightplace/task.${name}`];
  return fn ? fn(params) : Promise.reject(new Error(`@rightplace/task.${name} is not available`));
};
const ME = { author: "You", authorKind: "user" } as const;

export function listDecisions(ctx: unknown, state: DecisionList | "pending" | "settled", extra: { taskId?: string; limit?: number; offset?: number } = {}): Promise<{ items: Decision[]; next: number | null; total: number }> {
  return call(ctx, "listDecisions", { state, limit: extra.limit ?? 200, ...(extra.offset ? { offset: extra.offset } : {}), ...(extra.taskId ? { taskId: extra.taskId } : {}) }) as Promise<{ items: Decision[]; next: number | null; total: number }>;
}

/** Refused with `decision_agent_gone` when no agent waits for it; `copied` saves it all the same. */
export function answerDecision(ctx: unknown, decision: Pick<Decision, "id" | "revision">, answer: DecisionAnswer, copied = false): Promise<Decision> {
  return call(ctx, "answerDecision", { id: decision.id, revision: decision.revision, answer, ...(copied ? { copied } : {}), ...ME }) as Promise<Decision>;
}

export interface GivenAnswer { decision: Decision; answer: DecisionAnswer }

/** Several answers in one call, so an agent gets all of its answers at once. Returns the refused ones. */
export async function answerDecisions(ctx: unknown, given: GivenAnswer[], copied = false): Promise<Map<string, { code: string; field: string | null }>> {
  const { results } = await call(ctx, "answerDecisions", {
    answers: given.map(({ decision: d, answer }) => ({ id: d.id, revision: d.revision, answer })), ...(copied ? { copied } : {}), ...ME,
  }) as { results: { id: string; ok: boolean; code?: string | null; details?: { field?: string } | null }[] };
  return new Map(results.filter((r) => !r.ok).map((r) => [r.id, { code: r.code ?? "", field: r.details?.field ?? null }]));
}

/** One asking conversation on one device: its answers go together. */
export function askerKey(d: Decision): string {
  const by = d.askedBy;
  return JSON.stringify([by.deviceId, by.agent?.product, by.agent?.conversation, by.name]);
}

export function cancelDecision(ctx: unknown, id: string, reason?: string): Promise<Decision> {
  return call(ctx, "cancelDecision", { id, ...(reason ? { reason } : {}), ...ME }) as Promise<Decision>;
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

/** The lists as the page shows them: a sent answer stays under Open until its agent has read it. */
const SHOWN = { open: "pending", closed: "settled", all: "all" } as const;

/** Decisions read at once; the next ones come when the list is scrolled to its end (owner, 2026-12-21). */
const PAGE = 100;
/** How often open questions are read again, to see whether their askers still wait. */
const WAITING_REFRESH_MS = 30_000;
const SENT_REFRESH_MS = 3_000;
const COUNT_REFRESH_MS = 15_000;
const settledListeners = new Set<() => void>();

export interface DecisionsState {
  items: Decision[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: unknown;
  reload(): void;
  loadMore(): void;
}

/** The board's decisions of one list, a page at a time, kept current. */
export function useDecisions(ctx: unknown, resourceId: string | null | undefined, state: DecisionList, taskId?: string): DecisionsState {
  const [items, setItems] = useState<Decision[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const seq = useRef(0);
  // How many the person has scrolled to: a reload reads that many again.
  const wanted = useRef(PAGE);
  const read = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const all: Decision[] = [];
      let offset: number | null = 0;
      while (offset !== null && all.length < wanted.current) {
        const page: Awaited<ReturnType<typeof listDecisions>> = await listDecisions(ctx, SHOWN[state], { limit: PAGE, offset, ...(taskId ? { taskId } : {}) });
        if (mine !== seq.current) return;
        const have = new Set(all.map((d) => d.id));
        all.push(...page.items.filter((d) => !have.has(d.id)));
        offset = page.items.length > 0 ? page.next : null;
      }
      setItems(all);
      setNext(offset);
      setError(null);
    } catch (cause) {
      if (mine === seq.current) setError(cause);
    } finally {
      if (mine === seq.current) { setLoading(false); setLoadingMore(false); }
    }
  }, [ctx, state, taskId]);
  const reload = useCallback(() => { void read(); }, [read]);
  useEffect(() => {
    wanted.current = PAGE;
    setItems([]);
    setNext(null);
    setLoading(true);
    reload();
  }, [reload, resourceId]);
  const loadMore = useCallback(() => {
    if (next === null || loading || loadingMore) return;
    wanted.current = items.length + PAGE;
    setLoadingMore(true);
    reload();
  }, [next, loading, loadingMore, items.length, reload]);
  useBoardChanges(ctx, reload);
  // One left the sent state (read by its agent, or handed over): the counts change with it.
  const sentCount = items.filter(unread).length;
  const lastSent = useRef(sentCount);
  useEffect(() => {
    if (sentCount < lastSent.current) settledListeners.forEach((run) => run());
    lastSent.current = sentCount;
  }, [sentCount]);
  // A sent answer is watched closely until its agent has it; its reads are no board change.
  const every = items.some((d) => unread(d) && !notPickedUp(d)) ? SENT_REFRESH_MS : items.some(isPending) ? WAITING_REFRESH_MS : 0;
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
  return { items, loading, loadingMore, hasMore: next !== null, error, reload, loadMore };
}

/** The number of open decisions on the board (the sidebar count). */
export function useOpenDecisionCount(ctx: unknown, resourceId: string | null | undefined): number {
  return useDecisionCounts(ctx, resourceId).open;
}

/** Open and answered (closed) decisions of the board, read again on every board change. */
export function useDecisionCounts(ctx: unknown, resourceId: string | null | undefined): { open: number; closed: number } {
  const [counts, setCounts] = useState({ open: 0, closed: 0 });
  const seq = useRef(0);
  const reload = useCallback(() => {
    const mine = ++seq.current;
    Promise.all([listDecisions(ctx, SHOWN.open, { limit: 1 }), listDecisions(ctx, SHOWN.closed, { limit: 1 })])
      .then(([open, closed]) => {
        if (mine === seq.current) setCounts({ open: open.total ?? open.items.length, closed: closed.total ?? closed.items.length });
      })
      .catch(() => {});
  }, [ctx]);
  useEffect(() => { reload(); }, [reload, resourceId]);
  useBoardChanges(ctx, reload);
  // An agent's read settles a sent answer without changing the board: count again when a list on
  // the page saw that, and now and then while something is open.
  useEffect(() => { settledListeners.add(reload); return () => { settledListeners.delete(reload); }; }, [reload]);
  const watching = counts.open > 0;
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(reload, COUNT_REFRESH_MS);
    return () => clearInterval(timer);
  }, [watching, reload]);
  return counts;
}

/** "Claude Code" for an agent, the account's name or "You" for the person. */
export function actorName(actor: DecisionActor | null | undefined): string {
  return actor?.name || (actor?.kind === "user" ? "You" : "Agent");
}

/** Where the asking agent runs, seen from this device: "on this machine (Studio Mac)"; null when not known. */
export function askedOn(d: Pick<Decision, "askedHere" | "askedBy">): string | null {
  const where = d.askedHere === true ? "on this machine" : d.askedHere === false ? "on another machine" : null;
  const name = d.askedBy?.deviceName;
  return where && name ? `${where} (${name})` : where;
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

/** Answers as one message to paste into the agent's conversation: it can go on from this alone. */
export function answerPrompt(given: { decision: Decision; answer: DecisionAnswer | null | undefined; ticket: string }[], resourceId: string | null | undefined): string {
  const many = given.length > 1;
  return [
    many ? `I answered your ${given.length} questions from RightPlace Task. Go on with these answers.` : "I answered your question from RightPlace Task. Go on with this answer.",
    ...given.flatMap(({ decision: d, answer, ticket }, i) => [
      "",
      ...(ticket ? [`${many ? `${i + 1}. ` : ""}Ticket: ${ticket}`] : many ? [`${i + 1}.`] : []),
      `Question: ${d.question}`,
      `Answer: ${answerSummary({ ...d, answer })}`,
      `Decision: ${d.id}`,
    ]),
    "",
    `Saved on the board: @rightplace/task.getDecision ${JSON.stringify({ resourceId: resourceId ?? "", id: many ? "<decision>" : given[0]?.decision.id })}`,
  ].join("\n");
}

/** Sent, and the agent has not read it yet: still open for the person (owner, 2026-12-21). */
export const unread = (d: Decision) => d.state === "answered" && d.pickedUp === false;
/** Open, or sent and not read. */
export const isPending = (d: Decision) => d.state === "open" || unread(d);

/** The wait asks every 10 seconds; an agent whose wait has ended may first finish what it is doing. */
const WAIT_MS = 40_000;
const READ_MS = 5 * 60_000;
/** Nobody took the answer: its wait is gone, or it ended and the agent never read it. */
export const notPickedUp = (d: Decision, now = Date.now()) => unread(d) && now - (d.answeredAt ?? now) > (d.waitEnded ? READ_MS : WAIT_MS);


/** The decision a link names (`/resource/<id>?decision=<id>`, from a notification), or null. */
export function linkedDecision(tabPath: string | null | undefined): string | null {
  const at = tabPath?.indexOf("?") ?? -1;
  return at < 0 ? null : new URLSearchParams(tabPath!.slice(at + 1)).get("decision") || null;
}

/** Opens the linked decision once per link: the tab keeps its link, so a reload must not jump back. */
export function useLinkedDecision(ctx: unknown, resourceId: string | null | undefined, ready: boolean, open: (id: string) => void) {
  const id = linkedDecision((ctx as { tabPath?: string }).tabPath);
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!id || !ready) return;
    let current = true;
    const key = `rp:decisionLink:${resourceId ?? ""}`;
    void getAppletUiState<string>(ctx as AppletCtx, key, "").catch(() => "").then((opened) => {
      if (!current || opened === id) return;
      void setAppletUiState(ctx as AppletCtx, key, id).catch(() => {});
      latest.current(id);
    });
    return () => { current = false; };
  }, [ctx, resourceId, id, ready]);
}

/** Decisions asked longer ago than this are not announced when a page first sees them. */
const NOTICE_WINDOW_MS = 15 * 60 * 1000;

type NoticeCtx = { sdk?: { notifications?: { send(o: { title: string; body?: string }): Promise<void> } } };

/** Sends one system notification per new open decision on this device (D8, page part): the board
 *  page asks the backend which ids this device has not notified yet. */
export function useDecisionNotices(ctx: unknown, resourceId: string | null | undefined, ticketPrefix?: string | null) {
  const claimed = useRef(new Set<string>());
  const check = useCallback(() => {
    void listDecisions(ctx, "open").then(async (page) => {
      const ids = page.items.map((d) => d.id).filter((id) => !claimed.current.has(id));
      if (ids.length === 0) return;
      ids.forEach((id) => claimed.current.add(id));
      const { fresh } = await call(ctx, "claimDecisionNotices", { ids }) as { fresh: string[] };
      const send = (ctx as NoticeCtx).sdk?.notifications?.send;
      if (!send) return;
      for (const d of page.items.filter((x) => fresh.includes(x.id) && Date.now() - x.askedAt < NOTICE_WINDOW_MS)) {
        const key = typeof d.task?.number === "number" ? (ticketPrefix ? `${ticketPrefix}-${d.task.number}` : `#${d.task.number}`) : "";
        await send({ title: `${actorName(d.askedBy)} asks: ${d.question}`, body: [key, d.task?.title].filter(Boolean).join(" ") }).catch(() => {});
      }
    }).catch(() => {});
  }, [ctx, ticketPrefix]);
  useEffect(() => { check(); }, [check, resourceId]);
  useBoardChanges(ctx, check);
  // Answers that arrived from another device go to the agent waiting on this one. Called only for
  // one not passed on yet: the call is itself a board change, so calling on each would never end.
  const relayed = useRef(new Set<string>());
  const relay = useCallback(() => {
    void listDecisions(ctx, "closed", { limit: 50 }).then(async (page) => {
      const ids = page.items.filter(answeredElsewhere).map((d) => d.id).filter((id) => !relayed.current.has(id));
      if (ids.length === 0) return;
      ids.forEach((id) => relayed.current.add(id));
      await call(ctx, "relayDecisionAnswers", {});
    }).catch(() => {});
  }, [ctx]);
  useEffect(() => { relay(); }, [relay, resourceId]);
  useBoardChanges(ctx, relay);
}

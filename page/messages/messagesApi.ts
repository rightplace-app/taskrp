// The board's messages (docs/messages-design.md): the person's threads with their folders and counts, one thread with
// its messages, and what the person does with them.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getAppletUiState, setAppletUiState } from "@rightplace/applet-sdk/v2";
import { useBoardChanges, useBoardValue } from "../lib/boardChanges";
import { oneAtATime, PendingChanges } from "../lib/pendingChanges";
import { useChangeEffect } from "../lib/useChangeEffect";
import type { TaskActor } from "../lib/taskActivity";

/** The sidebar's Messages row, directly under Feed: the inbox. */
export const MESSAGES = "messages";
const UNDER = `${MESSAGES}:`;
/** The row under it of another place. */
export const placeRow = (place: string) => (place === "inbox" ? MESSAGES : UNDER + place);
export const isMessagesRow = (id: string) => id === MESSAGES || id.startsWith(UNDER);
/** The place a row shows: "inbox", "sent", "archive" or a folder's id. */
export const placeOfRow = (id: string) => (id.startsWith(UNDER) ? id.slice(UNDER.length) : "inbox");
export const isFolder = (place: string) => place !== "inbox" && place !== "sent" && place !== "archive";

/** Whom a message goes to. An agent is one conversation of an agent program. */
export interface Party {
  kind: "user" | "agent" | "everyone";
  name?: string | null;
  accountId?: string | null;
  deviceName?: string | null;
  agent?: { product?: string; connectionId?: string; conversation?: string };
}
/** How a message gets to an agent: at once, at its next call, not connected; null: it runs on another computer. */
export type Reach = "listening" | "contact" | "none" | null;
export interface Contact extends Party {
  reach?: Reach;
  /** How many messages the person wrote to this agent in the last 30 days, and when the last one. */
  used?: number;
  usedAt?: number;
}
/** A contact as a message names it. */
export const partyOf = ({ reach: _reach, used: _used, usedAt: _usedAt, ...party }: Contact): Party => party;

export interface ThreadItem {
  id: string;
  title: string | null;
  /** Its messages, and those of others the person has not read. */
  count: number;
  /** How many of them somebody else wrote. */
  others: number;
  unread: number;
  /** "inbox", "archive", the id of a folder that takes it out of the inbox, or "sent" while nobody else has written in it; null for a
   *  thread of others. */
  place: string | null;
  /** All the person's folders it is in. */
  folders: string[];
  /** To the person: their own word or a filter's, else that of an agent that wrote in it. */
  important: boolean;
  labels: string[];
  /** When a message in it was changed last. */
  edited?: number | null;
  /** Another value after every change of the reactions in it. */
  reacted?: string | null;
  /** How far the person's own last message got with its agent. */
  delivery: "waiting" | "picked-up" | null;
  /** When that message was sent, or changed last. */
  deliverySince?: number | null;
  /** The message the row is about: the last one of somebody else, in Sent the person's own. */
  last: { id: string; preview: string; format: string; sender: TaskActor; writer: { name: string } | null; to?: Party[]; sentAt: number };
  /** Whom an answer can go to: these people and their agents. null: anybody; absent: not said (an older Task). */
  people?: ThreadPerson[] | null;
  /** Of an opened thread: the one it goes on from (`id: null`: one the person has no part in), and those that go on from it. */
  continues?: ThreadLink | null;
  continuedBy?: ThreadLink[];
  /** In a search: the message that was found, and the place in it when the row does not show it already. */
  hit?: { id: string; sentAt: number; excerpt: string | null };
}

export interface ThreadPerson { accountId: string; name: string | null }
export interface ThreadLink { id: string | null; title: string | null }

/** Those of `to` that are not in a thread of `people`, which stay the same: an agent counts as the person it works for. */
export function outsiders(to: readonly Party[], people: readonly ThreadPerson[] | null | undefined, account: string | undefined): Party[] {
  if (!people) return [];
  const there = new Set([account, ...people.map((person) => person.accountId)]);
  return to.filter((party) => party.kind === "everyone" || (!!party.accountId && !there.has(party.accountId)));
}

/** A file with a message. The original is on the computer it was added on; `picture` is a small one of an image. */
export interface Attachment { id: string; file: string; name: string; mime: string; size?: number | null; width?: number | null; height?: number | null; picture?: string; deviceName?: string | null;
  /** The place in the message's text this picture stands for: it is drawn there. */ inText?: string }
/** What is given to a message, or taken back. */
export type Given = { emoji: string } | { text: string };
/** Of a message: an emoji with everybody who gave it, or one person's or agent's text. */
export interface Reaction { emoji?: string; count?: number; text?: string; at?: number; mine: boolean; actors: TaskActor[] }
export interface Delivery { to: Party; pickedUpAt: number | null; receipt: string | null; reach?: Reach }
export interface Message {
  id: string;
  threadId: string;
  replyTo: string | null;
  /** "markdown" or "html"; a newer board may hold others. */
  format: string;
  body: string;
  sender: TaskActor;
  writer: { kind: "user" | "agent"; name: string } | null;
  to: Party[];
  sentAt: number;
  own: boolean;
  /** The agent that sent it runs on this computer; false: on another one; null or absent: a person, or not known. */
  senderHere?: boolean | null;
  readAt: number | null;
  deliveries: Delivery[];
  editedAt?: number | null;
  /** It answers one message in particular (Reply under it), wherever that one stands. */
  quote?: boolean;
  attachments?: Attachment[];
  reactions?: Reaction[];
  /** Shown already and not stored yet. */
  sending?: boolean;
}
/** The reactions once `given` is added or taken back by `me`, for an answer at once. */
export function reacted(reactions: readonly Reaction[], given: Given, on: boolean, me: TaskActor, at: number): Reaction[] {
  const isMe = (actor: TaskActor) => actor.kind === "user" && (!actor.accountId || !me.accountId || actor.accountId === me.accountId);
  if ("text" in given) {
    const others = reactions.filter((r) => r.text === undefined || !r.mine);
    return on ? [...others, { text: given.text, at, mine: true, actors: [me] }] : others;
  }
  const known = reactions.find((r) => r.emoji === given.emoji);
  const actors = [...(known?.actors ?? []).filter((actor) => !isMe(actor)), ...(on ? [me] : [])];
  const now: Reaction = { emoji: given.emoji, count: actors.length, mine: on, actors };
  if (known) return actors.length > 0 ? reactions.map((r) => (r === known ? now : r)) : reactions.filter((r) => r !== known);
  if (!on) return [...reactions];
  const texts = reactions.findIndex((r) => r.text !== undefined);
  return texts < 0 ? [...reactions, now] : [...reactions.slice(0, texts), now, ...reactions.slice(texts)];
}

/** The person's own message that no agent has picked up: it can still be changed. */
export const isOpen = (message: Message) => message.own && !message.sending && message.deliveries.length > 0 && message.deliveries.every((d) => d.pickedUpAt === null);

/** Whom a filter means: one party, or everybody whose name has the text. An agent is one conversation. */
export type PartyMatch = { text: string } | { party: Party };
/** What goes into a folder by itself: every filled field fits, of one field any value. */
export interface FolderFilter { from?: PartyMatch[]; to?: PartyMatch[]; /** Ids. */ labels?: string[]; subject?: string[]; body?: string[]; skipInbox?: boolean; /** Marks as important, or never; absent: neither. */ important?: boolean }
/** `shared`: for everybody on the board, who all see the threads in it. */
export interface Folder { id: string; name: string; shared?: boolean; filter?: FolderFilter }
/** `waiting` (Sent): the person's messages that no agent has picked up yet. `folders`: threads that are in folders only, each once. */
export type Counts = Record<string, { threads?: number; unread?: number; waiting?: number } | undefined>;
interface Cursor { at: number; id: string }
/** Which messages RightPlace tells the person of. */
export type Notify = "all" | "important" | "none";
interface Page { items: ThreadItem[]; next: Cursor | null; folders: Folder[]; counts: Counts; account?: string; notify?: Notify }

/** Tried again after so long when RightPlace had no runner free. */
const FREE_MS = [300, 1000, 2500];
/** `run`, again when RightPlace was too busy to take it (many agents at once). Nothing was run then, so a write too. */
async function whenFree<T>(run: () => Promise<T>): Promise<T> {
  for (const wait of FREE_MS) {
    try { return await run(); } catch (cause) {
      if ((cause as { code?: string } | null)?.code !== "HANDLER_OFFLINE") throw cause;
      await new Promise((done) => setTimeout(done, wait));
    }
  }
  return run();
}

export const call = <T>(ctx: unknown, name: string, params: unknown): Promise<T> => {
  const method = (ctx as { methods?: Record<string, (p: unknown) => Promise<unknown>> } | null)?.methods?.[`@rightplace/task.${name}`];
  return method ? whenFree(() => method(params) as Promise<T>) : Promise.reject(new Error(`@rightplace/task.${name} is not available`));
};

/** Read at first, and with each scroll to the end. */
const PAGE = 30;
/** The most one call may read. */
const MOST = 200;
/** The most threads one call may mark. */
const MARKED_AT_ONCE = 1000;

/** What the list shows of all threads. */
export interface ThreadFilter { place: string; query: string; unread: boolean; important: boolean; label: string | null }

const params = ({ place, query, unread, important, label }: ThreadFilter) => ({
  ...(query ? { query } : isFolder(place) ? { folderId: place } : { view: place }),
  ...(!query && unread ? { unread } : {}), ...(!query && important ? { important } : {}), ...(!query && label ? { label } : {}),
});

/** Nobody else has written in it. */
export const isOwn = (thread: Pick<ThreadItem, "others">) => thread.others === 0;

/** Threads into a place ("unarchive": back from the archive), or into and out of single folders. */
export type Filing = { to: string } | { add?: string[]; remove?: string[] };

const NONE: ReadonlySet<string> = new Set();

/** `thread` once it is filed, as the backend does it. `shared`: the folders for everybody, which only `add` and `remove` change. */
export function filed(thread: ThreadItem, filing: Filing, shared: ReadonlySet<string> = NONE): ThreadItem {
  const inbox = isOwn(thread) ? "sent" : "inbox";
  if ("to" in filing) {
    const { to } = filing;
    if (to === "archive") return { ...thread, place: to };
    if (to === "unarchive") return thread.place === "archive" ? { ...thread, place: thread.folders[0] ?? inbox } : thread;
    const kept = thread.folders.filter((id) => shared.has(id) && id !== to);
    if (to === "inbox") return { ...thread, place: inbox, folders: kept };
    return { ...thread, place: to, folders: [to, ...kept] };
  }
  const { add = [], remove = [] } = filing;
  const folders = [...thread.folders.filter((id) => !remove.includes(id) && !add.includes(id)), ...add];
  const stays = thread.place !== null && (isFolder(thread.place) ? folders.includes(thread.place) : add.length === 0);
  return { ...thread, folders, place: stays ? thread.place : add[0] ?? folders[0] ?? inbox };
}

/** Whether the list of `place` has the thread. */
export const isIn = (thread: ThreadItem, place: string) => (place === "sent" ? true : isFolder(place) ? thread.folders.includes(place) : thread.place === place);

/** A thread that is being read, as the list of `place` showed it last. */
export interface Reading { thread: ThreadItem; place: string }

/** `items` with the thread that is being read, in its place by time, when the list has let it go: one that is opened under the
 *  Unread filter is read by that, and must not vanish under the person's eyes (owner, 2026-12-28). */
export function withReading(items: ThreadItem[], reading: Reading | null, place: string, openId: string | null): ThreadItem[] {
  const thread = reading?.thread;
  if (!thread || thread.id !== openId || reading.place !== place || items.some((one) => one.id === thread.id)) return items;
  const at = items.findIndex((one) => one.last.sentAt < thread.last.sentAt);
  return at < 0 ? [...items, thread] : [...items.slice(0, at), thread, ...items.slice(at)];
}

const EMPTY: Page = { items: [], next: null, folders: [], counts: {} };

/** `page` with `change` made to the threads `ids`; one it returns null for leaves the list. */
function changed(page: Page, ids: ReadonlySet<string>, change: (thread: ThreadItem) => ThreadItem | null): Page {
  return { ...page, items: page.items.flatMap((thread) => (ids.has(thread.id) ? change(thread) ?? [] : thread)) };
}

/** Whether `head`, the first page read just now, says nothing that `page` does not show. */
const sameHead = (page: Page, head: Page) =>
  // Without a next page the head is all there is: a row that is gone from the end counts too.
  (head.next ? page.items.length >= head.items.length : page.items.length === head.items.length) && JSON.stringify(head.items) === JSON.stringify(page.items.slice(0, head.items.length))
  && JSON.stringify([head.counts, head.folders]) === JSON.stringify([page.counts, page.folders]);

export interface ThreadsState extends Omit<Page, "next"> {
  /** Nothing to show yet. */
  loading: boolean;
  error: unknown;
  /** What was not stored the last time something was changed here. */
  refused: "change" | "delete" | null;
  hasMore: boolean;
  loadMore(): void;
  /** Marks whole threads, or with `messageIds` just what was shown of one. */
  mark(ids: readonly string[], read: boolean, messageIds?: readonly string[]): void;
  move(ids: readonly string[], filing: Filing): void;
  label(ids: readonly string[], label: string, on: boolean): void;
  flag(ids: readonly string[], important: boolean): void;
  remove(ids: readonly string[]): void;
  refresh(): Promise<void>;
}

/** The list, the newest first, or what a search finds. It is read page by page as the person scrolls. The board changes
 *  all the time while agents work, so a change reads the first page only, and the rest again only when that one differs. */
export function useThreads(ctx: unknown, resourceId: string | null | undefined, { place, query, unread, important: importantOnly, label: only }: ThreadFilter): ThreadsState {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [refused, setRefused] = useState<ThreadsState["refused"]>(null);
  const [changes] = useState(() => new PendingChanges<Page>());
  const wanted = useRef(PAGE);
  const stored = useRef<Page>(EMPTY);
  const live = useRef<unknown>(null);
  /** What each place showed last, so that going back to it does not start empty. */
  const seen = useRef(new Map<string, Page>());
  const key = JSON.stringify([resourceId, place, unread, importantOnly, only]);
  const refresh = useMemo(() => {
    const filter = params({ place, query, unread, important: importantOnly, label: only });
    const list = (limit: number, before: Cursor | null) => call<Page>(ctx, "listMessageThreads", { limit, ...filter, ...(before ? { before } : {}) });
    const run: () => Promise<void> = oneAtATime(async () => {
      const landed = changes.readBegins();
      try {
        const head = await list(PAGE, null);
        const shown = changes.over(stored.current);
        let read = sameHead(shown, head) ? shown : head;
        while (read.next && read.items.length < wanted.current && live.current === run) {
          const more = await list(Math.min(MOST, wanted.current - read.items.length), read.next);
          // A search can find a thread once more by an older message.
          const known = new Set(read.items.map((thread) => thread.id));
          read = { ...more, items: [...read.items, ...more.items.filter((thread) => !known.has(thread.id))] };
        }
        if (live.current !== run) return;
        landed();
        stored.current = read;
        if (!query) seen.current.set(key, read);
        setPage(changes.over(read));
        setError(null);
      } catch (cause) {
        if (live.current === run) setError(cause);
      }
    });
    return run;
  }, [ctx, resourceId, place, query, unread, importantOnly, only, key, changes]);
  const nothing = () => {};
  useChangeEffect(() => { seen.current.clear(); }, nothing, [ctx]);
  useChangeEffect(() => { setPage(null); setRefused(null); }, nothing, [ctx, resourceId, place]);
  // Another list starts at the top; what is shown stays until it is read, and a place that was shown before is there at once.
  useChangeEffect(() => {
    live.current = refresh;
    wanted.current = PAGE;
    const before = query ? undefined : seen.current.get(key);
    stored.current = before ?? EMPTY;
    if (before) setPage(changes.over(before));
    void refresh();
  }, () => void refresh(), [refresh, query, key, changes]);
  useBoardChanges(ctx, refresh);
  const next = page?.next ?? null;
  const loadMore = useCallback(() => {
    if (!next) return;
    wanted.current = stored.current.items.length + PAGE;
    void refresh();
  }, [next, refresh]);
  /** Shown at once; a refused one goes back, and says so. */
  const store = useCallback((what: "change" | "delete", apply: (state: Page) => Page, method: string, args: unknown) => {
    const change = changes.add(apply);
    setRefused(null);
    setPage((now) => now && apply(now));
    call(ctx, method, args)
      .then(() => { change.stored = true; return refresh(); })
      .catch(() => { changes.drop(change); setPage(changes.over(stored.current)); setRefused(what); });
  }, [ctx, changes, refresh]);
  const mark = useCallback((ids: readonly string[], read: boolean, messageIds?: readonly string[]) => {
    const set = new Set(ids);
    store("change", (state) => changed(state, set, (thread) => ({ ...thread, unread: read ? 0 : Math.max(1, thread.unread) })), "markMessages", { ...(messageIds ? { messageIds } : { threadIds: ids }), read });
  }, [store]);
  const move = useCallback((ids: readonly string[], filing: Filing) => {
    const set = new Set(ids);
    store("change", (state) => changed(state, set, (thread) => {
      const now = filed(thread, filing, new Set(state.folders.filter((folder) => folder.shared).map((folder) => folder.id)));
      // A search shows threads of every place.
      return query || isIn(now, place) ? now : null;
    }), "moveMessages", { threadIds: ids, ...filing });
  }, [store, query, place]);
  const label = useCallback((ids: readonly string[], id: string, on: boolean) => {
    const set = new Set(ids);
    store("change", (state) => changed(state, set, (thread) => ({ ...thread, labels: on ? [...new Set([...thread.labels, id])] : thread.labels.filter((x) => x !== id) })), "labelMessages", { threadIds: ids, [on ? "add" : "remove"]: [id] });
  }, [store]);
  const flag = useCallback((ids: readonly string[], important: boolean) => {
    const set = new Set(ids);
    store("change", (state) => changed(state, set, (thread) => (importantOnly && !query && !important ? null : { ...thread, important })), "flagMessages", { threadIds: ids, important });
  }, [store, importantOnly, query]);
  const remove = useCallback((ids: readonly string[]) => {
    const set = new Set(ids);
    store("delete", (state) => changed(state, set, () => null), "deleteMessages", { threadIds: ids });
  }, [store]);
  const { items, folders, counts, account } = page ?? EMPTY;
  return { items, folders, counts, account, loading: page === null && error === null, error, refused, hasMore: next !== null, loadMore, mark, move, label, flag, remove, refresh };
}

interface ThreadPage { thread: ThreadItem | null; messages: Message[]; next: Cursor | null; account?: string; /** Who is part of the whole thread. */ participants?: (Party & { wrote: number })[] }
export interface ThreadState {
  page: ThreadPage | null;
  error: unknown;
  loadEarlier(): Promise<void>;
  /** Sends the person's answer and changes one of theirs. Both show at once; one that is refused goes back and rejects. */
  send(message: NewMessage): Promise<string>;
  change(id: string, body: string): Promise<void>;
  /** Takes one of theirs off the board. True when the thread went with it. */
  cancel(id: string): Promise<boolean>;
  /** Gives a reaction of theirs to a message, or takes it back. */
  react(id: string, given: Given, on: boolean): Promise<void>;
}

/** A computer's clock and the moment of storing are apart by less than this. */
const CLOCK_MS = 5000;

/** `message` as the thread shows it until it is stored. */
function shownNow({ body, to = [], attachments = [], dedupeKey, replyTo, quote }: NewMessage, page: ThreadPage, thread: string): Message {
  const name = page.messages.find((m) => m.own)?.sender.name ?? null;
  return {
    id: `sending:${dedupeKey}`, threadId: thread, replyTo: replyTo ?? null, quote, format: "markdown", body, sender: { kind: "user", name: name ?? undefined, accountId: page.account } as TaskActor, writer: null,
    to, sentAt: Date.now(), own: true, readAt: null, sending: true, attachments: attachments.map((file) => ({ ...file, id: file.file })), deliveries: to.filter((party) => party.kind === "agent").map((party) => ({ to: party, pickedUpAt: null, receipt: null })),
  };
}

/** The message that `message` answers, when that is not plain from its place: the person chose it, or somebody else wrote in between. */
export function quoted(messages: readonly Message[], message: Message): Message | null {
  const at = messages.indexOf(message), of = messages.findIndex((m) => m.id === message.replyTo);
  if (of < 0 || of >= at) return null;
  return message.quote || messages.slice(of + 1, at).some((m) => partyKey(m.sender as Party) !== partyKey(message.sender as Party)) ? messages[of] : null;
}

/** At most this many characters, as the backend takes them. */
export const TITLE_MAX = 200;

/** Another title for a thread, for everyone on the board. */
export const renameThread = (ctx: unknown, id: string, title: string) => call<{ title: string }>(ctx, "renameMessageThread", { id, title });

/** A new ticket with the words of a message. */
export async function ticketFrom(ctx: unknown, title: string, content: string): Promise<string> {
  const { id } = await call<{ id: string }>(ctx, "addTask", { input: { title }, author: "You", authorKind: "user" });
  await call(ctx, "updateTask", { taskId: id, input: { content }, author: "You", authorKind: "user" });
  return id;
}

/** The opened thread. What was read stays; `version` says when there is something new or changed (from its row in the list),
 *  and without one every change of the board reads it again. So does every change after a read that failed: the row's
 *  version came once, and what it told of would never show. Use one per thread (a `key`). */
export function useThread(ctx: unknown, resourceId: string | null | undefined, id: string | null, version: string | null): ThreadState {
  const [state, setState] = useState<{ page: ThreadPage | null; error: unknown }>({ page: null, error: null });
  const [changes] = useState(() => new PendingChanges<ThreadPage>());
  const stored = useRef<ThreadPage | null>(null);
  const live = useRef<string | null>(null);
  live.current = id;
  const failed = useRef(false);
  const show = useCallback((page: ThreadPage) => {
    stored.current = page;
    setState({ page: changes.over(page), error: null });
  }, [changes]);
  const refresh = useMemo(() => oneAtATime(async () => {
    if (!id) return;
    const landed = changes.readBegins();
    try {
      const read = await call<ThreadPage>(ctx, "getMessageThread", { id });
      if (live.current !== id) return;
      failed.current = false;
      landed();
      // Earlier messages the person asked for stay above the newest ones, while the board still has earlier ones.
      const known = new Set(read.messages.map((m) => m.id));
      const before = stored.current;
      const earlier = !read.next ? [] : before?.messages.filter((m) => !known.has(m.id) && m.sentAt <= (read.messages[0]?.sentAt ?? 0)) ?? [];
      show(earlier.length > 0 ? { ...read, messages: [...earlier, ...read.messages], next: before!.next } : read);
    } catch (error) {
      if (live.current !== id) return;
      failed.current = true;
      setState((now) => ({ ...now, error }));
    }
  }), [ctx, resourceId, id, changes, show]);
  useEffect(() => { void refresh(); }, [refresh, version]);
  useBoardChanges(ctx, () => { if (version === null || failed.current) void refresh(); });
  const next = state.page?.next ?? null;
  const loadEarlier = useCallback(async () => {
    if (!id || !next) return;
    const read = await call<ThreadPage>(ctx, "getMessageThread", { id, before: next });
    if (live.current === id && stored.current) show({ ...stored.current, messages: [...read.messages, ...stored.current.messages], next: read.next });
  }, [ctx, id, next, show]);
  const store = useCallback(async <T,>(apply: (page: ThreadPage) => ThreadPage, run: () => Promise<T>): Promise<T> => {
    const again = () => { if (live.current === id && stored.current) show(stored.current); };
    const change = changes.add(apply);
    again();
    try {
      const done = await run();
      change.stored = true;
      void refresh();
      return done;
    } catch (cause) {
      changes.drop(change);
      again();
      throw cause;
    }
  }, [id, changes, show, refresh]);
  const send = useCallback((message: NewMessage) => {
    const mine = shownNow(message, stored.current ?? { thread: null, messages: [], next: null }, id ?? "");
    // A read can bring it before the answer to the call does.
    const there = (page: ThreadPage) => page.messages.some((m) => m.own && !m.sending && m.body === mine.body && (m.attachments?.length ?? 0) === mine.attachments!.length && m.sentAt >= mine.sentAt - CLOCK_MS);
    return store((page) => (there(page) ? page : { ...page, messages: [...page.messages, mine] }), async () => (await sendMessage(ctx, message)).threadId);
  }, [ctx, id, store]);
  const change = useCallback((message: string, body: string, to?: Party[]) => store(
    (page) => ({ ...page, messages: page.messages.map((m) => (m.id === message ? { ...m, body } : m)) }),
    async () => { await call(ctx, "editMessage", { id: message, body, ...(to ? { to: to.map(address) } : {}) }); },
  ), [ctx, store]);
  const cancel = useCallback(async (message: string) => {
    const run = async () => {
      const { threadGone } = await call<{ threadGone: boolean }>(ctx, "cancelMessage", { id: message });
      // Among the earlier ones, which are not read again.
      if (stored.current) stored.current = { ...stored.current, messages: stored.current.messages.filter((m) => m.id !== message) };
      return threadGone;
    };
    // The only one of a thread takes the page with it, so it stays until that is sure.
    const page = stored.current;
    if (page && page.messages.length <= 1 && !page.next) return run();
    return store((now) => ({ ...now, messages: now.messages.filter((m) => m.id !== message) }), run);
  }, [ctx, store]);
  const react = useCallback((message: string, given: Given, on: boolean) => store(
    (page) => ({ ...page, messages: page.messages.map((m) => (m.id === message ? { ...m, reactions: reacted(m.reactions ?? [], given, on, { kind: "user", name: "You", accountId: page.account }, Date.now()) } : m)) }),
    async () => { await call(ctx, "reactMessage", { id: message, ...given, on }); },
  ), [ctx, store]);
  return { ...state, loadEarlier, send, change, cancel, react };
}

export interface NewMessage { title?: string; replyTo?: string; /** The thread a new one goes on from. */ continues?: string; /** `replyTo` was chosen by the person. */ quote?: boolean; format?: "html"; body: string; to?: Party[]; attachments?: Omit<Attachment, "id" | "deviceName">[]; dedupeKey: string }

/** A party as the backend takes it. */
const address = ({ kind, name, accountId, agent }: Party) => (kind === "agent" ? { kind, connectionId: agent?.connectionId } : kind === "user" ? { kind, accountId, ...(name ? { name } : {}) } : { kind });

/** Sends as the person. The key makes a second try of the same text send nothing twice. */
export async function sendMessage(ctx: unknown, { to, attachments, ...message }: NewMessage): Promise<{ id: string; threadId: string }> {
  const files = attachments?.map(({ size: _size, ...file }) => file);
  const sent = await call<{ id: string; threadId: string }>(ctx, "sendMessage", { ...message, ...(to ? { to: to.map(address) } : {}), ...(files && files.length > 0 ? { attachments: files } : {}) });
  noteUsed(ctx, to ?? []);
  return sent;
}

export const saveFolder = (ctx: unknown, name: string, id?: string, shared?: boolean) => call<Folder>(ctx, "saveMessageFolder", { name, ...(id ? { id } : shared ? { shared } : {}) });
export const deleteFolder = (ctx: unknown, id: string) => call<null>(ctx, "deleteMessageFolder", { id });

/** `null`, or a filter without a value, takes the folder's filter away. */
export const saveFilter = (ctx: unknown, folderId: string, filter: FolderFilter | null) => call<Folder>(ctx, "saveMessageFilter", { folderId, filter });

/** The folder's filter on what is there already; `count` only counts, for a filter that is not saved. How many threads it fits. */
export async function applyFilter(ctx: unknown, folderId: string, { isLive = () => true, ...asked }: { filter?: FolderFilter; count?: boolean; isLive?(): boolean }): Promise<number> {
  let all = 0;
  for (let before: string | null = null; isLive();) {
    const { matched, next }: { matched: number; next: string | null } = await call(ctx, "applyMessageFilter", { folderId, ...asked, ...(before ? { before } : {}) });
    all += matched;
    if (!next) break;
    before = next;
  }
  return all;
}

export const readNotify = (ctx: unknown) => call<Page>(ctx, "listMessageThreads", { limit: 1 }).then(({ notify }): Notify => notify ?? "all");
export const saveNotify = (ctx: unknown, notify: Notify) => call<{ notify: Notify }>(ctx, "saveMessageSettings", { notify });

/** Where the thread of a message is, for a link that opens it. */
export const placeOfMessage = (ctx: unknown, id: string): Promise<string> =>
  call<{ thread: ThreadItem | null }>(ctx, "getMessageThread", { id, limit: 1 }).then(({ thread }) => thread?.place ?? "inbox", () => "inbox");

/** A refusal of the backend in words a person reads; else what is given. */
export function refusal(error: unknown, otherwise: string): string {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  // The backend's words tell an agent what to call.
  if (code === "message_people_fixed") return "Somebody you added is not in this conversation. Its people stay the same.";
  return /^(message|view)_/.test(code ?? "") && message && !message.startsWith("AppletMethodError") ? message : otherwise;
}

/** One key per party, as the backend's `party_key`. */
export const partyKey = (party: Party) =>
  party.kind === "everyone" ? "everyone" : party.kind === "user" ? `user:${party.accountId ?? "local"}` : `agent:${party.agent?.connectionId ?? party.agent?.conversation ?? party.name}`;

/** Whether both are one agent: the same connection, else the same conversation. */
export function sameAgent(a: Party, b: Party): boolean {
  const same = (key: "connectionId" | "conversation") => !!a.agent?.[key] && a.agent[key] === b.agent?.[key];
  return same("connectionId") || (same("conversation") && a.agent?.product === b.agent?.product);
}

const NEAR: Record<string, number> = { listening: 0, contact: 1, null: 2, none: 3 };
export interface Contacts { agents: Contact[]; people: Contact[] }
const NO_CONTACTS: Contacts = { agents: [], people: [] };

/** The contacts of each board as last read, for a page that opens again, and the reads that run now. */
const lastContacts = new Map<string, Contacts>();
const contactReads = new WeakMap<object, Map<string, Promise<Contacts>>>();
const contactsKey = (resourceId: string) => `rp:taskContacts:${resourceId}`;

/** This many of the agents written to last stand first, whatever was written to more often. */
const LAST_USED = 3;

/** The agents in the order they are offered (owner, 2026-12-28): the last three the person wrote to, then those written to most
 *  often, then the rest by how a message gets to them. One that cannot be reached stands after all that can. */
export function inOrder(agents: readonly Contact[]): Contact[] {
  const last = new Set(agents.filter((a) => a.usedAt && a.reach !== "none").sort((a, b) => b.usedAt! - a.usedAt!).slice(0, LAST_USED));
  const rank = (a: Contact) => [a.reach === "none" ? 1 : 0, last.has(a) ? -a.usedAt! : 0, -(a.used ?? 0), -(a.usedAt ?? 0), NEAR[String(a.reach ?? null)]];
  return agents.map((agent, i) => ({ agent, by: [...rank(agent), i] }))
    .sort((x, y) => x.by.map((value, k) => value - y.by[k]).find((difference) => difference !== 0) ?? 0)
    .map(({ agent }) => agent);
}

function keepContacts(ctx: unknown, resourceId: string, known: Contacts): Contacts {
  lastContacts.set(resourceId, known);
  // Another window begins with it, and so does the next start.
  void setAppletUiState(ctx as never, contactsKey(resourceId), known).catch(() => {});
  return known;
}

/** The person wrote to `to`: they stand first the next time, before the list is read again. */
function noteUsed(ctx: unknown, to: readonly Party[]) {
  const resourceId = (ctx as { resourceId?: string | null } | null)?.resourceId;
  const known = resourceId ? lastContacts.get(resourceId) : undefined;
  if (!known || !to.some((party) => party.kind === "agent")) return;
  const now = Date.now();
  keepContacts(ctx, resourceId!, { ...known, agents: inOrder(known.agents.map((agent) => (to.some((party) => party.kind === "agent" && sameAgent(party, agent)) ? { ...agent, used: (agent.used ?? 0) + 1, usedAt: now } : agent))) });
}

/** Reads them, once for all who ask meanwhile: RightPlace is asked about each agent, which takes a second on a board with a hundred. */
function readContacts(ctx: unknown, resourceId: string): Promise<Contacts> {
  const running = contactReads.get(ctx as object) ?? new Map<string, Promise<Contacts>>();
  contactReads.set(ctx as object, running);
  const now = running.get(resourceId);
  if (now) return now;
  const read = call<Contacts>(ctx, "listMessageContacts", {}).then(({ agents, people }) => {
    return keepContacts(ctx, resourceId, { agents: inOrder(agents), people });
  }).finally(() => running.delete(resourceId));
  running.set(resourceId, read);
  return read;
}

/** Whom one can write to, the agents in their order (`inOrder`). As they were last read at once (owner, 2026-12-28), and read
 *  again behind that, also on `reload`. `loading`: nothing is known yet. */
export function useContacts(ctx: unknown, resourceId: string | null | undefined): Contacts & { loading: boolean; reload(): void } {
  const of = resourceId ?? "";
  const [state, setState] = useState<{ of: string; contacts: Contacts | null }>(() => ({ of, contacts: lastContacts.get(of) ?? null }));
  const live = useRef("");
  const show = useCallback((contacts: Contacts) => { if (live.current === of) setState({ of, contacts }); }, [of]);
  const reload = useCallback(() => {
    // One that failed, too, ends the wait: the picker says what it knows.
    readContacts(ctx, of).then(show, () => { if (live.current === of) setState((now) => (now.of === of && now.contacts ? now : { of, contacts: lastContacts.get(of) ?? NO_CONTACTS })); });
  }, [ctx, of, show]);
  useEffect(() => {
    live.current = of;
    if (!lastContacts.has(of)) {
      void getAppletUiState<Contacts | null>(ctx as never, contactsKey(of), null).then((stored) => {
        // What was read meanwhile is newer.
        if (!Array.isArray(stored?.agents) || !Array.isArray(stored.people) || lastContacts.has(of)) return;
        lastContacts.set(of, stored);
        show(stored);
      }, () => {});
    }
    reload();
    return () => { live.current = ""; };
  }, [ctx, of, reload, show]);
  const contacts = state.of === of ? state.contacts : lastContacts.get(of) ?? null;
  return useMemo(() => ({ ...(contacts ?? NO_CONTACTS), loading: contacts === null, reload }), [contacts, reload]);
}

/** The folders and the unread numbers for the sidebar. */
export function useMailbox(ctx: unknown, resourceId: string | null | undefined): { folders: Folder[]; counts: Counts; account?: string; /** The first read has ended. */ loaded: boolean; reload(): void } {
  const [{ folders, counts, account }, reload, loaded] = useBoardValue<Omit<Page, "items" | "next">>(ctx, resourceId, EMPTY, () => call<Page>(ctx, "listMessageThreads", { limit: 1 }));
  return { folders, counts, account, loaded, reload: () => void reload() };
}

/** All that is unread in these places (the inbox, folders, the archive) is read. */
export async function markPlacesRead(ctx: unknown, places: readonly string[]): Promise<void> {
  const ids = new Set<string>();
  // First all of them, then the mark: marked meanwhile, they would leave the list the pages are read from.
  for (const place of places) {
    let before: Cursor | null = null;
    do {
      const page: Page = await call<Page>(ctx, "listMessageThreads", { limit: MOST, ...params({ place, query: "", unread: true, important: false, label: null }), ...(before ? { before } : {}) });
      for (const thread of page.items) ids.add(thread.id);
      before = page.next;
    } while (before);
  }
  const all = [...ids];
  for (let i = 0; i < all.length; i += MARKED_AT_ONCE) await call(ctx, "markMessages", { threadIds: all.slice(i, i + MARKED_AT_ONCE), read: true });
}

/** The person looks at a ticket: what named them on it calls for them no more. */
export const markMentionsRead = (ctx: unknown, taskId: string) => void call(ctx, "markMessages", { threadIds: [`ticket:${taskId}`], read: true }).catch(() => {});

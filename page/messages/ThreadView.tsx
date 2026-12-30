// An opened thread: its title, the place to answer, and the messages with the newest on top, as an inbox has them (owner,
// 2026-12-23: a new message must not be somewhere to scroll to). No bar over it.
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { ArrowLeft, ArrowUp, Copy, MoreHorizontal, Reply } from "lucide-react";
import { Button, useConfirm } from "@rightplace/ui";
import type { Label } from "../compat/stageAtoms";
import { copyText } from "../compat/copyContext";
import { renderCommentMarkdown, type PictureLook } from "../lib/commentMarkdown";
import { openWebLink } from "../lib/openWebLink";
import { MentionField } from "../mentions/MentionField";
import { useMentionBoard, useTicketLook } from "../mentions/mentionBoard";
import { placeOf, withLinks, withoutLinks, type Mention } from "../mentions/mentionText";
import { RenameInput } from "../table/TaskGroupRail";
import { useSmoothMoves } from "../lib/smoothMoves";
import { confirmMessageCancel } from "../table/confirmDelete";
import { holdMessages } from "./holdMessages";
import { Tip } from "../lib/Tip";
import { OtherComputer, othersAccount } from "../lib/OtherComputer";
import { ActorName, agentName, usePeople, useWho } from "../lib/people";
import { ActorIcon } from "./ActorIcon";
import { Participants } from "./Participants";
import { Ago } from "./Ago";
import { Attachments, usePictureWindow } from "./Attachments";
import { ContactPicker } from "./ContactPicker";
import { answered as answeredTo, MessageComposer, SEND_KEYS, SendKeys, useAddressees, withParty, type Continued, type Draft } from "./MessageComposer";
import { Waiting } from "./Waiting";
import { MessageActions, wordsOf, type MessageDeeds } from "./MessageActions";
import { MessageHtmlFrame } from "./MessageHtmlFrame";
import { ThreadSkeleton } from "./MessagesSkeleton";
import { canFind, ThreadFind } from "./ThreadFind";
import { isWebAddress } from "./messageHtml";
import { isOpen, partyKey, quoted, refusal, renameThread, TITLE_MAX, useThread, type Attachment, type Delivery, type Given, type Message, type Party, type ThreadItem, type ThreadLink } from "./messagesApi";
import { deliveryText, fullTime, partyText, pasteText, toWhom } from "./messageText";

/** So many messages are drawn when a thread opens, and each time the person comes near the end of them. */
const DRAWN = 10;
/** Near the end: the older ones are there before the person is. */
const LOAD_AHEAD_PX = 800;

export interface ThreadViewProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  id: string | null;
  /** Its row, when the list has it: shown while the messages are read, and what tells that there is a new one. */
  item: ThreadItem | undefined;
  now: number;
  labels: readonly Label[];
  /** The folder it is in, by name. */
  folder: string | undefined;
  readOnly: boolean;
  /** There is something to pick. */
  hint: boolean;
  /** Messages the person has not read are on the page. */
  onShown(thread: ThreadItem, messageIds: string[]): void;
  onMenu(thread: ThreadItem, event: MouseEvent, onRename?: () => void): void;
  onSent(threadId: string): void;
  /** The thread is gone with the message the person cancelled. */
  onGone(): void;
  onForward(message: Message, title: string): void;
  /** A new message that goes on from this thread. */
  onContinue(from: Continued): void;
  /** Another thread, which this one continues or which continues it. */
  onOpenThread(id: string): void;
  onArchive(thread: ThreadItem): void;
  /** The menu of one message of the thread. */
  onMessageMenu(thread: ThreadItem, message: Message, event: MouseEvent): void;
  /** In a narrow pane: to the list. */
  onBack?: () => void;
  narrow?: boolean;
}

export function ThreadView({ ctx, resourceId, id, item, now, labels, folder, readOnly, hint, onShown, onMenu, onSent, onGone, onForward, onContinue, onOpenThread, onArchive, onMessageMenu, onBack, narrow = false }: ThreadViewProps) {
  const version = item ? JSON.stringify([item.count, item.delivery, item.last.id, item.edited, item.reacted]) : null;
  const { page, error, loadEarlier, send, change, cancel, react } = useThread(ctx, resourceId, id, version);
  const confirm = useConfirm();
  const all = usePeople();
  /** Why a message could not be cancelled. */
  const [problem, setProblem] = useState<string | null>(null);
  /** The message that is answered in particular. */
  const [answering, setAnswering] = useState<Message | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  /** Something is looked for in the thread. */
  const [finding, setFinding] = useState(false);
  const stopAnswering = useCallback(() => setAnswering(null), []);
  const cancelOne = useCallback(async (message: Message) => {
    const hold = holdMessages(ctx, { ids: [message.id] });
    if (!(await confirmMessageCancel(confirm, message.deliveries.map((delivery) => agentName(all, delivery.to) || "The agent").join(", ")))) return hold.letGo();
    setProblem(null);
    await cancel(message.id).then((gone) => { hold.end(); if (gone) onGone(); }, (cause) => { hold.letGo(); setProblem(refusal(cause, "The message could not be cancelled.")); });
  }, [ctx, confirm, cancel, onGone, all]);
  const reactTo = useCallback((message: Message, given: Given, on: boolean) => {
    setProblem(null);
    react(message.id, given, on).catch((cause) => setProblem(refusal(cause, "The reaction could not be saved.")));
  }, [react]);
  const read = item ?? page?.thread ?? null;
  /** The title the person typed, until the board says the same. */
  const [typed, setTyped] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const readTitle = read?.title ?? null;
  useEffect(() => { setTyped(null); }, [readTitle]);
  const thread = useMemo(() => (read && typed !== null ? { ...read, title: typed } : read), [read, typed]);
  const rename = useCallback((title: string) => {
    setRenaming(false);
    const next = title.replace(/\s+/g, " ").trim();
    if (!id || !next || next === readTitle) return;
    setProblem(null);
    setTyped(next);
    renameThread(ctx, id, next).catch((cause) => { setTyped(null); setProblem(refusal(cause, "The title could not be changed.")); });
  }, [ctx, id, readTitle]);
  const startRename = useCallback(() => setRenaming(true), []);
  const deeds = useMemo<MessageDeeds | undefined>(() => (readOnly || !thread ? undefined : {
    onReact: reactTo,
    onReply: (message) => { setAnswering(message); scroller.current?.scrollTo?.({ top: 0 }); },
    onForward: (message) => onForward(message, thread.title ?? "Message"),
    ...(thread.place === "archive" ? {} : { onArchive: () => onArchive(thread) }),
    onMore: (message, event) => onMessageMenu(thread, message, event),
  }), [readOnly, thread, reactTo, onForward, onArchive, onMessageMenu]);
  const messages = page?.messages;
  const people = page?.thread?.people, account = page?.account;
  /** With everybody who is in the thread, and whom the person added. */
  const goOn = (draft?: Draft) => {
    if (!id || !messages || !people) return;
    const to = new Map<string, Party>();
    const add = (party: Party) => { if (partyKey(party) !== partyKey({ kind: "user", accountId: account })) to.set(partyKey(party), party); };
    people.filter((person) => page.participants?.some((one) => one.kind === "user" && one.accountId === person.accountId)).forEach(({ accountId, name }) => add({ kind: "user", accountId, name }));
    (draft?.to ?? answeredTo(messages)).filter((party) => party.kind !== "agent" || party.agent?.connectionId).forEach(add);
    onContinue({ id, title: thread?.title ?? "Message", to: [...to.values()], ...(draft ? { draft } : {}) });
  };
  const board = useMentionBoard();
  const openLink = useCallback((url: string) => {
    const place = placeOf(url);
    const ours = board && place?.resourceId === board.resourceId;
    if (ours && place.taskId) board.openTicket(place.taskId);
    else if (ours && place.item) board.openPlace(place.item.kind, place.item.id);
    else void openWebLink(ctx, url);
  }, [ctx, board]);
  useMarkShown(thread, messages, scroller, onShown);
  const gone = error != null && !thread;
  return (
    <section className="comp-task-messages__reader" aria-label="Messages of the thread">
      {onBack && (
        <header className="comp-task-messages__toolbar" style={{ height: "var(--toolbar-height)" }}>
          <Button variant="ghost" size="sm" className="comp-task-messages__back" onClick={onBack}><ArrowLeft aria-hidden />Messages</Button>
        </header>
      )}
      {canFind && id && messages && <ThreadFind key={id} scroller={scroller} narrow={narrow} onFinding={setFinding} />}
      {!id ? hint && <div className="comp-task-messages__hint">Pick a message to read it.</div>
        : gone ? <div className="comp-task-messages__hint">This message is no longer here.</div>
        : (
          <div ref={scroller} className="comp-task-messages__scroll">
            <article className="comp-task-messages__thread" data-rp-id={id} data-rp-type="task.message" data-rp-label={thread?.title ?? undefined} data-rp-source={resourceId ?? undefined}>
              {thread && (
                <div className="comp-task-messages__head">
                  {renaming
                    ? <RenameInput className="comp-task-messages__heading-input" label="Title" initial={thread.title ?? ""} maxLength={TITLE_MAX} onCommit={rename} onCancel={() => setRenaming(false)} />
                    : (
                      <h1 className={`comp-task-messages__heading${readOnly ? "" : " comp-task-messages__heading--editable"}`} title={readOnly ? undefined : "Click to edit the title"} onClick={readOnly ? undefined : () => { if (!window.getSelection()?.toString()) startRename(); }}>
                        {thread.title ?? "No subject"}
                      </h1>
                    )}
                  <button type="button" className="comp-task-messages__more" title="More" aria-label="More" onClick={(event) => onMenu(thread, event, readOnly ? undefined : startRename)}><MoreHorizontal size={16} aria-hidden /></button>
                  {page?.participants && <Participants participants={page.participants} onContinue={readOnly || !people ? undefined : () => goOn()} />}
                  <Links thread={page?.thread} onOpen={onOpenThread} />
                  <Tags thread={thread} labels={labels} folder={folder} />
                </div>
              )}
              {messages && !readOnly && (
                <div className="comp-task-messages__message comp-task-messages__message--write">
                  <ActorIcon actor={{ kind: "user", name: ownName(messages), accountId: page.account }} size={28} />
                  <MessageComposer key={`write:${id}`} ctx={ctx} resourceId={resourceId} thread={{ id, messages, send, people, account, onContinue: goOn }} answers={answering} onAnswered={stopAnswering} onSent={onSent} />
                </div>
              )}
              {problem && <div className="comp-task-messages__error" role="alert">{problem}</div>}
              {messages ? <Messages key={id} ctx={ctx} resourceId={resourceId} title={thread?.title ?? ""} messages={messages} now={now} account={page.account} scroller={scroller} finding={finding} onOpenLink={openLink} onChange={readOnly ? undefined : change} onCancel={readOnly ? undefined : cancelOne} deeds={deeds} onEarlier={page.next ? loadEarlier : undefined} />
                : error != null ? <div className="comp-task-messages__error" role="alert">The message could not be read.</div>
                : <ThreadSkeleton />}
            </article>
          </div>
        )}
    </section>
  );
}

/** The person's own name, from what they wrote; "You" before they did. */
const ownName = (messages: readonly Message[]) => messages.find((m) => m.own)?.sender.name || "You";

/** The message `id` in the opened thread, and whether some of it is in view. */
const messageIn = (el: HTMLElement | null, id: string) => [...el?.querySelectorAll<HTMLElement>("[data-message]") ?? []].find((one) => one.dataset.message === id);
function inView(el: HTMLElement | null, id: string): boolean {
  const at = messageIn(el, id)?.getBoundingClientRect(), pane = el?.getBoundingClientRect();
  return !!at && !!pane && at.bottom >= pane.top && at.top <= pane.bottom;
}

/** Marks what the person sees. What is there when the thread opens is marked at once; what arrives later only when they do
 *  something here with it in view, since the page may stand open with nobody in front of it, or further down. Each message
 *  once: a refused mark is not tried without end, and one marked unread in another window stays unread. */
function useMarkShown(thread: ThreadItem | null, messages: Message[] | undefined, scroller: RefObject<HTMLDivElement | null>, onShown: ThreadViewProps["onShown"]) {
  const looked = useRef<{ of: string | null; ids: Set<string> }>({ of: null, ids: new Set() });
  const waiting = useRef<string[]>([]);
  const latest = useRef({ thread, onShown });
  latest.current = { thread, onShown };
  const mark = useCallback((ids: readonly string[]) => {
    const { thread: shown, onShown: tell } = latest.current;
    if (!shown || ids.length === 0) return;
    ids.forEach((id) => looked.current.ids.add(id));
    waiting.current = waiting.current.filter((id) => !ids.includes(id));
    tell(shown, [...ids]);
  }, []);
  useEffect(() => {
    if (!thread || !messages) return;
    const first = looked.current.of !== thread.id;
    if (first) looked.current = { of: thread.id, ids: new Set() };
    waiting.current = messages.filter((m) => !m.own && m.readAt === null && !looked.current.ids.has(m.id)).map((m) => m.id);
    if (first) mark(waiting.current);
  }, [thread, messages, mark]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const seen = () => { if (waiting.current.length > 0) mark(waiting.current.filter((id) => inView(el, id))); };
    const kinds = ["pointermove", "pointerdown", "wheel", "keydown"] as const;
    kinds.forEach((kind) => el.addEventListener(kind, seen, { passive: true }));
    return () => kinds.forEach((kind) => el.removeEventListener(kind, seen));
  }, [scroller, mark, thread?.id]);
}

/** The thread this one goes on from, and those that go on from it. */
function Links({ thread, onOpen }: { thread: ThreadItem | null | undefined; onOpen(id: string): void }) {
  const { continues, continuedBy = [] } = thread ?? {};
  if (!continues && continuedBy.length === 0) return null;
  const link = ({ id, title }: ThreadLink) => <button key={id} type="button" className="comp-task-messages__link" data-rp-type="task.message" data-rp-id={id!} data-rp-label={title ?? "No subject"} onClick={() => onOpen(id!)}>{title ?? "No subject"}</button>;
  return (
    <div className="comp-task-messages__links">
      {continues && <span>Continues {continues.id ? link(continues) : "an earlier conversation"}</span>}
      {continuedBy.length > 0 && <span>Continued in {continuedBy.map((one, i) => <Fragment key={one.id}>{i > 0 && ", "}{link(one)}</Fragment>)}</span>}
    </div>
  );
}

function Tags({ thread, labels, folder }: { thread: ThreadItem; labels: readonly Label[]; folder: string | undefined }) {
  const own = labels.filter((label) => thread.labels.includes(label.id));
  const place = folder ?? (thread.place === "archive" ? "Archive" : undefined);
  if (own.length === 0 && !place) return null;
  return (
    <div className="comp-task-messages__tags">
      {place && <span>{place}</span>}
      {own.map((label) => <span key={label.id} className="comp-task-messages__tag"><i className="comp-task-messages__label" style={{ background: label.color }} />{label.name}</span>)}
    </div>
  );
}

interface MessagesProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  title: string;
  messages: readonly Message[];
  now: number;
  account: string | undefined;
  scroller: RefObject<HTMLDivElement | null>;
  /** Something is looked for: all messages are drawn, and the older pages are read. */
  finding: boolean;
  onOpenLink(url: string): void;
  /** Changes one of the person's messages. */
  onChange?: (id: string, body: string, to?: Party[]) => Promise<void>;
  onCancel?: (message: Message) => Promise<void>;
  deeds?: MessageDeeds;
  onEarlier?: () => Promise<void>;
}

/** A message that was looked for is marked so long. */
const FOUND_MS = 1500;

/** The first message that is drawn when a thread opens: the newest ones, and further down to the oldest that was not read. */
export function firstDrawn(messages: readonly Pick<Message, "own" | "readAt">[]): number {
  const unread = messages.findIndex((m) => !m.own && m.readAt === null);
  return Math.max(0, Math.min(messages.length - DRAWN, unread < 0 ? Infinity : unread));
}

function Messages({ ctx, resourceId, title, messages, now, account, scroller, finding, onOpenLink, onChange, onCancel, deeds, onEarlier }: MessagesProps) {
  // The older ones come as the person scrolls down (owner, 2026-12-28: not by a click): first those that are read already, a few
  // at a time, then page by page from the board. By its id: what arrives or is read later does not move the end.
  const [end, setEnd] = useState(() => messages[firstDrawn(messages)]?.id);
  const at = messages.findIndex((m) => m.id === end);
  // The oldest one can be cancelled.
  const start = finding ? 0 : at < 0 ? firstDrawn(messages) : at;
  const all = usePeople();
  const { people } = all;
  const names = useMemo(() => {
    const known = new Map<string, string>();
    for (const message of messages) {
      for (const party of [message.sender as Party, ...message.to]) {
        const name = party.kind === "agent" ? agentName(all, party) : party.name;
        if (name) known.set(partyKey(party), name);
      }
    }
    // The name somebody has now comes before the one in the record.
    for (const { accountId, name } of people) known.set(partyKey({ kind: "user", accountId }), name);
    return known;
  }, [messages, people, all]);
  const shown = useMemo(() => messages.slice(start).reverse(), [messages, start]);
  // Who reads further down keeps their place when a message arrives above it, and is told; else it slides in.
  const newest = messages.at(-1)?.id;
  const before = useRef(newest);
  const [above, setAbove] = useState(false);
  const slide = useSmoothMoves(scroller, "[data-message]");
  useLayoutEffect(() => {
    const was = before.current, el = scroller.current;
    before.current = newest;
    const at = newest && was !== newest ? messageIn(el, newest) : undefined, old = was ? messageIn(el, was) : undefined;
    const over = !!el && !!at && !!old && at.getBoundingClientRect().top < el.getBoundingClientRect().top;
    if (over) {
      el.scrollTop += old.offsetTop - at.offsetTop;
      setAbove(true);
    }
    slide(!over);
  }, [shown, newest, scroller, slide]);
  // What came while the thread was open finds its height smoothly too.
  const [openedAt] = useState(() => messages.at(-1)?.sentAt ?? 0);
  useEffect(() => {
    const el = scroller.current;
    if (!above || !el || !newest) return;
    const look = () => { if (inView(el, newest)) setAbove(false); };
    el.addEventListener("scroll", look, { passive: true });
    return () => el.removeEventListener("scroll", look);
  }, [above, newest, scroller]);
  const goal = useRef<string | null>(null);
  const jump = (id: string) => {
    goal.current = id;
    const place = messages.findIndex((m) => m.id === id);
    if (place >= 0 && place < start) setEnd(id); else go();
  };
  const go = () => {
    const el = goal.current ? messageIn(scroller.current, goal.current) : undefined;
    goal.current = null;
    if (!el) return;
    el.scrollIntoView?.({ block: "center" });
    el.classList.add("comp-task-messages__message--found");
    setTimeout(() => el.classList.remove("comp-task-messages__message--found"), FOUND_MS);
  };
  useLayoutEffect(() => { if (goal.current) go(); }, [end]);
  const [reading, setReading] = useState(false);
  /** The board refused an older page: read again only when the person asks, not by itself without end. */
  const [refused, setRefused] = useState(false);
  const readMore = useCallback(() => {
    if (!onEarlier) return;
    setReading(true);
    setRefused(false);
    void onEarlier().catch(() => setRefused(true)).finally(() => setReading(false));
  }, [onEarlier]);
  const loadAhead = useCallback(() => {
    const el = scroller.current;
    if (!el || reading || refused || el.scrollHeight - el.scrollTop - el.clientHeight >= LOAD_AHEAD_PX) return;
    if (start > 0) setEnd(messages[Math.max(0, start - DRAWN)].id);
    else readMore();
  }, [scroller, reading, refused, start, messages, readMore]);
  useEffect(() => {
    const el = scroller.current;
    el?.addEventListener("scroll", loadAhead, { passive: true });
    return () => el?.removeEventListener("scroll", loadAhead);
  }, [scroller, loadAhead]);
  // A few short messages may not fill the pane.
  useLayoutEffect(loadAhead, [loadAhead]);
  // What is looked for may stand in messages that are not read yet.
  useEffect(() => { if (finding && !reading && !refused) readMore(); }, [finding, reading, refused, readMore]);
  return (
    <>
      {above && (
        <div className="comp-task-messages__arrived">
          <button type="button" onClick={() => { scroller.current?.scrollTo({ top: 0 }); setAbove(false); }}><ArrowUp size={14} aria-hidden />New message</button>
        </div>
      )}
      {shown.map((message, i) => (
        <MessageItem key={message.id} ctx={ctx} resourceId={resourceId} title={title} message={message} now={now} to={toWhom(message, account, names)} nameOf={(party) => partyText(party, account, names)} chosen={chosenIn(messages, message)} scroller={scroller} onOpenLink={onOpenLink} onChange={isOpen(message) ? onChange : undefined} onCancel={isOpen(message) ? onCancel : undefined} deeds={message.sending ? undefined : deeds} newest={i === 0} answered={quoted(messages, message)} onJump={jump} smooth={message.sentAt > openedAt} />
      ))}
      {refused ? <div className="comp-task-messages__error" role="alert">The older messages could not be read. <button type="button" className="comp-task-messages__edit" onClick={readMore}>Try again</button></div>
        : onEarlier && <ThreadSkeleton more />}
    </>
  );
}

/** Whom the person chose for a message: a thread's messages go to the people in it by themselves. */
function chosenIn(messages: readonly Message[], message: Message): Party[] {
  const there = new Set(messages.filter((m) => m.sentAt < message.sentAt).flatMap((m) => [m.sender as Party, ...m.to]).filter((p) => p.kind !== "agent").map(partyKey));
  return message.to.filter((party) => !there.has(partyKey(party)));
}

interface MessageItemProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  title: string;
  message: Message;
  now: number;
  to: string;
  nameOf(party: Party): string;
  scroller: RefObject<HTMLDivElement | null>;
  onOpenLink(url: string): void;
  /** While it can still be changed. */
  onChange?: (id: string, body: string, to?: Party[]) => Promise<void>;
  onCancel?: (message: Message) => Promise<void>;
  deeds?: MessageDeeds;
  newest: boolean;
  /** The message it answers, when that is not plain from its place. */
  answered: Message | null;
  onJump(id: string): void;
  /** Whom it goes to, without those who are in the thread anyway. */
  chosen: Party[];
  smooth: boolean;
}

const PICKED_UP = "It was picked up already, so it stays as it is. Send another message.";

function MessageItem({ ctx, resourceId, title, message, now, to, nameOf, chosen, scroller, onOpenLink, onChange, onCancel, deeds, newest, answered, onJump, smooth }: MessageItemProps) {
  const who = useWho();
  const all = usePeople();
  /** Somebody else's computer is not named. */
  const files = useMemo(() => (othersAccount(all.me, message.sender.accountId) ? (message.attachments ?? []).map((file) => ({ ...file, deviceName: null })) : message.attachments ?? []), [all.me, message.sender.accountId, message.attachments]);
  /** The text and whom it goes to, while they are changed, and why they were not stored. */
  const [editing, setEditing] = useState<{ body: string; mentions: Mention[]; to: Party[]; error?: string } | null>(null);
  /** The change is on its way to the board. */
  const [saving, setSaving] = useState(false);
  const busy = editing !== null || saving;
  // No agent gets it meanwhile. What is saved lets it go by itself, with the new text.
  useEffect(() => {
    if (!busy) return;
    let live = true;
    const hold = holdMessages(ctx, { ids: [message.id] });
    void hold.held.then((held) => { if (live && held && !held.includes(message.id)) setEditing((now) => now && { ...now, error: PICKED_UP }); });
    return () => { live = false; hold.letGo(); };
  }, [busy, ctx, message.id]);
  // Files stand for the text, and so does the title of a thread's first message.
  const mayBeEmpty = (message.attachments?.length ?? 0) > 0 || (message.replyTo === null && message.own);
  const waiting = message.deliveries.filter((delivery) => delivery.pickedUpAt === null);
  const startEdit = () => { const { text, mentions } = message.format === "markdown" ? withoutLinks(message.body) : { text: message.body, mentions: [] }; setEditing({ body: text, mentions, to: chosen }); };
  const save = async () => {
    const body = editing ? withLinks(editing.body.trim(), editing.mentions) : "";
    if ((!body && !mayBeEmpty) || !onChange) return setEditing((now) => now && { ...now, error: body ? PICKED_UP : undefined });
    const { to, mentions } = editing!;
    const typed = editing!.body;
    const moved = [...to.map(partyKey)].sort().join() !== chosen.map(partyKey).sort().join();
    setEditing(null);
    if (body === message.body && !moved) return;
    setSaving(true);
    await onChange(message.id, body, moved ? to : undefined).catch((cause) => setEditing({ body: typed, mentions, to, error: refusal(cause, "The change could not be saved. Your text is kept.") }));
    setSaving(false);
  };
  return (
    <div className="comp-task-messages__message" data-message={message.id} data-rp-id={message.id} data-rp-type="task.message.part" data-rp-label={message.body.slice(0, 80) || message.attachments?.map((file) => file.name).join(", ")}>
      <ActorIcon actor={message.sender} size={28} />
      <div className="comp-task-messages__content">
        <div className="comp-task-messages__meta">
          <ActorName className="comp-task-messages__sender" actor={message.sender}>{message.own ? "You" : who({ author: message.sender.name, actor: message.sender })}</ActorName>
          <OtherComputer actor={message.sender} here={message.senderHere} className="comp-task-messages__elsewhere" />
          {message.writer && <span>written by {message.writer.name}</span>}
          <span className="comp-task-messages__whom" title={to}>
            {message.to.length > 0 && "to "}
            {message.to.map((party, i) => <Fragment key={partyKey(party)}>{i > 0 && ", "}<ActorName actor={party}>{nameOf(party)}</ActorName></Fragment>)}
          </span>
          {message.editedAt && <span>edited</span>}
          <span className="comp-task-messages__sent">
            {/* Beside the time, as in the list (owner, 2026-12-24). */}
            {message.sending ? <span className="comp-task-messages__state">Sending…</span> : waiting.length > 0 && <Waiting since={message.editedAt ?? message.sentAt} now={now} title={waiting.map((delivery) => deliveryText(delivery, message.deliveries.length > 1 ? agentName(all, delivery.to) : null, now)).join(", ")} />}
            <Ago at={message.sentAt} now={now} />
          </span>
        </div>
        {answered && <button type="button" className="comp-task-messages__quote" onClick={() => onJump(answered.id)}><Reply size={13} aria-hidden /><span>{answered.own ? "You" : who({ author: answered.sender.name, actor: answered.sender })}: {wordsOf(answered).slice(0, 160)}</span></button>}
        {editing ? <Editor {...editing} ctx={ctx} resourceId={resourceId} mayBeEmpty={mayBeEmpty} toNobody={message.replyTo !== null} onChange={(next) => setEditing({ body: editing.body, mentions: editing.mentions, to: editing.to, ...next })} onSave={() => void save()} onCancel={() => setEditing(null)} />
          : message.body !== "" && <Body ctx={ctx} files={files} message={message} title={title} scroller={scroller} onOpenLink={onOpenLink} smooth={smooth} />}
        <Attachments ctx={ctx} files={files.filter((file) => !file.inText || message.format !== "markdown" || !message.body.includes(`](${file.inText})`))} />
        {!message.sending && message.deliveries.map((delivery) => (
          <DeliveryLine key={partyKey(delivery.to)} ctx={ctx} delivery={delivery} now={now} name={message.deliveries.length > 1 ? agentName(all, delivery.to) : null} paste={() => pasteText(message, title, resourceId ?? "")} />
        ))}
        {!editing && <MessageActions ctx={ctx} message={message} newest={newest} now={now} deeds={deeds} onEdit={onChange && startEdit} onCancel={onCancel && (() => void onCancel(message))} />}
      </div>
    </div>
  );
}

interface EditorProps {
  ctx: unknown; resourceId: string | null | undefined;
  body: string; mentions: Mention[]; to: Party[]; error?: string;
  /** Files stand for the text. */
  mayBeEmpty: boolean;
  /** An answer has the people of its thread. */
  toNobody: boolean;
  onChange(next: { body?: string; mentions?: Mention[]; to?: Party[] }): void; onSave(): void; onCancel(): void;
}

/** A message of the person's that nobody has picked up, being changed. */
function Editor({ ctx, resourceId, body, mentions, to, error, mayBeEmpty, toNobody, onChange, onSave, onCancel }: EditorProps) {
  const contacts = useAddressees(ctx, resourceId);
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); onCancel(); }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); onSave(); }
  };
  return (
    <div className="comp-task-messages__composer comp-task-messages__composer--edit" onKeyDown={onKey}>
      <ContactPicker to={to} contacts={contacts} onChange={(next) => onChange({ to: next })} onOpen={contacts.reload} />
      <MentionField minRows={2} autoFocus value={body} mentions={mentions} aria-label="Message text" onChange={(text, all, added) => onChange({ body: text, mentions: all, ...(added ? { to: withParty(to, added, contacts) } : {}) })}
        onFocus={(event) => event.target.setSelectionRange(event.target.value.length, event.target.value.length)} />
      {error && <div className="comp-task-messages__error" role="alert">{error}</div>}
      <div className="comp-task-messages__send">
        <span className="comp-task-messages__note" />
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" onClick={onSave} disabled={(body.trim() === "" && !mayBeEmpty) || (to.length === 0 && !toNobody)} aria-keyshortcuts={SEND_KEYS}>Save<SendKeys /></Button>
      </div>
    </div>
  );
}

interface DeliveryLineProps { ctx: unknown; delivery: Delivery; now: number; /** Where several agents have it. */ name: string | null; paste(): string; }

/** That an agent has it, or how the person takes it to one that RightPlace cannot reach. That it waits stands beside the time. */
function DeliveryLine({ ctx, delivery, now, name, paste }: DeliveryLineProps) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  if (delivery.pickedUpAt === null && delivery.reach !== "none") return null;
  const copy = () => { void copyText(ctx, paste()).then(() => setCopied("yes"), () => setCopied("no")); };
  return (
    <div className="comp-task-messages__delivery">
      {delivery.pickedUpAt !== null
        ? <Tip label={fullTime(delivery.pickedUpAt)} description={delivery.receipt ? `Receipt ${delivery.receipt}` : undefined}>{deliveryText(delivery, name, now)}</Tip>
        : (
        <button type="button" className="comp-task-messages__copy" onClick={copy}>{name && `${name}: `}<Copy size={12} aria-hidden />{copied === "yes" ? "Copied. Paste it to the agent" : copied === "no" ? "Could not copy" : "Copy for the agent"}</button>
      )}
    </div>
  );
}

function Body({ ctx, files, message, title, scroller, onOpenLink, smooth }: Pick<MessageItemProps, "ctx" | "message" | "title" | "scroller" | "onOpenLink" | "smooth"> & { files: readonly Attachment[] }) {
  const tickets = useTicketLook();
  const [openPicture, picture] = usePictureWindow(ctx);
  // As text: the list is another object after every read.
  const shown = JSON.stringify(files.filter((file) => file.inText).map(({ id, inText, picture: src, width }) => ({ id, inText, src: src ?? null, width })));
  const pictureOf = useMemo<PictureLook>(() => { const all = JSON.parse(shown) as { id: string; inText: string; src: string | null; width?: number | null }[]; return (place) => all.find((file) => file.inText === place) ?? null; }, [shown]);
  // The same object for the same text: React writes the text anew for another one, and with it goes what is selected or found in it.
  const html = useMemo(() => ({ __html: message.format === "markdown" ? renderCommentMarkdown(message.body, tickets, pictureOf) : "" }), [message.format, message.body, tickets, pictureOf]);
  if (message.format === "html") return <MessageHtmlFrame html={message.body} title={title} scroller={scroller} onOpenLink={onOpenLink} smooth={smooth} />;
  // A format this version does not know is shown as the text it is.
  if (message.format !== "markdown") return <pre className="comp-task-messages__plain">{message.body}</pre>;
  return (
    <>
    <div
      className="comp-task-messages__body"
      onClick={(event) => {
        const pressed = (event.target as Element).closest("[data-picture]")?.getAttribute("data-picture");
        const file = pressed && files.find((one) => one.id === pressed);
        if (file) { openPicture(file); return; }
        const href = (event.target as Element).closest("a")?.getAttribute("href");
        if (!href) return;
        // RightPlace opens its own places itself.
        if (placeOf(href)) return;
        // The page's frame opens no window: links go through the app.
        event.preventDefault();
        if (isWebAddress(href)) onOpenLink(href);
      }}
      dangerouslySetInnerHTML={html}
    />
    {picture}
    </>
  );
}

// An opened thread: its title, the place to answer, and the messages with the newest on top, as an inbox has them (owner,
// 2026-12-23: a new message must not be somewhere to scroll to). No bar over it.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react";
import { ArrowLeft, ArrowUp, Copy, MoreHorizontal } from "lucide-react";
import { Button } from "@rightplace/ui";
import type { Label } from "../compat/stageAtoms";
import { copyText } from "../compat/copyContext";
import { renderCommentMarkdown } from "../lib/commentMarkdown";
import { ActorIcon } from "./ActorIcon";
import { MessageComposer } from "./MessageComposer";
import { MessageHtmlFrame } from "./MessageHtmlFrame";
import { ThreadSkeleton } from "./MessagesSkeleton";
import { isWebAddress } from "./messageHtml";
import { partyKey, useThread, type Delivery, type Message, type Party, type ThreadItem } from "./messagesApi";
import { deliveryText, fullTime, nameOf, pasteText, shortTime, toWhom } from "./messageText";

/** More messages than this and the read ones in the middle are one line. */
const SHOWN = 3;

export interface ThreadViewProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  id: string | null;
  /** Its row, when the list has it: shown while the messages are read, and what tells that there is a new one. */
  item: ThreadItem | undefined;
  labels: readonly Label[];
  /** The folder it is in, by name. */
  folder: string | undefined;
  readOnly: boolean;
  /** There is something to pick. */
  hint: boolean;
  /** Messages the person has not read are on the page. */
  onShown(thread: ThreadItem, messageIds: string[]): void;
  onMenu(thread: ThreadItem, event: MouseEvent): void;
  onSent(threadId: string): void;
  /** In a narrow pane: to the list. */
  onBack?: () => void;
}

export function ThreadView({ ctx, resourceId, id, item, labels, folder, readOnly, hint, onShown, onMenu, onSent, onBack }: ThreadViewProps) {
  const version = item ? JSON.stringify([item.count, item.delivery, item.last.id]) : null;
  const { page, error, loadEarlier, refresh } = useThread(ctx, resourceId, id, version);
  const thread = item ?? page?.thread ?? null;
  const messages = page?.messages;
  const scroller = useRef<HTMLDivElement>(null);
  const openLink = useCallback((url: string) => {
    void Promise.resolve((ctx as { sdk?: { openExternal?(url: string): unknown } }).sdk?.openExternal?.(url)).catch(() => {});
  }, [ctx]);
  useMarkShown(thread, messages, scroller, onShown);
  const gone = error != null && !thread;
  return (
    <section className="comp-task-messages__reader" aria-label="Messages of the thread">
      {onBack && (
        <header className="comp-task-messages__toolbar" style={{ height: "var(--toolbar-height)" }}>
          <Button variant="ghost" size="sm" className="comp-task-messages__back" onClick={onBack}><ArrowLeft aria-hidden />Messages</Button>
        </header>
      )}
      {!id ? hint && <div className="comp-task-messages__hint">Pick a message to read it.</div>
        : gone ? <div className="comp-task-messages__hint">This message is no longer here.</div>
        : (
          <div ref={scroller} className="comp-task-messages__scroll">
            <article className="comp-task-messages__thread" data-rp-id={id} data-rp-type="task.message" data-rp-label={thread?.title ?? undefined} data-rp-source={resourceId ?? undefined}>
              {thread && (
                <div className="comp-task-messages__head">
                  <h1 className="comp-task-messages__heading">{thread.title ?? "No subject"}</h1>
                  <button type="button" className="comp-task-messages__more" title="More" aria-label="More" onClick={(event) => onMenu(thread, event)}><MoreHorizontal size={16} aria-hidden /></button>
                  <Tags thread={thread} labels={labels} folder={folder} />
                </div>
              )}
              {messages && !readOnly && (
                <div className="comp-task-messages__message comp-task-messages__message--write">
                  <ActorIcon actor={{ kind: "user", name: ownName(messages), accountId: page.account }} />
                  <MessageComposer key={`write:${id}`} ctx={ctx} resourceId={resourceId} thread={{ id, messages }} onSent={(threadId) => { refresh(); onSent(threadId); }} />
                </div>
              )}
              {messages ? <Messages key={id} ctx={ctx} resourceId={resourceId} title={thread?.title ?? ""} messages={messages} account={page.account} scroller={scroller} onOpenLink={openLink} onEarlier={page.next ? loadEarlier : undefined} />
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
  account: string | undefined;
  scroller: RefObject<HTMLDivElement | null>;
  onOpenLink(url: string): void;
  onEarlier?: () => Promise<void>;
}

/** Which messages stand behind "n earlier messages": the read ones between the first and the last. */
export function folded(messages: readonly Pick<Message, "own" | "readAt">[]): number {
  if (messages.length <= SHOWN) return 0;
  const unread = messages.findIndex((m) => !m.own && m.readAt === null);
  const end = unread < 0 ? messages.length - 1 : Math.min(unread, messages.length - 1);
  return Math.max(0, end - 1) >= 2 ? end - 1 : 0;
}

function Messages({ ctx, resourceId, title, messages, account, scroller, onOpenLink, onEarlier }: MessagesProps) {
  // Decided when the thread opens: what is read while it is open does not fold under the person's eyes.
  const [fold, setFold] = useState(() => {
    const count = folded(messages);
    return count > 0 ? new Set(messages.slice(1, 1 + count).map((m) => m.id)) : null;
  });
  const names = useMemo(() => {
    const known = new Map<string, string>();
    for (const message of messages) {
      for (const party of [message.sender as Party, ...message.to]) if (party.name) known.set(partyKey(party), party.name);
    }
    return known;
  }, [messages]);
  // Who reads further down keeps their place when a message arrives above it, and is told; else it just shows.
  const newest = messages.at(-1)?.id;
  const before = useRef(newest);
  const [above, setAbove] = useState(false);
  useLayoutEffect(() => {
    const was = before.current, el = scroller.current;
    before.current = newest;
    if (!el || !newest || !was || was === newest) return;
    const at = messageIn(el, newest)?.getBoundingClientRect().top, old = messageIn(el, was)?.getBoundingClientRect().top;
    if (at === undefined || old === undefined || at >= el.getBoundingClientRect().top) return;
    el.scrollTop += old - at;
    setAbove(true);
  }, [newest, scroller]);
  useEffect(() => {
    const el = scroller.current;
    if (!above || !el || !newest) return;
    const look = () => { if (inView(el, newest)) setAbove(false); };
    el.addEventListener("scroll", look, { passive: true });
    return () => el.removeEventListener("scroll", look);
  }, [above, newest, scroller]);
  const [loading, setLoading] = useState(false);
  const earlier = () => {
    if (!onEarlier || loading) return;
    setLoading(true);
    void onEarlier().catch(() => {}).finally(() => setLoading(false));
  };
  const shown = useMemo(() => [...messages].reverse(), [messages]);
  return (
    <>
      {above && (
        <div className="comp-task-messages__arrived">
          <button type="button" onClick={() => { scroller.current?.scrollTo({ top: 0 }); setAbove(false); }}><ArrowUp size={14} aria-hidden />New message</button>
        </div>
      )}
      {shown.map((message, i) => (
        fold?.has(message.id)
          ? !fold.has(shown[i - 1]?.id) && <button key="fold" type="button" className="comp-task-messages__earlier" onClick={() => setFold(null)}>{fold.size} earlier messages</button>
          : <MessageItem key={message.id} ctx={ctx} resourceId={resourceId} title={title} message={message} to={toWhom(message, account, names)} scroller={scroller} onOpenLink={onOpenLink} />
      ))}
      {onEarlier && <button type="button" className="comp-task-messages__earlier" onClick={earlier} disabled={loading}>Show earlier messages</button>}
    </>
  );
}

interface MessageItemProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  title: string;
  message: Message;
  to: string;
  scroller: RefObject<HTMLDivElement | null>;
  onOpenLink(url: string): void;
}

function MessageItem({ ctx, resourceId, title, message, to, scroller, onOpenLink }: MessageItemProps) {
  return (
    <div className="comp-task-messages__message" data-message={message.id} data-rp-id={message.id} data-rp-type="task.message.part" data-rp-label={message.body.slice(0, 80)}>
      <ActorIcon actor={message.sender} />
      <div className="comp-task-messages__content">
        <div className="comp-task-messages__meta">
          <span className="comp-task-messages__sender">{message.own ? "You" : nameOf(message.sender)}</span>
          {message.writer && <span>written by {message.writer.name}</span>}
          <span className="comp-task-messages__whom" title={to}>{to}</span>
          <time className="comp-task-messages__sent" dateTime={new Date(message.sentAt).toISOString()} title={fullTime(message.sentAt)}>{shortTime(message.sentAt)}</time>
        </div>
        <Body message={message} title={title} scroller={scroller} onOpenLink={onOpenLink} />
        {message.deliveries.map((delivery) => (
          <DeliveryLine key={partyKey(delivery.to)} ctx={ctx} delivery={delivery} named={message.deliveries.length > 1} paste={() => pasteText(message, title, resourceId ?? "")} />
        ))}
      </div>
    </div>
  );
}

function DeliveryLine({ ctx, delivery, named, paste }: { ctx: unknown; delivery: Delivery; named: boolean; paste(): string }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const waiting = delivery.pickedUpAt === null;
  const copy = () => { void copyText(ctx, paste()).then(() => setCopied("yes"), () => setCopied("no")); };
  return (
    <div className={`comp-task-messages__delivery${waiting ? " comp-task-messages__delivery--waiting" : ""}`} title={delivery.receipt ? `Receipt ${delivery.receipt}` : undefined}>
      <span>{deliveryText(delivery, named)}</span>
      {/* The person takes it to an agent RightPlace cannot reach. It still waits until it is picked up. */}
      {waiting && delivery.reach === "none" && (
        <button type="button" className="comp-task-messages__copy" onClick={copy}><Copy size={12} aria-hidden />{copied === "yes" ? "Copied. Paste it to the agent" : copied === "no" ? "Could not copy" : "Copy message"}</button>
      )}
    </div>
  );
}

function Body({ message, title, scroller, onOpenLink }: Pick<MessageItemProps, "message" | "title" | "scroller" | "onOpenLink">) {
  const html = useMemo(() => (message.format === "markdown" ? renderCommentMarkdown(message.body) : ""), [message]);
  if (message.format === "html") return <MessageHtmlFrame html={message.body} title={title} scroller={scroller} onOpenLink={onOpenLink} />;
  // A format this version does not know is shown as the text it is.
  if (message.format !== "markdown") return <pre className="comp-task-messages__plain">{message.body}</pre>;
  return (
    <div
      className="comp-task-messages__body"
      onClick={(event) => {
        const href = (event.target as Element).closest("a")?.getAttribute("href");
        if (!href) return;
        // The page's frame opens no window: links go through the app.
        event.preventDefault();
        if (isWebAddress(href)) onOpenLink(href);
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

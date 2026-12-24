// Writing: an answer over the messages of a thread, one line until the person writes there, or a new message. What is typed is kept on this computer until it is sent.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import TextareaAutosize from "react-textarea-autosize";
import { Button } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { ContactPicker } from "./ContactPicker";
import { refusal, sameAgent, sendMessage, useContacts, type Message, type NewMessage, type Party } from "./messagesApi";
import { REACH } from "./messageText";

interface Draft { title: string; body: string; to: Party[] | null }
const EMPTY: Draft = { title: "", body: "", to: null };
/** Typing rests this long before it is kept. */
const KEEP_MS = 400;

/** The draft of one thread, or of a new message: kept while it is typed, gone once it is stored on the board. */
function useDraft(ctx: unknown, resourceId: string | null | undefined, of: string) {
  const [kept, keep] = useAppletUiState<Draft>(ctx as never, `rp:messageDraft:${resourceId ?? ""}:${of}`, EMPTY);
  const [typed, setTyped] = useState<Draft | null>(null);
  const now = useRef<Draft | null>(null);
  now.current = typed;
  const waiting = useRef<{ timer: ReturnType<typeof setTimeout>; store(): void } | null>(null);
  const set = useCallback((next: Draft) => {
    setTyped(next);
    if (waiting.current) clearTimeout(waiting.current.timer);
    const store = () => { waiting.current = null; keep(next); };
    waiting.current = { timer: setTimeout(store, KEEP_MS), store };
  }, [keep]);
  // Left before the typing rested.
  useEffect(() => () => { if (waiting.current) { clearTimeout(waiting.current.timer); waiting.current.store(); } }, []);
  /** The field is empty for the next text, while this one is stored. */
  const leave = useCallback(() => {
    if (waiting.current) { clearTimeout(waiting.current.timer); waiting.current.store(); }
    setTyped(EMPTY);
  }, []);
  /** It was stored: only what was typed since is kept. */
  const done = useCallback((sent: Draft) => {
    if (now.current !== null && now.current !== EMPTY && now.current !== sent) return;
    if (waiting.current) clearTimeout(waiting.current.timer);
    waiting.current = null;
    setTyped(EMPTY);
    keep(EMPTY);
  }, [keep]);
  /** It was refused: back into the field, before what was typed since. */
  const back = useCallback((draft: Draft) => {
    const since = now.current?.body;
    set(since && since !== draft.body ? { ...draft, body: `${draft.body}\n\n${since}` } : draft);
  }, [set]);
  return { draft: typed ?? kept ?? EMPTY, set, leave, done, back };
}

/** The agents an answer goes to when the person names none: who wrote last, or whom one's own last message went to. */
export function answeredAgents(messages: readonly Message[]): Party[] {
  for (const message of [...messages].reverse()) {
    if (message.sender.kind === "agent") return [message.sender as Party];
    const agents = message.own ? message.to.filter((party) => party.kind === "agent") : [];
    if (agents.length > 0) return agents;
  }
  return [];
}

export interface MessageComposerProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  /** The thread that is answered, which shows the answer at once; absent: a new message. */
  thread?: { id: string; messages: readonly Message[]; send(message: NewMessage): Promise<string> };
  onSent(threadId: string): void;
  /** Closes a new message; its text stays as a draft. */
  onClose?(): void;
}

export function MessageComposer({ ctx, resourceId, thread, onSent, onClose }: MessageComposerProps) {
  const { draft, set, leave, done, back } = useDraft(ctx, resourceId, thread?.id ?? "new");
  const contacts = useContacts(ctx, resourceId);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Once open it stays so until it is sent: closing under a click further down would move what is clicked.
  const [open, setOpen] = useState(!thread);
  const known = useCallback((party: Party) => contacts.agents.find((agent) => sameAgent(agent, party)), [contacts.agents]);
  // An agent of an old message is written to under the connection it has now.
  const usual = useMemo(() => (thread ? answeredAgents(thread.messages).flatMap((party) => known(party) ?? (party.agent?.connectionId ? party : [])) : []), [thread, known]);
  const to = draft.to ?? usual;
  const ready = draft.body.trim() !== "" && (thread !== undefined || (draft.title.trim() !== "" && to.length > 0));
  // One key for one text: a second try after an error sends nothing twice.
  const keys = useRef(new Map<string, string>());
  const send = async () => {
    if (!ready || sending) return;
    const text = JSON.stringify([draft, to]);
    const dedupeKey = keys.current.get(text) ?? crypto.randomUUID();
    keys.current.set(text, dedupeKey);
    const message = { body: draft.body.trim(), to, dedupeKey };
    const last = thread && [...thread.messages].reverse().find((m) => !m.sending);
    setError(null);
    const sent = thread ? thread.send({ ...message, replyTo: last?.id ?? thread.id }) : sendMessage(ctx, { ...message, title: draft.title.trim() }).then(({ threadId }) => threadId);
    if (thread) { leave(); setOpen(false); } else setSending(true);
    try {
      const threadId = await sent;
      // The same words again are a new message.
      keys.current.delete(text);
      done(draft);
      onSent(threadId);
    } catch (cause) {
      back(draft);
      setOpen(true);
      setError(refusal(cause, "The message could not be sent. Your text is kept."));
    } finally {
      setSending(false);
    }
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void send(); }
  };
  const agents = to.filter((party) => party.kind === "agent");
  const reach = agents.length === 1 ? known(agents[0])?.reach : undefined;
  const shared = contacts.people.length > 0 || (ctx as { resource?: { shared?: boolean } }).resource?.shared === true;
  const note = [reach === undefined ? null : reach === "none" ? "Not connected: it gets this when its conversation is opened again" : REACH[String(reach)], shared ? "Everyone on this board can read this" : null].filter(Boolean).join(" · ");
  const whole = open || draft.body !== "" || draft.to !== null;
  return (
    <div className={`comp-task-messages__composer${thread ? "" : " comp-task-messages__composer--new"}`} onKeyDown={onKey} onFocus={() => setOpen(true)}>
      {whole && <ContactPicker to={to} contacts={contacts} onChange={(next) => set({ ...draft, to: next })} onOpen={contacts.reload} autoFocus={!thread} />}
      {!thread && (
        <input className="comp-task-messages__subject" value={draft.title} maxLength={200} placeholder="Subject" aria-label="Subject"
          autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} onChange={(event) => set({ ...draft, title: event.target.value })} />
      )}
      <TextareaAutosize className="comp-task-messages__write" minRows={!thread ? 8 : whole ? 2 : 1} maxRows={24} value={draft.body} placeholder={!thread ? "Message" : !whole && to.length === 1 ? `Reply to ${to[0].name}` : "Reply"} aria-label={thread ? "Reply" : "Message"}
        autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} onChange={(event) => set({ ...draft, body: event.target.value })} />
      {error && <div className="comp-task-messages__error" role="alert">{error}</div>}
      {whole && (
        <div className="comp-task-messages__send">
          <span className="comp-task-messages__note">{note}</span>
          {onClose && <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}
          <Button size="sm" onClick={() => void send()} disabled={!ready || sending} title="⌘ Enter">Send</Button>
        </div>
      )}
    </div>
  );
}

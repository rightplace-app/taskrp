// Writing: an answer over the messages of a thread, one line until the person writes there, or a new message. What is typed is kept on this computer until it is sent.
import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { Loader2, Paperclip, Reply, X } from "lucide-react";
import { Button } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { agentName, personName, usePeople } from "../lib/people";
import { FileIcon } from "./Attachments";
import { ContactPicker } from "./ContactPicker";
import { forwardedBody, forwardedFiles, forwardHead, forwardTitle, type Forwarded } from "./forward";
import { wordsOf } from "./MessageActions";
import { dropIsOver } from "../lib/dropOver";
import { MentionField } from "../mentions/MentionField";
import { agentAddress, personAddress, withLinks, type Mention } from "../mentions/mentionText";
import { sdkOf, sizeLabel, moveStagedFiles, stageBytes, stagePaths, useStagedFiles } from "./messageFiles";
import { outsiders, partyKey, partyOf, refusal, sameAgent, sendMessage, useContacts, type Message, type NewMessage, type Party, type ThreadPerson } from "./messagesApi";
import { REACH } from "./messageText";

const MAC = navigator.platform.startsWith("Mac");
export const SEND_KEYS = MAC ? "Meta+Enter" : "Control+Enter";
/** The keys that send, on the button itself. */
export const SendKeys = () => <span className="comp-task-messages__keys" aria-hidden>{MAC ? "⌘ Enter" : "Ctrl Enter"}</span>;

/** `mentions`: what words of the body stand for. */
export interface Draft { title: string; body: string; mentions?: Mention[]; to: Party[] | null }
const EMPTY: Draft = { title: "", body: "", to: null };
/** Typing rests this long before it is kept. */
const KEEP_MS = 400;

/** Nothing to keep: no words, and nobody they go to. */
const isBlank = ({ title, body, to }: Draft) => title.trim() === "" && body.trim() === "" && (to ?? []).length === 0;

/** The draft of one thread, or of a new message: kept while it is typed, gone once it is stored on the board. */
function useDraft(ctx: unknown, resourceId: string | null | undefined, of: string, first: Draft, brought: boolean) {
  const [kept, keep] = useAppletUiState<Draft>(ctx as never, `rp:messageDraft:${resourceId ?? ""}:${of}`, EMPTY);
  // What was brought along was typed just now: it stands before an older text.
  const [typed, setTyped] = useState<Draft | null>(brought ? first : null);
  useEffect(() => { if (brought) keep(first); }, []);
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
    set(since && since !== draft.body ? { ...draft, body: `${draft.body}\n\n${since}`, mentions: [...draft.mentions ?? [], ...now.current?.mentions ?? []] } : draft);
  }, [set]);
  return { draft: typed ?? (kept && !isBlank(kept) ? kept : first), set, leave, done, back };
}

/** Whom an answer goes to when the person names nobody: who wrote last, person or agent; under one's own message,
 *  whoever that one went to. */
export function answered(messages: readonly Message[]): Party[] {
  for (const message of [...messages].reverse()) {
    if (!message.own) return [message.sender as Party];
    if (message.to.length > 0) return message.to;
  }
  return [];
}

const NONE: Mention[] = [];

/** `to` with whom `mention` names: one who is named gets the message. The same list when it names nobody new. */
export function withParty(to: Party[], mention: Mention, { agents, people }: Pick<ReturnType<typeof useContacts>, "agents" | "people">): Party[] {
  const agent = agents.find((one) => one.agent?.connectionId && agentAddress(one.agent.connectionId) === mention.address);
  const person = people.find((one) => one.accountId && personAddress(one.accountId) === mention.address);
  const contact = agent ?? person;
  if (!contact) return to;
  const party = partyOf(contact);
  return to.some((one) => partyKey(one) === partyKey(party)) ? to : [...to, party];
}

/** Whom one can write to: the agents of the board, and everybody who can use it, also before they wrote anything; the
 *  board's own records where RightPlace cannot say who they are. */
export function useAddressees(ctx: unknown, resourceId: string | null | undefined): ReturnType<typeof useContacts> {
  const written = useContacts(ctx, resourceId);
  const { people } = usePeople();
  return useMemo(() => people.length === 0 ? written : {
    ...written, people: people.filter((person) => !person.me).map(({ accountId, name }) => ({ kind: "user" as const, accountId, name })),
  }, [written, people]);
}

/** `draft`: what was typed in the thread. */
export interface Continued { id: string; title: string; to: Party[]; draft?: Draft }
const continuedKey = (id: string) => `continue:${id}`;

export interface MessageComposerProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  /** The thread that is answered, which shows the answer at once; absent: a new message. */
  thread?: {
    id: string; messages: readonly Message[]; send(message: NewMessage): Promise<string>;
    /** Who is in it and the person's own account: an answer goes to nobody else. */
    people?: readonly ThreadPerson[] | null; account?: string;
    /** Goes on in a new thread, with what is typed and whom it goes to. */
    onContinue?(draft: Draft): void;
  };
  /** The message of the thread that is answered in particular, and the end of that. */
  answers?: Message | null;
  onAnswered?(): void;
  /** A new message that sends another one on. */
  forwarded?: Forwarded;
  /** A new message about an item of the board, which its text begins with. */
  about?: { key: string; mention: Mention };
  /** A new message that goes on from a thread with more people. */
  continued?: Continued;
  onSent(threadId: string): void;
  /** Closes a new message; its text stays as a draft. */
  onClose?(): void;
}

export function MessageComposer({ ctx, resourceId, thread, answers, onAnswered, forwarded, about, continued, onSent, onClose }: MessageComposerProps) {
  const of = thread?.id ?? (forwarded ? `forward:${forwarded.id}` : about ? `about:${about.key}` : continued ? continuedKey(continued.id) : "new");
  const [first] = useState<Draft>(() => (forwarded ? { ...EMPTY, title: forwardTitle(forwarded.title) } : about ? { ...EMPTY, title: about.mention.token, body: `${about.mention.token}\n`, mentions: [about.mention] } : continued ? { ...continued.draft ?? EMPTY, title: continued.title, to: continued.to } : EMPTY));
  const { draft, set, leave, done, back } = useDraft(ctx, resourceId, of, first, continued?.draft !== undefined);
  const attached = useStagedFiles(ctx, `${resourceId ?? ""}:${of}`);
  const { files, add } = attached;
  const all = usePeople();
  const contacts = useAddressees(ctx, resourceId);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Once open it stays so until it is sent: closing under a click further down would move what is clicked.
  const [open, setOpen] = useState(!thread);
  const known = useCallback((party: Party) => contacts.agents.find((agent) => sameAgent(agent, party)), [contacts.agents]);
  // An agent of an old message is written to under the connection it has now.
  const usual = useMemo(() => (thread ? answered(answers ? [answers] : thread.messages).flatMap((party) => party.kind !== "agent" ? party : known(party) ?? (party.agent?.connectionId ? party : [])) : []), [thread, answers, known]);
  const to = draft.to ?? usual;
  const mentions = draft.mentions ?? NONE;
  const outside = thread ? outsiders(to, thread.people, thread.account) : [];
  const ready = !attached.adding && outside.length === 0 && (thread ? draft.body.trim() !== "" || files.length > 0 : draft.title.trim() !== "" && to.length > 0);
  // One key for one text: a second try after an error sends nothing twice.
  const keys = useRef(new Map<string, string>());
  const send = async () => {
    if (!ready || sending) return;
    const text = JSON.stringify([draft, to, files.map(({ file }) => file), answers?.id]);
    const dedupeKey = keys.current.get(text) ?? crypto.randomUUID();
    keys.current.set(text, dedupeKey);
    const note = draft.body.trim();
    const words = !forwarded ? { body: withLinks(note, mentions) } : forwardedBody(forwarded.message.format === "html" ? note : withLinks(note, mentions), forwarded);
    const message = { ...words, to, attachments: [...files, ...(forwarded ? forwardedFiles(forwarded.message)! : [])], dedupeKey };
    const last = thread && [...thread.messages].reverse().find((m) => !m.sending);
    setError(null);
    const sent = thread ? thread.send({ ...message, ...(answers ? { replyTo: answers.id, quote: true } : { replyTo: last?.id ?? thread.id }) }) : sendMessage(ctx, { ...message, title: draft.title.trim(), ...(continued ? { continues: continued.id } : {}) }).then(({ threadId }) => threadId);
    if (thread) { leave(); attached.set([]); setOpen(false); onAnswered?.(); } else setSending(true);
    try {
      const threadId = await sent;
      // The same words again are a new message.
      keys.current.delete(text);
      done(draft);
      if (!thread) attached.set([]);
      onSent(threadId);
    } catch (cause) {
      back(draft);
      attached.set(files);
      setOpen(true);
      setError(refusal(cause, "The message could not be sent. Your text is kept."));
    } finally {
      setSending(false);
    }
  };
  /** What is typed goes along; nothing of it stays in the thread. */
  const goOn = () => {
    moveStagedFiles(`${resourceId ?? ""}:${of}`, `${resourceId ?? ""}:${continuedKey(thread!.id)}`);
    done(draft);
    thread!.onContinue!({ ...draft, to });
  };
  const nameOf = (party: Party) => (party.kind === "user" ? personName(all, party) : party.kind === "agent" ? agentName(all, party) || "The agent" : "Everyone");
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void send(); }
  };
  // Reply was pressed under a message: the field is there to write, and it goes to who wrote that one.
  const field = useRef<HTMLTextAreaElement>(null);
  const subject = useRef<HTMLInputElement>(null);
  const latest = useRef({ draft, set });
  latest.current = { draft, set };
  const answering = answers?.id;
  useEffect(() => {
    if (!answering) return;
    const { draft: now, set: put } = latest.current;
    if (now.to !== null) put({ ...now, to: null });
    setOpen(true);
    field.current?.focus();
  }, [answering]);
  // Whom it goes to is chosen already: the list of contacts would stand over the text.
  useEffect(() => { if (continued?.draft) { field.current?.focus(); field.current?.setSelectionRange(field.current.value.length, field.current.value.length); } }, []);
  const picker = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const addBytes = (given: FileList | null) => { const list = [...given ?? []]; if (list.length > 0) void add(() => stageBytes(ctx, list)); };
  const choose = async () => {
    const { dialog, localFiles } = sdkOf(ctx);
    // RightPlace's own file dialog copies at any size; a web browser has only the page's.
    if (!dialog?.openFile || !localFiles?.copyInto) return picker.current?.click();
    const picked = await dialog.openFile({ multiple: true }).catch(() => null);
    if (picked) void add(() => stagePaths(ctx, [picked].flat()));
  };
  const onPaste = (event: ClipboardEvent) => {
    if (event.clipboardData.files.length === 0) return;
    event.preventDefault();
    addBytes(event.clipboardData.files);
  };
  // RightPlace's window takes a drop from the desktop before the page does, and tells the page under the pointer.
  useEffect(() => {
    let last = "";
    return sdkOf(ctx).drops?.on((drop) => {
      // A ticket's Details beside it takes its own.
      if (!dropIsOver(root.current, drop)) return;
      if (drop.receiptId === last) return;
      last = drop.receiptId;
      const problems = drop.directoryNames.map((name) => `${name} is a folder and was not added.`);
      void add(async () => stagePaths(ctx, (await sdkOf(ctx).localFiles?.claimDrop?.(drop.receiptId))?.files ?? [], problems));
    });
  }, [ctx, add]);
  const onDrop = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    if (!sdkOf(ctx).drops) addBytes(event.dataTransfer.files);
  };
  const agents = to.filter((party) => party.kind === "agent");
  const reach = agents.length === 1 ? known(agents[0])?.reach : undefined;
  const shared = contacts.people.length > 0 || (ctx as { resource?: { shared?: boolean } }).resource?.shared === true;
  const note = [reach === undefined ? null : reach === "none" ? "Not connected: it gets this when its conversation is opened again" : REACH[String(reach)], shared ? "Everyone on this board can read this" : null].filter(Boolean).join(" · ");
  const whole = open || answers != null || draft.body !== "" || draft.to !== null || files.length > 0 || attached.adding || attached.problem !== null;
  return (
    <div ref={root} className={`comp-task-messages__composer${thread ? "" : " comp-task-messages__composer--new"}${whole ? "" : " comp-task-messages__composer--closed"}`} onKeyDown={onKey} onFocus={() => setOpen(true)}
      onPaste={onPaste} onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }} onDrop={onDrop}>
      {whole && <ContactPicker to={to} contacts={contacts} onChange={(next) => set({ ...draft, to: next })} onOpen={contacts.reload} onDone={() => (thread ? field : subject).current?.focus()} autoFocus={!thread && !continued?.draft} />}
      {!thread && (
        <input ref={subject} className="comp-task-messages__subject" value={draft.title} maxLength={200} placeholder="Subject" aria-label="Subject"
          autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} onChange={(event) => set({ ...draft, title: event.target.value })}
          onKeyDown={(event) => {
            // The title is the first line: Enter or the arrow goes on to the text.
            if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || (event.key !== "Enter" && event.key !== "ArrowDown")) return;
            event.preventDefault();
            field.current?.focus();
            field.current?.setSelectionRange(0, 0);
          }} />
      )}
      {answers && (
        <div className="comp-task-messages__answering">
          <Reply size={13} aria-hidden /><span>{answers.own ? "You" : answers.sender.kind === "agent" ? agentName(all, answers.sender) : answers.sender.name}: {wordsOf(answers).slice(0, 160)}</span>
          <button type="button" className="comp-task-messages__chip-remove" aria-label="Answer the thread instead" onClick={onAnswered}><X size={12} aria-hidden /></button>
        </div>
      )}
      <MentionField ref={field} closed={!whole} minRows={thread ? 2 : 8} value={draft.body} mentions={mentions} placeholder={forwarded ? "Add a word (optional)" : !thread ? "Message (optional)" : !whole && to.length === 1 ? `Reply to ${to[0].kind === "user" ? personName(all, to[0]) : to[0].kind === "agent" ? agentName(all, to[0]) || "the agent" : to[0].name ?? "everyone"}` : "Reply"} aria-label={thread ? "Reply" : "Message"}
        onKeyDown={(event) => {
          // From the beginning of the text back to the title.
          const { selectionStart, selectionEnd, value } = event.currentTarget;
          if (thread || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.shiftKey || selectionStart !== 0 || selectionEnd !== 0) return;
          if (event.key !== "ArrowUp" && !(event.key === "Backspace" && value === "")) return;
          event.preventDefault();
          subject.current?.focus();
          subject.current?.setSelectionRange(draft.title.length, draft.title.length);
        }}
        onChange={(body, all, added) => set({ ...draft, body, mentions: all, ...(added ? { to: withParty(to, added, contacts) } : {}) })} />
      {(files.length > 0 || attached.adding) && (
        <div className="comp-task-messages__staged">
          {files.map((file) => (
            <span key={file.file} className="comp-task-messages__staged-file">
              {file.picture ? <img src={file.picture} alt="" /> : <FileIcon mime={file.mime} />}
              <span className="comp-task-messages__file-text"><span className="comp-task-messages__file-name">{file.name}</span><span className="comp-task-messages__file-size">{sizeLabel(file.size ?? 0)}</span></span>
              <button type="button" className="comp-task-messages__chip-remove" aria-label={`Remove ${file.name}`} onClick={() => attached.remove(file)}><X size={12} aria-hidden /></button>
            </span>
          ))}
          {attached.adding && <span className="comp-task-messages__staged-file"><Loader2 size={16} className="animate-spin" aria-hidden />Adding…</span>}
        </div>
      )}
      {forwarded && (
        <div className="comp-task-messages__forwarded">
          <p>{forwardHead(forwarded)}</p>
          <div>{wordsOf(forwarded.message).slice(0, 600)}</div>
          {(forwarded.message.attachments?.length ?? 0) > 0 && <p><Paperclip size={13} aria-hidden /> {forwarded.message.attachments!.map((file) => file.name).join(", ")}</p>}
        </div>
      )}
      {continued && <div className="comp-task-messages__continued">Continues “{continued.title}”. The earlier messages are not copied.</div>}
      {outside.length > 0 && (
        <div className="comp-task-messages__outside" role="alert">
          <span>{outside.map(nameOf).join(", ")} {outside.length === 1 ? "is" : "are"} not in this conversation, and its people stay the same.</span>
          {thread?.onContinue && <Button size="sm" variant="outline" onClick={goOn}>Continue in a new message</Button>}
        </div>
      )}
      {(error ?? attached.problem) && <div className="comp-task-messages__error" role="alert">{error ?? attached.problem}</div>}
      {whole && (
        <div className="comp-task-messages__send">
          <button type="button" className="comp-task-messages__attach" aria-label="Attach files" onClick={() => void choose()}><Paperclip size={15} aria-hidden /></button>
          <input ref={picker} type="file" multiple hidden onChange={(event) => { addBytes(event.target.files); event.target.value = ""; }} />
          <span className="comp-task-messages__note">{note}</span>
          {onClose && <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}
          <Button size="sm" onClick={() => void send()} disabled={!ready || sending} aria-keyshortcuts={SEND_KEYS}>Send<SendKeys /></Button>
        </div>
      )}
    </div>
  );
}

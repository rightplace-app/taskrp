// The row under a message (owner, 2026-12-24): what was given to it, then what one can do with it. The newest message always
// shows its row; an earlier one when the pointer or the focus is on it, in the place kept for it.
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Archive, Check, Copy, Ellipsis, Forward, Pencil, Reply, X, type LucideIcon } from "lucide-react";
import { copyText } from "../compat/copyContext";
import { Tip } from "../lib/Tip";
import { withoutLinks } from "../mentions/mentionText";
import { ReactButton, Reactions, type ReactionsProps } from "./MessageReactions";
import type { Given, Message } from "./messagesApi";

/** What one can do with a message of the opened thread. */
export interface MessageDeeds {
  onReact(message: Message, given: Given, on: boolean): void;
  /** Answers this very message. */
  onReply(message: Message): void;
  /** Sends it on to somebody else. */
  onForward(message: Message): void;
  /** Puts the whole thread away. Left out where it is away already. */
  onArchive?(): void;
  onMore(message: Message, event: MouseEvent): void;
}

export interface MessageActionsProps extends Pick<ReactionsProps, "now"> {
  ctx: unknown;
  message: Message;
  newest: boolean;
  /** Left out: the person may only look, and copy. */
  deeds?: MessageDeeds;
  /** While nobody has picked it up. */
  onEdit?(): void;
  onCancel?(): void;
}

/** What a person copies of a message: its words, without addresses and marks of the page. */
export function wordsOf(message: Pick<Message, "body" | "format">): string {
  if (message.format !== "html") return withoutLinks(message.body).text;
  const doc = new DOMParser().parseFromString(message.body, "text/html");
  doc.querySelectorAll("style,script,title").forEach((el) => el.remove());
  doc.querySelectorAll("p,h1,h2,h3,h4,h5,h6,li,tr,div,br").forEach((el) => el.after("\n"));
  doc.querySelectorAll("td,th").forEach((el) => el.after("\t"));
  return doc.body.textContent!.split("\n").map((line) => line.replace(/[^\S\t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function Deed({ label, icon: Icon, onClick, children }: { label: string; icon: LucideIcon; onClick(event: MouseEvent): void; children?: ReactNode }) {
  return <Tip label={label}><button type="button" className="comp-task-messages__deed" aria-label={label} onClick={onClick}><Icon size={15} aria-hidden />{children}</button></Tip>;
}

const COPIED_MS = 1500;

export function MessageActions({ ctx, message, newest, now, deeds, onEdit, onCancel }: MessageActionsProps) {
  const [reacting, setReacting] = useState(false);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const reactions = message.reactions ?? [];
  const react = deeds && ((given: Given, on: boolean) => deeds.onReact(message, given, on));
  const copy = () => {
    const tell = (how: "yes" | "no") => { setCopied(how); clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(null), COPIED_MS); };
    copyText(ctx, wordsOf(message)).then(() => tell("yes"), () => tell("no"));
  };
  return (
    <div className={`comp-task-messages__actions${newest || reacting || copied ? " comp-task-messages__actions--shown" : ""}`}>
      <Reactions reactions={reactions} now={now} onReact={react} onEditText={deeds && (() => setReacting(true))} />
      <div className="comp-task-messages__deeds" role="group" aria-label="Message actions">
        {react && <ReactButton reactions={reactions} open={reacting} onOpen={setReacting} onReact={react} />}
        {deeds && <Deed label="Reply to this message" icon={Reply} onClick={() => deeds.onReply(message)} />}
        {deeds && <Deed label="Forward" icon={Forward} onClick={() => deeds.onForward(message)} />}
        {message.body !== "" && <Deed label={copied === "yes" ? "Copied" : copied === "no" ? "Could not copy" : "Copy"} icon={copied === "yes" ? Check : Copy} onClick={copy} />}
        {onEdit && <Deed label="Edit message" icon={Pencil} onClick={onEdit} />}
        {onCancel && <Deed label="Cancel message" icon={X} onClick={onCancel} />}
        {newest && deeds?.onArchive && <Deed label="Archive thread" icon={Archive} onClick={deeds.onArchive} />}
        {deeds && <Deed label="More" icon={Ellipsis} onClick={(event) => deeds.onMore(message, event)} />}
      </div>
    </div>
  );
}

// A message sent on to somebody else: the person writes a word over it, and the message goes along as it is.
import { escapeHtml } from "../lib/commentMarkdown";
import { isMention } from "../mentions/mentionText";
import { fullTime } from "./messageText";
import type { Attachment, Message, NewMessage } from "./messagesApi";

export interface Forwarded { id: string; title: string; message: Message; from: string }

/** Who is named in it was named by somebody else, and does not get this one: the names stay, without what calls them. */
const namesOnly = (body: string) => body.replace(/\[((?:\\[\\[\]]|[^\]\\])+)\]\((mention:[^)\s]+)\)/g, (link, label: string, address: string) => (isMention(address) ? label : link));

export const forwardTitle = (title: string) => (/^fwd: /i.test(title) ? title : `Fwd: ${title}`).slice(0, 200);
/** The line over what is sent on. */
export const forwardHead = ({ from, message }: Forwarded) => `Forwarded message from ${from}, ${fullTime(message.sentAt)}`;

/** The new message: `note` first, then the forwarded one. One that is a document stays one. */
export function forwardedBody(note: string, forwarded: Forwarded): Pick<NewMessage, "body" | "format"> {
  const { message } = forwarded, head = forwardHead(forwarded);
  if (message.format === "html") {
    const words = note.trim().split("\n").filter(Boolean).map((line) => `<p>${escapeHtml(line)}</p>`).join("");
    return { format: "html", body: `${words}<p><b>${escapeHtml(head)}</b></p><hr>${message.body}` };
  }
  return { body: [note.trim(), `**${head.replace(/\*/g, "")}**`, namesOnly(message.body)].filter(Boolean).join("\n\n") };
}

export const forwardedFiles = (message: Message): NewMessage["attachments"] =>
  (message.attachments ?? []).map(({ file, name, mime, width, height, picture, inText }: Attachment) => ({ file, name, mime, width, height, ...(picture ? { picture } : {}), ...(inText ? { inText } : {}) }));

// A new message, written in the widget itself (owner, 2026-12-28; before, in a window over the app): the board's own composer
// with the board's own draft, as a page over what was shown.
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import { useAboutMention } from "../messages/MessageAboutModal";
import type { About } from "../messages/messageAbout";
import { MessageComposer } from "../messages/MessageComposer";
import { Lines } from "./BoardPages";

interface Props {
  ctx: AppletCtx;
  /** The item it begins with. */
  about?: About;
  /** The board is read, or cannot be: what is known of the item's name is known. */
  known: boolean;
  onSent(threadId: string): void;
  /** Back; the text stays as a draft. */
  onClose(): void;
}

export function NewMessage({ ctx, about, known, onSent, onClose }: Props) {
  return (
    <div className="comp-task-message-about comp-task-widget__new">
      {!about ? <MessageComposer ctx={ctx} resourceId={ctx.resourceId} onSent={onSent} onClose={onClose} />
        : known ? <NewMessageAbout ctx={ctx} about={about} onSent={onSent} onClose={onClose} /> : <Lines />}
    </div>
  );
}

function NewMessageAbout({ ctx, about, onSent, onClose }: Omit<Props, "about" | "known"> & { about: About }) {
  const mention = useAboutMention(about, ctx.resourceId);
  return mention && <MessageComposer ctx={ctx} resourceId={ctx.resourceId} about={{ key: `${about.kind}:${about.id}`, mention }} onSent={onSent} onClose={onClose} />;
}

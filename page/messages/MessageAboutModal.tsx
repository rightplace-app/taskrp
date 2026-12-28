import { useEffect, useMemo, useState } from "react";
import { Modal } from "@rightplace/ui";
import { useTicketLook } from "../mentions/mentionBoard";
import { itemAddress, ticketAddress, ticketToken, titleToken, type Mention } from "../mentions/mentionText";
import { MessageComposer } from "./MessageComposer";
import { offerMessageAbout, type About } from "./messageAbout";
import "./messages.css";

/** What a message about `about` begins with, by the names of now. */
export function useAboutMention(about: About | null, resourceId: string | null | undefined): Mention | null {
  const look = useTicketLook();
  return useMemo<Mention | null>(() => {
    if (!about || !resourceId) return null;
    if (about.kind === "task") {
      const ticket = look?.(resourceId, about.id);
      return { token: ticketToken(ticket?.label ?? null, ticket?.title ?? about.title ?? "Ticket"), address: ticketAddress(resourceId, about.id) };
    }
    return { token: titleToken(look?.place?.(resourceId, about.kind, about.id) ?? about.title ?? ""), address: itemAddress(resourceId, about.kind, about.id) };
  }, [about, resourceId, look]);
}

/** The window of "Send message about this". Sent, it closes and the person is where they were; closed, the text stays as a draft of this item. */
export function MessageAboutModal({ ctx, resourceId }: { ctx: object; resourceId: string | null | undefined }) {
  const [about, setAbout] = useState<About | null>(null);
  useEffect(() => offerMessageAbout(ctx, setAbout), [ctx]);
  const mention = useAboutMention(about, resourceId);
  const close = () => setAbout(null);
  return (
    <Modal open={mention !== null} onClose={close} maxWidth={640} aria-label="New message" className="comp-task-message-about">
      {about && mention && (
        <MessageComposer key={`${about.kind}:${about.id}`} ctx={ctx} resourceId={resourceId} about={{ key: `${about.kind}:${about.id}`, mention }} onSent={close} onClose={close} />
      )}
    </Modal>
  );
}

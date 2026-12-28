// The window of a new message, for the widget: a column of 180 px has no room to write in, so RightPlace opens this page of the
// Applet in a window over the app. It is the composer of the board's own windows, with the same draft.
import { useMemo } from "react";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import { PeopleProvider } from "../lib/people";
import { MentionBoardProvider, type MentionBoard } from "../mentions/mentionBoard";
import { MessageComposer } from "../messages/MessageComposer";
import { useMailbox } from "../messages/messagesApi";
import { EMPTY_GROUPS } from "../table/groups";
import "../messages/messages.css";
import "./task-widget.css";
import { useBoard } from "./useBoard";

export const NEW_MESSAGE_PATH = "new-message";

export function openNewMessage(ctx: AppletCtx): void {
  void ctx.sdk.ui?.openAppletModal({ appletId: "@rightplace/task", resourceId: ctx.resourceId, tabPath: NEW_MESSAGE_PATH, title: "New message", maxWidth: 640 })
    .catch((error: unknown) => console.warn("[task] no window for a new message:", error));
}

export function NewMessage({ ctx }: { ctx: AppletCtx }) {
  const id = ctx.resourceId ?? "";
  const { account } = useMailbox(ctx, id);
  // What "/" can name.
  const { board } = useBoard(ctx, true);
  const mentions = useMemo<MentionBoard>(() => ({
    ctx, resourceId: id, projectId: ctx.projectId ?? null, tasks: board?.stage.tasks ?? [], groups: board?.groups ?? EMPTY_GROUPS, prefix: board?.stage.ticketPrefix, recent: [], openTicket: () => {}, openPlace: () => {},
  }), [ctx, id, board]);
  const close = () => void ctx.sdk.ui?.closeAppletModal();
  return (
    <PeopleProvider ctx={ctx} account={account}>
      <MentionBoardProvider board={mentions}>
        <div className="comp-task-message-about comp-task-new-message"><MessageComposer ctx={ctx} resourceId={id} onSent={close} onClose={close} /></div>
      </MentionBoardProvider>
    </PeopleProvider>
  );
}

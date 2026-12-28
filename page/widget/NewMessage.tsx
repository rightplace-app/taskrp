// The window of a new message, for the widget: a column of 180 px has no room to write in, so RightPlace opens this page of the
// Applet in a window over the app. It is the composer of the board's own windows, with the same draft.
import { useMemo, useState } from "react";
import { flushSync } from "react-dom";
import type { About } from "../messages/messageAbout";
import { useAboutMention } from "../messages/MessageAboutModal";
import { Lines } from "./BoardPages";
import { flushAppletUiState, type AppletCtx } from "@rightplace/applet-sdk/v2";
import { PeopleProvider } from "../lib/people";
import { MentionBoardProvider, type MentionBoard } from "../mentions/mentionBoard";
import { MessageComposer } from "../messages/MessageComposer";
import { useMailbox } from "../messages/messagesApi";
import { EMPTY_GROUPS } from "../table/groups";
import "../messages/messages.css";
import "./task-widget.css";
import { useBoard } from "./useBoard";

export const NEW_MESSAGE_PATH = "new-message";
const STORE_MS = 5000;

/** `about`: the item it begins with. */
export function openNewMessage(ctx: AppletCtx, about?: About): void {
  const tabPath = about ? `${NEW_MESSAGE_PATH}?${new URLSearchParams({ kind: about.kind, id: about.id, title: about.title ?? "" })}` : NEW_MESSAGE_PATH;
  void ctx.sdk.ui?.openAppletModal({ appletId: "@rightplace/task", resourceId: ctx.resourceId, tabPath, title: "New message", maxWidth: 640 })
    .catch((error: unknown) => console.warn("[task] no window for a new message:", error));
}

export function NewMessage({ ctx }: { ctx: AppletCtx }) {
  const id = ctx.resourceId ?? "";
  const { account } = useMailbox(ctx, id);
  // What "/" can name.
  const { board, error } = useBoard(ctx, true);
  const mentions = useMemo<MentionBoard>(() => ({
    ctx, resourceId: id, projectId: ctx.projectId ?? null, tasks: board?.stage.tasks ?? [], groups: board?.groups ?? EMPTY_GROUPS, prefix: board?.stage.ticketPrefix, recent: [], openTicket: () => {}, openPlace: () => {},
  }), [ctx, id, board]);
  const about = useMemo<About | null>(() => {
    const query = new URLSearchParams((ctx as { tabPath?: string }).tabPath?.split("?")[1] ?? "");
    const kind = query.get("kind") as About["kind"] | null, item = query.get("id");
    return kind && item ? { kind, id: item, title: query.get("title") || undefined } : null;
  }, [ctx]);
  // The page is gone with its window, and a draft is stored a moment after it changed: that a message was sent, or what was
  // typed last, is stored before the window closes. The composer hands over its last words when it goes.
  const [open, setOpen] = useState(true);
  const close = () => {
    flushSync(() => setOpen(false));
    // A computer that stores nothing for so long must not keep the window open.
    const late = new Promise((done) => setTimeout(done, STORE_MS));
    void Promise.race([flushAppletUiState(ctx).catch(() => {}), late]).then(() => ctx.sdk.ui?.closeAppletModal());
  };
  return (
    <PeopleProvider ctx={ctx} account={account}>
      <MentionBoardProvider board={mentions}>
        <div className="comp-task-message-about comp-task-new-message">
          {/* Its number and its name are the board's; one that cannot be read has the name it was asked with. */}
          {!open ? null : !about ? <MessageComposer ctx={ctx} resourceId={id} onSent={close} onClose={close} />
            : board || error != null ? <ComposeAbout ctx={ctx} resourceId={id} about={about} onClose={close} /> : <Lines />}
        </div>
      </MentionBoardProvider>
    </PeopleProvider>
  );
}

function ComposeAbout({ ctx, resourceId, about, onClose }: { ctx: AppletCtx; resourceId: string; about: About; onClose(): void }) {
  const mention = useAboutMention(about, resourceId);
  return mention && <MessageComposer ctx={ctx} resourceId={resourceId} about={{ key: `${about.kind}:${about.id}`, mention }} onSent={onClose} onClose={onClose} />;
}

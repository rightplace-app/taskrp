// The window of one picture (`pictureWindow`).
import { useEffect, useState } from "react";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import { PictureView } from "../messages/Attachments";
import type { Attachment } from "../messages/messagesApi";
import { Lines, Note } from "./BoardPages";
import "../messages/messages.css";
import "./task-widget.css";

export function PicturePage({ ctx }: { ctx: AppletCtx }) {
  const [file, setFile] = useState<Attachment | null | undefined>();
  useEffect(() => {
    // Given once: a second look (React's own check in development) must not take it away.
    void Promise.resolve(ctx.sdk.workspaces?.takeSeed?.()).then((seed) => setFile((now) => now ?? (seed as Attachment | null | undefined) ?? null), () => setFile((now) => now ?? null));
  }, [ctx]);
  return (
    <div className="comp-task-messages-picture comp-task-messages-picture--window">
      {file ? <PictureView ctx={ctx} file={file} /> : file === null ? <Note>This picture is no longer here.</Note> : <Lines />}
    </div>
  );
}

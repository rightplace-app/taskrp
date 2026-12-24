// The files of a message: pictures as pictures, the others by name. What this computer has is shown and opened from its folder;
// of a picture on another computer the small one shows, and the original comes when the person opens it.
import { useEffect, useState } from "react";
import { ExternalLink, File, FileText, Film, Image as ImageIcon, Loader2, X } from "lucide-react";
import { Button, Modal } from "@rightplace/ui";
import type { Attachment } from "./messagesApi";
import { isImage, sdkOf, sizeLabel, urlOf, useOriginal } from "./messageFiles";

export function FileIcon({ mime, size = 16 }: { mime: string; size?: number }) {
  const Icon = isImage(mime) ? ImageIcon : mime.startsWith("video/") ? Film : mime.startsWith("text/") || mime === "application/pdf" ? FileText : File;
  return <Icon size={size} aria-hidden />;
}

const MAX_W = 420;
const MAX_H = 300;
/** The place a picture takes, known before it loads, so that nothing jumps. */
function boxOf({ width, height }: Attachment) {
  if (!width || !height) return { width: 220, height: 150 };
  const scale = Math.min(1, MAX_W / width, MAX_H / height);
  return { width: Math.max(48, Math.round(width * scale)), aspectRatio: `${width} / ${height}` };
}

/** The original where this computer has it, else the small picture. `onShown` says which. */
function Picture({ ctx, file, className, onShown }: { ctx: unknown; file: Attachment; className: string; onShown?(original: boolean): void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    void urlOf(ctx, file.file).then((url) => { if (current) { if (url) setSrc(url); else setFailed(true); } });
    return () => { current = false; };
  }, [ctx, file.file]);
  useEffect(() => { if (failed) onShown?.(false); }, [failed, onShown]);
  if (!failed && src) return <img className={className} src={src} alt={file.name} onLoad={() => onShown?.(true)} onError={() => setFailed(true)} />;
  return file.picture ? <img className={className} src={file.picture} alt={file.name} /> : <ImageIcon size={24} aria-hidden />;
}

const waitText = (file: Attachment) => `Getting the original from ${file.deviceName || "the other computer"}. It comes while RightPlace runs there.`;

export function Attachments({ ctx, files }: { ctx: unknown; files: readonly Attachment[] }) {
  const [open, setOpen] = useState<Attachment | null>(null);
  if (files.length === 0) return null;
  const pictures = files.filter((file) => isImage(file.mime) && (file.picture || file.width));
  return (
    <div className="comp-task-messages__files">
      {pictures.length > 0 && (
        <div className="comp-task-messages__pictures">
          {pictures.map((file) => (
            <button key={file.id} type="button" className="comp-task-messages__picture" style={boxOf(file)} aria-label={`Open ${file.name}`} onClick={() => setOpen(file)}>
              <Picture ctx={ctx} file={file} className="comp-task-messages__picture-img" />
            </button>
          ))}
        </div>
      )}
      {files.filter((file) => !pictures.includes(file)).map((file) => <FileButton key={file.id} ctx={ctx} file={file} />)}
      <Modal open={open !== null} onClose={() => setOpen(null)} aria-label={open?.name ?? "Picture"} maxWidth={1200} className="comp-task-messages-picture flex flex-col overflow-hidden">
        {open && <PictureView key={open.id} ctx={ctx} file={open} onClose={() => setOpen(null)} />}
      </Modal>
    </div>
  );
}

function PictureView({ ctx, file, onClose }: { ctx: unknown; file: Attachment; onClose(): void }) {
  const { original, get } = useOriginal(ctx, file.id);
  const [here, setHere] = useState<boolean | null>(null);
  // Opened means wanted: the original is asked for when only the small picture is here.
  useEffect(() => { if (here === false) void get(); }, [here, get]);
  const came = original?.state === "here";
  const openOutside = async () => {
    const path = (original?.state === "here" ? original : await get())?.path;
    if (path) await sdkOf(ctx).localFiles?.openPath?.(path);
  };
  return (
    <>
      <header className="comp-task-messages-picture__bar" style={{ height: "var(--toolbar-height)" }}>
        <span className="comp-task-messages-picture__name">{file.name}</span>
        <span className="comp-task-messages-picture__size">{sizeLabel(file.size ?? 0)}</span>
        {here !== false || came ? <Button variant="ghost" size="icon-sm" aria-label="Open in the default app" onClick={() => void openOutside()}><ExternalLink /></Button> : null}
        <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}><X /></Button>
      </header>
      {here === false && !came && original && (
        <div className="comp-task-messages-picture__note" role="status">{original.state === "asked" ? <><Loader2 size={14} className="animate-spin" aria-hidden />{waitText(file)}</> : original.reason}</div>
      )}
      <div className="comp-task-messages-picture__body"><Picture key={String(came)} ctx={ctx} file={file} className="comp-task-messages-picture__img" onShown={setHere} /></div>
    </>
  );
}

function FileButton({ ctx, file }: { ctx: unknown; file: Attachment }) {
  const { original, get } = useOriginal(ctx, file.id);
  const waiting = original?.state === "asked";
  const open = async () => {
    const now = await get();
    if (now?.path) await sdkOf(ctx).localFiles?.openPath?.(now.path);
  };
  const said = waiting ? waitText(file) : original?.state === "failed" ? original.reason : sizeLabel(file.size ?? 0);
  return (
    <button type="button" className="comp-task-messages__file" aria-label={`Open ${file.name}`} onClick={() => void open()}>
      {waiting ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <FileIcon mime={file.mime} />}
      <span className="comp-task-messages__file-text"><span className="comp-task-messages__file-name">{file.name}</span><span className="comp-task-messages__file-size">{said}</span></span>
    </button>
  );
}

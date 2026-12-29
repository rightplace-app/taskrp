// The files of a message: pictures as pictures, the others by name. What this computer has is shown and opened from its folder;
// of a picture on another computer the small one shows, and the original comes when the person opens it.
import { useEffect, useState, type ReactNode } from "react";
import { ExternalLink, File, FileText, Film, FolderOpen, Globe, Image as ImageIcon, Loader2, X } from "lucide-react";
import { Button, Modal } from "@rightplace/ui";
import { openHtmlFile, OPENS_IN_BROWSER, useOpensInBrowser } from "../lib/htmlFile";
import type { Attachment } from "./messagesApi";
import { isImage, openFile, SHOW_FILE, showFile, sizeLabel, urlOf, useOriginal, type Original } from "./messageFiles";
import { pictureWindow } from "./pictureWindow";

export function FileIcon({ mime, size = 16 }: { mime: string; size?: number }) {
  const Icon = isImage(mime) ? ImageIcon : mime.startsWith("video/") ? Film : mime.startsWith("text/") || mime === "application/pdf" ? FileText : File;
  return <Icon size={size} aria-hidden />;
}

const MAX_W = 420;
const MAX_H = 300;
/** The place a picture takes, known before it loads, so that nothing jumps. */
function boxOf({ width, height }: Pick<Attachment, "width" | "height">) {
  if (!width || !height) return { width: 220, height: 150 };
  const scale = Math.min(1, MAX_W / width, MAX_H / height);
  return { width: Math.max(48, Math.round(width * scale)), aspectRatio: `${width} / ${height}` };
}

/** The original where this computer has it, else the small picture. `onShown` says which, with the original's size. */
function Picture({ ctx, file, className, onShown }: { ctx: unknown; file: Attachment; className: string; onShown?(original: false | { width: number; height: number }): void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    void urlOf(ctx, file.file).then((url) => { if (current) { if (url) setSrc(url); else setFailed(true); } });
    return () => { current = false; };
  }, [ctx, file.file]);
  useEffect(() => { if (failed) onShown?.(false); }, [failed, onShown]);
  if (!failed && src) return <img className={className} src={src} alt={file.name} onLoad={({ currentTarget: img }) => onShown?.({ width: img.naturalWidth, height: img.naturalHeight })} onError={() => setFailed(true)} />;
  return file.picture ? <img className={className} src={file.picture} alt={file.name} /> : <ImageIcon size={24} aria-hidden />;
}

function waitText(file: Attachment, original: Original): string {
  if (original.bytesTotal) return `Downloading ${Math.floor(((original.bytesDone ?? 0) / original.bytesTotal) * 100)}%`;
  return original.reason ?? `Getting the original from ${file.deviceName || "the other computer"}. It comes while RightPlace runs there.`;
}

/** Opens a picture large, and the window it opens in. */
export function usePictureWindow(ctx: unknown): [(file: Attachment) => void, ReactNode] {
  const [open, setOpen] = useState<Attachment | null>(null);
  // In the widget's column a picture would open no larger than it is there.
  const outside = pictureWindow(ctx);
  return [outside ?? setOpen, (
    <Modal open={open !== null} onClose={() => setOpen(null)} aria-label={open?.name ?? "Picture"} maxWidth={1200} className="comp-task-messages-picture flex flex-col overflow-hidden">
      {open && <PictureView key={open.id} ctx={ctx} file={open} onClose={() => setOpen(null)} />}
    </Modal>
  )];
}

/** The files under a message: without the pictures that its text shows. */
export function Attachments({ ctx, files }: { ctx: unknown; files: readonly Attachment[] }) {
  const [open, picture] = usePictureWindow(ctx);
  if (files.length === 0) return null;
  const pictures = files.filter((file) => isImage(file.mime));
  return (
    <div className="comp-task-messages__files">
      {pictures.length > 0 && (
        <div className="comp-task-messages__pictures">
          {pictures.map((file) => <PictureButton key={file.id} ctx={ctx} file={file} onOpen={() => open(file)} />)}
        </div>
      )}
      {files.filter((file) => !pictures.includes(file)).map((file) => <FileButton key={file.id} ctx={ctx} file={file} />)}
      {picture}
    </div>
  );
}

function PictureButton({ ctx, file, onOpen }: { ctx: unknown; file: Attachment; onOpen(): void }) {
  // One an agent sent says neither its size nor has it a small picture.
  const [original, setOriginal] = useState<false | { width: number; height: number } | null>(null);
  if (original === false && !file.picture) return <FileButton ctx={ctx} file={file} onOpen={onOpen} />;
  return (
    <button type="button" className="comp-task-messages__picture" data-rp-id={file.id} data-rp-type="task.message.file" data-rp-label={file.name} style={boxOf(file.width ? file : original || file)} aria-label={`Open ${file.name}`} onClick={onOpen}>
      <Picture ctx={ctx} file={file} className="comp-task-messages__picture-img" onShown={setOriginal} />
    </button>
  );
}

/** `onClose` left out: the window around it has its own name and button. */
export function PictureView({ ctx, file, onClose }: { ctx: unknown; file: Attachment; onClose?(): void }) {
  const { original, get } = useOriginal(ctx, file.id);
  const [shown, setShown] = useState<false | object | null>(null);
  const here = shown === null ? null : shown !== false;
  // Opened means wanted: the original is asked for when only the small picture is here.
  useEffect(() => { if (here === false) void get(); }, [here, get]);
  const came = original?.state === "here";
  const outside = async (open: typeof openFile) => {
    if ((came ? original : await get())?.state === "here") await open(ctx, file.file);
  };
  return (
    <>
      <header className="comp-task-messages-picture__bar" style={{ height: "var(--toolbar-height)" }}>
        {onClose && <span className="comp-task-messages-picture__name">{file.name}</span>}
        <span className="comp-task-messages-picture__size">{sizeLabel(file.size ?? 0)}</span>
        {here !== false || came ? (
          <>
            <Button variant="ghost" size="icon-sm" title={SHOW_FILE} aria-label={SHOW_FILE} onClick={() => void outside(showFile)}><FolderOpen /></Button>
            <Button variant="ghost" size="icon-sm" title="Open in the default app" aria-label="Open in the default app" onClick={() => void outside(openFile)}><ExternalLink /></Button>
          </>
        ) : null}
        {onClose && <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}><X /></Button>}
      </header>
      {here === false && !came && original && (
        <div className="comp-task-messages-picture__note" role="status">{original.state === "asked" ? <><Loader2 size={14} className="animate-spin" aria-hidden />{waitText(file, original)}</> : original.reason}</div>
      )}
      <div className="comp-task-messages-picture__body"><Picture key={String(came)} ctx={ctx} file={file} className="comp-task-messages-picture__img" onShown={setShown} /></div>
    </>
  );
}

/** `onOpen`: a picture that cannot be drawn here; its view gets the original. */
function FileButton({ ctx, file, onOpen }: { ctx: unknown; file: Attachment; onOpen?(): void }) {
  const { original, get } = useOriginal(ctx, file.id);
  const waiting = original?.state === "asked";
  const [refused, setRefused] = useState(false);
  const inBrowser = useOpensInBrowser(ctx, file.file);
  const open = async () => {
    setRefused(false);
    if ((await get())?.state !== "here") return;
    // Where the browser does not open after all, the file is shown where it is.
    if (inBrowser && await openHtmlFile(ctx, file.file).then(() => true, (cause) => { console.warn("[task] the file did not open in the browser:", cause); return false; })) return;
    await showFile(ctx, file.file).catch(() => setRefused(true));
  };
  const size = inBrowser ? `${sizeLabel(file.size ?? 0)} · ${OPENS_IN_BROWSER}` : sizeLabel(file.size ?? 0);
  const said = refused ? "It cannot be shown from here. Open the message in Task." : waiting ? waitText(file, original) : original?.state === "failed" ? original.reason : size;
  return (
    <button type="button" className="comp-task-messages__file" data-rp-id={file.id} data-rp-type="task.message.file" data-rp-label={file.name} data-shows-file={inBrowser ? file.file : undefined}
      title={onOpen ? undefined : inBrowser ? "Open in the browser" : SHOW_FILE} aria-label={inBrowser ? `Open ${file.name} in the browser` : `${onOpen ? "Open" : "Show"} ${file.name}`} onClick={() => (onOpen ? onOpen() : void open())}>
      {waiting ? <Loader2 size={16} className="animate-spin" aria-hidden /> : inBrowser ? <Globe size={16} aria-hidden /> : <FileIcon mime={file.mime} />}
      <span className="comp-task-messages__file-text"><span className="comp-task-messages__file-name">{file.name}</span><span className="comp-task-messages__file-size">{said}</span></span>
    </button>
  );
}

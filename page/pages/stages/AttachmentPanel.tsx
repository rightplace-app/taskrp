import { useState, useEffect, useCallback, useRef } from "react";
import { Button } from "@rightplace/ui";
import { Download, Upload, File as FileIcon, Image as ImageIcon, Trash2, ExternalLink, Globe, Loader2, Plus } from "lucide-react";
import { useAppletCtx } from "../../compat/appletCtx.js";
import { useBoardChanges } from "../../lib/boardChanges";
import { useBoundStageApi } from "../../compat/useBoundStageApi";
import { openStageFile, stageFileUrl } from "../../host.js";
import {
  getAttachmentFile,
  listAttachments,
  removeAttachment,
  uploadFileToTask,
  type FetchedFile,
  type TaskAttachment,
} from "../../lib/taskAttachments";
import { LargeImage } from "../../lib/LargeImage";
import { useReadOnly } from "../../lib/readOnly";
import { isHtmlFile, openHtmlFile, OPENS_IN_BROWSER, useOpensInBrowser } from "../../lib/htmlFile";
import { FilesSkeleton } from "./PanelSkeletons";

function humanSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
const isImage = (mime: string) => mime.startsWith("image/");
/** While a file comes, it is asked for this often. */
const LOOK_MS = 2000;

/** What a file that is not on this computer says in place of its size alone. */
function stateText(file: TaskAttachment, got: FetchedFile | undefined): string | null {
  if (got?.state === "coming") return got.bytesTotal ? `Downloading ${Math.floor(((got.bytesDone ?? 0) / got.bytesTotal) * 100)}%` : "Downloading";
  if (got?.state === "failed") return got.reason ?? "The file could not be fetched.";
  if (got?.state === "waiting" || file.state === "waiting") return "Waiting for a computer that has this file";
  return null;
}

/** An HTML file says that it opens in RightPlace's browser, and a press on its name opens it there. */
function HtmlFileName({ file, onOpen }: { file: TaskAttachment; onOpen(): void }) {
  return (
    <button type="button" className="comp-task-attachments__name block max-w-full truncate text-left hover:underline" title="Open in the browser" aria-label={`Open ${file.name} in the browser`} onClick={onOpen}>
      {file.name}
    </button>
  );
}

interface AttachmentPanelProps {
  taskId: string;
  projectId: string;
  stageId: string;
  /** Insert a stored file into the task body. */
  onInsert?: (att: TaskAttachment) => void;
  onChange?: () => void;
}

export default function AttachmentPanel({ taskId, projectId, stageId, onInsert, onChange }: AttachmentPanelProps) {
  const { resolveStageFilePathUnified } = useBoundStageApi();
  const readOnly = useReadOnly();
  const ctx = useAppletCtx();
  const [items, setItems] = useState<TaskAttachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [thumbs, setThumbs] = useState<Map<string, string>>(new Map());
  const fileRef = useRef<HTMLInputElement>(null);

  const shown = useRef("");
  const reload = useCallback(async () => {
    try {
      const list = await listAttachments(ctx, taskId);
      // Read after every board change: the pictures are made again only when the files changed.
      const files = JSON.stringify([taskId, list]);
      if (files === shown.current) return;
      shown.current = files;
      setItems(list);
      const next = new Map<string, string>();
      for (const a of list) {
        if (a.picture || !isImage(a.mime) || (a.state && a.state !== "here")) continue;
        try {
          next.set(a.hash, await stageFileUrl(a.relPath));
        } catch { /* skip */ }
      }
      setThumbs(next);
    } catch { /* ignore */ } finally { setLoading(false); }
  }, [ctx, taskId, projectId, stageId]);

  useEffect(() => { setLoading(true); void reload(); }, [reload]);
  useBoardChanges(ctx, () => void reload());

  const [large, setLarge] = useState<TaskAttachment | null>(null);
  const [got, setGot] = useState<Record<string, FetchedFile>>({});
  useEffect(() => { setGot({}); setLarge(null); }, [taskId]);
  const fetchFile = useCallback(async (hash: string) => {
    const now = await getAttachmentFile(ctx, taskId, hash).catch((): FetchedFile => ({ state: "failed", path: null }));
    if (now.state === "here") await reload();
    setGot((all) => ({ ...all, [hash]: now }));
  }, [ctx, taskId, reload]);
  const coming = Object.keys(got).filter((hash) => got[hash].state === "coming").join(" ");
  useEffect(() => {
    if (!coming) return;
    const timer = setInterval(() => coming.split(" ").forEach((hash) => void fetchFile(hash)), LOOK_MS);
    return () => clearInterval(timer);
  }, [coming, fetchFile]);

  const onPick = useCallback(async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        await uploadFileToTask(ctx, { taskId, projectId, stageId, file });
      }
      await reload();
      onChange?.();
    } catch { /* ignore */ } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }, [ctx, taskId, projectId, stageId, reload, onChange]);

  const open = useCallback(async (a: TaskAttachment) => {
    try {
      await openStageFile(a.relPath);
    } catch { /* ignore */ }
  }, [projectId, stageId]);

  // One answer goes for every HTML file.
  const inBrowser = useOpensInBrowser(ctx, items.find((a) => isHtmlFile(a.relPath))?.relPath ?? "");
  const openInBrowser = useCallback((a: TaskAttachment) => {
    void openHtmlFile(ctx, a.relPath).catch((cause) => { console.warn("[task] the file did not open in the browser:", cause); return open(a); });
  }, [ctx, open]);

  const remove = useCallback(async (a: TaskAttachment) => {
    try { await removeAttachment(ctx, taskId, a.hash); await reload(); onChange?.(); } catch { /* ignore */ }
  }, [ctx, taskId, reload, onChange]);

  return (
    <div className="comp-task-attachments flex flex-col h-full min-h-0">
      <div className="comp-task-attachments__bar shrink-0 flex items-center justify-between px-3 py-2 border-b border-border/50">
        <span className="opacity-70">{loading ? "" : `${items.length} file${items.length === 1 ? "" : "s"}`}</span>
        <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => void onPick(e.target.files)} />
        {!readOnly && <Button size="sm" onClick={() => fileRef.current?.click()} disabled={busy}>
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />} Upload
        </Button>}
      </div>
      <div className="comp-task-attachments__list flex-1 min-h-0 overflow-y-auto px-3 py-3 flex flex-col gap-2">
        {loading ? (
          <FilesSkeleton />
        ) : items.length === 0 ? (
          <div className="comp-task-attachments__empty flex flex-col items-center justify-center gap-1.5 py-8 text-muted-foreground">
            <FileIcon size={20} /><span>No attachments yet</span>
          </div>
        ) : items.map((a) => {
          const here = !a.state || a.state === "here";
          const said = here ? null : stateText(a, got[a.hash]);
          const page = inBrowser && isHtmlFile(a.relPath);
          const small = a.picture ?? thumbs.get(a.hash);
          return (
          <div
            key={a.hash}
            className="comp-task-attachments__item group flex items-center gap-2.5 rounded border border-border/50 p-2"
            data-rp-id={a.hash}
            data-rp-type="task.attachment"
            data-rp-label={a.name}
            data-rp-source={stageId}
            data-shows-file={page && here ? a.relPath : undefined}
          >
            <span className="comp-task-attachments__thumb shrink-0 flex items-center justify-center w-9 h-9 rounded bg-foreground/[0.06] overflow-hidden">
              {isImage(a.mime) && small
                ? <button type="button" className="comp-task-attachments__enlarge w-full h-full" title="Enlarge" aria-label={`Enlarge ${a.name}`} onClick={() => setLarge(a)}><img src={small} alt="" className="w-full h-full object-cover" /></button>
                : isImage(a.mime) ? <ImageIcon size={16} className="opacity-70" /> : page ? <Globe size={16} className="opacity-70" /> : <FileIcon size={16} className="opacity-70" />}
            </span>
            <div className="comp-task-attachments__meta flex-1 min-w-0">
              {page && here ? <HtmlFileName file={a} onOpen={() => openInBrowser(a)} /> : <div className="comp-task-attachments__name truncate">{a.name}</div>}
              <div className="comp-task-attachments__sub opacity-70" role={said ? "status" : undefined}>{[humanSize(a.size), said ?? (page ? OPENS_IN_BROWSER : null)].filter(Boolean).join(" · ")}</div>
            </div>
            {a.state === "remote" && got[a.hash]?.state !== "coming" && (
              <Button size="sm" variant="outline" className="comp-task-attachments__download" onClick={() => void fetchFile(a.hash)}><Download size={12} aria-hidden /> Download</Button>
            )}
            <span className="comp-task-attachments__actions flex items-center gap-0.5 opacity-0 group-hover:opacity-100">
              {onInsert && (
                <button type="button" title="Insert into body" className="w-6 h-6 rounded flex items-center justify-center opacity-70 hover:opacity-100 hover:bg-foreground/[0.08]" onClick={() => onInsert(a)}>
                  <Plus size={12} />
                </button>
              )}
              {here && <button type="button" title="Open" className="w-6 h-6 rounded flex items-center justify-center opacity-70 hover:opacity-100 hover:bg-foreground/[0.08]" onClick={() => void open(a)}>
                <ExternalLink size={12} />
              </button>}
              {!readOnly && <button type="button" title="Remove" className="w-6 h-6 rounded flex items-center justify-center opacity-70 hover:opacity-100 hover:bg-foreground/[0.08] text-destructive" onClick={() => void remove(a)}>
                <Trash2 size={12} />
              </button>}
            </span>
          </div>
          );
        })}
      </div>
      {large && <LargeImage name={large.name} path={large.relPath} small={large.picture ?? thumbs.get(large.hash)} width={large.width} onClose={() => { setLarge(null); void reload(); }}
        fetch={() => getAttachmentFile(ctx, taskId, large.hash)} />}
    </div>
  );
}

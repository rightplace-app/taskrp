// The original of a file of which the page shows a small picture: read only when somebody enlarges it, from this computer, or
// fetched when only another one has it.
import { useCallback, useEffect, useRef, useState } from "react";
import { stageFileUrl } from "../host";
import type { FetchedFile } from "./taskAttachments";

/** While a file comes, and while its computer has not stored it yet, it is asked for this often. */
const COMING_MS = 1500;
const WAITING_MS = 10_000;

/** `fetch` asks RightPlace for the file, as `getAttachmentFile` answers. While `wanted`, it is asked until the file is here. */
export function useOriginalFile(path: string | null | undefined, fetch: () => Promise<FetchedFile>, wanted: boolean): { url: string | null; note: string | null } {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<FetchedFile | null>(null);
  const ask = useRef(fetch);
  ask.current = fetch;
  const made = useRef<string | null>(null);
  const drop = useCallback(() => { if (made.current) URL.revokeObjectURL(made.current); made.current = null; }, []);
  useEffect(() => {
    if (!wanted || !path) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const got = await stageFileUrl(path).catch(() => null);
      if (!got) return false;
      if (!live) { URL.revokeObjectURL(got); return true; }
      made.current = got;
      setUrl(got);
      return true;
    };
    const look = async () => {
      if (await read() || !live) return;
      const now = await ask.current().catch((): FetchedFile => ({ state: "failed", path: null }));
      if (!live) return;
      setState(now);
      if (now.state === "here") { if (!await read() && live) setState({ state: "failed", path: null }); }
      else if (now.state !== "failed") timer = setTimeout(() => void look(), now.state === "coming" ? COMING_MS : WAITING_MS);
    };
    void look();
    return () => { live = false; clearTimeout(timer); drop(); setUrl(null); setState(null); };
  }, [path, wanted, drop]);
  return { url, note: url || !state ? null : noteOf(state) };
}

function noteOf(file: FetchedFile): string {
  if (file.state === "failed") return file.reason ?? "The original could not be fetched.";
  if (file.state === "coming" && file.bytesTotal) return `Getting the original, ${Math.floor(((file.bytesDone ?? 0) / file.bytesTotal) * 100)}%`;
  return file.state === "waiting" ? "The original is still on the other computer. It comes by itself." : "Getting the original";
}

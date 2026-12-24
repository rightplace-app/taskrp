// When a message was sent, the same in the list and in the thread (owner, 2026-12-23): "5m ago", and the date over it.
import { agoLabel } from "../feed/feedText";
import { Tip } from "../lib/Tip";
import { fullTime } from "./messageText";

export function Ago({ at, now, className }: { at: number; now: number; className?: string }) {
  return <Tip label={fullTime(at)} className={className}><time dateTime={new Date(at).toISOString()}>{agoLabel(at, now)}</time></Tip>;
}

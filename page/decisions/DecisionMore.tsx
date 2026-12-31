// What a question is about, folded under it: the text, the pictures and the links that the asker gave with it
// (owner, 2026-12-30: a question alone on its card says too little).
import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useAppletCtx } from "../compat/appletCtx";
import { LargeImage } from "../lib/LargeImage";
import { renderCommentMarkdown } from "../lib/commentMarkdown";
import { placeOf } from "../mentions/mentionText";
import { useTicketLook } from "../mentions/mentionBoard";
import { getDecisionImage, type Decision } from "./decisionsApi";

/** The questions whose details are folded out, while the page is open: a card is drawn anew when the list is read. */
const unfolded = new Set<string>();

export function DecisionMore({ decision: d }: { decision: Decision }) {
  const [open, setOpen] = useState(() => unfolded.has(d.id));
  if (!d.more) return null;
  const toggle = () => { if (open) unfolded.delete(d.id); else unfolded.add(d.id); setOpen(!open); };
  const count = d.pictures?.length ?? 0;
  return (
    <div className="comp-task-decision__more">
      <button type="button" className="comp-task-decision__more-toggle" aria-expanded={open} onClick={toggle}>
        <ChevronRight size={14} aria-hidden className={open ? "comp-task-decision__more-open" : undefined} />
        Details{count > 0 && <span className="comp-task-decision__muted">{count === 1 ? "1 picture" : `${count} pictures`}</span>}
      </button>
      {open && <MoreText decision={d} />}
    </div>
  );
}

function MoreText({ decision: d }: { decision: Decision }) {
  const ctx = useAppletCtx();
  const tickets = useTicketLook();
  const [large, setLarge] = useState<string | null>(null);
  // As text: the list is another object after every read, and new HTML would drop what is selected in it.
  const shown = JSON.stringify(d.pictures ?? []);
  const html = useMemo(() => {
    const all = JSON.parse(shown) as NonNullable<Decision["pictures"]>;
    return { __html: renderCommentMarkdown(d.more ?? "", tickets, (place) => { const one = all.find((picture) => picture.image === place); return one ? { id: one.id, src: one.picture ?? null, width: one.width } : null; }) };
  }, [d.more, shown, tickets]);
  const picture = d.pictures?.find((one) => one.id === large);
  return (
    <>
      <div
        className="comp-task-decision__more-text"
        onClick={(event) => {
          const target = event.target as Element;
          const pressed = target.closest("[data-picture]")?.getAttribute("data-picture");
          if (pressed) { setLarge(pressed); return; }
          const href = target.closest("a")?.getAttribute("href");
          // RightPlace opens its own places itself; the page's frame opens no window for another one.
          if (!href || placeOf(href)) return;
          event.preventDefault();
          void Promise.resolve(ctx.sdk.openExternal?.(href)).catch(() => {});
        }}
        dangerouslySetInnerHTML={html}
      />
      {picture?.image && <LargeImage name={picture.image.slice(picture.image.lastIndexOf("/") + 1)} path={picture.image} small={picture.picture ?? null} width={picture.width} fetch={() => getDecisionImage(ctx, d.id, picture.id)} onClose={() => setLarge(null)} />}
    </>
  );
}

// An HTML message in its frame (messageHtml.ts). The frame is Core's HTML preview page, the only one the
// Applet's own frame may open; it asks for its document once. A page in an opaque frame cannot learn
// the height of another: the document says it, by the few lines of ours in it.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { growTo } from "../lib/smoothMoves";
import { FRAME, isWebAddress, MOST_PX, reportDocument, themeOf, themeVariables } from "./messageHtml";

const PREVIEW = "/_rp-html-preview.html";
/** Until the document has said its height. */
const FIRST_PX = 120;

export interface MessageHtmlFrameProps {
  html: string;
  title: string;
  /** The thread around it, which scrolls to a place inside the document. */
  scroller: RefObject<HTMLElement | null>;
  onOpenLink(url: string): void;
  /** It arrived in front of the person: it grows to its height instead of jumping there. */
  smooth: boolean;
}

export function MessageHtmlFrame({ html, title, scroller, onOpenLink, smooth }: MessageHtmlFrameProps) {
  const [height, setHeight] = useState(FIRST_PX);
  const frame = useRef<HTMLIFrameElement>(null);
  const openLink = useRef(onOpenLink);
  openLink.current = onOpenLink;
  // One that finds its height above what the person reads does not push it away.
  const before = useRef(height);
  useLayoutEffect(() => {
    const more = height - before.current;
    before.current = height;
    if (more === 0 || !frame.current || !scroller.current) return;
    if (frame.current.getBoundingClientRect().bottom - more < scroller.current.getBoundingClientRect().top) scroller.current.scrollTop += more;
    else if (smooth) growTo(frame.current, height - more, height);
  }, [height, scroller, smooth]);
  useEffect(() => {
    let paper = true;
    const post = (message: unknown) => frame.current?.contentWindow?.postMessage(message, "*");
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const message = event.data as { type?: unknown; source?: unknown; href?: unknown; height?: unknown; top?: unknown } | null;
      if (message?.type === "rp-html-preview:ready") {
        const ready = reportDocument(html, themeOf(frame.current));
        paper = ready.paper;
        post({ type: "rp-html-preview:render", html: ready.html });
      } else if (message?.source === FRAME && message.type === "link" && typeof message.href === "string" && isWebAddress(message.href)) {
        openLink.current(message.href);
      } else if (message?.source === FRAME && message.type === "height" && typeof message.height === "number" && message.height > 0) {
        setHeight(Math.min(MOST_PX, Math.ceil(message.height)));
      } else if (message?.source === FRAME && message.type === "jump" && typeof message.top === "number" && scroller.current) {
        scroller.current.scrollTop += frame.current.getBoundingClientRect().top - scroller.current.getBoundingClientRect().top + message.top;
      }
    };
    window.addEventListener("message", onMessage);
    // The host sets the theme on the root element.
    const themed = new MutationObserver(() => {
      if (!paper && frame.current) post({ source: FRAME, type: "theme", variables: themeVariables(themeOf(frame.current)) });
    });
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    return () => { window.removeEventListener("message", onMessage); themed.disconnect(); };
  }, [html, scroller]);
  return <iframe key={html} ref={frame} className="comp-task-messages__frame" title={title} style={{ height }} sandbox="allow-scripts" referrerPolicy="no-referrer" src={PREVIEW} />;
}

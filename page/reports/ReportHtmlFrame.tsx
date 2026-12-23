// An HTML report in its frame (reportHtml.ts). The frame is Core's HTML preview page, the only one the
// Applet's own frame may open; it asks for its document once and scrolls by itself: a page in an
// opaque frame cannot learn the height of another.
import { useEffect, useRef } from "react";
import { FRAME, isWebAddress, reportDocument, themeOf, themeVariables } from "./reportHtml";

const PREVIEW = "/_rp-html-preview.html";

export function ReportHtmlFrame({ html, title, onOpenLink }: { html: string; title: string; onOpenLink(url: string): void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const openLink = useRef(onOpenLink);
  openLink.current = onOpenLink;
  useEffect(() => {
    let paper = true;
    const post = (message: unknown) => frame.current?.contentWindow?.postMessage(message, "*");
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const message = event.data as { type?: unknown; source?: unknown; href?: unknown } | null;
      if (message?.type === "rp-html-preview:ready") {
        const ready = reportDocument(html, themeOf(frame.current));
        paper = ready.paper;
        post({ type: "rp-html-preview:render", html: ready.html });
      } else if (message?.source === FRAME && message.type === "link" && typeof message.href === "string" && isWebAddress(message.href)) {
        openLink.current(message.href);
      }
    };
    window.addEventListener("message", onMessage);
    // The host sets the theme on the root element.
    const themed = new MutationObserver(() => {
      if (!paper && frame.current) post({ source: FRAME, type: "theme", variables: themeVariables(themeOf(frame.current)) });
    });
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    return () => { window.removeEventListener("message", onMessage); themed.disconnect(); };
  }, [html]);
  return <iframe key={html} ref={frame} className="comp-task-reports__frame" title={title} sandbox="allow-scripts" referrerPolicy="no-referrer" src={PREVIEW} />;
}

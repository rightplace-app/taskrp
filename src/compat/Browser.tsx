// Pages bundle stub for the host's CEF FullBrowser. The Pages page
// embeds a browser pane to preview Astro templates; that flow can't run
// in the iframe-tier bundle context until the SDK exposes a browser
// surface. Same shape as the QA stub — see _pending/README.md.

import { createContext, forwardRef, useImperativeHandle } from "react";

export const BrowserOnTopContext = createContext<boolean>(false);

export interface FullBrowserHandle {
  navigate: (url: string) => void;
  reload: () => void;
  goBack: () => void;
  goForward: () => void;
  capture: () => Promise<string | null>;
  getUrl: () => string;
  resize: () => void;
}

interface FullBrowserProps {
  initialUrl?: string;
  onUrlChange?: (url: string) => void;
  onReady?: (id: string) => void;
  className?: string;
  style?: React.CSSProperties;
}

export const FullBrowser = forwardRef<FullBrowserHandle, FullBrowserProps>(
  function FullBrowser(_props, ref) {
    useImperativeHandle(ref, () => ({
      navigate: () => {},
      reload: () => {},
      goBack: () => {},
      goForward: () => {},
      capture: async () => null,
      getUrl: () => "",
      resize: () => {},
    }));
    return (
      <div className="comp-full-browser-stub flex h-full w-full items-center justify-center text-foreground/70 p-4 text-center">
        <div className="opacity-70">Browser preview unavailable in bundle context.</div>
      </div>
    );
  },
);

export default FullBrowser;

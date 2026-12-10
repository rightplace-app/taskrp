// Bundle-local context provider for AppletCtx. Bundles set this once at
// mount() so deeply-nested components (e.g. host-style pages that don't
// take ctx as a prop) can grab it without a prop drill.

import { createContext, createElement, useContext, type ReactNode } from "react";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";

const AppletCtxContext = createContext<AppletCtx | null>(null);

export function AppletCtxProvider(props: {
  value: AppletCtx;
  children?: ReactNode;
}) {
  return createElement(
    AppletCtxContext.Provider,
    { value: props.value },
    props.children,
  );
}

export function useAppletCtx(): AppletCtx {
  const ctx = useContext(AppletCtxContext);
  if (!ctx) {
    throw new Error("useAppletCtx: AppletCtxProvider missing in tree");
  }
  return ctx;
}

export function useMaybeAppletCtx(): AppletCtx | null {
  return useContext(AppletCtxContext);
}

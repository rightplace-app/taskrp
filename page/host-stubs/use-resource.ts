// Bundle-local replacement for the host's `useResource(resourceId)`.
// Calls the host's `cmd_get_resource` Tauri command directly — same path
// the original host `useResource.ts` uses. `resource.*` CallRegistry
// primitives were burned 2026-05-08 (Pass B), so going through
// `cmd_method_invoke_devtool` with `name: "resource.get"` rejects.
//
// Refetches when the host emits `resource-updated` for this id.

import { useEffect, useRef, useState } from "react";
// The shared shim answers `cmd_get_resource` in a browser tab too.
import { frameCtx } from "./frame-ctx.js";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";

export interface ResourceRow {
  id: string;
  projectId: string;
  name: string;
  resourceType: string;
  configJson: string;
}

/** The row shape the ported pages name `Resource`. */
export type Resource = ResourceRow;

export interface UseResourceResult {
  resource: ResourceRow | null;
  loading: boolean;
  /** Reason the last `cmd_get_resource` failed, or null when it succeeded. */
  error: string | null;
  refetch: () => void;
}

/**
 * Supports BOTH call shapes so a ported page that uses the host's original
 * single-arg `useResource(resourceId)` keeps working when aliased onto this
 * stub:
 *   - `useResource(ctx, resourceId)` — canonical; `ctx` enables the
 *     `resource-updated` live-refetch listener.
 *   - `useResource(resourceId)` — host-style; no live listener, but the
 *     resource still loads. (Before this, a single-arg call landed
 *     `resourceId` in the `ctx` slot with `resourceId === undefined`, so the
 *     fetch was skipped and `resource` stayed null forever — the page hung on
 *     "Loading applet…".)
 */
export function useResource(
  ctxOrResourceId: AppletCtx | string | null | undefined,
  maybeResourceId?: string | null,
): UseResourceResult {
  const ctxFirst = !(typeof ctxOrResourceId === "string" || ctxOrResourceId == null);
  const ctx = ctxFirst ? (ctxOrResourceId as AppletCtx) : null;
  const resourceId = ctxFirst ? maybeResourceId : (ctxOrResourceId as string | null | undefined);

  const [resource, setResource] = useState<ResourceRow | null>(null);
  const [loading, setLoading] = useState<boolean>(!!resourceId);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const loadGenerationRef = useRef(0);

  useEffect(() => {
    const generation = ++loadGenerationRef.current;
    if (!resourceId) {
      setResource(null);
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    let settled = false;
    const startedAt = performance.now();
    ctx?.renderDiagnostics?.record("resource", "load", "start");
    setLoading(true);
    setError(null);
    ((ctx ?? frameCtx())?.sdk.resources?.get(resourceId) as Promise<ResourceRow | null>)
      .then((row) => {
        if (cancelled || loadGenerationRef.current !== generation) return;
        settled = true;
        ctx?.renderDiagnostics?.record("resource", "load", "end", {
          durationMs: performance.now() - startedAt,
          count: row ? 1 : 0,
        });
        setResource(row ?? null);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled || loadGenerationRef.current !== generation) return;
        settled = true;
        ctx?.renderDiagnostics?.record("resource", "load", "error", {
          durationMs: performance.now() - startedAt,
          errorCode: "APPLET_RESOURCE_LOAD_FAILED",
        });
        console.error("[useResource] cmd_get_resource failed", { resourceId, err });
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
      if (!settled) {
        ctx?.renderDiagnostics?.record("resource", "load", "cancel", {
          durationMs: performance.now() - startedAt,
        });
      }
    };
  }, [ctx, resourceId, tick]);

  // Listen for `resource-updated` events scoped to this id and refetch.
  useEffect(() => {
    if (!resourceId || !ctx) return;
    const events = ctx.sdk.events;
    if (!events?.listen) return;
    let unlisten: (() => void) | undefined;
    events
      .listen("resource-updated", (ev) => {
        const payload = (ev as {
          payload?: {
            resourceId?: string;
            changeType?: "meta" | "content" | "created" | "deleted";
          } | null;
        } | null)?.payload;
        if (payload?.resourceId !== resourceId) return;
        if (payload.changeType === "deleted") {
          loadGenerationRef.current += 1;
          setResource(null);
          setLoading(false);
          setError(null);
          return;
        }
        setTick((n) => n + 1);
      })
      .then((fn: () => void) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      try {
        unlisten?.();
      } catch {
        /* noop */
      }
    };
  }, [ctx, resourceId]);

  return {
    resource,
    loading,
    error,
    refetch: () => setTick((n) => n + 1),
  };
}

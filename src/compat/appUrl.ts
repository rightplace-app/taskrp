// ── App URL System ──────────────────────────────────────────────────
//
// Formalized URI scheme: rightplace://app/<path>[?query-params]
// Maps 1:1 to ROUTE_TABLE patterns in routeMap.ts.

const APP_SCHEME = "rightplace://app";

// ── Types ───────────────────────────────────────────────────────────

export type AppUrlTarget =
  | { type: "app"; path: string; params: Record<string, string> }
  | { type: "external"; url: string };

// ── Parser ──────────────────────────────────────────────────────────

/** Parse a URI string into a structured navigation target. */
export function parseAppUrl(uri: string): AppUrlTarget {
  if (uri.startsWith(APP_SCHEME)) {
    const rest = uri.slice(APP_SCHEME.length); // e.g. "/resource/abc?filter=x"
    const qIdx = rest.indexOf("?");
    const path = qIdx >= 0 ? rest.slice(0, qIdx) : rest;
    const params: Record<string, string> = {};
    if (qIdx >= 0) {
      const sp = new URLSearchParams(rest.slice(qIdx + 1));
      sp.forEach((v, k) => { params[k] = v; });
    }
    return { type: "app", path: path || "/", params };
  }
  return { type: "external", url: uri };
}

// ── Builder ─────────────────────────────────────────────────────────

/** Build a `rightplace://app/...` URI from a path and optional query params. */
export function buildAppUrl(path: string, params?: Record<string, string>): string {
  let url = `${APP_SCHEME}${path}`;
  if (params && Object.keys(params).length > 0) {
    const sp = new URLSearchParams(params);
    url += `?${sp.toString()}`;
  }
  return url;
}

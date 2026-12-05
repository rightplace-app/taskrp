import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { convertFileSrc } from "@tauri-apps/api/core";
import { isAppletBrowserMode } from "@rightplace/applet-host-compat/host-invoke";
import { md5hex } from "@/lib/emailUtils";
import { getAvatarStyle, senderInitials } from "@/lib/emailUtils";

interface AvatarResult {
  exists: boolean;
  path: string | null;
  cached: boolean;
}

interface CachedEntry {
  exists: boolean;
  assetUrl: string | null;
}

// Always fetch a high-resolution gravatar and let CSS scale it down — the
// on-disk cache is keyed by email hash only (not size), so the first consumer's
// size would otherwise win. A big source keeps every avatar crisp on retina.
const GRAVATAR_FETCH_PX = 256;

// Module-level session cache — avoids repeated IPC for same hash
const memCache = new Map<string, CachedEntry>();
// Inflight dedup — prevents parallel fetches for same hash
const inflight = new Map<string, Promise<CachedEntry>>();

async function fetchAvatar(emailHash: string, size: number): Promise<CachedEntry> {
  const cached = memCache.get(emailHash);
  if (cached) return cached;

  const existing = inflight.get(emailHash);
  if (existing) return existing;

  // A browser tab has no Core avatar cache; show initials there.
  if (isAppletBrowserMode()) {
    const entry: CachedEntry = { exists: false, assetUrl: null };
    memCache.set(emailHash, entry);
    return entry;
  }

  const promise = (async () => {
    try {
      const result = await invoke<AvatarResult>("cmd_fetch_gravatar", {
        emailHash,
        size,
      });
      const entry: CachedEntry = {
        exists: result.exists,
        assetUrl: result.path ? convertFileSrc(result.path) : null,
      };
      memCache.set(emailHash, entry);
      return entry;
    } finally {
      inflight.delete(emailHash);
    }
  })();

  inflight.set(emailHash, promise);
  return promise;
}

interface CachedAvatarProps {
  email: string | null;
  name: string | null;
  size?: number;
  className?: string;
  /** Avatar outline. "circle" (default) or "square" (rounded corners). */
  shape?: "circle" | "square";
}

export function CachedAvatar({ email, name, size = 24, className, shape = "circle" }: CachedAvatarProps) {
  const [entry, setEntry] = useState<CachedEntry | null>(() => {
    if (!email) return null;
    const hash = md5hex(email.trim().toLowerCase());
    return memCache.get(hash) ?? null;
  });

  useEffect(() => {
    if (!email) {
      setEntry(null);
      return;
    }
    const hash = md5hex(email.trim().toLowerCase());
    const cached = memCache.get(hash);
    if (cached) {
      setEntry(cached);
      return;
    }
    let cancelled = false;
    fetchAvatar(hash, GRAVATAR_FETCH_PX).then((e) => {
      if (!cancelled) setEntry(e);
    });
    return () => { cancelled = true; };
  }, [email]);

  const initials = senderInitials(name, email);
  const style = getAvatarStyle(email);
  const radius = shape === "square" ? "rounded-md" : "rounded-full";

  if (entry?.assetUrl) {
    return (
      <img
        src={entry.assetUrl}
        alt={initials}
        className={`comp-cached-avatar shrink-0 ${radius} object-cover ${className ?? ""}`}
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <div
      className={`comp-cached-avatar comp-cached-avatar--initials shrink-0 ${radius} flex items-center justify-center font-medium select-none ${className ?? ""}`}
      style={{ ...style, width: size, height: size, fontSize: size * 0.42 }}
    >
      {initials}
    </div>
  );
}

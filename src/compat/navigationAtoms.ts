import { atom, useSetAtom } from "jotai";
import { useRef, useEffect, useCallback, type RefCallback } from "react";

// ── Sidebar View Mode (in-memory stub — host owns real persistence) ────────────
// The stage bundle doesn't own sidebar view state; the host's sidebar drives it.
// We keep a plain in-memory atom so any StagesPage code that writes it compiles.
export type ViewMode = "projects" | "emails" | "flow" | "stages" | "messages" | "robinpath" | "deepdive";
export const sidebarViewModeAtom = atom<ViewMode>("projects");

// ── Onboarding Active Tracking ────────────────────────────────────────────────
// Visibility-aware: only counts when the calling component's DOM element is
// actually visible (not hidden via `display: none`). Uses IntersectionObserver
// so hidden-but-mounted sidebar views don't keep the count elevated.
export const onboardingActiveCountAtom = atom(0);

/** Attach a ref to the onboarding component's root element. The backdrop video
 *  plays only while at least one onboarding element is visible on screen.
 *
 *  Uses a callback ref so the IntersectionObserver is re-attached whenever the
 *  underlying DOM element changes (e.g. branch switches in EmptyState, or
 *  portal-based rendering in PaneContent). */
export function useOnboardingActive(): RefCallback<HTMLDivElement> {
  const setCount = useSetAtom(onboardingActiveCountAtom);
  const visibleRef = useRef(false);
  const observerRef = useRef<IntersectionObserver | null>(null);

  const ref = useCallback((el: HTMLDivElement | null) => {
    // Tear down previous observer
    observerRef.current?.disconnect();

    if (!el) {
      if (visibleRef.current) {
        visibleRef.current = false;
        setCount((c) => c - 1);
      }
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        const nowVisible = entry.isIntersecting;
        if (nowVisible && !visibleRef.current) {
          visibleRef.current = true;
          setCount((c) => c + 1);
        } else if (!nowVisible && visibleRef.current) {
          visibleRef.current = false;
          setCount((c) => c - 1);
        }
      },
      { threshold: 0 },
    );
    observer.observe(el);
    observerRef.current = observer;
  }, [setCount]);

  return ref;
}

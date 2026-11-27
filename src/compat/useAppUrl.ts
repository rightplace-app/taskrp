import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useSetAtom } from "jotai";
import { hostOpenUrl } from "@rightplace/applet-host-compat/host-invoke";
import { parseAppUrl, buildAppUrl } from "@/lib/appUrl";
import { usePaneActions } from "./usePaneActions";
import {
  selectedAccountIdAtom,
  selectedMailboxIdAtom,
  selectedThreadIdAtom,
  messagesSubViewAtom,
} from "@/stores/emailAtoms";

/** Single-view routes that use react-router navigate instead of openTab */
const SINGLE_VIEW_PREFIXES = ["/messages", "/settings", "/deep-dive"];

/**
 * Hook for building and navigating App URLs.
 *
 * - `rightplace://app/...` → opens a tab or navigates to a single-view page
 * - `https://...` or other external URLs → opens in default browser
 *
 * Query params are supported for deep-linking:
 * - `/messages?mailboxId=X&threadId=Y` → sets email atoms, navigates to messages
 */
export function useAppUrl() {
  const { openTab } = usePaneActions();
  const routerNavigate = useNavigate();
  const setSelectedAccountId = useSetAtom(selectedAccountIdAtom);
  const setSelectedMailboxId = useSetAtom(selectedMailboxIdAtom);
  const setSelectedThreadId = useSetAtom(selectedThreadIdAtom);
  const setMessagesSubView = useSetAtom(messagesSubViewAtom);

  const navigate = useCallback(
    (uri: string) => {
      const target = parseAppUrl(uri);
      if (target.type !== "app") {
        void hostOpenUrl(target.url);
        return;
      }

      const { path, params } = target;

      // ── /messages deep-link: set email selection atoms ──
      if (path === "/messages" || path.startsWith("/messages/")) {
        // Ensure the email list+viewer renders (not the project email view)
        setMessagesSubView("accounts");
        // Set selection atoms — order matters: set threadId last so
        // intermediate persistence writes don't lose it.
        if (params.accountId) setSelectedAccountId(Number(params.accountId));
        if (params.mailboxId) setSelectedMailboxId(Number(params.mailboxId));
        if (params.threadId) setSelectedThreadId(Number(params.threadId));
      }

      // Single-view routes use react-router navigate
      if (SINGLE_VIEW_PREFIXES.some((p) => path === p || path.startsWith(p + "/"))) {
        routerNavigate(path);
        return;
      }

      // Pane tab routes use openTab
      openTab(path, { origin: "core/applink" });
    },
    [openTab, routerNavigate, setSelectedAccountId, setSelectedMailboxId, setSelectedThreadId, setMessagesSubView],
  );

  return { build: buildAppUrl, navigate };
}

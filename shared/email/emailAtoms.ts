import { atom } from "jotai";

// Bundle-local synchronous KV shim. Replaces the host's `uiStore` (removed
// from shared/) — atoms here need sync reads at module init. localStorage
// is available in the bundle iframe and persists across reloads.
const uiStore = {
  get(ns: string, key: string): string | null {
    try { return localStorage.getItem(`${ns}:${key}`); } catch { return null; }
  },
  set(ns: string, key: string, value: string): void {
    try { localStorage.setItem(`${ns}:${key}`, value); } catch { /* noop */ }
  },
  remove(ns: string, key: string): void {
    try { localStorage.removeItem(`${ns}:${key}`); } catch { /* noop */ }
  },
};

// ── Selection Persistence ─────────────────────────────────────────

const LAST_SELECTION_KEY = "rp:email:lastSelection";

interface LastEmailSelection {
  accountId: number | null;
  mailboxId: number | null;
  threadId: number | null;
}

function readLastSelection(): LastEmailSelection {
  try {
    const raw = uiStore.get("app_prefs", LAST_SELECTION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        accountId: typeof parsed.accountId === "number" ? parsed.accountId : null,
        mailboxId: typeof parsed.mailboxId === "number" ? parsed.mailboxId : null,
        threadId: typeof parsed.threadId === "number" ? parsed.threadId : null,
      };
    }
  } catch {}
  return { accountId: null, mailboxId: null, threadId: null };
}

export { readLastSelection };

function persistSelection(partial: Partial<LastEmailSelection>) {
  const current = readLastSelection();
  uiStore.set("app_prefs", LAST_SELECTION_KEY, JSON.stringify({ ...current, ...partial }));
}

// ── Selection Atoms ────────────────────────────────────────────────

/** Currently selected account ID (persisted) */
const _selectedAccountIdBase = atom<number | null>(readLastSelection().accountId);
export const selectedAccountIdAtom = atom(
  (get) => get(_selectedAccountIdBase),
  (_get, set, value: number | null) => {
    set(_selectedAccountIdBase, value);
    persistSelection({ accountId: value, mailboxId: null, threadId: null });
  }
);

/** Currently selected mailbox ID (persisted) */
const _selectedMailboxIdBase = atom<number | null>(readLastSelection().mailboxId);
export const selectedMailboxIdAtom = atom(
  (get) => get(_selectedMailboxIdBase),
  (_get, set, value: number | null) => {
    set(_selectedMailboxIdBase, value);
    persistSelection({ mailboxId: value, threadId: null });
  }
);

/** Currently selected message ID */
export const selectedMessageIdAtom = atom<number | null>(null);

/** Currently selected thread ID (persisted) */
const _selectedThreadIdBase = atom<number | null>(readLastSelection().threadId);
export const selectedThreadIdAtom = atom(
  (get) => get(_selectedThreadIdBase),
  (_get, set, value: number | null) => {
    set(_selectedThreadIdBase, value);
    persistSelection({ threadId: value });
  }
);

/** Multiple selected message IDs (for bulk operations) */
export const selectedMessageIdsAtom = atom<Set<number>>(new Set<number>());

// ── UI Atoms ───────────────────────────────────────────────────────

/** Whether the compose dialog is open */
export const composeOpenAtom = atom(false);

/** Compose mode: "new", "reply", "replyAll", "forward" */
export const composeModeAtom = atom<"new" | "reply" | "replyAll" | "forward">(
  "new"
);

/** ID of the message being replied to / forwarded */
export const composeReplyToIdAtom = atom<number | null>(null);

/** Current search query */
export const searchQueryAtom = atom("");

/** List filter: show all threads or only unread */
export const emailListFilterAtom = atom<"all" | "unread">("all");

/** Thread conversation view mode */
export const emailViewModeAtom = atom<"list" | "calendar">("list");

/** People filter — empty set = show all; otherwise only messages involving these addresses */
export const emailPeopleFilterAtom = atom<Set<string>>(new Set<string>());

/** Calendar view — persisted split height (top panel) */
const CAL_HEIGHT_KEY = "rp:emailCalendarHeight";
const _calHeightBase = atom<number>(
  (() => {
    const v = uiStore.get("app_prefs", CAL_HEIGHT_KEY);
    const n = Number(v);
    return Number.isFinite(n) && n >= 100 ? n : 280;
  })()
);
export const emailCalendarHeightAtom = atom(
  (get) => get(_calHeightBase),
  (_get, set, value: number) => {
    uiStore.set("app_prefs", CAL_HEIGHT_KEY, String(value));
    set(_calHeightBase, value);
  }
);

/** Calendar view — body position: "bottom" (default) or "top" */
const CAL_BODY_POS_KEY = "rp:emailCalendarBodyPos";
const _calBodyPosBase = atom<"top" | "bottom">(
  (uiStore.get("app_prefs", CAL_BODY_POS_KEY) === "top" ? "top" : "bottom") as "top" | "bottom"
);
export const emailCalendarBodyPosAtom = atom(
  (get) => get(_calBodyPosBase),
  (_get, set, value: "top" | "bottom") => {
    uiStore.set("app_prefs", CAL_BODY_POS_KEY, value);
    set(_calBodyPosBase, value);
  }
);

/** Active content tab in the email viewer: body, attachment, or code */
export type EmailContentTab = "body" | "attachment" | "code";
export const emailContentTabAtom = atom<EmailContentTab>("body");

/** Whether search is active */
export const searchActiveAtom = atom(false);

/** Reading pane position: right, bottom, or hidden */
export const readingPaneAtom = atom<"right" | "bottom" | "hidden">("right");

/** Whether the add-account modal is open */
export const addAccountOpenAtom = atom(false);

// ── Sync Status Atoms ──────────────────────────────────────────────

/** Per-account sync progress (keyed by account_id) */
export const syncProgressAtom = atom<
  Record<
    string,
    {
      accountId: number;
      mailboxId: number;
      phase: string;
      total: number;
      fetched: number;
      percent: number;
    }
  >
>({});

/** Per-account connection status */
export const connectionStatusAtom = atom<
  Record<number, "disconnected" | "connecting" | "connected" | string>
>({});

/** Transient status shown in the messages footer (thread loading, etc.) */
export const emailFooterStatusAtom = atom<string | null>(null);

/** Per-mailbox IDLE status */
export const idleStatusAtom = atom<
  Record<string, "inactive" | "watching" | "polling" | string>
>({});

// ── Layout Persistence ──────────────────────────────────────────────

const EMAILLIST_WIDTH_KEY = "rp:emailListWidth";

const _emailListWidthBase = atom<number>(
  (() => {
    const v = uiStore.get("app_prefs", EMAILLIST_WIDTH_KEY);
    const n = Number(v);
    return Number.isFinite(n) && n >= 260 ? n : 340;
  })()
);
export const emailListWidthAtom = atom(
  (get) => get(_emailListWidthBase),
  (_get, set, value: number) => {
    uiStore.set("app_prefs", EMAILLIST_WIDTH_KEY, String(value));
    set(_emailListWidthBase, value);
  }
);

// ── Messages Sub-View ─────────────────────────────────────────────

export type MessagesSubView = "accounts" | "inboxes" | "projects";

const SUB_VIEW_KEY = "rp:messages-subView";
const _subViewBase = atom<MessagesSubView>(
  (() => {
    const v = uiStore.get("app_prefs", SUB_VIEW_KEY);
    if (v === "inboxes" || v === "projects") return v;
    return "accounts";
  })()
);
export const messagesSubViewAtom = atom(
  (get) => get(_subViewBase),
  (_get, set, value: MessagesSubView) => {
    uiStore.set("app_prefs", SUB_VIEW_KEY, value);
    set(_subViewBase, value);
  }
);

// ── Project Email ────────────────────────────────────────────────

export interface ProjectEmailFilters {
  keywords?: string[];
  senders?: string[];
  recipients?: string[];
  dateFrom?: string | null;
  dateTo?: string | null;
  hasAttachment?: boolean;
}

export interface ProjectEmailConfig {
  mailboxIds: number[];
  filters: ProjectEmailFilters;
}

/** Currently active project email resource ID (persisted) */
const ACTIVE_PE_KEY = "rp:email:activeProjectEmail";
const _activeProjectEmailIdBase = atom<string | null>(
  uiStore.get("app_prefs", ACTIVE_PE_KEY) || null
);
export const activeProjectEmailIdAtom = atom(
  (get) => get(_activeProjectEmailIdBase),
  (_get, set, value: string | null) => {
    if (value) {
      uiStore.set("app_prefs", ACTIVE_PE_KEY, value);
    } else {
      uiStore.remove("app_prefs", ACTIVE_PE_KEY);
    }
    set(_activeProjectEmailIdBase, value);
  }
);

/** Whether the project email editor is open (create or edit mode) */
export const projectEmailEditingAtom = atom<boolean>(false);

/** Bump to trigger sidebar project email list refresh */
export const projectEmailRefreshAtom = atom(0);

/** Shared thread list for project email views — written by search, read by list, updated by viewer */
export const projectEmailThreadsAtom = atom<import("@/stores/emailStore").Thread[]>([]);

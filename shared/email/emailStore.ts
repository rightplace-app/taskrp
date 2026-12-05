import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { callEmailMethod } from "./callEmailMethod";

// ── Types ──────────────────────────────────────────────────────────

export interface Account {
  id: number;
  email: string;
  displayName: string | null;
  provider: string;
  authMethod: string;
  isActive: boolean;
  authStatus: string;
  createdAt: string;
  updatedAt: string;
}

export interface Mailbox {
  id: number;
  accountId: number;
  name: string;
  path: string;
  delimiter: string;
  role: string | null;
  totalMessages: number;
  unseenCount: number;
  uidvalidity: number | null;
  lastUid: number | null;
  modseq: number | null;
  isSubscribed: boolean;
  serverMailboxId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: number;
  accountId: number;
  threadId: number | null;
  messageId: string | null;
  inReplyTo: string | null;
  references: string | null;
  subject: string | null;
  fromAddress: string | null;
  fromName: string | null;
  toAddresses: string | null;
  ccAddresses: string | null;
  bccAddresses: string | null;
  replyTo: string | null;
  date: string | null;
  snippet: string | null;
  hasAttachments: boolean;
  bodyFetched: boolean;
  isSeen: boolean;
  headerHash: string | null;
  rawSize: number | null;
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  createdAt: string;
  updatedAt: string;
  category: string | null;
  categorySource: string | null;
}

export interface Thread {
  id: number;
  mailboxId: number;
  subject: string;
  msgCount: number;
  latestDate: string;
  snippet: string | null;
  hasUnread: boolean;
  isFlagged: boolean;
  fromName: string | null;
  fromAddress: string | null;
  snippetStale: boolean;
  hasAttachments: boolean;
}

export interface ThreadListPage {
  threads: Thread[];
  nextCursor: string | null;
}

export interface Draft {
  id: number;
  accountId: number;
  identityId: number | null;
  inReplyToMessageId: number | null;
  subject: string | null;
  toAddresses: string | null;
  ccAddresses: string | null;
  bccAddresses: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  isReply: boolean;
  isForward: boolean;
  imapUid: number | null;
  imapMailboxId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Contact {
  id: number;
  accountId: number;
  email: string;
  name: string | null;
  frequency: number;
  lastSeen: string | null;
  origin: string | null;
  isBlocked: boolean;
  createdAt: string;
}

export interface Tag {
  id: number;
  accountId: number;
  name: string;
  color: string | null;
  createdAt: string;
}

export interface Attachment {
  id: number;
  messageId: number;
  filename: string | null;
  mimeType: string;
  size: number;
  contentId: string | null;
  isInline: boolean;
  blobSha256: string | null;
  createdAt: string;
}

export interface AttachmentPart {
  partSpec: string;
  filename: string | null;
  mimeType: string;
  contentId: string | null;
  size: number;
  isInline: boolean;
  downloaded: boolean;
  attachmentId: number | null;
  offlinePinned: boolean;
}

export interface MessageBody {
  messageId: number;
  bodyText: string | null;
  bodyHtml: string | null;
  rawHeaders: string | null;
}

export interface EmailView {
  id: number;
  name: string;
  filterJson: string | null;
  sortJson: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AddAccountInput {
  email: string;
  displayName?: string;
  provider: string;
  authMethod: string;
  imapHost: string;
  imapPort: number;
  imapSecurity: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: string;
  username: string;
  password: string;
}

export interface SendEmailInput {
  accountId: number;
  identityId?: number;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyText?: string;
  bodyHtml?: string;
  inReplyTo?: number;
  attachmentIds?: number[];
}

// ── Store ──────────────────────────────────────────────────────────

interface EmailStore {
  // State
  dbOpen: boolean;
  accounts: Account[];
  mailboxes: Record<number, Mailbox[]>; // accountId → mailboxes
  messages: Record<number, Message[]>; // mailboxId → messages
  threads: Record<number, Thread[]>; // mailboxId → threads
  threadNextCursor: Record<number, string | null>;
  loading: Record<string, boolean>;

  // Database
  openDb: (dbKey: string) => Promise<void>;
  closeDb: () => Promise<void>;

  // Accounts
  addAccount: (input: AddAccountInput) => Promise<Account>;
  removeAccount: (accountId: number) => Promise<void>;
  purgeAccount: (accountId: number) => Promise<{ rows_deleted: number }>;
  loadAccounts: () => Promise<void>;

  // Mailboxes
  loadMailboxes: (accountId: number) => Promise<void>;
  syncMailboxList: (accountId: number) => Promise<void>;

  // Messages
  loadMessages: (mailboxId: number, limit?: number, offset?: number) => Promise<void>;
  getMessage: (messageId: number) => Promise<Message | null>;
  fetchBody: (messageId: number, mailboxId: number, uid: number) => Promise<Message>;
  setFlags: (messageIds: number[], mailboxId: number, flags: { isSeen?: boolean; isFlagged?: boolean }) => Promise<void>;
  moveMessages: (messageIds: number[], fromMailboxId: number, toMailboxId: number) => Promise<void>;
  deleteMessages: (messageIds: number[], mailboxId: number) => Promise<void>;
  getMessageBody: (messageId: number) => Promise<MessageBody | null>;
  getAttachments: (messageId: number) => Promise<Attachment[]>;
  listAttachmentParts: (messageId: number) => Promise<AttachmentPart[]>;
  saveAttachmentToDisk: (attachmentId: number, destPath: string) => Promise<void>;
  searchMessages: (accountId: number, query: string, mailboxId?: number) => Promise<Message[]>;

  // Threads
  loadThreads: (mailboxId: number, limit?: number, cursor?: string) => Promise<void>;
  loadMoreThreads: (mailboxId: number, limit?: number) => Promise<void>;
  searchProjectEmail: (params: {
    mailboxIds: number[];
    keywords?: string[];
    senders?: string[];
    recipients?: string[];
    dateFrom?: string | null;
    dateTo?: string | null;
    hasAttachment?: boolean;
    limit?: number;
    offset?: number;
  }) => Promise<Thread[]>;

  // Sync
  startSync: (accountId: number) => Promise<void>;
  stopSync: (accountId: number) => Promise<void>;

  // Send
  sendEmail: (input: SendEmailInput) => Promise<void>;
  saveDraft: (input: any) => Promise<Draft>;
  loadDrafts: (accountId: number) => Promise<Draft[]>;
  deleteDraft: (draftId: number) => Promise<void>;

  // Services
  startServices: () => Promise<void>;

  // Contacts & Tags
  loadContacts: (accountId: number, query?: string) => Promise<Contact[]>;
  loadTags: (accountId: number) => Promise<Tag[]>;

  // Views
  loadViews: () => Promise<EmailView[]>;
  saveView: (name: string, filterJson?: string, sortJson?: string) => Promise<EmailView>;
  deleteView: (viewId: number) => Promise<void>;

  // Internal
  _setLoading: (key: string, loading: boolean) => void;
}

let _loadAccountsPromise: Promise<void> | null = null;

// Dedup map: coalesce rapid loadThreads calls for the same mailbox into one request
const _threadInflight = new Map<string, Promise<ThreadListPage>>();

export const useEmailStore = create<EmailStore>((set, get) => ({
  dbOpen: false,
  accounts: [],
  mailboxes: {},
  messages: {},
  threads: {},
  threadNextCursor: {},
  loading: {},

  // ── Database ─────────────────────────────────────────────────────

  openDb: async (dbKey) => {
    await invoke("email_open_db", { dbKey });
    set({ dbOpen: true });
  },

  closeDb: async () => {
    await invoke("email_close_db");
    set({ dbOpen: false, accounts: [], mailboxes: {}, messages: {}, threads: {}, threadNextCursor: {} });
  },

  // ── Accounts ─────────────────────────────────────────────────────

  addAccount: async (input) => {
    const account = await invoke<Account>("email_add_account", { input });
    // Re-adding an existing address adopts the row backend-side; replace
    // the entry instead of appending a duplicate.
    set((s) => ({
      accounts: s.accounts.some((a) => a.id === account.id)
        ? s.accounts.map((a) => (a.id === account.id ? account : a))
        : [...s.accounts, account],
    }));
    return account;
  },

  removeAccount: async (accountId) => {
    await invoke("email_remove_account", { accountId });
    set((s) => ({
      accounts: s.accounts.filter((a) => a.id !== accountId),
      mailboxes: Object.fromEntries(
        Object.entries(s.mailboxes).filter(([k]) => Number(k) !== accountId)
      ),
    }));
  },

  purgeAccount: async (accountId) => {
    const result = await invoke<{ rows_deleted: number }>("email_purge_account", { accountId });
    // Clear cached mailboxes/messages for this account
    set((s) => ({
      mailboxes: Object.fromEntries(
        Object.entries(s.mailboxes).filter(([k]) => Number(k) !== accountId)
      ),
      messages: {},
    }));
    return result;
  },

  loadAccounts: async () => {
    if (_loadAccountsPromise) return _loadAccountsPromise;
    get()._setLoading("accounts", true);
    _loadAccountsPromise = callEmailMethod("listAccounts", {})
      .then((accounts) => { set({ accounts }); })
      .finally(() => {
        get()._setLoading("accounts", false);
        _loadAccountsPromise = null;
      });
    return _loadAccountsPromise;
  },

  // ── Mailboxes ────────────────────────────────────────────────────

  loadMailboxes: async (accountId) => {
    get()._setLoading(`mailboxes_${accountId}`, true);
    try {
      const list = await callEmailMethod("listMailboxes", { accountId });
      set((s) => ({ mailboxes: { ...s.mailboxes, [accountId]: list } }));
    } finally {
      get()._setLoading(`mailboxes_${accountId}`, false);
    }
  },

  syncMailboxList: async (accountId) => {
    get()._setLoading(`sync_mailboxes_${accountId}`, true);
    try {
      const list = await invoke<Mailbox[]>("email_sync_mailbox_list", { accountId });
      set((s) => ({ mailboxes: { ...s.mailboxes, [accountId]: list } }));
    } finally {
      get()._setLoading(`sync_mailboxes_${accountId}`, false);
    }
  },

  // ── Messages ─────────────────────────────────────────────────────

  loadMessages: async (mailboxId, limit = 50, offset = 0) => {
    get()._setLoading(`messages_${mailboxId}`, true);
    try {
      const list = await callEmailMethod("listMessages", { mailboxId, limit, offset });
      set((s) => ({
        messages: offset > 0
          ? { ...s.messages, [mailboxId]: [...(s.messages[mailboxId] || []), ...list] }
          // Fresh load: evict other mailbox data to prevent unbounded growth
          : { [mailboxId]: list },
      }));
    } finally {
      get()._setLoading(`messages_${mailboxId}`, false);
    }
  },

  getMessage: async (messageId) => {
    return callEmailMethod("get", { messageId });
  },

  fetchBody: async (messageId, mailboxId, uid) => {
    return invoke<Message>("email_fetch_body", { messageId, mailboxId, uid });
  },

  setFlags: async (messageIds, mailboxId, flags) => {
    await invoke("email_set_flags", {
      input: { messageIds, mailboxId, isSeen: flags.isSeen, isFlagged: flags.isFlagged },
    });
  },

  moveMessages: async (messageIds, fromMailboxId, toMailboxId) => {
    await invoke("email_move_messages", {
      input: { messageIds, fromMailboxId, toMailboxId },
    });
  },

  deleteMessages: async (messageIds, mailboxId) => {
    await invoke("email_delete_messages", { messageIds, mailboxId });
  },

  getMessageBody: async (messageId) => {
    return callEmailMethod("getBody", { messageId });
  },

  getAttachments: async (messageId) => {
    return callEmailMethod("getAttachments", { messageId });
  },

  listAttachmentParts: async (messageId) => {
    return callEmailMethod("listAttachmentParts", { messageId });
  },

  saveAttachmentToDisk: async (attachmentId, destPath) => {
    await invoke("email_save_attachment_to_disk", { attachmentId, destPath });
  },

  searchMessages: async (accountId, query, mailboxId) => {
    return callEmailMethod("search", { accountId, query, mailboxId });
  },

  // ── Threads ──────────────────────────────────────────────────────

  loadThreads: async (mailboxId, limit = 50, cursor) => {
    const key = `${mailboxId}:${limit}:${cursor ?? "head"}`;
    const inflight = _threadInflight.get(key);
    if (inflight) { await inflight; return; }

    const params: { mailboxId: number; limit: number; cursor?: string } = { mailboxId, limit };
    if (cursor) params.cursor = cursor;
    const promise = callEmailMethod("list", params)
      .finally(() => _threadInflight.delete(key));
    _threadInflight.set(key, promise);
    const page = await promise;
    set((s) => {
      if (!cursor) {
        return {
          threads: { ...s.threads, [mailboxId]: page.threads },
          threadNextCursor: { ...s.threadNextCursor, [mailboxId]: page.nextCursor },
        };
      }

      const existing = s.threads[mailboxId] || [];
      const existingIds = new Set(existing.map((thread) => thread.id));
      const appended = page.threads.filter((thread) => !existingIds.has(thread.id));
      return {
        threads: { ...s.threads, [mailboxId]: appended.length ? [...existing, ...appended] : existing },
        threadNextCursor: { ...s.threadNextCursor, [mailboxId]: page.nextCursor },
      };
    });
  },

  loadMoreThreads: async (mailboxId, limit = 50) => {
    const cursor = get().threadNextCursor[mailboxId];
    if (!cursor) return;
    await get().loadThreads(mailboxId, limit, cursor);
  },

  searchProjectEmail: async (params) => {
    const threads = await invoke<Thread[]>("email_search_project_email", { params });
    return threads;
  },

  // ── Sync ─────────────────────────────────────────────────────────

  startSync: async (accountId) => {
    await invoke("email_start_sync", { accountId });
  },

  stopSync: async (accountId) => {
    await invoke("email_stop_sync", { accountId });
  },

  // ── Send ─────────────────────────────────────────────────────────

  sendEmail: async (input) => {
    await invoke("email_send", { input });
  },

  saveDraft: async (input) => {
    return invoke<Draft>("email_save_draft", { input });
  },

  loadDrafts: async (accountId) => {
    return callEmailMethod("listDrafts", { accountId });
  },

  deleteDraft: async (draftId) => {
    await invoke("email_delete_draft", { draftId });
  },

  // ── Services ─────────────────────────────────────────────────────

  startServices: async () => {
    await invoke("email_start_services");
  },

  // ── Contacts & Tags ──────────────────────────────────────────────

  loadContacts: async (accountId, query) => {
    return callEmailMethod("listContacts", { accountId, query });
  },

  loadTags: async (accountId) => {
    return callEmailMethod("listTags", { accountId });
  },

  // ── Views ────────────────────────────────────────────────────────

  loadViews: async () => {
    return callEmailMethod("listViews", {});
  },

  saveView: async (name, filterJson, sortJson) => {
    return invoke<EmailView>("email_save_view", { name, filterJson, sortJson });
  },

  deleteView: async (viewId) => {
    await invoke("email_delete_view", { viewId });
  },

  // ── Internal ─────────────────────────────────────────────────────

  _setLoading: (key, loading) => {
    set((s) => ({ loading: { ...s.loading, [key]: loading } }));
  },
}));

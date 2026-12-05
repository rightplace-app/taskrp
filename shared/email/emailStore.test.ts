import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  hostInvoke: vi.fn(),
  tauriInvoke: vi.fn(),
}));

vi.mock("@rightplace/applet-host-compat/host-invoke", () => ({
  hostInvoke: mocks.hostInvoke,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.tauriInvoke,
}));

import { useEmailStore } from "./emailStore";
import { EmailSidecarUnavailableError } from "./callEmailMethod";

type MethodCall = {
  name: string;
  params: Record<string, unknown>;
};

function methodCalls(): MethodCall[] {
  return mocks.hostInvoke.mock.calls.map(([, args]) => {
    const request = args as {
      name: string;
      resourceId: string;
      paneId: null;
      params: Record<string, unknown>;
    };

    expect(request.resourceId).toBe("");
    expect(request.paneId).toBeNull();
    return { name: request.name, params: request.params };
  });
}

describe("email shared store canonical reads", () => {
  beforeEach(() => {
    mocks.hostInvoke.mockReset();
    mocks.tauriInvoke.mockReset();
    mocks.hostInvoke.mockImplementation((_command, args) => {
      const request = args as { name: string };
      return request.name === "@rightplace/email.list"
        ? Promise.resolve({ threads: [], nextCursor: null })
        : Promise.resolve([]);
    });
    mocks.tauriInvoke.mockResolvedValue([]);
    useEmailStore.setState({
      dbOpen: false,
      accounts: [],
      mailboxes: {},
      messages: {},
      threads: {},
      threadNextCursor: {},
      loading: {},
    });
  });

  it("bundle_store_uses_only_canonical_email_method_names", async () => {
    const store = useEmailStore.getState();

    await store.loadAccounts();
    await store.loadMailboxes(7);
    await store.loadMessages(8);
    await store.getMessage(9);
    await store.getMessageBody(9);
    await store.getAttachments(9);
    await store.searchMessages(7, "invoice", 8);
    await store.loadThreads(8);
    await store.loadDrafts(7);
    await store.loadContacts(7, "alice");
    await store.loadTags(7);
    await store.loadViews();

    expect(mocks.tauriInvoke).not.toHaveBeenCalled();
    expect(methodCalls()).toEqual([
      { name: "@rightplace/email.listAccounts", params: {} },
      { name: "@rightplace/email.listMailboxes", params: { accountId: 7 } },
      { name: "@rightplace/email.listMessages", params: { mailboxId: 8, limit: 50, offset: 0 } },
      { name: "@rightplace/email.get", params: { messageId: 9 } },
      { name: "@rightplace/email.getBody", params: { messageId: 9 } },
      { name: "@rightplace/email.getAttachments", params: { messageId: 9 } },
      { name: "@rightplace/email.search", params: { accountId: 7, query: "invoice", mailboxId: 8 } },
      { name: "@rightplace/email.list", params: { mailboxId: 8, limit: 50 } },
      { name: "@rightplace/email.listDrafts", params: { accountId: 7 } },
      { name: "@rightplace/email.listContacts", params: { accountId: 7, query: "alice" } },
      { name: "@rightplace/email.listTags", params: { accountId: 7 } },
      { name: "@rightplace/email.listViews", params: {} },
    ]);
  });

  it("propagates a clear sidecar-unavailable error from shared reads", async () => {
    mocks.hostInvoke.mockRejectedValueOnce({
      error: { code: "METHOD_NOT_FOUND", message: "unknown method: @rightplace/email.get" },
    });

    await expect(useEmailStore.getState().getMessage(9)).rejects.toMatchObject({
      name: "EmailSidecarUnavailableError",
      code: "EMAIL_SIDECAR_UNAVAILABLE",
      method: "get",
    } satisfies Partial<EmailSidecarUnavailableError>);
  });
});

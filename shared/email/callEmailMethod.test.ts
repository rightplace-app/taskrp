import { describe, expect, expectTypeOf, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  hostInvoke: vi.fn(),
}));

vi.mock("@rightplace/applet-host-compat/host-invoke", () => ({
  hostInvoke: mocks.hostInvoke,
}));

import {
  callEmailMethod,
  EmailSidecarUnavailableError,
  isEmailSidecarUnavailableError,
} from "./callEmailMethod";
import type { Account, Message } from "./emailStore";

describe("callEmailMethod", () => {
  it("infers the result from the canonical method name", async () => {
    mocks.hostInvoke.mockResolvedValue([]);

    expectTypeOf(callEmailMethod("listAccounts", {})).toEqualTypeOf<Promise<Account[]>>();
    expectTypeOf(callEmailMethod("get", { messageId: 9 })).toEqualTypeOf<Promise<Message | null>>();

    mocks.hostInvoke.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce(null);
    await expect(callEmailMethod("listAccounts", {})).resolves.toEqual([]);
    await expect(callEmailMethod("get", { messageId: 9 })).resolves.toBeNull();
    expect(mocks.hostInvoke).toHaveBeenNthCalledWith(1, "cmd_method_invoke_devtool", {
      name: "@rightplace/email.listAccounts",
      resourceId: "",
      paneId: null,
      params: {},
    });
    expect(mocks.hostInvoke).toHaveBeenNthCalledWith(2, "cmd_method_invoke_devtool", {
      name: "@rightplace/email.get",
      resourceId: "",
      paneId: null,
      params: { messageId: 9 },
    });
  });

  it("turns stable sidecar outage codes into a clear typed error", async () => {
    mocks.hostInvoke.mockRejectedValueOnce({
      error: {
        code: "HANDLER_OFFLINE",
        message: "target not available for @rightplace/email.listAccounts",
      },
    });

    const error = await callEmailMethod("listAccounts", {}).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(EmailSidecarUnavailableError);
    expect(isEmailSidecarUnavailableError(error)).toBe(true);
    expect(error).toMatchObject({
      code: "EMAIL_SIDECAR_UNAVAILABLE",
      method: "listAccounts",
      message: "Email service is temporarily unavailable. Try again in a moment.",
    });
  });

  it("preserves unrelated bridge errors", async () => {
    const databaseError = new Error("Database not open");
    mocks.hostInvoke.mockRejectedValueOnce(databaseError);

    await expect(callEmailMethod("listAccounts", {})).rejects.toBe(databaseError);
  });
});

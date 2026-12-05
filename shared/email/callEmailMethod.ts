import { hostInvoke } from "@rightplace/applet-host-compat/host-invoke";
import type {
  Account,
  Attachment,
  AttachmentPart,
  Contact,
  Draft,
  EmailView,
  Mailbox,
  Message,
  MessageBody,
  Tag,
  ThreadListPage,
} from "./emailStore";

type NoParams = Record<string, never>;
type PageParams = { limit?: number; offset?: number };

export type EmailReadMethodMap = {
  listAccounts: { params: NoParams; result: Account[] };
  listMailboxes: { params: { accountId: number }; result: Mailbox[] };
  listMessages: { params: { mailboxId: number; threadId?: number } & PageParams; result: Message[] };
  get: { params: { messageId: number }; result: Message | null };
  getBody: { params: { messageId: number }; result: MessageBody | null };
  getAttachments: { params: { messageId: number }; result: Attachment[] };
  listAttachmentParts: { params: { messageId: number }; result: AttachmentPart[] };
  search: { params: { accountId: number; query: string; mailboxId?: number; limit?: number }; result: Message[] };
  list: {
    params: {
      mailboxId: number;
      category?: "person" | "notification" | "newsletter";
      cursor?: string;
    } & Omit<PageParams, "offset">;
    result: ThreadListPage;
  };
  listDrafts: { params: { accountId: number }; result: Draft[] };
  listContacts: { params: { accountId: number; query?: string; limit?: number }; result: Contact[] };
  listTags: { params: { accountId: number }; result: Tag[] };
  listViews: { params: NoParams; result: EmailView[] };
};

export type EmailReadMethod = keyof EmailReadMethodMap;

export const EMAIL_READ_METHODS = [
  "listAccounts",
  "listMailboxes",
  "listMessages",
  "get",
  "getBody",
  "getAttachments",
  "listAttachmentParts",
  "search",
  "list",
  "listDrafts",
  "listContacts",
  "listTags",
  "listViews",
] as const satisfies readonly EmailReadMethod[];

const SIDECAR_UNAVAILABLE_CODES = new Set(["METHOD_NOT_FOUND", "HANDLER_OFFLINE"]);

type SerializedMethodError = {
  error?: {
    code?: unknown;
  };
};

function serializedMethodError(error: unknown): SerializedMethodError | null {
  if (typeof error === "string") {
    try {
      return serializedMethodError(JSON.parse(error));
    } catch {
      return null;
    }
  }
  return error !== null && typeof error === "object" ? (error as SerializedMethodError) : null;
}

function isUnavailableSidecarError(error: unknown): boolean {
  const code = serializedMethodError(error)?.error?.code;
  if (typeof code === "string" && SIDECAR_UNAVAILABLE_CODES.has(code)) return true;

  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return /(?:METHOD_NOT_FOUND|HANDLER_OFFLINE|unknown method|target not available)/i.test(message);
}

/** A canonical email read could not reach the registered Node sidecar. */
export class EmailSidecarUnavailableError extends Error {
  readonly code = "EMAIL_SIDECAR_UNAVAILABLE";

  constructor(
    readonly method: EmailReadMethod,
    readonly cause: unknown,
  ) {
    super("Email service is temporarily unavailable. Try again in a moment.");
    this.name = "EmailSidecarUnavailableError";
  }
}

export function isEmailSidecarUnavailableError(error: unknown): error is EmailSidecarUnavailableError {
  return error instanceof EmailSidecarUnavailableError;
}

/**
 * Invoke the canonical email applet surface from shared bundle UI code.
 *
 * Dedicated Rust read commands were retired in favor of these methods, which
 * compose the guarded email primitives through the registered Node sidecar.
 * Mutating operations deliberately remain on their atomic Rust commands.
 */
export async function callEmailMethod<Method extends EmailReadMethod>(
  method: Method,
  params: EmailReadMethodMap[Method]["params"],
): Promise<EmailReadMethodMap[Method]["result"]> {
  try {
    return await hostInvoke<EmailReadMethodMap[Method]["result"]>("cmd_method_invoke_devtool", {
      name: `@rightplace/email.${method}`,
      resourceId: "",
      paneId: null,
      params: params as Record<string, unknown>,
    });
  } catch (error) {
    if (isUnavailableSidecarError(error)) {
      throw new EmailSidecarUnavailableError(method, error);
    }
    throw error;
  }
}
